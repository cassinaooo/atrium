---
name: tsc-before-push
description: Run npx tsc --noEmit before pushing — Vitest and the dev server do not type-check
metadata: 
  node_type: memory
  type: feedback
  originSessionId: 768634ad-59ef-4c23-90ec-c6e2ad4d22f8
---

Run `npx tsc --noEmit 2>&1 | grep -v "tests/"` before every `git push` on this project.

**Why:** Vitest transpiles with esbuild (no type checking). The Next.js dev server is similarly permissive. Only `next build` (which Vercel runs) does a full `tsc` pass over `src/`. This means type errors introduced by interface changes can ship undetected locally and only blow up on Vercel.

**Incident:** Removed `file_path` from the `Item` interface but missed three `file_path: null` literals in `src/app/api/items/link/route.ts` and `src/app/api/share/route.ts`. All local tests passed; Vercel build failed with a TypeScript error.

**How to apply:** After any change to a shared interface or type in `src/lib/` (especially removals or renames), grep for the old field name across `src/` AND run `npx tsc --noEmit` filtered to src errors before pushing. The `grep -v "tests/"` filter drops the pre-existing test-file TS errors that don't affect the build.

**Also run `npm run test:api` before pushing, not just `test:unit` + tsc.** The `checks` CI job runs lint → typecheck → test:unit → **test:api**; a change to a route's RESPONSE (status, headers, body shape) can pass tsc + unit but break an API integration test that asserts it. **Incident (2026-06-19):** changed the align route's `Cache-Control` from `immutable` → `no-store`; tsc + unit + lint were clean locally, but `tests/integration/api/snippet-align.test.ts` asserted `toContain("immutable")` → CI red. The full local pre-push gate is `npm run lint && npm run typecheck && npm run test:unit && npm run test:api` (the AGENTS.md "fast checks"). When you touch a route handler, grep `tests/integration/api/` for assertions on what you changed.

**next build catches what tsc can't (2026-07-25, PR #265):** Next's build-time
typed-route validator (RouteHandlerConfig) checks route handler signatures
against GENERATED param types — `tsc --noEmit` never sees them. A catch-all
(`[...path]` → `params: { path: string[] }`) fails the build if the handler
types params as Record<string,string> (withLogging's old pin; now generic).
CI's checks job AND local tsc were green; only the Vercel build failed. For
new/changed ROUTE FILES (esp. dynamic/catch-all segments), run `npm run build`
locally before pushing, not just tsc.
