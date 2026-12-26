// Landing-page product analytics (PostHog) — the TOP of the acquisition funnel.
//
// The landing (atriumreader.com/) and the app (atriumreader.com/app) are SAME-ORIGIN,
// so this anonymous visitor's PostHog distinct_id carries into the app on the cookie
// and stitches to the identify(userId) that happens after login — giving one funnel:
// landing visit → "Try the app" click → sign-in → activation. It therefore uses the
// SAME (public) PROD project token as the prod app deploy.
//
// Self-hosted (served from 'self') rather than an inline <script> so the landing's CSP
// stays tight — no 'unsafe-inline'; only 'self' + the PostHog asset/ingest hosts.
//
// Privacy: NO autocapture, NO session recording, respects Do-Not-Track, and only builds
// a person profile once the app identifies the user (identified_only). The landing has
// no user content, so the only custom event is the CTA click.
// Attribution passthrough: utm_* / ref / code params on a landing visit must
// reach the app — the app's proxy only sees /app requests, so the CTA links
// carry them across. Runs on every host (unlike the analytics below): the
// attribution cookie is captured app-side per environment. Deferred script ⇒
// the DOM is parsed when this runs.
(function () {
  try {
    var params = new URLSearchParams(location.search);
    var keep = new URLSearchParams();
    ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "ref", "code"].forEach(
      function (k) {
        var v = params.get(k);
        if (v) keep.set(k, v);
      }
    );
    if (!keep.toString()) return;
    document.querySelectorAll('a[href^="/app"]').forEach(function (a) {
      var url = new URL(a.getAttribute("href"), location.origin);
      keep.forEach(function (v, k) {
        url.searchParams.set(k, v);
      });
      a.setAttribute("href", url.pathname + url.search);
    });
  } catch {
    // Attribution is best-effort; never break the landing page.
  }
})();

(function () {
  // Optional PostHog analytics for the static landing page.
  // Configure BOTH values when deploying your own landing page; left empty here
  // so self-hosted deployments never send events to another instance's project.
  var PROD_HOSTNAME = "";
  var POSTHOG_KEY = "";
  if (!PROD_HOSTNAME || !POSTHOG_KEY || location.hostname !== PROD_HOSTNAME) return;

  // Standard PostHog loader stub: queues calls until the async array.js (loaded from
  // us-assets.i.posthog.com) resolves, then replays them.
  /* eslint-disable -- vendored PostHog loader snippet, kept verbatim */
  !(function (t, e) {
    var o, n, p, r;
    e.__SV ||
      ((window.posthog = e),
      (e._i = []),
      (e.init = function (i, s, a) {
        function g(t, e) {
          var o = e.split(".");
          2 == o.length && ((t = t[o[0]]), (e = o[1])),
            (t[e] = function () {
              t.push([e].concat(Array.prototype.slice.call(arguments, 0)));
            });
        }
        ((p = t.createElement("script")).type = "text/javascript"),
          (p.crossOrigin = "anonymous"),
          (p.async = !0),
          (p.src = s.api_host.replace(".i.posthog.com", "-assets.i.posthog.com") + "/static/array.js"),
          (o = t.getElementsByTagName("script")[0]).parentNode.insertBefore(p, o);
        var u = e;
        for (
          void 0 !== a ? (u = e[a] = []) : (a = "posthog"),
            u.people = u.people || [],
            u.toString = function (t) {
              var e = "posthog";
              return "posthog" !== a && (e += "." + a), t || (e += " (stub)"), e;
            },
            u.people.toString = function () {
              return u.toString(1) + ".people (stub)";
            },
            r =
              "init capture register register_once register_for_session unregister unregister_for_session getFeatureFlag getFeatureFlagPayload isFeatureEnabled reloadFeatureFlags updateEarlyAccessFeatureEnrollment getEarlyAccessFeatures on onFeatureFlags onSessionId getSurveys getActiveMatchingSurveys renderSurvey canRenderSurvey identify setPersonProperties group resetGroups setPersonPropertiesForFlags resetPersonPropertiesForFlags setGroupPropertiesForFlags resetGroupPropertiesForFlags reset get_distinct_id getGroups get_session_id get_session_replay_url alias set_config startSessionRecording stopSessionRecording sessionRecordingStarted captureException loadToolbar get_property getSessionProperty createPersonProfile opt_in_capturing opt_out_capturing has_opted_in_capturing has_opted_out_capturing clear_opt_in_out_capturing debug".split(
                " "
              ),
            n = 0;
          n < r.length;
          n++
        )
          g(u, r[n]);
        e._i.push([i, s, a]);
      }),
      (e.__SV = 1));
  })(document, window.posthog || []);
  /* eslint-enable */

  window.posthog.init(POSTHOG_KEY, {
    api_host: "https://us.i.posthog.com",
    // capture_pageview defaults on — the landing visit IS the top of the funnel.
    autocapture: false,
    disable_session_recording: true,
    respect_dnt: true,
    persistence: "localStorage+cookie",
    person_profiles: "identified_only",
  });

  // The only conversion on the page: "Try the app". Delegated so it survives either CTA.
  document.addEventListener("click", function (e) {
    var a = e.target && e.target.closest ? e.target.closest("a.cta") : null;
    if (!a) return;
    window.posthog.capture("landing.cta_clicked", {
      location: a.closest(".hero") ? "hero" : "footer",
      target: a.getAttribute("href"),
    });
  });
})();
