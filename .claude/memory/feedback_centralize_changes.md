---
name: centralize-changes
description: "When changing behavior across many call sites, look for a single wrapper or central module to modify first instead of fanning the edit out."
metadata: 
  node_type: memory
  type: feedback
  originSessionId: 70b46724-f0c0-4b6d-845e-c0ea8cbaa0fc
---

When changing behavior that affects many call sites, look for a single wrapper, factory, or central export to modify before editing each caller.

**Why:** User interrupted a mid-flight edit that was about to touch ~10 files with `import { auth } from "@/auth"` → `import { getSession } from "@/lib/auth-guard"` and the corresponding call-site renames. They suggested centralizing instead. The right fix was modifying the single `auth` export in `src/auth.ts` to wrap it with the override logic — all call sites kept working unchanged. Confirmed strictly cleaner and faster.

**How to apply:** Before starting a 3+ file edit for the same behavioral change, ask: is there an exported function, factory, or wrapper I can change once? If yes, do that. Only fan out when the change is genuinely per-caller (different parameters, different behavior per file). Related to [[feedback_token_efficient_images]] — both reflect a preference for minimal-touch solutions.
