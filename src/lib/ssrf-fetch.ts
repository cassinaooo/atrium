import { Agent, fetch as undiciFetch } from "undici";
import { validatePublicUrlWithDns } from "./validate-url";
import { logger } from "./logger";

const MAX_REDIRECTS = 5;
export const FETCH_TIMEOUT_MS = 15_000;
const USER_AGENT =
  "Mozilla/5.0 (compatible; ReadBot/1.0; +https://github.com/cassinaooo/reader-app)";

async function safeSingleFetch(url: URL, signal: AbortSignal) {
  const { address, family } = await validatePublicUrlWithDns(url.toString());
  const agent = new Agent({
    connect: {
      lookup: (_hostname, options, cb) => {
        if ((options as { all?: boolean }).all) {
          (cb as unknown as (e: null, addrs: { address: string; family: number }[]) => void)(
            null, [{ address, family }]
          );
        } else {
          cb(null, address, family);
        }
      },
    },
  });
  try {
    return await undiciFetch(url.toString(), {
      headers: { "User-Agent": USER_AGENT },
      signal,
      redirect: "manual",
      dispatcher: agent,
    });
  } finally {
    agent.close().catch(() => {});
  }
}

// SSRF-safe fetch with manual redirect handling: every hop's URL is
// re-validated (lexically + via DNS), so an attacker-controlled origin cannot
// redirect us to a private/internal address.
export async function ssrfSafeFetch(initialUrl: string, timeoutMs = FETCH_TIMEOUT_MS): Promise<Response> {
  const signal = AbortSignal.timeout(timeoutMs);
  let current = new URL(initialUrl);

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const res = await safeSingleFetch(current, signal);

    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      if (!loc) {
        throw new Error(`Redirect ${res.status} missing Location header`);
      }
      const next = new URL(loc, current);
      logger.info("extract.redirect", {
        from: current.hostname,
        to: next.hostname,
        status: res.status,
      });
      current = next;
      continue;
    }

    return res as unknown as Response;
  }

  throw new Error("Too many redirects");
}
