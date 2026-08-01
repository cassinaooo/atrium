// Landing "Read: {Title}" CTA — the warm entry for a shared passage.
//
// A signed-out person who opens a share deep link (atrm.app/i/<short>) is
// bounced by the app to this landing page carrying just the share short id
// (?i=<short>). This script resolves the passage title by asking the app —
// GET /app/api/share-title?i=<short> — and, on a hit, swaps the generic
// "Try the app" CTA to "Read: {Title}" pointing at the login → claim flow. A
// visitor without a valid share id sees "Try the app", unchanged.
//
// The short id IS the token: titles are not sensitive (owner ruling — anyone
// holding an app-generated link may see the title), and a 7-char nanoid is
// unguessable, so the app returns the title for a valid id and 404s otherwise.
// We validate the id SHAPE before fetching so garbage never even hits the API.
//
// The fetch is same-origin: in production the apex (atriumreader.com) serves
// BOTH this landing and /app/api, so a relative /app/api URL resolves and the
// CSP `connect-src 'self'` covers it. (On the landing project's standalone
// preview there is no /app/api — the fetch 404s and the CTA stays "Try the
// app"; the full flow is a same-origin/prod behavior.)
(function () {
  "use strict";

  var SHORT_ID_RE = /^[A-Za-z0-9_-]{7}$/;
  // Overridable in tests; production uses the same-origin app API.
  var API = window.__ATRIUM_SHARE_TITLE_API__ || "/app/api/share-title";

  function attributionParams(params) {
    // Same attribution keys landing/analytics.js forwards, so a share click
    // still attributes even though this CTA points at /app/login.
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
      if (!shortId || !SHORT_ID_RE.test(shortId)) return;

      var res = await fetch(API + "?i=" + encodeURIComponent(shortId), {
        headers: { accept: "application/json" },
      });
      if (!res.ok) return;
      var data = await res.json();
      if (data && typeof data.title === "string" && data.title) {
        swapCtas(shortId, data.title, params);
      }
    } catch {
      // Best-effort personalization — never break the landing page.
    }
  })();
})();
