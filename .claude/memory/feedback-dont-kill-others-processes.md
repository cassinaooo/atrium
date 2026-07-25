---
name: feedback-dont-kill-others-processes
description: "Never kill processes/ports you didn't start — they may be parallel agents; pick a new port on conflict"
metadata: 
  node_type: memory
  type: feedback
  originSessionId: 6e1ab8f6-3c94-4476-abc9-8f39f13deeeb
---

Treat ANY lingering/existing process or occupied port as belonging to another
agent working in parallel on this VM. **Only kill processes I started myself in
this session.** On a port conflict, **always pick a new/unused port** instead of
freeing the occupied one.

**Why:** Multiple agents share this VM. Killing a stray `next dev` on :3000/:3001
(or by PID) can destroy another agent's running work. I did this early in the
gate-save-links task before being corrected.

**How to apply:** Run my own dev server on a private port (e.g. `npm run dev --
--port 3210`) and point Playwright at it with `BASE_URL=http://localhost:3210`
(setting BASE_URL makes Playwright skip its own webServer — see
`playwright.config.ts`). If my chosen port is taken, bump to another free one; do
NOT `kill $(lsof -i :PORT -t)` on ports I don't own. Track the PIDs I spawn so
cleanup only touches mine. Also recall `pkill -f` kills my own shell here — see
[[project-reading-view-overflow]].
