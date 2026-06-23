// UI-preview fetch shim. Injected (verbatim) into the <head> of every snapshot HTML
// BEFORE the app bundle, so window.fetch is patched before any app code (apiFetch in
// src/lib/api-fetch.ts) runs.
//
// Why this exists: the app fetches its data CLIENT-SIDE on mount (ItemsProvider,
// SnippetsProvider, …). A snapshot is served from a static GCS bucket with NO server,
// so those `/api/*` GETs would 404 and every list would render empty. publish.mjs
// captures the API GET responses at publish time and inlines them as
// `window.__UI_PREVIEW_FIXTURES__` (a map of root-pathname[+search] -> response); this
// shim replays them so the snapshot renders with real content.
//
// Pass-through is the default: anything not in the fixture map — Sentry ingest, _next
// chunks, and crucially every MUTATION (POST/PATCH/DELETE) — hits the real network, so
// a "save"/"share"/"reorder" still fails loudly and surfaces in the ui_preview Sentry
// stream (that's the point: your actions generate logs). Only same-origin GETs that we
// have a fixture for are short-circuited.
(function () {
  "use strict";
  var FIX = window.__UI_PREVIEW_FIXTURES__ || {};
  var real = typeof window.fetch === "function" ? window.fetch.bind(window) : null;

  function keyOf(input, init) {
    var url, method;
    if (input && typeof input === "object" && "url" in input) {
      url = input.url;
      method = input.method;
    } else {
      url = String(input);
    }
    method = ((init && init.method) || method || "GET").toUpperCase();
    if (method !== "GET") return null;
    try {
      var u = new URL(url, window.location.href);
      return u.pathname + u.search;
    } catch {
      return null;
    }
  }

  function replay(fixture) {
    return Promise.resolve(
      new Response(fixture.body, {
        status: fixture.status || 200,
        headers: {
          "content-type": fixture.contentType || "application/json",
          "x-ui-preview": "fixture",
        },
      })
    );
  }

  window.fetch = function (input, init) {
    var k = keyOf(input, init);
    if (k) {
      if (Object.prototype.hasOwnProperty.call(FIX, k)) return replay(FIX[k]);
      // Fall back to a pathname-only match (ignore query string) so e.g. an
      // unanticipated `?cursor=` variant still resolves to the captured page-1 data.
      var p = k.split("?")[0];
      if (Object.prototype.hasOwnProperty.call(FIX, p)) return replay(FIX[p]);
    }
    if (real) return real(input, init);
    return Promise.reject(new Error("ui-preview: fetch unavailable"));
  };
})();
