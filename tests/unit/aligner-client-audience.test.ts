import { describe, it, expect } from "vitest";
import { tokenAudience } from "@/lib/aligner-client";

// Cloud Run tag URLs reject an ID token whose audience is the tag URL; the audience
// must be the service ROOT URL (the request still goes to the tag URL). See the
// "access token could not be verified" incident on the pr<N> preview aligner.
describe("tokenAudience", () => {
  it("strips the <tag>--- prefix from a Cloud Run tag URL", () => {
    expect(tokenAudience("https://pr114---aligner-uoyi226gda-uc.a.run.app")).toBe(
      "https://aligner-uoyi226gda-uc.a.run.app"
    );
  });

  it("leaves a non-tagged (prod root) URL unchanged", () => {
    expect(tokenAudience("https://aligner-uoyi226gda-uc.a.run.app")).toBe(
      "https://aligner-uoyi226gda-uc.a.run.app"
    );
  });

  it("only strips the host prefix, never a '---' in the path", () => {
    expect(tokenAudience("https://aligner-x-uc.a.run.app/a---b")).toBe(
      "https://aligner-x-uc.a.run.app/a---b"
    );
  });
});
