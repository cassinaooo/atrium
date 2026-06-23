#!/usr/bin/env node
// Publish a fast, UI-only static PREVIEW of the current branch to the
// `reader-app-496702-ui-previews` GCS bucket, then print an authed link you can open
// on a phone/browser. See .claude/skills/ui-preview/SKILL.md for the full rationale.
//
// WHY a snapshot (not a real deploy): this Next.js app is SSR/route-handler-heavy and
// CANNOT be statically exported (`output: 'export'` fails on the 25 API routes +
// force-dynamic auth guard). A GCS bucket serves static bytes only. So we produce a
// high-fidelity SNAPSHOT: build with a fully-qualified GCS assetPrefix, render each route against
// a local seeded stack (DISABLE_AUTH → test-user), capture the SSR HTML, mirror the
// build assets, and inline captured API GET responses behind a fetch-shim so the static
// pages still render real content. Live backend actions don't work (no server) — they
// fail to the network and surface in the ui_preview Sentry stream.
//
// Usage:
//   node scripts/ui-preview/publish.mjs [--id <slug>] [--routes a,b,c]
//        [--port 4477] [--skip-build] [--keep]
//
// Requires: a local Supabase stack (/start-supabase) with .env.local populated.

import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(__dirname, "..", "..");

// ── Constants ──────────────────────────────────────────────────────────────────────
const BUCKET = "reader-app-496702-ui-previews";
// NEXT_PUBLIC_SENTRY_DSN is a PUBLIC value (shipped in every prod/preview client
// bundle); we can't read Secret Manager from this VM, so it's pinned here. Snapshots
// init Sentry as environment=ui_preview (see resolveSentrySettings) so your interactions
// land in their own queryable stream: /sentry-logs --env ui_preview.
const SENTRY_DSN =
  "https://df683c780f18a814d1b59e22ed93cba4@o4511519600476160.ingest.us.sentry.io/4511519608602624";
const SENTRY_ENVIRONMENT = "ui_preview";
// A stable id for the seeded demo passage so the reading-view route is deterministic.
const DEMO_SNIPPET_ID = "11111111-1111-4111-8111-111111111111";

// Root-pathname API GETs to capture for the fetch-shim. The app fetches these
// CLIENT-SIDE at root-relative paths (assetPrefix rewrites only static assets, not
// fetch), so we record them and key them by the exact root path the browser requests.
const API_FIXTURES = [
  "/api/items",
  "/api/items?status=archived",
  "/api/snippets",
  "/api/snippets?status=archived",
  "/api/shares",
  "/api/profile",
];

const DEFAULT_ROUTES = [
  "/",
  "/snippets",
  "/shared",
  "/archive",
  "/settings",
  "/login",
  `/snippets/${DEMO_SNIPPET_ID}`,
];

// ── Args ───────────────────────────────────────────────────────────────────────────
function parseArgs(argv) {
  const a = { skipBuild: false, keep: false, port: 4477, routes: null, id: null };
  for (let i = 0; i < argv.length; i++) {
    const v = argv[i];
    if (v === "--skip-build") a.skipBuild = true;
    else if (v === "--keep") a.keep = true;
    else if (v === "--port") a.port = Number(argv[++i]);
    else if (v === "--id") a.id = argv[++i];
    else if (v === "--routes") a.routes = argv[++i].split(",").map((s) => s.trim()).filter(Boolean);
  }
  return a;
}

function log(msg) {
  process.stdout.write(`\n\x1b[36m▸ ${msg}\x1b[0m\n`);
}

function sanitize(s) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
}

function git(args) {
  return execFileSync("git", args, { cwd: REPO }).toString().trim();
}

// Minimal .env parser — load .env.local so the build/server see DATABASE_URL + keys.
function loadEnvFile(file) {
  const out = {};
  if (!fs.existsSync(file)) return out;
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    let val = m[2];
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    out[m[1]] = val;
  }
  return out;
}

async function waitForServer(url, timeoutMs = 60000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url, { redirect: "manual" });
      if (res.status > 0) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`Server did not become ready at ${url} within ${timeoutMs}ms`);
}

