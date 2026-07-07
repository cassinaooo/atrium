"use client";

import { apiFetch } from "@/lib/api-fetch";
import { useEffect, useRef } from "react";
import { RUNNING_BUILD_ID, shouldReload } from "@/lib/version-check";
import { trackEvent, breadcrumb } from "@/lib/telemetry";

// Self-heal stale clients after a deploy. The running build id is baked in at build
// time; we ask the live server (/api/version) for its build id whenever the client
// becomes active again (focus / tab-visible / bfcache restore) and, on a mismatch,
// force a one-time reload onto the new build. See src/lib/version-check.ts for the
// "why headers can't fix this" rationale.
//
// Guards: inert in dev (RUNNING_BUILD_ID === "dev"); throttled so refocus storms
// don't hammer the route; and a sessionStorage flag keyed to the *latest* id means
// a flaky /api/version can never bounce the user in a reload loop.
const RELOADED_KEY = "reader.freshness.reloaded-for";
const MIN_CHECK_INTERVAL_MS = 30_000;

export default function VersionWatch() {
  const lastCheck = useRef(0);

  useEffect(() => {
    if (RUNNING_BUILD_ID === "dev") return; // local / tokenless build — no deploys to chase

    let cancelled = false;

    async function check() {
      const now = Date.now();
      if (now - lastCheck.current < MIN_CHECK_INTERVAL_MS) return;
      lastCheck.current = now;

      let latest: string | null = null;
      try {
        const res = await apiFetch("/api/version", { cache: "no-store" });
        if (!res.ok) return;
        latest = ((await res.json()) as { buildId?: string }).buildId ?? null;
      } catch {
        return; // offline / blip — try again on the next activation
      }
      if (cancelled) return;

      const reloadedFor = sessionStorage.getItem(RELOADED_KEY);
      if (!shouldReload(RUNNING_BUILD_ID, latest, reloadedFor)) return;

      // Record BEFORE reloading so a reload that doesn't take (e.g. the new build is
      // still rolling out) can't loop.
      sessionStorage.setItem(RELOADED_KEY, latest!);
      breadcrumb("app", "update_reload", { from: RUNNING_BUILD_ID, to: latest });
      trackEvent("app.update_reload", { from: RUNNING_BUILD_ID, to: latest });
      window.location.reload();
    }

    const onVisibility = () => {
      if (document.visibilityState === "visible") void check();
    };
    // `pageshow` fires on bfcache restore (where no navigation/network happens) —
    // the case plain cache headers can't reach.
    const onPageShow = () => void check();

    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pageshow", onPageShow);
    void check(); // initial check on mount

    return () => {
      cancelled = true;
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, []);

  return null;
}
