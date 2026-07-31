// Central client-side telemetry seam. The ONE module the app imports for
// instrumentation — every product event, breadcrumb, error and web-vital goes
// through here, so the rest of the app never imports a vendor SDK directly and the
// vendor stays swappable in one place ("centralize before fanning out").
//
// ONE vendor: Sentry (@sentry/nextjs). The four pillars map to:
//   - errors            -> captureError()      -> Sentry.captureException
//   - breadcrumbs/trail -> breadcrumb()        -> Sentry.addBreadcrumb
//   - product events    -> trackEvent()        -> Sentry.logger.info  (Structured
//       Logs, GA 2025: separate quota from errors, queryable custom attributes,
//       trace-connected). NOT captureMessage — that would create an Issue per
//       event and burn the error quota.
//   - web vitals        -> reportVital()       -> Sentry.logger.info
//
// This module imports NO vendor SDK. The active client is INJECTED by
// instrumentation-client.ts (`setSentryClient`) once it has LAZILY loaded Sentry —
// so the SDK lives in its own async chunk off the hydration critical path, and a
// build with telemetry off (the Playwright test build, or any DSN-less build) tree-
// shakes the SDK out of every client chunk entirely. Until a client is registered
// (and always during SSR), every call here is a safe no-op.

// The minimal vendor surface the seam needs. Sentry is adapted to this in
// instrumentation-client.ts; keeping it abstract is what makes the vendor swappable
// — and lets unit tests inject a plain mock with no SDK.
export interface TelemetryClient {
  captureException(error: unknown, hint?: { extra?: Record<string, unknown>; tags?: Record<string, string> }): void;
  addBreadcrumb(b: { category: string; message: string; data?: Record<string, unknown>; level?: string }): void;
  logger: { info(message: string, attributes?: Record<string, unknown>): void };
}

// The minimal PRODUCT-ANALYTICS vendor surface (PostHog today). Kept abstract like
// TelemetryClient so the vendor stays swappable in this one file and unit tests can
// inject a plain mock. Product analytics is a SEPARATE concern from Sentry: only the
// curated PRODUCT_ANALYTICS_EVENTS allowlist reaches it (funnels/retention), never
// the high-volume engineering diagnostics or the PII-bearing capture* paths.
export interface AnalyticsClient {
  capture(event: string, props?: Record<string, unknown>): void;
  identify(distinctId: string): void;
  reset(): void;
}

let client: TelemetryClient | null = null;
let analytics: AnalyticsClient | null = null;
// The user id to identify with, remembered so an identify() that races the lazy SDK
// load (identify called before setAnalyticsClient) is applied the moment it lands.
let pendingDistinctId: string | null = null;

// Boot-time events fired BEFORE a vendor client is registered would otherwise be
// dropped — most importantly `app.launched`, which `registerLifecycle()` emits
// synchronously at module load while Sentry/PostHog are still being lazily
// import()'d. So trackEvent buffers such events per-vendor and each set*Client()
// replays them on register. Bounded so a client that never lands can't grow it
// without limit. (Same "remember-and-replay" idea as pendingDistinctId.)
type PendingEvent = { event: TelemetryEvent; data: TelemetryProps };
const MAX_PENDING = 50;
let pendingSentry: PendingEvent[] = [];
let pendingAnalytics: PendingEvent[] = [];

function emitToSentry(c: TelemetryClient, event: TelemetryEvent, data: TelemetryProps): void {
  try {
    c.logger.info(event, data);
  } catch {
    /* telemetry must never break the app */
  }
  try {
    c.addBreadcrumb({ category: "event", message: event, data, level: "info" });
  } catch {
    /* ignore */
  }
}

function emitToAnalytics(a: AnalyticsClient, event: TelemetryEvent, data: TelemetryProps): void {
  try {
    a.capture(event, data);
  } catch {
    /* telemetry must never break the app */
  }
}

/** Register (or clear) the telemetry vendor client. Called once by
 *  instrumentation-client.ts after it lazily loads + inits Sentry. Replays any
 *  events buffered before the SDK finished loading (clearing = discard them). */
export function setSentryClient(c: TelemetryClient | null): void {
  client = c;
  if (!c) {
    pendingSentry = [];
    return;
  }
  if (pendingSentry.length) {
    const queued = pendingSentry;
    pendingSentry = [];
    for (const p of queued) emitToSentry(c, p.event, p.data);
  }
}

