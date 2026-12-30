/**
 * Bilingual line-break layout classifier (pure, no DOM).
 *
 * Mirrors Immersive Translate v1.36.5 "always / smart" line-break behavior
 * calibrated against computed-style probes (plan 145 §1.3):
 *
 *   inline = paragraph display contains "flex"
 *         || mode === "smart" && trimmed.length < 24
 *                             && trimmed.split("\n").length < 2
 *                             && trimmed.split(" ").length < 4
 *
 * Thresholds are strict: 24 chars or 4 space-delimited words force a block.
 * NBSP is NOT a word separator (split only on the ASCII space).
 */

export const LINE_BREAK_MODE_ALWAYS = "always";
export const LINE_BREAK_MODE_SMART = "smart";
/** Default line-break strategy for the bilingual (newLine) display mode. */
export const DEFAULT_LINE_BREAK_MODE = LINE_BREAK_MODE_SMART;
export const SMART_LINE_MIN_TEXT_COUNT = 24;
export const SMART_LINE_MIN_WORD_COUNT = 4;

/**
 * Inline-level computed display values (Immersive Translate's `mft` list).
 * Elements whose computed display is NOT in this list start a new translation
 * block (IT `Dl` paragraph-boundary rule). `display:none` and empty/unknown
 * values (jsdom unstyled inline tags) never start a block.
 */
export const INLINE_DISPLAY_VALUES = Object.freeze([
  "inline",
  "inline-block",
  "inline-flex",
  "inline-grid",
  "inline-table",
  "contents",
  "ruby",
  "ruby-base",
  "ruby-base-container",
  "ruby-text",
  "ruby-text-container",
  "math",
  "inline-math",
]);

/**
 * Whether a computed display value is block-level (starts a new translation
 * block). Mirrors Immersive Translate's `!mft.includes(display)` check.
 *
 * @param {*} display - computed display value
 * @returns {boolean}
 */
export function isBlockBoundaryDisplay(display) {
  if (typeof display !== "string" || display === "" || display === "none") {
    return false;
  }
  return !INLINE_DISPLAY_VALUES.includes(display);
}

/**
 * Atomic inline-level display values: the element is laid out as an
 * indivisible inline box (a standalone item, e.g. a GitHub pagination link),
 * not as flowing sentence text.
 */
export const ATOMIC_INLINE_DISPLAY_VALUES = Object.freeze([
  "inline-block",
  "inline-flex",
  "inline-grid",
  "inline-table",
]);

/**
 * @param {*} display - computed display value
 * @returns {boolean}
 */
export function isAtomicInlineDisplay(display) {
  return (
    typeof display === "string" &&
    ATOMIC_INLINE_DISPLAY_VALUES.includes(display)
  );
}

/**
 * @param {*} display - computed display value
 * @returns {boolean}
 */
export function isFlexDisplay(display) {
  return typeof display === "string" && display.includes("flex");
}

/**
 * Whether a paragraph qualifies for the inline (same-line) translation form
 * under the smart line-break rule.
 *
 * @param {*} text - source paragraph text
 * @param {*} display - computed display of the paragraph element
 * @returns {boolean}
 */
export function isSmartLineInline(text, display) {
  const trimmed = typeof text === "string" ? text.trim() : "";
  if (isFlexDisplay(display)) return true;
  return (
    trimmed.length < SMART_LINE_MIN_TEXT_COUNT &&
    trimmed.split("\n").length < 2 &&
    trimmed.split(" ").length < SMART_LINE_MIN_WORD_COUNT
  );
}

/**
 * Resolve the line-break layout for one paragraph.
 *
 * @param {{ lineBreakMode?: string, text?: string, display?: string }} input
 * @returns {"inline" | "block"}
 */
export function resolveLineBreakLayout({ lineBreakMode, text, display } = {}) {
  if (isFlexDisplay(display)) return "inline";
  const mode = lineBreakMode || DEFAULT_LINE_BREAK_MODE;
  if (mode === LINE_BREAK_MODE_SMART && isSmartLineInline(text, display)) {
    return "inline";
  }
  return "block";
}
