import { defineConfig, devices } from "@playwright/test";
import os from "node:os";

// Per-worker DB isolation (tests/.../_fixtures.ts) lets the suite run in parallel.
// Each UI test is CPU-bound at ~1.6 cores (server SSR + Chromium hydration —
// profiled with /perf-profile), so locally we size workers to ~fully use the
// machine WITHOUT oversubscribing (which regresses a CPU-bound suite). On a 2-core
// box that's 1; an 8-core dev machine gets ~5. CI pins 4 (the runner's cores).
// seed.sql seeds users w0..w15 to cover it. Override anytime with `--workers=N`.
const localWorkers = Math.max(1, Math.floor(os.cpus().length / 1.6));

export default defineConfig({
  testDir: "./tests/integration/ui",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 4 : localWorkers,
  reporter: process.env.CI ? "dot" : "html",
  use: {
    baseURL: process.env.BASE_URL ?? "http://localhost:3000",
    trace: "on-first-retry",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  // Start the app automatically when BASE_URL is not set (local dev).
  // In Docker, BASE_URL points to the app service so this is skipped.
  //
  // CI runs a PRODUCTION build (`npm run start`, built in a prior CI step), NOT
  // `next dev`: dev compiles each route on first hit (multi-second), which throttles
  // parallel workers and causes cold-compile timeouts. A prod build has no on-demand
  // compile, so the suite scales across workers (≈3× faster end-to-end). Local keeps
  // `next dev` for fast single-test iteration (no build needed).
  //
  // DISABLE_AUTH=true is forwarded so authenticated-flow tests work out of
  // the box. login.spec.ts auto-skips in this mode — to exercise the real
  // auth redirect, run against a server started without DISABLE_AUTH and
  // pass BASE_URL.
  webServer: process.env.BASE_URL
    ? undefined
    : {
        command: process.env.CI ? "npm run start" : "npm run dev",
        url: "http://localhost:3000",
        reuseExistingServer: !process.env.CI,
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
        env: { DISABLE_AUTH: "true", NEXT_PUBLIC_SENTRY_DISABLED: "1" },
      },
});