/** Register (or clear) the product-analytics client. Called once by
 *  instrumentation-client.ts after it lazily loads + inits PostHog. Applies any
 *  identify() AND replays any allowlisted events buffered before the SDK loaded. */
export function setAnalyticsClient(c: AnalyticsClient | null): void {
  analytics = c;
  if (!c) {
    pendingAnalytics = [];
    return;
  }
  if (pendingDistinctId) {
    try {
      c.identify(pendingDistinctId);
    } catch {
      /* telemetry must never break the app */
    }
  }
  if (pendingAnalytics.length) {
    const queued = pendingAnalytics;
    pendingAnalytics = [];
    for (const p of queued) emitToAnalytics(c, p.event, p.data);
  }
}

// A call is live only with a real `window` AND a registered client (so importing
// this during SSR, or before the lazy SDK load resolves, is a harmless no-op).
function active(): TelemetryClient | null {
  return typeof window !== "undefined" ? client : null;
}

function activeAnalytics(): AnalyticsClient | null {
  return typeof window !== "undefined" ? analytics : null;
}

/** Tie subsequent product events to a stable, NON-PII distinct id (the internal
 *  user UUID) so PostHog can build retention/funnels per user. No email/name is
 *  ever sent as a person property — only this opaque id. */
export function identifyUser(distinctId: string): void {
  pendingDistinctId = distinctId;
  const a = activeAnalytics();
  if (!a) return;
  try {
    a.identify(distinctId);
  } catch {
    /* telemetry must never break the app */
  }
}

/** Detach the current person (sign-out) so a shared device doesn't merge users. */
export function resetUser(): void {
  pendingDistinctId = null;
  const a = activeAnalytics();
  if (!a) return;
  try {
    a.reset();
  } catch {
    /* telemetry must never break the app */
  }
}

