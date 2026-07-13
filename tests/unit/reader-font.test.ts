import { describe, it, expect, beforeEach } from "vitest";
import {
  getReaderFontSize,
  setReaderFontSize,
  applyReaderFontSize,
  READER_FONT_SIZES,
  READER_FONT_ORDER,
  DEFAULT_READER_FONT_SIZE,
  READER_FONT_CSS_VAR,
} from "@/lib/reader-font";

// A minimal in-memory Storage so the on-device size can be tested under the node
// Vitest environment (no jsdom). The wrapper reads the `localStorage` global, so
// installing one here exercises the real persistence path (mirrors links-flag.test.ts).
function installFakeLocalStorage() {
  const map = new Map<string, string>();
  const fake: Storage = {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    key: (i: number) => Array.from(map.keys())[i] ?? null,
    removeItem: (k: string) => void map.delete(k),
    setItem: (k: string, v: string) => void map.set(k, String(v)),
  };
  (globalThis as unknown as { localStorage: Storage }).localStorage = fake;
}

// A minimal document stub so applyReaderFontSize can set the CSS var without jsdom.
function installFakeDocument() {
  const props = new Map<string, string>();
  const root = {
    style: {
      setProperty: (k: string, v: string) => void props.set(k, v),
      getPropertyValue: (k: string) => props.get(k) ?? "",
    },
  };
  (globalThis as unknown as { document: unknown }).document = { documentElement: root };
  return props;
}

beforeEach(() => {
  installFakeLocalStorage();
  delete (globalThis as unknown as { document?: unknown }).document;
});

describe("reader font-size persistence", () => {
  it("defaults to medium when nothing is stored", () => {
    expect(getReaderFontSize()).toBe("medium");
    expect(DEFAULT_READER_FONT_SIZE).toBe("medium");
  });

  it("round-trips each step", () => {
    for (const size of READER_FONT_ORDER) {
      setReaderFontSize(size);
      expect(getReaderFontSize()).toBe(size);
    }
  });

  it("tolerates a garbage stored value by falling back to the default", () => {
    localStorage.setItem("reader.font-size", "gigantic");
    expect(getReaderFontSize()).toBe("medium");
  });

  it("ignores an invalid size on write, storing the default instead", () => {
    setReaderFontSize("huge" as never);
    expect(getReaderFontSize()).toBe("medium");
  });

  it("uses medium (16) as the default and large (18) as the pre-existing look", () => {
    // The reading view was 18px before this control; that maps to Large now, and
    // the new default steps down to Medium (16px).
    expect(READER_FONT_SIZES.medium).toBe(16);
    expect(READER_FONT_SIZES.large).toBe(18);
  });

  it("keeps the steps strictly increasing small→xlarge", () => {
    const px = READER_FONT_ORDER.map((s) => READER_FONT_SIZES[s]);
    for (let i = 1; i < px.length; i++) {
      expect(px[i]).toBeGreaterThan(px[i - 1]);
    }
  });
});

describe("applyReaderFontSize → CSS variable", () => {
  it("writes the chosen size (px) onto the document root", () => {
    const props = installFakeDocument();
    applyReaderFontSize("xlarge");
    expect(props.get(READER_FONT_CSS_VAR)).toBe("20px");
  });

  it("re-syncs from storage when called with no argument", () => {
    const props = installFakeDocument();
    setReaderFontSize("small");
    // setReaderFontSize already applied; clear and re-apply from disk.
    props.delete(READER_FONT_CSS_VAR);
    applyReaderFontSize();
    expect(props.get(READER_FONT_CSS_VAR)).toBe("14px");
  });

  it("setReaderFontSize applies the variable as a side effect", () => {
    const props = installFakeDocument();
    setReaderFontSize("large");
    expect(props.get(READER_FONT_CSS_VAR)).toBe("18px");
  });
});

describe("no-localStorage / no-document safety", () => {
  it("returns the default and never throws when localStorage is unavailable", () => {
    delete (globalThis as unknown as { localStorage?: Storage }).localStorage;
    expect(() => setReaderFontSize("large")).not.toThrow();
    expect(getReaderFontSize()).toBe("medium");
  });

  it("never throws applying the size when there is no document", () => {
    delete (globalThis as unknown as { document?: unknown }).document;
    expect(() => applyReaderFontSize("small")).not.toThrow();
  });
});
