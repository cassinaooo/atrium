#!/usr/bin/env node
// Launch a command with PORT set to this working tree's deterministic app port
// (see worker-ports.mjs), unless PORT is already set. Used by the `dev` and
// `start` npm scripts so `npm run dev` / `npm run start` never collide with
// another agent's clone on :3000.
//
//   node scripts/run-with-port.mjs next dev --webpack
import { spawn } from "node:child_process";
import { appPort } from "./worker-ports.mjs";

const port = String(appPort());
const [cmd, ...args] = process.argv.slice(2);
if (!cmd) {
  console.error("usage: run-with-port.mjs <command> [args…]");
  process.exit(2);
}

console.error(`[run-with-port] ${cmd} ${args.join(" ")} → :${port}`);
const child = spawn(cmd, args, {
  stdio: "inherit",
  env: { ...process.env, PORT: process.env.PORT ?? port },
});
child.on("exit", (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  else process.exit(code ?? 0);
});
