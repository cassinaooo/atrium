import { describe, it, expect } from "vitest";
import {
  extractImports,
  resolveImport,
  importClosure,
  decide,
  DOMAINS,
} from "../../scripts/ci/affected-ui-specs.mjs";

// The affected-specs resolver decides which heavy UI spec domains a PR may skip.
// A wrong "skip" is a FALSE GREEN on the merge gate, so these tests are heavy on
// positive controls: files that MUST keep the audio domain running.

describe("extractImports", () => {
  it("finds static, dynamic and require imports", () => {
    const src = `
      import a from "./a";
      import { b } from "@/lib/b";
      export { c } from "../c";
      const d = await import("./d");
      const e = require("./e");
      import type { T } from "@/types/t";
    `;
    expect(extractImports(src)).toEqual(["./a", "@/lib/b", "../c", "./d", "./e", "@/types/t"]);
  });

  // Positive control for the regex itself (a broken pattern must not silently
  // match nothing — the guard-the-guard convention).
  it("positive control: a known import line matches", () => {
    expect(extractImports(`import x from "./x";`)).toHaveLength(1);
  });
});

describe("resolveImport (against the real repo)", () => {
  it("resolves @/ alias to src/", () => {
    expect(resolveImport("@/lib/audio-engine", "src/components/MiniPlayer.tsx")).toBe(
      "src/lib/audio-engine.ts"
    );
  });
  it("resolves relative imports with extension inference", () => {
    expect(resolveImport("./audio-engine", "src/lib/player-queue.ts")).toBe(
      "src/lib/audio-engine.ts"
    );
  });
  it("returns null for bare package specifiers", () => {
    expect(resolveImport("react", "src/components/MiniPlayer.tsx")).toBeNull();
  });
});

describe("audio-domain import closure (real repo)", () => {
  const audio = DOMAINS.find((d) => d.name === "audio")!;
  const closure = importClosure(audio.entries);

  // The closure must reach the audio core through the component tree — if any of
  // these fall out, the resolver would skip audio specs on engine changes.
  for (const mustHave of [
    "src/lib/audio-engine.ts",
    "src/lib/player-queue.ts",
    "src/lib/sentence-split.ts",
    "src/lib/media-session.ts",
    "src/lib/smooth-follow.ts",
    "src/context/PlayerProvider.tsx",
  ]) {
    it(`contains ${mustHave}`, () => {
      expect(closure.has(mustHave)).toBe(true);
    });
  }

  it("is non-trivial (sanity floor)", () => {
    expect(closure.size).toBeGreaterThan(20);
  });
});

describe("decide", () => {
  it("runs ALL on an empty change set (bad diff base must not skip anything)", () => {
    expect(decide([]).mode).toBe("ALL");
  });
  it("runs ALL on a global trigger (package.json)", () => {
    expect(decide(["package.json"]).mode).toBe("ALL");
  });
  it("runs ALL on API-route changes", () => {
    expect(decide(["src/app/api/snippets/route.ts"]).mode).toBe("ALL");
  });
  it("runs ALL on shared-fixture changes", () => {
    expect(decide(["tests/integration/ui/_fixtures.ts"]).mode).toBe("ALL");
  });
  it("runs ALL when a src file was deleted/renamed (graph can't attribute it)", () => {
    expect(decide(["src/lib/this-file-does-not-exist.ts"]).mode).toBe("ALL");
  });

  // ── Positive controls: audio-relevant changes MUST keep audio running ───────
  it("keeps audio specs when the engine changes", () => {
    const v = decide(["src/lib/audio-engine.ts"]);
    // engine is in the audio closure → the audio domain is affected → not skipped
    expect(v.mode === "ALL" || !v.skipped?.includes("audio")).toBe(true);
  });
  it("keeps audio specs when SnippetView changes", () => {
    const v = decide(["src/components/SnippetView.tsx"]);
    expect(v.mode === "ALL" || !v.skipped?.includes("audio")).toBe(true);
  });
  it("keeps an audio spec when the spec itself changes", () => {
    const v = decide(["tests/integration/ui/audio-playback.spec.ts"]);
    expect(v.mode === "ALL" || !v.skipped?.includes("audio")).toBe(true);
  });

  // ── The skip case: a change that provably can't reach the audio cluster ─────
  it("skips the audio domain for a docs-only change", () => {
    const v = decide(["docs/pricing-cost-model.md"]);
    expect(v.mode).toBe("SUBSET");
    expect(v.skipped).toContain("audio");
    // …and the run list still contains the non-audio specs.
    expect(v.run!.some((s) => s.endsWith("collection.spec.ts"))).toBe(true);
    expect(v.run!.some((s) => s.endsWith("audio-playback.spec.ts"))).toBe(false);
  });

  it("skips audio for a change to a component OUTSIDE the reader tree", () => {
    // ListPickerSheet is a home/list surface — if this ever joins the reader
    // closure the assertion below flags it (then pick another control file).
    const v = decide(["src/components/ListDeleteDialog.tsx"]);
    expect(v.mode).toBe("SUBSET");
    expect(v.skipped).toContain("audio");
  });
});
