import { defineConfig, devices } from "@playwright/test";
import os from "node:os";
import { execSync } from "node:child_process";

// Per-working-tree app port (hash of the repo root; PORT pins it) so parallel
// agents on this VM never share :3000. baseURL + the auto-started webServer all
// derive from this one value; a manual `export BASE_URL=…` overrides everything.
// Shells out to the canonical helper (scripts/worker-ports.mjs) — Playwright's
// config loader can't import an ESM .mjs, so we read it as a subprocess.
const APP_PORT = process.env.PORT
  ? Number(process.env.PORT)
  : Number(execSync("node scripts/worker-ports.mjs", { encoding: "utf8" }).trim());
const APP_ORIGIN = `http://localhost:${APP_PORT}`;

// Per-worker DB isolation (tests/.../_fixtures.ts) lets the suite run in parallel.
// Two run modes, keyed on the BUILD the app is served from — not on local-vs-CI:
//
//   • dev mode (iteration): `next dev`. Each UI test is CPU-bound at ~1.6 cores
//     (SWC compiles each route on first hit + SSR, while Chromium hydrates), so
//     we size workers to ~fully use the box WITHOUT oversubscribing (which
//     regresses a CPU-bound suite). 2-core box → 1, 4-core → 2, 8-core → 5.
//     Fast startup + HMR; the trade-off is cold-compile timeout flakiness under
//     parallelism, fine while hand-debugging a spec.
//
//   • prod mode (full-suite verification): a production build served via
//     `npm run start`. No on-demand compile → ~1 core/test → 1 worker/core, and
//     it's deterministic (no cold-compile races) AND exercises the optimized,
//     minified, tree-shaken artifact users actually get (CSP, prod React, …).
//     Pay the upfront `next build`; in return it's faster end-to-end AND green.
//
// CI is always prod mode (workers pinned to 4, the runner's cores). Locally, opt
// in with PROD=1 — use `npm run test:ui:full`, which builds first. Default local
// stays dev mode for the fast iteration loop. seed.sql seeds users w0..w15 to
// cover up to 16 workers. Override anytime with `--workers=N`.
const cores = os.cpus().length;
const prodMode = !!(process.env.CI || process.env.PROD);
const localDevWorkers = Math.max(1, Math.floor(cores / 1.6));
const workers = process.env.CI ? 4 : prodMode ? cores : localDevWorkers;

export default defineConfig({
  testDir: "./tests/integration/ui",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers,
  reporter: process.env.CI ? "dot" : "html",
  use: {
    baseURL: process.env.BASE_URL ?? APP_ORIGIN,
    trace: "on-first-retry",
  },
  projects: [
    {
      name: "chromium",
      // Desktop Chrome device, but at the app's PRIMARY form factor (Galaxy
      // Z Fold 6 unfolded portrait, 884×1104 CSS px — see AGENTS.md). The
      // device default (1280×720) crosses the ≥1200px desktop-layout media
      // query added in PR #185, which would render every spec (and every
      // screenshot baseline) in the desktop layout instead of the phone
      // column the suite was written against.
      use: { ...devices["Desktop Chrome"], viewport: { width: 884, height: 1104 } },
    },
  ],
  // Start the app automatically when BASE_URL is not set (local dev).
  // In Docker, BASE_URL points to the app service so this is skipped.
  //
  // prod mode (CI, or local PROD=1) serves a PRODUCTION build (`npm run start`,
  // built in a prior step), NOT `next dev`: dev compiles each route on first hit
  // (multi-second), which throttles parallel workers and causes cold-compile
  // timeouts. A prod build has no on-demand compile, so the suite scales across
  // workers (≈3× faster end-to-end). Default local keeps `next dev` for fast
  // single-test iteration (no build needed). `reuseExistingServer` is off in prod
  // mode so a stale dev server on :3000 is never silently reused for a full run.
  //
  // DISABLE_AUTH=true is forwarded so authenticated-flow tests work out of
  // the box. The "Login page" describe (platform.spec.ts) auto-skips in this
  // mode — to exercise the real
  // auth redirect, run against a server started without DISABLE_AUTH and
  // pass BASE_URL.
  webServer: process.env.BASE_URL
    ? undefined
    : {
        command: prodMode ? "npm run start" : "npm run dev",
        url: `${APP_ORIGIN}/app`, // the app home (the bare apex is the landing rewrite, disabled locally)
        reuseExistingServer: !prodMode,
        timeout: 120_000,
        // In CI, fully silence the Next dev server's "[WebServer] …" output — a
        // failure is reproduced and debugged LOCALLY (where the full logs show), and
        // Playwright uploads a trace artifact on failure. Locally, keep the dev
        // server's full stdout+stderr for debugging.
        stdout: process.env.CI ? "ignore" : "pipe",
        stderr: process.env.CI ? "ignore" : "pipe",
        // DISABLE_AUTH: stub auth for authenticated-flow tests.
        // NEXT_PUBLIC_SENTRY_DISABLED: kill-switch so the test dev server never
        // sends telemetry even if a DSN is set in .env.local — keeps automated
        // runs out of the dev/preview/prod Sentry streams. A real env var beats
        // .env.local in Next, so this wins.
        // VAPID_*: throwaway test keypair so the Web Push registrar is enabled
        // under test (so /api/push/vapid serves a key and notifications.spec can
        // exercise the subscribe wiring). Read at RUNTIME by the server, so this
        // covers dev mode AND the prod-mode `npm run start` (CI + PROD=1) — no
        // build-time inlining needed. NOT real secrets; prod keys come from
        // Secret Manager via terraform.
        env: {
          // Pin the started server to the same per-tree port baseURL/url use.
          PORT: String(APP_PORT),
          DISABLE_AUTH: "true",
          NEXT_PUBLIC_SENTRY_DISABLED: "1",
          // Kill-switch (client) + server so the test build/run never sends PostHog
          // product analytics into the Dev/Preview/Prod projects, and posthog-js is
          // aliased out of the client bundle (next.config.ts). Mirrors the Sentry flag.
          NEXT_PUBLIC_POSTHOG_DISABLED: "1",
          POSTHOG_DISABLED: "1",
          VAPID_PUBLIC_KEY:
            "BE9HhsYS3tAHtbcr72fyO8CM6zES-J-ssPRTj-Uqm2DrqrNEEsSwub5Hh257sriMGj6gnOr5mkx-p0hQX7ZArJc",
          VAPID_PRIVATE_KEY: "UAn00UmC5Lwmcvt5bwHQQDQQTePcfa6dGERw1c3Bdmc",
          VAPID_SUBJECT: "mailto:test@test.com",
        },
      },
});
