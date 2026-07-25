---
name: project-pwa-state
description: PWA installability implementation status and known issues after PR
metadata: 
  node_type: memory
  type: project
  originSessionId: 8ada2b0c-17e9-4b83-83fe-e2bc020f9f0d
---

PWA installability was implemented in PR #34 (branch `feature/pwa-installable`, merged to main).

**What was added:**
- `public/sw.js` — minimal SW with install/activate/fetch passthrough
- `src/app/api/icon/[size]/route.tsx` — generates blue-circle "R" icon via `next/og` at 192px or 512px
- `public/manifest.json` — updated icons to `/api/icon/192` and `/api/icon/512`, split `"any maskable"` into separate purpose entries
- `src/app/layout.tsx` — replaced SW unregistration script with SW registration
- `tests/integration/ui/pwa-installable.spec.ts` — 3 Playwright tests for manifest, icons, SW

**Why:** `public/icon-192.png` and `public/icon-512.png` never existed despite being referenced in the manifest; no SW existed and the layout actively unregistered any SW.

**Share-target crash — RESOLVED.** Symptom was: sharing to the installed PWA appeared to crash on launch. Root cause: `/api/share` is a **POST** share target (`manifest.json` `share_target.action`), and it redirected with the default **307** (method-preserving), which **re-POSTed** to GET-only pages (`/`, `/login`) → 405 → looked like a crash. Fix: every redirect in `src/app/api/share/route.ts` now uses **303 See Other** (`seeOther()` helper) so the browser/Android intent follows the `Location` with a **GET**. Covered by `tests/integration/api/share.test.ts` (incl. the unauth→`/login` 303 case + "303 for every outcome") and e2e `snippets.spec.ts` ("share-target POST replies 303 … so the PWA doesn't crash on launch"). The general rule "share-target redirects must be 303" also lives in [[project-snippets]].

**In-app browser note:** Links clicked in standalone mode open in Chrome Custom Tab (no programmatic access). Best path for offline extraction is Background Fetch via SW, not Custom Tab interception.

**Lighthouse:** v12 removed the PWA category; no numeric score available. Manual install confirmed working.
