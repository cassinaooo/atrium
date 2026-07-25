---
name: project-detail-screen-back-nav
description: Detail screens OUTSIDE the (tabs) group must render <AppHeader back/> — the header ‹ is the only back affordance in an installed iOS PWA (no browser chrome).
metadata: 
  node_type: memory
  type: project
  originSessionId: f4c83eef-5cba-43f3-ad32-e167387eab16
---

**Convention (PR #92):** the shared `AppHeader` only shows the back button when
passed `back` — `{back ? <BackButton/> : <span aria-hidden/>}`
(`src/components/AppHeader.tsx`). Tab pages render `<AppHeader/>` (no back; the
`(tabs)/layout.tsx` provides MainNav). **Every detail screen reached by pushing
a route MUST render `<AppHeader back/>`** — the comment in `(tabs)/layout.tsx`
states this intent.

**Why it matters / the bug it caused:** an installed **iOS PWA runs standalone
— no URL bar, no browser/OS back button** — so the in-app `‹` is the ONLY way
back. A detail page that rendered bare `<AppHeader/>` (snippet **edit**, and
also **new** + **settings**) trapped iOS PWA users with no escape (reported
pt-BR: "o botão de voltar pra pág principal não funciona mais" after tapping the
✏️). Desktop/Android-with-browser masked it via the browser back button, so it
went unnoticed. Pure server-component prop omission — not a history/popstate bug.

`BackButton` does `window.history.length > 1 ? router.back() : router.push(
fallbackHref="/snippets")`, so the fallback also covers a PWA cold-start
deep-linked straight onto a detail URL. Regression test:
`tests/integration/ui/edit-back-nav.spec.ts`.

**Checklist when adding a new detail/route screen:** pass `back` to its
AppHeader, or it will trap PWA users. Relates to [[project_pwa_state]],
[[project-snippets]].
