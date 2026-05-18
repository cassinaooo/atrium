import { logger } from "./logger";

type RouteContext = { params: Promise<Record<string, string>> };
type Handler = (req: Request, ctx: RouteContext) => Promise<Response>;

export function withLogging(handler: Handler): Handler {
  return async (req, ctx) => {
    const path = new URL(req.url).pathname;
    const method = req.method;
    const start = Date.now();
    logger.info("api.request", { method, path });
    try {
      const res = await handler(req, ctx);
      logger.info("api.response", { method, path, status: res.status, ms: Date.now() - start });
      return res;
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      logger.error("api.response", { method, path, status: 500, ms: Date.now() - start, error });
      throw err;
    }
  };
}
