// Single source of truth for per-working-tree port isolation.
//
// This VM runs several agents at once, each in its OWN clone (working tree).
// Binding fixed ports (the classic :3000) makes them collide — one agent's
// server steals another's port, or a cleanup `kill` reaps the wrong process.
// So every port a tool in this tree binds is drawn DETERMINISTICALLY from a
// hash of the absolute repo root: the same clone always gets the same ports
// (tooling is stable, servers are reusable), two different clones almost never
// collide. This mirrors what `.claude/skills/start-supabase` already does for
// the Supabase stack (offset + Docker project-id from the work dir) — the app
// server, perf harness, and screenshot skills now share the same discipline.
//
// Escape hatch: set PORT to pin the app port (CI determinism, debugging).
//
// Usage:
//   import { appPort, repoRoot } from "./worker-ports.mjs"   // JS/TS callers
//   node scripts/worker-ports.mjs            → prints the app port
//   node scripts/worker-ports.mjs env        → prints `export PORT=… APP_PORT=…`
import { createHash } from "node:crypto";
import { execSync } from "node:child_process";

let _root;
/** Absolute repo root — stable regardless of cwd, so every tool in this
 *  working tree agrees on the same ports. Falls back to cwd outside git. */
export function repoRoot() {
  if (_root) return _root;
  try {
    _root = execSync("git rev-parse --show-toplevel", {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    _root = process.cwd();
  }
  return _root;
}

/** First `bytes` bytes of md5(str) as a Number (safe: 6 bytes < 2^53). */
function hashInt(str, bytes = 6) {
  const hex = createHash("md5").update(str).digest("hex").slice(0, bytes * 2);
  return Number(BigInt("0x" + hex));
}

/** Deterministic app-server port for THIS working tree, in a high range clear
 *  of the Supabase block (54320+) and common dev defaults. `PORT` pins it. */
export function appPort(root = repoRoot()) {
  if (process.env.PORT) return Number(process.env.PORT);
  return 20000 + (hashInt(root) % 30000); // 20000..49999
}

// CLI: bash tools read the port with `node scripts/worker-ports.mjs`.
if (import.meta.url === `file://${process.argv[1]}`) {
  const what = process.argv[2];
  if (what === "env") {
    const p = appPort();
    process.stdout.write(`export PORT=${p}\nexport APP_PORT=${p}\n`);
  } else {
    process.stdout.write(`${appPort()}\n`);
  }
}
