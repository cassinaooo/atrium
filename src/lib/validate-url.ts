// Validates that a URL is a public HTTP(S) address, blocking SSRF vectors.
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
    const [, a, b, c, d] = ipv4.map(Number);
    if (
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      a === 0 ||
      a >= 240
    ) {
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
