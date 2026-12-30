/**
 * Unit tests for the bilingual line-break layout classifier.
 *
 * The smart line-break thresholds mirror Immersive Translate v1.36.5 behavior
 * calibrated with real computed-style probes (see plan 145 §1.3):
 *   inline = flex display
 *         || smart mode && trimmed text < 24 chars && < 2 lines && < 4 words
 * "Always wrap" = thresholds disabled (every non-flex paragraph is block).
 */

import { describe, expect, it } from "vitest";
import {
  DEFAULT_LINE_BREAK_MODE,
  LINE_BREAK_MODE_ALWAYS,
  LINE_BREAK_MODE_SMART,
  SMART_LINE_MIN_TEXT_COUNT,
  SMART_LINE_MIN_WORD_COUNT,
  INLINE_DISPLAY_VALUES,
  ATOMIC_INLINE_DISPLAY_VALUES,
  isBlockBoundaryDisplay,
  isAtomicInlineDisplay,
  isFlexDisplay,
  isSmartLineInline,
  resolveLineBreakLayout,
} from "../../src/lib/lineBreakLayout.js";

describe("lineBreakLayout constants", () => {
  it("uses the calibrated smart thresholds (24 chars / 4 words)", () => {
    expect(SMART_LINE_MIN_TEXT_COUNT).toBe(24);
    expect(SMART_LINE_MIN_WORD_COUNT).toBe(4);
    expect(LINE_BREAK_MODE_ALWAYS).toBe("always");
    expect(LINE_BREAK_MODE_SMART).toBe("smart");
    expect(DEFAULT_LINE_BREAK_MODE).toBe(LINE_BREAK_MODE_SMART);
  });
});

describe("isBlockBoundaryDisplay (Immersive Translate paragraph boundary rule)", () => {
  it("treats block-level computed displays as translation block boundaries", () => {
    for (const display of [
      "block",
      "flex",
      "grid",
      "list-item",
      "table",
      "table-cell",
      "flow-root",
      "-webkit-box",
    ]) {
      expect(isBlockBoundaryDisplay(display)).toBe(true);
    }
  });

  it("treats inline-level computed displays as non-boundaries", () => {
    for (const display of [
      "inline",
      "inline-block",
      "inline-flex",
      "inline-grid",
      "inline-table",
      "contents",
      "ruby",
      "math",
      "inline-math",
    ]) {
      expect(isBlockBoundaryDisplay(display)).toBe(false);
    }
    expect(INLINE_DISPLAY_VALUES).toContain("inline-block");
    expect(INLINE_DISPLAY_VALUES).toContain("contents");
  });

  it("treats display:none, empty and non-string values as non-boundaries", () => {
    expect(isBlockBoundaryDisplay("none")).toBe(false);
    expect(isBlockBoundaryDisplay("")).toBe(false);
    expect(isBlockBoundaryDisplay(null)).toBe(false);
    expect(isBlockBoundaryDisplay(undefined)).toBe(false);
    expect(isBlockBoundaryDisplay(42)).toBe(false);
  });
});

describe("isAtomicInlineDisplay", () => {
  it("accepts the atomic inline-level boxes only", () => {
    for (const display of ["inline-block", "inline-flex", "inline-grid", "inline-table"]) {
      expect(isAtomicInlineDisplay(display)).toBe(true);
      expect(ATOMIC_INLINE_DISPLAY_VALUES).toContain(display);
    }
  });

  it("rejects flowing inline, block-level and non-string values", () => {
    for (const display of ["inline", "block", "flex", "grid", "contents", "none", "", null, undefined, 42]) {
      expect(isAtomicInlineDisplay(display)).toBe(false);
    }
  });
});

