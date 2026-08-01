// The signed-out /i/<short> warm-landing redirect target. A signed-out opener
// of a share deep link is sent to the landing carrying just the short id
// (?i=<short>) + attribution; the landing resolves the title itself. Pins the
// URL shape and the null fallbacks.
import { describe, it, expect } from "vitest";
import { buildWarmShareRedirect } from "@/lib/share-warm-redirect";

describe("buildWarmShareRedirect", () => {
  it("returns a landing URL carrying the short id + forwarded attribution", () => {
    const url = buildWarmShareRedirect({
      shortId: "kx7Qm2p",
      origin: "https://atriumreader.com",
      search: new URLSearchParams("utm_source=share&utm_medium=copy_link&ref=zz&other=x"),
    });
    expect(url).not.toBeNull();
    const u = new URL(url!);
    expect(u.origin).toBe("https://atriumreader.com");
    expect(u.pathname).toBe("/");
    expect(u.searchParams.get("i")).toBe("kx7Qm2p");
    expect(u.searchParams.get("utm_source")).toBe("share");
    expect(u.searchParams.get("ref")).toBe("zz");
    // No title in the URL, and non-attribution params are not forwarded.
    expect(u.searchParams.get("t")).toBeNull();
    expect(u.searchParams.get("other")).toBeNull();
  });

  it("trims a trailing slash on the origin", () => {
    const url = buildWarmShareRedirect({
      shortId: "kx7Qm2p",
      origin: "https://atriumreader.com/",
      search: new URLSearchParams(),
    });
    expect(url).toBe("https://atriumreader.com/?i=kx7Qm2p");
  });

  it("returns null without an origin or short id", () => {
    expect(
      buildWarmShareRedirect({ shortId: "kx7Qm2p", origin: "", search: new URLSearchParams() })
    ).toBeNull();
    expect(
      buildWarmShareRedirect({
        shortId: "",
        origin: "https://atriumreader.com",
        search: new URLSearchParams(),
      })
    ).toBeNull();
  });
});
