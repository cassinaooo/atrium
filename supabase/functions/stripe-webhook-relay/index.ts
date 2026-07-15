// Preview Stripe-webhook RELAY (Supabase Edge Function, Deno).
//
// ONE stable sandbox Stripe endpoint points here. This function verifies the Stripe
// signature, then forwards the RAW body + original Stripe-Signature header to every
// live preview registered in `stripe_webhook_targets` — unchanged, so the signature
// still validates at each preview (they all share this endpoint's secret). Dead
// previews age out via expires_at. Returns 200 to Stripe regardless of downstream so
// Stripe never retry-storms on a slow/dead preview.
//
// See docs/customer-journey.md §Webhook routing. Self-contained: Web Crypto for
// signature verification, PostgREST for the registry — no npm/esm deps.

const STRIPE_WEBHOOK_SECRET = Deno.env.get("STRIPE_SANDBOX_WEBHOOK_SECRET") ?? "";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

const FORWARD_TIMEOUT_MS = 5_000;
const SIG_TOLERANCE_S = 5 * 60; // reject events older than 5 min (replay guard)

const encoder = new TextEncoder();

function hex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

// Verify Stripe's `Stripe-Signature` header (HMAC-SHA256 over `${t}.${payload}`)
// against the endpoint secret. Mirrors stripe.webhooks — done by hand so the relay
// needs no SDK. Returns true iff a v1 signature matches within the tolerance window.
async function verifyStripeSignature(payload: string, header: string, secret: string): Promise<boolean> {
  if (!secret || !header) return false;
  const parts = Object.fromEntries(
    header.split(",").map((kv) => {
      const i = kv.indexOf("=");
      return [kv.slice(0, i), kv.slice(i + 1)];
    }),
  );
  const t = Number(parts["t"]);
  const v1 = parts["v1"];
  if (!t || !v1) return false;
  if (Math.abs(Date.now() / 1000 - t) > SIG_TOLERANCE_S) return false;

  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign("HMAC", key, encoder.encode(`${t}.${payload}`));
  const expected = hex(mac);
  // Constant-time-ish compare (equal length + char-by-char).
  if (expected.length !== v1.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ v1.charCodeAt(i);
  return diff === 0;
}

async function liveTargets(): Promise<string[]> {
  const nowIso = new Date().toISOString();
  const url =
    `${SUPABASE_URL}/rest/v1/stripe_webhook_targets` +
    `?select=url&expires_at=gt.${encodeURIComponent(nowIso)}`;
  const res = await fetch(url, {
    headers: { apikey: SERVICE_ROLE_KEY, Authorization: `Bearer ${SERVICE_ROLE_KEY}` },
  });
  if (!res.ok) return [];
  const rows = (await res.json()) as Array<{ url: string }>;
  return rows.map((r) => r.url);
}

async function forward(target: string, body: string, signature: string): Promise<void> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FORWARD_TIMEOUT_MS);
  try {
    await fetch(target, {
      method: "POST",
      headers: { "content-type": "application/json", "stripe-signature": signature },
      body,
      signal: ctrl.signal,
    });
  } catch {
    /* a dead/slow preview must never fail the relay */
  } finally {
    clearTimeout(timer);
  }
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("method not allowed", { status: 405 });

  const signature = req.headers.get("stripe-signature") ?? "";
  const body = await req.text(); // RAW — must be byte-identical when forwarded

  // Reject anything not signed by Stripe so this can't be used as an open relay.
  if (!(await verifyStripeSignature(body, signature, STRIPE_WEBHOOK_SECRET))) {
    return new Response(JSON.stringify({ error: "invalid signature" }), { status: 400 });
  }

  const targets = await liveTargets();
  // Fan out in parallel; each forward swallows its own errors. Always ack Stripe.
  await Promise.allSettled(targets.map((t) => forward(t, body, signature)));

  return new Response(JSON.stringify({ received: true, forwarded: targets.length }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
});
