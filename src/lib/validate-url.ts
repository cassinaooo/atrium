import { promises as dns } from "node:dns";
import net from "node:net";

// Validates that a URL is a public HTTP(S) address, blocking SSRF vectors.
// This is a *lexical* check only — it does not resolve DNS. Use
// `validatePublicUrlWithDns` (or pass `dispatcher: ssrfSafeAgent()` from
// `extract.ts`) on any code path that actually issues a server-side fetch.
export function validatePublicUrl(raw: string): void {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error("Invalid URL");
  }

  if (!["http:", "https:"].includes(parsed.protocol)) {
    throw new Error("Only HTTP and HTTPS URLs are allowed");
  }

  const host = parsed.hostname.toLowerCase().replace(/\.$/, "");

  // Reject numeric IPv4 literals that fall in private/loopback/link-local ranges
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    if (isPrivateIp(host)) {
      throw new Error("Private or reserved IP addresses are not allowed");
    }
  }

  const blocked = [
    /^localhost$/,
    /\.local$/,
    /\.internal$/,
    /^metadata\.google\.internal$/,
  ];

  if (blocked.some((re) => re.test(host))) {
    throw new Error("Private hostnames are not allowed");
  }

  // Reject bracketed IPv6 (too broad to safelist reliably at this layer)
  if (host.startsWith("[")) {
    throw new Error("IPv6 addresses are not allowed");
  }
}

// True if the given IP literal falls in a loopback, link-local, RFC1918,
// CGNAT, unique-local, multicast, or otherwise non-routable range.
// Strings that aren't valid IP literals are treated as private (fail-closed).
export function isPrivateIp(ip: string): boolean {
  if (!net.isIP(ip)) return true;

  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 192 && b === 168) ||
      a >= 224
    );
  }

  // IPv6
  const lower = ip.toLowerCase();
  if (lower === "::" || lower === "::1") return true;
  // Link-local fe80::/10 spans the first-hextet range fe80–febf, i.e. fe8x,
  // fe9x, feax, febx. `startsWith("fe8")` alone missed fe9x/feax/febx.
  if (/^fe[89ab]/.test(lower)) return true; // link-local fe80::/10
  if (/^f[cd]/.test(lower)) return true; // unique local fc00::/7
  if (lower.startsWith("ff")) return true; // multicast
  const v4mapped = lower.match(/^::ffff:([0-9.]+)$/);
  if (v4mapped && net.isIPv4(v4mapped[1])) return isPrivateIp(v4mapped[1]);
  return false;
}

// Lexical + DNS-resolving variant: parses the URL, runs `validatePublicUrl`,
// then resolves the hostname and rejects if *any* resolved address is
// private/reserved. Returns the resolved IP so callers can pin DNS for the
// actual fetch (preventing DNS-rebinding TOCTOU between this check and the
// network request).
export async function validatePublicUrlWithDns(
  raw: string,
): Promise<{ url: URL; address: string; family: 4 | 6 }> {
  validatePublicUrl(raw);
  const url = new URL(raw);

  // If the hostname is already an IP literal, no DNS lookup needed.
  if (net.isIP(url.hostname)) {
    if (isPrivateIp(url.hostname)) {
      throw new Error("URL resolves to a private or reserved IP address");
    }
    return {
      url,
      address: url.hostname,
      family: net.isIPv4(url.hostname) ? 4 : 6,
    };
  }

  // `all: true` so we reject hostnames with any private-range A/AAAA record.
  const records = await dns.lookup(url.hostname, { all: true });
  if (records.length === 0) {
    throw new Error("URL hostname could not be resolved");
  }
  for (const r of records) {
    if (isPrivateIp(r.address)) {
      throw new Error("URL resolves to a private or reserved IP address");
    }
  }

  const chosen = records[0];
  return { url, address: chosen.address, family: chosen.family as 4 | 6 };
}