// Closed set of product events. Typing the names keeps call sites from drifting
// and gives us one place to see everything we emit. Grounded in the app's real
// user actions (save link, save snippet, play TTS, share, accept/reject).
export type TelemetryEvent =
  | "link.saved"
  | "snippet.saved"
  | "snippet.played"
  | "snippet.refined"
  | "share.sent"
  | "share.accepted"
  | "share.rejected"
  // Copy link: the sharer put the claimable short link on their clipboard.
  | "share.link_copied"
  // /i/<short> deep-link outcomes: opened by the recipient, or denied (not the
  // recipient / unknown / dismissed — the visitor saw "Passage not found").
  | "share.link_opened"
  | "share.link_denied"
  // Shown when a signup's promo code didn't apply (dead/expired/capped) — the
  // user-facing notice; props carry the classified reason. Server logs the
  // matching attribution.promo_rejected.
  | "promo.notice_shown"
  // Notification opt-in funnel (pre-permission explainer + settings).
  | "notif.explainer.shown"
  | "notif.explainer.allowed"
  | "notif.explainer.denied"
  | "notif.settings.saved"
  // PWA install funnel. The prompt appeared (`install.prompt.shown`, with
  // method=native|ios-guide + surface=boot|settings); the user accepted / dismissed
  // ("not now" → 48h cooldown) / denied (explicit decline → never auto-shown again);
  // `install.choice` records the raw native-chooser outcome. See install-gating.ts.
  | "install.prompt.shown"
  | "install.accepted"
  | "install.dismissed"
  | "install.denied"
  | "install.choice"
  // TEMPORARY diagnostics: raw event shapes (pointer/click/focus) on reading
  // paragraphs + player-announcer transitions, for the on-device TalkBack
  // round — the AT-vs-pointer heuristic failed on device and we need to see
  // TalkBack's actual event stream (read back via /sentry-logs). Remove after
  // the SR click-routing fix is verified on device.
  | "sr.probe"
  // Sentence-seek lifecycle → Structured Logs (queryable after the fact; a silent
  // seek bug captures no error, so breadcrumbs alone wouldn't be retrievable). The
  // sentence TEXT is kept OUT of these (only indices/timings/clip hash); the text
  // lives in the local window.__seekLog. See seek-debug.ts.
  | "seek.tap"
  | "seek.resolved"
  | "seek.timeout"
  // The sentence currently HIGHLIGHTED changed — with its source (a user
  // tap/drag `override`/`hold` vs the time `estimate`). Lets us see in the logs
  // when the estimate briefly lights the wrong (e.g. previous) sentence after a
  // tap, distinct from what the user clicked.
  | "seek.highlight"
  // Scrubber gesture lifecycle (phase=touch|drag|release in props/info), with the
  // sentence under the seeker — so a drag-seek is replayable like a text tap.
  | "seek.scrub"
  // A finished scrubber gesture CLASSIFIED as a tap (vs a drag) — a bare grab or a
  // single click-to-jump on the bar. Carries the gesture kinematics (movedPct,
  // dragSamples) + the snapped sentence it seeks to. Complements `seek.scrub`
  // (which logs touch/drag/release) by naming the tap-vs-drag decision explicitly.
  | "scrub.tap"
  // An AT-injected tap (sub-25ms press, no drag — TalkBack activating a paragraph
  // whose center sits under the docked player) that the scrubber UNDID instead of
  // treating as a grab; the document-level rescue owns the trailing click.
  | "scrub.at_tap"
  // Significant AUDIO ELEMENT reactions, emitted from the engine callbacks so the
  // play/pause/seek/stall/ended lifecycle is QUERYABLE (it previously only reached
  // the reducer + a breadcrumb visible solely inside an error). No transcript text.
  //   audio.play / audio.pause  — element actually started / stopped
  //   audio.stall               — `waiting`/underrun (where a frozen scrubber hides)
  //   audio.seek                — an engine.seek() landed (from/to/clamped)
  //   audio.ended               — the clip/queue reached its end
  //   audio.error               — an engine error (also captureError'd as an Issue)
  //   audio.track_change        — the playhead crossed into a new queue clip
  //   audio.request             — a request-to-play (tap/scrub/queue) entered the
  //                               playback machine (acquiring), with its `via`
  //   audio.certain             — the audio-certainty gate cleared for a non-zero
  //                               sentence (real aligned start known → play allowed)
  | "audio.play"
  | "audio.pause"
  | "audio.stall"
  | "audio.seek"
  | "audio.ended"
  | "audio.error"
  | "audio.track_change"
  | "audio.request"
  | "audio.certain"
  // The user cycled the TTS playback SPEED via the MiniPlayer control (rate = the
  // new multiplier). A diagnostic, not a product metric — stays Sentry-only.
  | "audio.speed"
  // Freeze diagnostics (rapid-scrub wedge investigation): audio.play_blocked = the
  // element's play() promise REJECTED (reason/name — e.g. AbortError when a pause
  // interrupted an in-flight play, the suspected desync); audio.wedge = the app
  // INTENDS to play (state.isPlaying) but the element isn't progressing (paused /
  // low readyState / currentTime flat) past a grace window — with the element's
  // readyState/networkState/paused/seeking so the exact wedge is legible before any
  // recovery is written.
  | "audio.play_blocked"
  | "audio.wedge"
  // The element kept PLAYING (currentTime advancing) but `timeupdate` stopped firing
  // for >1s after a seek — so the UI clock/knob/fill/highlight (all fed by
  // state.currentTime ← onTime ← timeupdate) would freeze while audio plays on. The
  // 4Hz fallback poll keeps the UI live; this records that the stall happened.
  | "audio.timeupdate_stall"
  // A recovery attempt for a SUSTAINED wedge: re-assert play (intent_paused) or
  // rebuild the MediaSource + reseek (stalled_playing — a fresh SourceBuffer is the
  // only lever that clears a frozen-clock element; seeks/toggles reuse the wedged
  // buffer). Carries the wedge kind, the method, and the position we restored to —
  // so the next freeze shows whether the recovery actually un-stuck it.
  | "audio.recover"
  // An explicit user/UI intent to play or pause (the play/pause button), so a
  // restart attempt that the engine ignores (intent logged, no audio.play follows)
  // is visible — the rapid-scrub freeze signature.
  | "audio.intent"
  // Where the reading view SCROLLED in response to the highlight moving — the
  // anchored scroll target as the finger holds the scrubber (mode=seek) or during
  // normal follow (mode=follow). Makes "where it scrolls to while holding" legible.
  | "highlight.scroll"
  // #128 — the active paragraph's scrubber SETTLED: estimated snap-markers + clip
  // time were withheld (markers hidden, time "--:--", seeker disabled) until its
  // forced alignment landed, then revealed all-at-once. Props: `seg`, `withheld_ms`
  // (how long the user saw the withheld scrubber), `source` (ready = canonical
  // alignment landed; exhausted = poll gave up / unusable → revealed the estimate).
  // Makes the otherwise-invisible withhold→reveal observable in preview/prod logs.
  | "scrub.settle"
  // Forced-alignment upgrade lifecycle (full visibility into estimate→real). All
  // props are indices/counts/timings/quality — NO transcript text. `align.applied`
  // is the one that matters most: did the active paragraph actually upgrade to real
  // timestamps (mode=aligned), partially (partial, low-conf tail), or stay on the
  // estimate (estimate)? `align.fetch`/`hit`/`miss`/`exhausted` trace the fetch +
  // bounded-retry, `align.realtime` a Realtime nudge.
  | "align.fetch"
  | "align.hit"
  | "align.miss"
  | "align.exhausted"
  | "align.realtime"
  | "align.applied"
  // Phase-2 streaming: a per-sentence partial upgrade applied during the first play.
  | "align.stream_partial"
  // Same-origin MARKER STREAM (replaces Realtime): the canonical object arrived over the
  // stream, and the stream lifecycle (open / timeout-reopen / error) for legibility.
  | "align.stream_canonical"
  | "align.stream_status"
  // Per-clip alignment LAG benchmark: once a (alignment-on) engaged paragraph reaches
  // "all starts derived" (or exhausts), how long that took relative to its audio being
  // ready — the single queryable measure of how far markers lag behind audio (the
  // co-located-synth before/after metric). Indices/timings only, no transcript text.
  | "align.lag"
  // Reading-funnel PRODUCT events (the missing middle between save and share) —
  // routed to PostHog product analytics as well as Sentry. NO passage text.
  //   reader.opened     — the reading view opened (source=overlay = in-app instant
  //                       overlay, or cold = deep-link/refresh/share cold route)
  //   reading.completed — the audio queue reached its end (tracks = clips played)
  | "reader.opened"
  | "reading.completed"
  // Listening-engagement PRODUCT events (see src/lib/reading-session.ts) —
  // routed to PostHog. Props are ids/durations/flags only, NO passage text.
  //   sample.opened       — the reader opened on the seeded SAMPLE passage
  //                         (snippets.origin = 'sample'); once per reader session.
  //   sample.listened     — audio of the sample passage actually started playing;
  //                         fired once per reader session. THE conversion-funnel
  //                         step (sample.opened → sample.listened = open-to-listen).
  //   reading.engagement  — per-passage engagement DELTAS since the previous
  //                         flush: listened_ms (wall-clock with this passage's
  //                         audio audibly playing, background included) vs
  //                         page_visible_ms (reader open AND tab visible), with
  //                         reason = close|hidden|heartbeat|pagehide. Deltas
  //                         reset on each emit, so PostHog sum() is exact.
  | "sample.opened"
  | "sample.listened"
  | "reading.engagement"
  // Customer-journey segment events (see docs/customer-journey.md). NO passage text.
  //   listen.started — THE "listen" meaningful action: engine ground-truth `playing`
  //                    for a passage (once per reading session; `sample` flags the
  //                    onboarding passage). Drives the cold→interested cohort.
  //   user.engaged   — a NON-sample reading session crossed 2 min of listening (once
  //                    per session); `listened_ms` is the cumulative session listen.
  //                    Drives the "engaged" cohort + the demo→free 24h timer.
  | "listen.started"
  | "user.engaged"
  // Other "user activity" (persisted-state changes) — instrumented for full journey
  // visibility; NOT part of the meaningful-action cohorts. `kind` = link|snippet|list.
  //   content.deleted / content.archived / content.reordered / settings.changed
  | "content.deleted"
  | "content.archived"
  | "content.reordered"
  // Lists (grouping Articles/Passages). Engineering diagnostics (Sentry-only);
  // archive/delete/reorder of a list ride the content.* events with kind:"list".
  | "list.created"
  | "list.renamed"
  | "list.item_added"
  | "list.item_removed"
  | "settings.changed"
  // Subscription / paywall funnel (client side). The server-authoritative payment
  // TRANSITIONS (acquired→regular etc.) are emitted from telemetry-server.ts so an
  // ad-blocker can't drop them; these are the UI-side funnel steps. NO PII.
  //   subscription.demo_ended     — the demo→free downgrade was detected at a
  //                                 session start (24h past first engagement).
  //   subscription.paywall_shown  — a demo-ended / trial-ended popup was shown;
  //                                 props: kind (demo|trial), trigger (session|play|refine).
  //   subscription.checkout_started — the user tapped Subscribe (→ Stripe Checkout).
  | "subscription.demo_ended"
  | "subscription.paywall_shown"
  | "subscription.checkout_started"
  // App lifecycle + connectivity (instrumentation-client / lifecycle.ts).
  | "app.launched"
  | "app.installed"
  | "app.online"
  | "app.offline"
  // Client-freshness: a returning/open client detected a newer deploy and forced a
  // one-time reload onto it (VersionWatch). Props: { from, to }.
  | "app.update_reload"
  // Offline download lifecycle (warming the reading cache so a passage reads with
  // no network). Props are ids/counts/flags only — no transcript text.
  //   offline.download.start    — user tapped Download
  //   offline.download.done     — the warm completed (available offline); `align`
  //                               = whether forced-alignment paragraphs all settled
  //   offline.download.error    — the warm failed (audio/payload incomplete)
  //   offline.download.removed  — the user removed an offline copy (or it was busted
  //                               by an edit/refine)
  | "offline.download.start"
  | "offline.download.done"
  | "offline.download.error"
  | "offline.download.removed"
  | "web_vital";

