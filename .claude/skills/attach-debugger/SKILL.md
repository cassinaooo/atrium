---
name: attach-debugger
description: This skill should be used when the user asks to "attach a debugger", "set a breakpoint in the running app", "predict the value of X before it executes", "verify runtime behavior end-to-end", or wants to confirm that specific code paths fire with specific values. Connects to the running Next.js V8 inspector via CDP, sets a breakpoint, evaluates an expression at the pause, and optionally verifies the value against a log file.
argument-hint: <SCRIPT_URL> <MARKER> <EXPRESSION>
allowed-tools: [Bash, Read]
---

# Attach Debugger

Attach to the Next.js dev server's V8 inspector, set a real breakpoint, evaluate an expression at the pause, and (optionally) verify against a log file. Useful for confirming that a value computed in some module actually reaches the side-effect (DB write, log line, etc.) you expected.

## Companion skill

Requires the dev server to be running with `--inspect`. Start it via:

```bash
INSPECT=1 .claude/skills/run-with-logs/scripts/run-with-logs.sh
```

or invoke `/run-with-logs` and tell it to enable the inspector.

## Steps

1. **Discover the source URL** (only the first time you target a new file). The inspector exposes user source as `webpack-internal:///(rsc)/./src/...` or `webpack-internal:///(ssr)/./src/...`:
   ```bash
   LIST_ONLY=1 node .claude/skills/attach-debugger/scripts/attach.mjs
   ```

2. **Pick a unique marker string from the source.** A log message, an unusual variable name, anything that appears on exactly one line. The breakpoint will be set on `marker_line + LINE_OFFSET` (default `+1` so a variable assigned on the marker line is already in scope).

3. **Run the attach script** with the four pieces of info:
   ```bash
   SCRIPT_URL='webpack-internal:///(rsc)/./src/app/api/items/route.ts' \
   MARKER='server.random.start' \
   EXPRESSION='serverRandomStart' \
   TRIGGER_URL='http://localhost:3000/app/api/items' \
   VERIFY_LOG=/tmp/server.log \
     node .claude/skills/attach-debugger/scripts/attach.mjs
   ```
   The script prints `[predict] EXPRESSION = <value>` when the breakpoint hits, then `[verify] ✅` if that value shows up in the log.

4. **Surface the prediction + verify result to the user.** That's the deliverable — you proved the code path fired with the value you said it would.

## All env vars

| var | purpose |
|---|---|
| `SCRIPT_URL` (required) | Inspector-visible URL of the source script (find with `LIST_ONLY=1`). |
| `MARKER` (required) | Unique string in that script. Breakpoint goes near this line. |
| `EXPRESSION` (required) | What to evaluate at the pause. Variable name or any JS expression. |
| `TRIGGER_URL` | URL to fetch after the breakpoint is set, to drive execution into the marked code. Omit if something else (a test, the user) will trigger it. |
| `PRIME_URL` | URL to fetch at startup to force webpack to compile the target file. Defaults to `TRIGGER_URL`. |
| `VERIFY_LOG` | If set, search this file for the predicted value after capture. Exit non-zero if missing. |
| `LIST_ONLY=1` | Dump candidate source script URLs and exit. |
| `LINE_OFFSET` | Lines past the marker to break on (default `1`). |
| `INSPECTOR_PORTS` | Comma-separated ports to probe (default `"9230,9229"` — `npm run dev` spawns a child on the next free port). |

## Limitations

- Server-side only. Client-side debugging works via Playwright's `page.context().newCDPSession(page)` and the same Debugger.* CDP commands — the protocol is identical, only the transport differs. Not yet wrapped as a skill because we haven't needed it twice.
- Targets the running dev process, not the test runner. To verify behavior triggered by a Playwright test, run the test in one terminal while this script holds the breakpoint in another (or use `TRIGGER_URL=` to drive without Playwright).
- Won't help if Next.js bundles your source via `eval-source-map` and you can't find a stable URL. `LIST_ONLY=1` is the escape hatch.

## See also

- `/run-with-logs` — start the dev server with `--inspect` (required for this skill) and stdout captured to `/tmp/server.log` (the default `VERIFY_LOG`).
- `/interpret-screenshot-with-gemini` — when the debug check is "does the UI show what I expect", a screenshot + Gemini is often cheaper than wiring a CDP breakpoint.
