import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  LEGAL_CONTACT_EMAIL,
  LEGAL_DOMAIN,
  LEGAL_ENTITY,
  LEGAL_JURISDICTION,
  LEGAL_DATA_LAW,
  LEGAL_EFFECTIVE_DATE,
  SUBPROCESSORS,
} from "@/lib/legal";

// The legal documents (Privacy Policy + Terms of Service) must be accurate to the
// owner's decisions and to the real system. These guards fail the build if the
// facts drift or the required surfacing is removed.

describe("legal document facts (owner decisions, 2026-07-14)", () => {
  it("names the operator by product only (Atrium / atriumreader.com)", () => {
    expect(LEGAL_ENTITY).toBe("Atrium");
    expect(LEGAL_DOMAIN).toBe("atriumreader.com");
  });

  it("lists a data-request contact on the brand domain", () => {
    expect(LEGAL_CONTACT_EMAIL).toBe("privacy@atriumreader.com");
  });

  it("is governed by Brazilian law with LGPD framing", () => {
    expect(LEGAL_JURISDICTION).toBe("Brazil");
    expect(LEGAL_DATA_LAW).toBe("LGPD");
  });

  it("has an effective date", () => {
    expect(LEGAL_EFFECTIVE_DATE).toMatch(/\d{4}/);
  });

  it("enumerates every real subprocessor user data flows to", () => {
    const names = SUBPROCESSORS.map((s) => s.name);
    // Grounded in the data inventory: OAuth+TTS (Google), DB/storage (Supabase),
    // hosting (Vercel), error diagnostics (Sentry), product analytics (PostHog).
    for (const vendor of ["Google", "Supabase", "Vercel", "Sentry", "PostHog"]) {
      expect(names.join(" ")).toContain(vendor);
    }
  });

  it("states, per provider, whether it can identify the user", () => {
    // Owner-required: be explicit about what data is anonymous from the provider's
    // point of view. Every subprocessor must answer the question.
    for (const s of SUBPROCESSORS) {
      expect(s.identifies.trim().length).toBeGreaterThan(0);
    }
    // PostHog (analytics) is the ONE that receives data anonymous from its POV;
    // it must be marked non-identifying, and it must be the only such row.
    const nonIdentifying = SUBPROCESSORS.filter((s) => /^no\b/i.test(s.identifies.trim()));
    expect(nonIdentifying.map((s) => s.name)).toEqual(["PostHog"]);
    expect(SUBPROCESSORS.find((s) => s.name.includes("PostHog"))!.identifies).toMatch(
      /anonymous/i,
    );
  });
});

describe("legal documents are reachable at stable canonical URLs", () => {
  const NEXT_CONFIG = readFileSync(
    resolve(__dirname, "../../next.config.ts"),
    "utf8",
  );

  // The docs live in the app under /app/privacy and /app/terms. next.config
  // redirects the bare apex paths into the app so atriumreader.com/privacy and
  // /terms resolve — the clean URLs handed to Google's OAuth consent screen and
  // linked from the landing homepage. Mirrors the legacy /login -> /app/login map.
  it("redirects apex /privacy and /terms into the app", () => {
    expect(NEXT_CONFIG).toMatch(/["'`]\/privacy["'`]/);
    expect(NEXT_CONFIG).toMatch(/["'`]\/terms["'`]/);
  });
});

describe("login surfaces the legal documents (Google OAuth requirement)", () => {
  const LOGIN = readFileSync(
    resolve(__dirname, "../../src/app/login/page.tsx"),
    "utf8",
  );

  it("links the Privacy Policy from the sign-in screen", () => {
    expect(LOGIN).toContain("/privacy");
    expect(LOGIN).toMatch(/Privacy Policy/i);
  });

  it("links the Terms of Service from the sign-in screen", () => {
    expect(LOGIN).toContain("/terms");
    expect(LOGIN).toMatch(/Terms of Service/i);
  });
});