// Props are bounded primitives (by type). Values are forwarded to Sentry as-is —
// there is NO key-based PII filter; callers decide what to pass. (The previous
// anonymous scrub() was removed; deliberate PII capture is consent-gated — see
// captureRequestFailure.)
export type TelemetryProps = Record<string, string | number | boolean | null | undefined>;

// The curated PRODUCT-ANALYTICS subset. trackEvent fans EVERY event to Sentry
// (durable diagnostics), but only these to PostHog (funnels/retention). The rest of
// the TelemetryEvent union — audio.*, align.*, seek.*, scrub.*, highlight.scroll,
// scrub.settle, sr.probe, web_vital, app.update_reload — are engineering diagnostics
// that would flood product analytics and burn PostHog's event quota. Adding an event
// here is the ONE deliberate step that promotes it to a product metric. Every entry
// carries only bounded primitives (indices/counts/flags) — NEVER passage text/PII.
const PRODUCT_ANALYTICS_EVENTS: ReadonlySet<TelemetryEvent> = new Set<TelemetryEvent>([
  // Content in
  "link.saved",
  "snippet.saved",
  // Reading + listening
  "reader.opened",
  "snippet.played",
  "reading.completed",
  "sample.opened",
  "sample.listened",
  "reading.engagement",
  "listen.started",
  "user.engaged",
  "snippet.refined",
  // Other user activity (full-journey visibility)
  "content.deleted",
  "content.archived",
  "content.reordered",
  "settings.changed",
  // Lists adoption (content.* above already carry kind:"list" for
  // archive/delete/reorder of a list)
  "list.created",
  "list.renamed",
  "list.item_added",
  "list.item_removed",
  // Subscription / paywall funnel
  "subscription.demo_ended",
  "subscription.paywall_shown",
  "subscription.checkout_started",
  // Growth loop (sharing) — sender side; recipient side is server-captured
  "share.sent",
  "share.accepted",
  "share.rejected",
  "share.link_copied",
  "share.link_opened",
  "share.link_denied",
  // Feature adoption
  "offline.download.start",
  "offline.download.done",
  "offline.download.removed",
  "install.prompt.shown",
  "install.accepted",
  "install.dismissed",
  "install.denied",
  "notif.explainer.shown",
  "notif.explainer.allowed",
  "notif.explainer.denied",
  "notif.settings.saved",
  // Sessions
  "app.launched",
  "app.installed",
]);

