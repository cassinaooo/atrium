// Generic V8 CDP attach: find a source script, search for a marker, set a
// breakpoint, trigger the code path, evaluate an expression at the pause,
// resume, and (optionally) verify the value appeared in a log file.
//
// Required env:
//   SCRIPT_URL   exact `webpack-internal:///...` or `file://...` URL of the
//                source script to break in (use `LIST_ONLY=1` to discover it)
//   MARKER       unique string that appears on (or just before) the line you
//                want to pause on, e.g. "server.random.start"
//   EXPRESSION   expression to evaluate at the breakpoint, e.g.
//                "serverRandomStart" or "JSON.stringify({a, b})"
// Optional env:
//   INSPECTOR_PORTS   comma-separated ports to probe (default "9230,9229")
//   LINE_OFFSET       lines past MARKER to break on (default 1 — i.e. the
//                     line AFTER the marker line, so any var assigned on the
//                     marker line is already in scope)
//   TRIGGER_URL       URL to fetch in order to execute the code path. If
//                     omitted, the script just waits indefinitely for the
//                     breakpoint to be hit by something else.
//   PRIME_URL         URL to fetch once at startup to force webpack to
//                     compile/load the target script (defaults to TRIGGER_URL)
//   VERIFY_LOG        path to a log file; the script greps for EXPRESSION's
//                     value after capture and exits non-zero if not found
//   LIST_ONLY         "1" → list candidate source scripts and exit
//
// Wraps the pattern proven in scripts/debug-demo.mjs of the original demo.

import wsPkg from 'next/dist/compiled/ws/index.js';
const { WebSocket } = wsPkg;
import { readFileSync } from 'node:fs';

const SCRIPT_URL = process.env.SCRIPT_URL;
const MARKER = process.env.MARKER;
const EXPRESSION = process.env.EXPRESSION;
const PORTS = (process.env.INSPECTOR_PORTS ?? '9230,9229').split(',').map(Number);
const LINE_OFFSET = Number(process.env.LINE_OFFSET ?? 1);
const TRIGGER_URL = process.env.TRIGGER_URL;
const PRIME_URL = process.env.PRIME_URL ?? TRIGGER_URL;
const VERIFY_LOG = process.env.VERIFY_LOG;
const LIST_ONLY = process.env.LIST_ONLY === '1';

if (!LIST_ONLY && (!SCRIPT_URL || !MARKER || !EXPRESSION)) {
  console.error('Required env: SCRIPT_URL, MARKER, EXPRESSION (or LIST_ONLY=1)');
  process.exit(2);
}

async function findInspector() {
  for (const port of PORTS) {
    const res = await fetch(`http://127.0.0.1:${port}/json/list`).catch(() => null);
    if (!res?.ok) continue;
    const list = await res.json();
    // Prefer the worker that is actually serving the Next.js app
    const worker = list.find((t) => t.url?.includes('next/dist/server')) ?? list[0];
    if (worker) return worker.webSocketDebuggerUrl;
  }
  throw new Error(`No V8 inspector found on ports ${PORTS.join(', ')}`);
}

class CDP {
  constructor(url) {
    this.ws = new WebSocket(url);
    this.id = 0;
    this.pending = new Map();
    this.handlers = new Map();
    this.ready = new Promise((resolve) => this.ws.once('open', resolve));
    this.ws.on('message', (raw) => {
      const m = JSON.parse(raw.toString());
      if (m.id !== undefined) {
        const p = this.pending.get(m.id);
        this.pending.delete(m.id);
        m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result);
      } else if (m.method) {
        for (const h of this.handlers.get(m.method) ?? []) h(m.params);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  on(method, handler) {
    if (!this.handlers.has(method)) this.handlers.set(method, []);
    this.handlers.get(method).push(handler);
  }
  close() { this.ws.close(); }
}

const wsUrl = await findInspector();
console.log(`[cdp] ${wsUrl}`);
const cdp = new CDP(wsUrl);
await cdp.ready;

// Register the handler BEFORE Debugger.enable — enable replays scriptParsed
// for every already-loaded script and we'd miss them otherwise.
const scripts = new Map();
cdp.on('Debugger.scriptParsed', (s) => scripts.set(s.scriptId, s));

await cdp.send('Debugger.enable');
await cdp.send('Runtime.enable');

if (PRIME_URL) {
  console.log(`[prime] ${PRIME_URL}`);
  fetch(PRIME_URL).catch(() => {});
}

// Wait until SCRIPT_URL is loaded (cold compile can take seconds)
const deadline = Date.now() + 30_000;
while (Date.now() < deadline && !LIST_ONLY) {
  if ([...scripts.values()].some((s) => s.url === SCRIPT_URL)) break;
  await new Promise((r) => setTimeout(r, 250));
}

if (LIST_ONLY) {
  await new Promise((r) => setTimeout(r, 2000));
  // Only show URLs that point at user source under src/ — node_modules and
  // Next internals are noise for this skill's purpose.
  const interesting = [...scripts.values()].filter(
    (s) => /webpack-internal:\/\/\/\(\w+\)\/\.\/src\//.test(s.url ?? '')
  );
  console.log(`${interesting.length} user source scripts:`);
  interesting.forEach((s) => console.log(`  ${s.url}`));
  cdp.close();
  process.exit(0);
}

// HMR can create multiple versions of the same script — pick the highest id
const candidates = [...scripts.values()].filter((s) => s.url === SCRIPT_URL);
if (!candidates.length) throw new Error(`Script not found: ${SCRIPT_URL}\n(run with LIST_ONLY=1 to discover URLs)`);
const script = candidates.sort((a, b) => Number(b.scriptId) - Number(a.scriptId))[0];
console.log(`[script] id=${script.scriptId} ${script.url}`);

const { result: matches } = await cdp.send('Debugger.searchInContent', {
  scriptId: script.scriptId,
  query: MARKER,
  caseSensitive: true,
  isRegex: false,
});
if (!matches?.length) throw new Error(`Marker "${MARKER}" not found in script`);
const bpLine = matches[0].lineNumber + LINE_OFFSET;
await cdp.send('Debugger.setBreakpoint', {
  location: { scriptId: script.scriptId, lineNumber: bpLine },
});
console.log(`[bp] line ${bpLine} (marker on ${matches[0].lineNumber}, +${LINE_OFFSET})`);

const paused = new Promise((resolve) => {
  cdp.on('Debugger.paused', async ({ callFrames }) => {
    const { result } = await cdp.send('Debugger.evaluateOnCallFrame', {
      callFrameId: callFrames[0].callFrameId,
      expression: EXPRESSION,
      returnByValue: true,
    });
    console.log(`[predict] ${EXPRESSION} = ${JSON.stringify(result.value)}`);
    await cdp.send('Debugger.resume');
    resolve(result.value);
  });
});

if (TRIGGER_URL) {
  console.log(`[trigger] ${TRIGGER_URL}`);
  fetch(TRIGGER_URL).catch(() => {});
}

const predicted = await paused;
cdp.close();

if (VERIFY_LOG) {
  await new Promise((r) => setTimeout(r, 250));
  const log = readFileSync(VERIFY_LOG, 'utf-8');
  const needle = String(predicted);
  const ok = log.includes(needle);
  console.log(`[verify] looking for "${needle}" in ${VERIFY_LOG}: ${ok ? '✅' : '❌'}`);
  process.exit(ok ? 0 : 1);
}
