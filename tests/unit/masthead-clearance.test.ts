import { describe, it, expect } from "vitest";
import * as fs from "fs";
import * as path from "path";
import {
  MASTHEAD_GRADIENT_PX,
  MASTHEAD_CLEARANCE_PX,
  readingScrollAnchor,
} from "@/lib/smooth-follow";

// The auto-scroll anchor must clear the masthead's BOX *and* its fade gradient, plus
// a small breathing gap — see useSpokenScroll. These guard the numbers behind that.
describe("reading-view masthead clearance", () => {
  it("anchors below the masthead box, its fade, and the clearance gap", () => {
    // boxInset = live-measured masthead-box bottom (safe-area / offline-banner already
    // folded in). The anchor sits gradient + clearance further down.
    expect(readingScrollAnchor(49)).toBe(49 + MASTHEAD_GRADIENT_PX + MASTHEAD_CLEARANCE_PX);
    expect(readingScrollAnchor(0)).toBe(MASTHEAD_GRADIENT_PX + MASTHEAD_CLEARANCE_PX);
  });

  it("leaves the requested ~5px of breathing room below the fade", () => {
    expect(MASTHEAD_CLEARANCE_PX).toBe(5);
  });

  // DRIFT GUARD: the JS gradient constant mirrors the CSS `.masthead::after` height.
  // If someone retunes the fade in globals.css, this fails so the anchor is retuned too.
  it("MASTHEAD_GRADIENT_PX matches the .masthead::after height in globals.css", () => {
    const css = fs.readFileSync(
      path.resolve(__dirname, "../../src/app/globals.css"),
      "utf8"
    );
    const block = css.match(/\.masthead::after\s*\{([^}]*)\}/);
    expect(block, ".masthead::after block not found in globals.css").not.toBeNull();
    const height = block![1].match(/height:\s*(\d+)px/);
    expect(height, "no px height on .masthead::after").not.toBeNull();
    expect(Number(height![1])).toBe(MASTHEAD_GRADIENT_PX);
  });
});