/** Whether an event is in the curated product-analytics allowlist (→ PostHog).
 *  Exported for the guard test that keeps free-text events off the allowlist. */
export function isProductAnalyticsEvent(event: TelemetryEvent): boolean {
  return PRODUCT_ANALYTICS_EVENTS.has(event);
}

/** Emit a product event as a Sentry structured log (durable, queryable) and leave
 *  a breadcrumb so the event also shows up inline in the trail of any later error.
 *  Allowlisted product events additionally fan out to PostHog (funnels/retention). */
export function trackEvent(event: TelemetryEvent, props?: TelemetryProps): void {
  const data = props ?? {};
  const onClient = typeof window !== "undefined";
  // Sentry: emit now, or buffer (client only) to replay when the SDK registers —
  // so a boot event like app.launched isn't lost to the lazy-load race.
  const c = active();
  if (c) emitToSentry(c, event, data);
  else if (onClient && pendingSentry.length < MAX_PENDING) pendingSentry.push({ event, data });

  // Product-analytics fan-out — independent of Sentry (either vendor may be off).
  if (PRODUCT_ANALYTICS_EVENTS.has(event)) {
    const a = activeAnalytics();
    if (a) emitToAnalytics(a, event, data);
    else if (onClient && pendingAnalytics.length < MAX_PENDING) pendingAnalytics.push({ event, data });
  }
}