describe("isFlexDisplay", () => {
  it("detects flex and inline-flex displays", () => {
    expect(isFlexDisplay("flex")).toBe(true);
    expect(isFlexDisplay("inline-flex")).toBe(true);
  });

  it("rejects non-flex and non-string displays", () => {
    expect(isFlexDisplay("block")).toBe(false);
    expect(isFlexDisplay("grid")).toBe(false);
    expect(isFlexDisplay("")).toBe(false);
    expect(isFlexDisplay(null)).toBe(false);
    expect(isFlexDisplay(undefined)).toBe(false);
    expect(isFlexDisplay(42)).toBe(false);
  });
});

describe("isSmartLineInline", () => {
  const cases = [
    ["Short sentence.", 15, 2, true],
    ["One two three", 13, 3, true],
    ["Three short words.", 18, 3, true],
    ["Acknowledgment sentence", 23, 2, true],
    ["Acknowledgment sentence.", 24, 2, false],
    ["One two three four", 18, 4, false],
    ["Four short words here.", 22, 4, false],
  ];

  for (const [text, chars, words, expected] of cases) {
    it(`${expected ? "inline" : "block"}: "${text}" (${chars} chars, ${words} words)`, () => {
      expect(text.length).toBe(chars);
      expect(text.split(" ").length).toBe(words);
      expect(isSmartLineInline(text, "block")).toBe(expected);
    });
  }

  it("does not split words on double spaces, so extra spaces push the word count over the limit", () => {
    expect(isSmartLineInline("One  two  three  four.", "block")).toBe(false);
  });

  it("treats NBSP as part of a word (does not split)", () => {
    const text = "One\u00a0two three four";
    expect(text.length).toBe(18);
    expect(text.split(" ").length).toBe(3);
    expect(isSmartLineInline(text, "block")).toBe(true);
  });

  it("trims leading/trailing whitespace and newlines", () => {
    expect(isSmartLineInline("\n   Short sentence.\n", "block")).toBe(true);
  });

  it("treats an internal newline as block regardless of length", () => {
    expect(isSmartLineInline("One two\nthree", "block")).toBe(false);
  });

  it("forces inline for flex displays even with long text", () => {
    expect(isSmartLineInline("A very long paragraph text that exceeds thresholds", "flex")).toBe(true);
    expect(isSmartLineInline("A very long paragraph text that exceeds thresholds", "inline-flex")).toBe(true);
  });

  it("handles null/undefined text as empty (inline)", () => {
    expect(isSmartLineInline(null, "block")).toBe(true);
    expect(isSmartLineInline(undefined, "block")).toBe(true);
  });
});

describe("resolveLineBreakLayout", () => {
  it("always mode is block for ordinary paragraphs", () => {
    expect(
      resolveLineBreakLayout({ lineBreakMode: LINE_BREAK_MODE_ALWAYS, text: "Short sentence.", display: "block" })
    ).toBe("block");
  });

  it("always mode is inline for flex paragraphs", () => {
    expect(
      resolveLineBreakLayout({ lineBreakMode: LINE_BREAK_MODE_ALWAYS, text: "Long flex paragraph text here", display: "flex" })
    ).toBe("inline");
  });

  it("smart mode is inline for short text and block for long text", () => {
    expect(
      resolveLineBreakLayout({ lineBreakMode: LINE_BREAK_MODE_SMART, text: "Short sentence.", display: "block" })
    ).toBe("inline");
    expect(
      resolveLineBreakLayout({ lineBreakMode: LINE_BREAK_MODE_SMART, text: "Acknowledgment sentence.", display: "block" })
    ).toBe("block");
  });

  it("smart mode honors the flex display override", () => {
    expect(
      resolveLineBreakLayout({ lineBreakMode: LINE_BREAK_MODE_SMART, text: "A very long paragraph text here", display: "inline-flex" })
    ).toBe("inline");
  });

  it("treats a missing lineBreakMode as the default smart mode", () => {
    expect(
      resolveLineBreakLayout({ lineBreakMode: undefined, text: "Short sentence.", display: "block" })
    ).toBe("inline");
    expect(
      resolveLineBreakLayout({ lineBreakMode: undefined, text: "Acknowledgment sentence.", display: "block" })
    ).toBe("block");
  });
});