// ── Seed demo content so the snapshot lists/reading view aren't empty ────────────────
function seedDemoData() {
  const body = [
    "# The Reading Room",
    "",
    "There is a particular kind of quiet that belongs to a room full of books. It is not the absence of sound, but the presence of attention. Everyone here is somewhere else.",
    "",
    "A good passage asks little of you and gives a great deal. It waits. You can return to it tomorrow and it will be exactly where you left it, holding your place without complaint.",
    "",
    "When the voice begins to read, the words you see and the words you hear come from the same place. The sentence currently spoken lifts gently from the page; the rest dims and waits its turn.",
  ].join("\n");
  const md = body.replace(/'/g, "''");

  const sql = `
do $$
declare uid uuid;
begin
  select id into uid from users where google_id = 'test-user';
  if uid is null then raise exception 'test-user not seeded'; end if;

  -- Idempotent: clear prior preview demo rows for test-user, then re-seed.
  delete from items where user_id = uid;
  delete from snippets where user_id = uid and id <> '${DEMO_SNIPPET_ID}';

  insert into items (user_id, type, title, url, excerpt, position, collection_position, is_read, archival_status)
  values
    (uid, 'link', 'On Quiet Software', 'https://example.com/quiet-software', 'Why the calmest tools are the ones that get out of your way.', 3000, 3000, false, 'active'),
    (uid, 'link', 'The Long Read', 'https://example.com/the-long-read', 'A field guide to reading things that take longer than a tweet.', 2000, 2000, true, 'active'),
    (uid, 'link', 'Notes on Attention', 'https://example.com/attention', 'Small essays on where the mind goes when no one is looking.', 1000, 1000, false, 'active');

  insert into snippets (id, user_id, title, body_markdown, position, collection_position, archival_status)
  values ('${DEMO_SNIPPET_ID}', uid, 'The Reading Room', '${md}', 2500, 2500, 'active')
  on conflict (id) do update set title = excluded.title, body_markdown = excluded.body_markdown, archival_status = 'active';
end $$;`;

  execFileSync("supabase", ["db", "query", sql, "--local"], { cwd: REPO, stdio: "pipe" });
}

// ── Main ─────────────────────────────────────────────────────────────────────────────
async function main() {
  const args = parseArgs(process.argv.slice(2));
  const branch = git(["rev-parse", "--abbrev-ref", "HEAD"]);
  const shortSha = git(["rev-parse", "--short", "HEAD"]);
  const id = args.id ? sanitize(args.id) : `${sanitize(branch)}-${shortSha}`;
  const routes = args.routes || DEFAULT_ROUTES;
  const port = args.port;

  const prefix = `previews/${id}`;
  // Fully-qualified asset host — baked into the HTML asset tags AND the webpack runtime
  // publicPath, so every /_next/* URL is an absolute https URL that resolves no matter
  // how storage.cloud.google.com resolves the document base. (A root-absolute
  // /bucket/... path silently fails to APPLY css/js on that authenticated endpoint.)
  const assetPrefix = `https://storage.cloud.google.com/${BUCKET}/${prefix}`;
  const base = `http://127.0.0.1:${port}`;
  const outDir = path.join(REPO, ".ui-preview-out", id);

  log(`Preview id:   ${id}`);
  log(`assetPrefix:  ${assetPrefix}`);

  const envLocal = loadEnvFile(path.join(REPO, ".env.local"));
  const buildEnv = {
    ...process.env,
    ...envLocal,
    UI_PREVIEW_ASSET_PREFIX: assetPrefix,
    DISABLE_AUTH: "true",
    AUTH_SECRET: envLocal.AUTH_SECRET || process.env.AUTH_SECRET || "ui-preview-dummy-secret",
    NEXT_PUBLIC_SENTRY_DSN: SENTRY_DSN,
    NEXT_PUBLIC_SENTRY_ENVIRONMENT: SENTRY_ENVIRONMENT,
    NODE_ENV: "production",
  };
  // Sentry MUST be enabled in the snapshot — make sure no test/CI kill-switch leaks in.
  delete buildEnv.NEXT_PUBLIC_SENTRY_DISABLED;

  // 1. Build (assetPrefix baked in). ───────────────────────────────────────────────────
  if (!args.skipBuild) {
    log("Building (next build --webpack, assetPrefix baked, Sentry=ui_preview)…");
    execFileSync("npm", ["run", "build"], { cwd: REPO, env: buildEnv, stdio: "inherit" });
  } else {
    log("Skipping build (--skip-build).");
  }

  // 2. Seed demo data. ─────────────────────────────────────────────────────────────────
  log("Seeding demo content for test-user…");
  seedDemoData();

  // 3. Start the production server (routes at root; assetPrefix only rewrites assets). ──
  // Reap only the LISTENER on the port — `-sTCP:LISTEN` is critical: a plain `lsof -i :PORT`
  // also lists THIS process's own client connections to the server (from the capture
  // fetches), so killing those PIDs would SIGKILL the publisher itself mid-run (the upload
  // step would never run). Free a stale listener first (npm's SIGTERM doesn't always reach
  // the next-server worker → EADDRINUSE on the next run).
  const killListener = () => {
    try {
      execFileSync("bash", ["-c", `kill -9 $(lsof -t -i :${port} -sTCP:LISTEN) 2>/dev/null || true`]);
    } catch { /* lsof absent or nothing to kill */ }
  };
  killListener();
  await new Promise((r) => setTimeout(r, 500));

  log(`Starting next start on :${port}…`);
  const server = spawn("npm", ["run", "start", "--", "-p", String(port)], {
    cwd: REPO,
    env: buildEnv,
    stdio: ["ignore", "inherit", "inherit"],
  });
  let serverClosed = false;
  server.on("exit", () => (serverClosed = true));
  const stopServer = () => {
    if (!serverClosed) try { server.kill("SIGTERM"); } catch { /* ignore */ }
    // Reap the next-server worker (SIGTERM to npm misses it). LISTEN-only so we never
    // kill the publisher's own client sockets to the server (see killListener above).
    killListener();
  };
  process.on("exit", stopServer);

  try {
    await waitForServer(`${base}/login`);
    log("Server ready.");

    // 4. Capture API GET fixtures (root-keyed) for the fetch-shim. ─────────────────────
    log("Capturing API fixtures…");
    const fixtures = {};
    for (const apiPath of API_FIXTURES) {
      try {
        const res = await fetch(`${base}${apiPath}`, {
          headers: { cookie: "" },
        });
        const text = await res.text();
        fixtures[apiPath] = {
          status: res.status,
          contentType: res.headers.get("content-type") || "application/json",
          body: text,
        };
        process.stdout.write(`   ${apiPath} → ${res.status} (${text.length}b)\n`);
      } catch (e) {
        process.stdout.write(`   ${apiPath} → FAILED (${e.message})\n`);
      }
    }

    // 5. Capture each route's SSR HTML, inject fixtures + shim. ─────────────────────────
    // We fetch the PRE-HYDRATION SSR HTML (not a rendered DOM): it's the pristine markup
    // React will hydrate against on the user's browser, where the injected shim then
    // serves the captured API data so client-fetched lists populate. (No headless
    // browser needed — the API data is captured above, and rendering JS here would only
    // bake in the crawl-time empty state.)
    const shimSrc = fs.readFileSync(path.join(__dirname, "preview-fetch-shim.js"), "utf8");
    const injection =
      `<script>window.__UI_PREVIEW_FIXTURES__=${JSON.stringify(fixtures)};</script>` +
      `<script>${shimSrc}</script>`;

    log("Capturing route HTML…");
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.mkdirSync(outDir, { recursive: true });

    // Inline the app's CSS directly into each page (<link> → <style>). The stylesheet is
    // small (~37KB) and inlining removes the ONE subresource whose silent failure-to-apply
    // on storage.cloud.google.com produced an unstyled page — styles now ship inside the
    // HTML and apply unconditionally, independent of how the endpoint serves subresources.
    const inlineCss = (html) =>
      html.replace(
        /<link[^>]*rel="stylesheet"[^>]*href="([^"]*\/_next\/static\/css\/[^"]+\.css)"[^>]*>/g,
        (tag, href) => {
          const file = href.split("/_next/")[1]; // static/css/<hash>.css
          const cssPath = path.join(REPO, ".next", file);
          if (!fs.existsSync(cssPath)) return tag; // leave the <link> if we can't find it
          return `<style data-ui-preview-inlined>${fs.readFileSync(cssPath, "utf8")}</style>`;
        }
      );

    for (const route of routes) {
      const url = `${base}${route === "/" ? "/" : route}`;
      const res = await fetch(url, { headers: { "user-agent": "ui-preview-publisher" } });
      let html = await res.text();

      // Inject the fixtures + shim as the first thing in <head> (before the app bundle).
      if (html.includes("<head>")) html = html.replace("<head>", `<head>${injection}`);
      else html = injection + html;
      html = inlineCss(html);

      const dir = route === "/" ? outDir : path.join(outDir, route.replace(/^\//, ""));
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, "index.html"), html);
      const inlined = html.includes("data-ui-preview-inlined");
      process.stdout.write(`   ${route} → ${res.status} (${html.length}b)${inlined ? " css-inlined" : ""}\n`);
    }

    // 6. Mirror build assets + public/ into the output tree. ───────────────────────────
    log("Mirroring assets (_next/static + public)…");
    fs.cpSync(path.join(REPO, ".next", "static"), path.join(outDir, "_next", "static"), { recursive: true });
    if (fs.existsSync(path.join(REPO, "public"))) {
      for (const entry of fs.readdirSync(path.join(REPO, "public"))) {
        fs.cpSync(path.join(REPO, "public", entry), path.join(outDir, entry), { recursive: true });
      }
    }
  } finally {
    if (!args.keep) stopServer();
  }

  // 7. Upload to the bucket. ────────────────────────────────────────────────────────────
  log(`Uploading to gs://${BUCKET}/${prefix}/ …`);
  execFileSync("gcloud", ["storage", "rsync", "-r", outDir, `gs://${BUCKET}/${prefix}`], {
    cwd: REPO,
    stdio: "inherit",
  });

  // 8. Print authed links. ──────────────────────────────────────────────────────────────
  const linkBase = `https://storage.cloud.google.com/${BUCKET}/${prefix}`;
  log("Done. Authed preview links (open as willianscfa@gmail.com / lucenaleticia10@gmail.com):");
  process.stdout.write(`\n   HOME → ${linkBase}/index.html\n`);
  for (const route of routes) {
    if (route === "/") continue;
    const seg = route.replace(/^\//, "");
    process.stdout.write(`        → ${linkBase}/${seg}/index.html\n`);
  }
  process.stdout.write(
    `\n   Sentry: /sentry-logs --env ${SENTRY_ENVIRONMENT}   (your interactions land here)\n` +
      `   Auto-deletes after 1 day (bucket lifecycle).\n\n`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
