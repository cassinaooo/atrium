import { describe, it, expect, vi, afterEach } from "vitest";
import {
  validatePublicUrl,
  validatePublicUrlWithDns,
  isPrivateIp,
} from "@/lib/validate-url";

vi.mock("node:dns", async () => {
  const actual = await vi.importActual<typeof import("node:dns")>("node:dns");
  return {
    ...actual,
    promises: {
      ...actual.promises,
      lookup: vi.fn(),
    },
  };
});

import { promises as dns } from "node:dns";
const mockedLookup = dns.lookup as unknown as ReturnType<typeof vi.fn>;

afterEach(() => {
  mockedLookup.mockReset();
});

describe("isPrivateIp()", () => {
  it("flags IPv4 loopback, RFC1918, link-local, CGNAT, multicast", () => {
    for (const ip of [
      "127.0.0.1",
      "10.0.0.5",
      "192.168.1.1",
      "172.16.0.1",
      "172.31.255.255",
      "169.254.169.254",
      "100.64.0.1",
      "0.0.0.0",
      "224.0.0.1",
      "240.0.0.1",
    ]) {
      expect(isPrivateIp(ip), `${ip} should be private`).toBe(true);
    }
  });

  it("allows routable IPv4", () => {
    for (const ip of ["8.8.8.8", "1.1.1.1", "172.32.0.1", "172.15.255.255"]) {
      expect(isPrivateIp(ip), `${ip} should be public`).toBe(false);
    }
  });

  it("flags IPv6 loopback, link-local, unique-local, multicast", () => {
    for (const ip of ["::1", "::", "fe80::1", "fc00::1", "fd12::1", "ff02::1"]) {
      expect(isPrivateIp(ip), `${ip} should be private`).toBe(true);
    }
  });

  it("flags the WHOLE IPv6 link-local block fe80::/10 (regression: fe9x/feax/febx)", () => {
    // Link-local is fe80::/10 → first hextet fe80–febf. The old guard only
    // matched startsWith("fe8"), so fe9x/feax/febx leaked through as public.
    for (const ip of ["fe80::1", "fe90::1", "fea0::1", "feb0::1", "febf::1"]) {
      expect(isPrivateIp(ip), `${ip} should be private (link-local)`).toBe(true);
    }
    // Just outside the block stays public (fec0::/10 is not link-local).
    expect(isPrivateIp("fec0::1")).toBe(false);
  });

  it("handles ::ffff:IPv4 mapped form", () => {
    expect(isPrivateIp("::ffff:127.0.0.1")).toBe(true);
    expect(isPrivateIp("::ffff:8.8.8.8")).toBe(false);
  });

  it("rejects non-IP strings (fail-closed)", () => {
    expect(isPrivateIp("not-an-ip")).toBe(true);
    expect(isPrivateIp("")).toBe(true);
  });
});

describe("validatePublicUrl() (lexical)", () => {
  it("accepts public HTTPS URLs", () => {
    expect(() => validatePublicUrl("https://example.com/x")).not.toThrow();
  });

  it("rejects non-http(s) schemes", () => {
    expect(() => validatePublicUrl("file:///etc/passwd")).toThrow(/HTTP/);
    expect(() => validatePublicUrl("gopher://example.com")).toThrow(/HTTP/);
  });

  it("rejects literal private IPv4", () => {
    expect(() => validatePublicUrl("http://192.168.1.1/")).toThrow(/private/i);
    expect(() => validatePublicUrl("http://127.0.0.1/")).toThrow(/private/i);
    expect(() => validatePublicUrl("http://169.254.169.254/")).toThrow(/private/i);
  });

  it("rejects localhost-like names", () => {
    expect(() => validatePublicUrl("http://localhost/")).toThrow(/private/i);
    expect(() => validatePublicUrl("http://foo.internal/")).toThrow(/private/i);
    expect(() => validatePublicUrl("http://metadata.google.internal/")).toThrow(/private/i);
  });
});

describe("validatePublicUrlWithDns()", () => {
  it("rejects when DNS resolves to a private IP (nip.io-style bypass)", async () => {
    mockedLookup.mockResolvedValueOnce([{ address: "127.0.0.1", family: 4 }]);
    await expect(
      validatePublicUrlWithDns("http://127.0.0.1.nip.io/"),
    ).rejects.toThrow(/private or reserved IP/i);
  });

  it("rejects when DNS resolves to GCP metadata link-local IP", async () => {
    mockedLookup.mockResolvedValueOnce([{ address: "169.254.169.254", family: 4 }]);
    await expect(
      validatePublicUrlWithDns("http://attacker-dns.example/"),
    ).rejects.toThrow(/private or reserved IP/i);
  });

  it("rejects if *any* resolved address is private (multi-record case)", async () => {
    mockedLookup.mockResolvedValueOnce([
      { address: "8.8.8.8", family: 4 },
      { address: "10.0.0.5", family: 4 },
    ]);
    await expect(
      validatePublicUrlWithDns("http://mixed.example/"),
    ).rejects.toThrow(/private or reserved IP/i);
  });

  it("accepts public DNS resolution and returns the chosen IP", async () => {
    mockedLookup.mockResolvedValueOnce([{ address: "93.184.216.34", family: 4 }]);
    const r = await validatePublicUrlWithDns("https://example.com/");
    expect(r.address).toBe("93.184.216.34");
    expect(r.family).toBe(4);
    expect(r.url.hostname).toBe("example.com");
  });

  it("skips DNS lookup when host is already a public IP literal", async () => {
    const r = await validatePublicUrlWithDns("http://8.8.8.8/");
    expect(mockedLookup).not.toHaveBeenCalled();
    expect(r.address).toBe("8.8.8.8");
  });

  it("rejects an IP literal that is private without consulting DNS", async () => {
    await expect(validatePublicUrlWithDns("http://10.0.0.1/")).rejects.toThrow();
    expect(mockedLookup).not.toHaveBeenCalled();
  });
});
