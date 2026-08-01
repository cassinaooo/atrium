// Landing "Read: {Title}" CTA — the warm entry for a shared passage.
//
// A signed-out person who opens a share deep link (atrm.app/i/<short>) is
// bounced by the app to this landing page carrying a SIGNED share-title token
// (?i=<short>&t=<Title>&s=<sig>&e=<exp>). This script verifies the signature
// against the embedded PUBLIC key (the private half never leaves the server)
// and, only on success, swaps the generic "Try the app" CTA to "Read: {Title}"
// pointing at the login → claim flow. A visitor without share context — or any
// tampered/expired/forged token — sees "Try the app", unchanged.
//
// Why a signature: the title rides the URL because a static page can't query
// it, but our own domain must not render an attacker-crafted ?t=… . The token
// is app-minted (see src/lib/share-title-token.ts) and asymmetric, so this
// public bundle can verify without holding any secret. Titles are not
// sensitive (owner ruling): anyone holding an app-generated link may see one.
//
// Message format MUST byte-match src/lib/share-title-token.ts shareTitleMessage;
// tests/unit/landing-share-cta.test.ts cross-checks the two ends.
(function () {
  "use strict";

  // Public key: raw uncompressed P-256 point, base64url (87 chars). The matching
  // private key lives server-side in SHARE_TITLE_SIGNING_JWK. Tests override via
  // window.__ATRIUM_SHARE_PUBKEY__.
  var EMBEDDED_PUBKEY =
    "BFctFBKOJQNYP2SaGcrKTK8IRrZvSZQX_DixGdRUeCVw5MynBsG52biYT4wZ2v_aYgRfPtf1SdzfydAtzClEBCw";
  var MESSAGE_PREFIX = "atrium.share-title.v1";

  function b64urlToBytes(s) {
    var pad = s.length % 4 === 0 ? "" : "====".slice(s.length % 4);
    var bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + pad);
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function attributionParams(params) {
    // Keep the same attribution keys landing/analytics.js forwards, so a share
    // click still attributes even though this CTA points at /app/login.
    var keep = new URLSearchParams();
    ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "ref", "code"].forEach(
      function (k) {
        var v = params.get(k);
        if (v) keep.set(k, v);
      }
    );
    return keep;
  }

  function swapCtas(shortId, title, params) {
    var href = new URLSearchParams(attributionParams(params));
    href.set("callbackUrl", "/i/" + shortId);
    var url = "/app/login?" + href.toString();
    document.querySelectorAll("a.cta").forEach(function (a) {
      a.textContent = "Read: " + title;
      a.setAttribute("title", title);
      a.setAttribute("href", url);
      a.classList.add("cta--read");
    });
  }

  (async function () {
    try {
      var params = new URLSearchParams(location.search);
      var shortId = params.get("i");
      var title = params.get("t");
      var sig = params.get("s");
      var exp = parseInt(params.get("e"), 10);
      if (!shortId || !title || !sig || !exp) return;
      if (Date.now() >= exp) return;

      var subtle = window.crypto && window.crypto.subtle;
      if (!subtle) return;

      var pub = window.__ATRIUM_SHARE_PUBKEY__ || EMBEDDED_PUBKEY;
      var key = await subtle.importKey(
        "raw",
        b64urlToBytes(pub),
        { name: "ECDSA", namedCurve: "P-256" },
        false,
        ["verify"]
      );
      var message = MESSAGE_PREFIX + "\n" + shortId + "\n" + title + "\n" + exp;
      var ok = await subtle.verify(
        { name: "ECDSA", hash: "SHA-256" },
        key,
        b64urlToBytes(sig),
        new TextEncoder().encode(message)
      );
      if (ok) swapCtas(shortId, title, params);
    } catch {
      // Best-effort personalization — never break the landing page.
    }
  })();
})();
