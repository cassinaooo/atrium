type Level = "info" | "warn" | "error";
type Ctx = Record<string, unknown>;

function emit(level: Level, msg: string, ctx?: Ctx): void {
  const fn = level === "error" ? console.error : level === "warn" ? console.warn : console.log;
  fn(JSON.stringify({ level, ts: new Date().toISOString(), msg, ...ctx }));
}

export const logger = {
  info: (msg: string, ctx?: Ctx) => emit("info", msg, ctx),
  warn: (msg: string, ctx?: Ctx) => emit("warn", msg, ctx),
  error: (msg: string, ctx?: Ctx) => emit("error", msg, ctx),
};
