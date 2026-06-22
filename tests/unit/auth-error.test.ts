import { describe, it, expect } from "vitest";
import { authErrorMessage } from "@/lib/auth-error";

describe("authErrorMessage (map a NextAuth error code → a friendly login banner)", () => {
  it("returns null when there is no error (no banner shown)", () => {
    expect(authErrorMessage(null)).toBeNull();
    expect(authErrorMessage(undefined)).toBeNull();
    expect(authErrorMessage("")).toBeNull();
  });

  it("maps the common callback/state failure (Configuration) to a retry message", () => {
    // InvalidCheck / CallbackRouteError (cleared PKCE/state cookie) surfaces as
    // ?error=Configuration. This is the case that used to 500.
    const msg = authErrorMessage("Configuration");
    expect(msg).toBeTruthy();
    expect(msg!.toLowerCase()).toContain("try again");
  });

  it("maps AccessDenied to its own guidance", () => {
    const msg = authErrorMessage("AccessDenied");
    expect(msg).toBeTruthy();
    expect(msg!.toLowerCase()).toContain("access");
  });

  it("maps Verification to an expired-link message", () => {
    expect(authErrorMessage("Verification")).toBeTruthy();
  });

  it("falls back to a generic retry message for any unknown code", () => {
    const msg = authErrorMessage("SomethingNew");
    expect(msg).toBeTruthy();
    expect(msg!.toLowerCase()).toContain("try again");
  });
});