/** Drop a Sentry breadcrumb — used for non-event state transitions (navigation,
 *  audio commands, engine strategy) that give an error report its context. */
export function breadcrumb(category: string, message: string, data?: TelemetryProps): void {
  const c = active();
  if (!c) return;
  try {
    c.addBreadcrumb({ category, message, data, level: "info" });
  } catch {
    /* ignore */
  }
}

/** Report a client error to Sentry with extra context. */
export function captureError(error: unknown, context?: TelemetryProps): void {
  const c = active();
  if (!c) return;
  try {
    c.captureException(error, context && Object.keys(context).length ? { extra: context } : undefined);
  } catch {
    /* ignore */
  }
}

// Bodies/URLs can be large; cap what we attach so one failure can't ship a huge
// payload to Sentry or the logs.
const MAX_BODY = 4000;
function capBody(s: string | null | undefined): string | null {
  if (s == null) return null;
  return s.length > MAX_BODY ? `${s.slice(0, MAX_BODY)}…(+${s.length - MAX_BODY} more)` : s;
}

export interface RequestFailureContext {
  requestId: string; // ties this to the server log line (x-request-id)
  method: string;
  url: string; // FULL url incl. query — part of the deliberate capture (see below)
  status: number | null; // null when there was no response (network failure)
  requestBody?: string | null;
  responseBody?: string | null;
}

/**
 * Capture a failed API request with FULL diagnostics — stack, request line, status,
 * and request/response BODIES. bodies/URLs can contain user content + PII (a saved
 * link, a snippet body, a recipient email), and we attach them raw so a swallowed
 * save/share/reorder failure is debuggable end to end. Correlate to the server log
 * via `requestId` (echoed in the `x-request-id` response header).
 *
 * PII NOTE: this captures user content/PII by design and is gated behind user
 * consent at login (planned). It's localized HERE so the deliberate, body-carrying
 * capture is easy to find — though note telemetry generally now forwards data as-is
 * (no scrub, breadcrumb URLs not stripped), so consent is the real gate.
 */
export function captureRequestFailure(error: unknown, ctx: RequestFailureContext): void {
  const c = active();
  if (!c) return;
  try {
    c.captureException(error, {
      tags: { request_failed: "true", request_id: ctx.requestId },
      extra: {
        requestId: ctx.requestId,
        method: ctx.method,
        url: ctx.url,
        status: ctx.status,
        requestBody: capBody(ctx.requestBody),
        responseBody: capBody(ctx.responseBody),
      },
    });
  } catch {
    /* telemetry must never break the app */
  }
}

export interface Vital {
  name: string;
  value: number;
  rating?: string;
  id?: string;
}

/** Forward a Web Vital (LCP/INP/CLS/TTFB/FCP) as a Sentry structured log (for
 *  trends) plus a breadcrumb (so vitals are visible in error context). Sentry's
 *  perf integration also samples vitals via tracing; this captures 100% of
 *  sessions as logs, independent of the trace sample rate. */
export function reportVital(metric: Vital): void {
  const c = active();
  if (!c) return;
  const data = { metric: metric.name, value: Math.round(metric.value), rating: metric.rating ?? null };
  try {
    c.logger.info("web_vital", data);
  } catch {
    /* ignore */
  }
  try {
    c.addBreadcrumb({ category: "web-vital", message: metric.name, data, level: "info" });
  } catch {
    /* ignore */
  }
}
