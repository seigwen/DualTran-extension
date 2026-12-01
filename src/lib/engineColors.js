/**
 * Engine color single source — Google = blue, AI = violet.
 *
 * Every engine-scoped visual reads its color from here:
 *   - engine buttons (floating / hover / selection panel / block rows)
 *   - factory defaults for the translated-text colors (config.js)
 *   - block-level loading spinners and error glyphs
 *     (blockTranslationIndicator.js)
 *   - engine-state writes on the block AI button (aiUiState.js)
 *   - the legacy page-level inline button sheet (pageTranslator.js)
 *
 * Why this module exists: the palette used to be copy-pasted per surface.
 * The 2026-12 button recolour (Google green → blue, AI blue → violet) updated
 * the buttons and the translated text but not the spinners / error glyphs,
 * so the page kept painting green Google loaders next to a blue Google
 * button. A new engine surface must import this module instead of typing a
 * hex — the surfaces are then recoloured together, by construction.
 *
 * Values are locked to the floating-group palette (`BTN_COLORS` in
 * blockBtnGroupShared.js, mirrored verbatim by PANEL_BTN_COLORS) and to the
 * factory translation-color defaults; `tests/lib/engineColors.test.js` and
 * the cross-surface parity cells in `singletonBtnGroup.test.js` fail if any
 * copy drifts.
 */

/** Google engine identity — blue-700 text on a blue-50 tint. */
const GOOGLE_ENGINE_COLORS = Object.freeze({
  text: "#1d4ed8",
  tint: "#eff6ff",
  border: "#bfdbfe",
});

/** AI engine identity — violet-600 text on a violet-50 tint. */
const AI_ENGINE_COLORS = Object.freeze({
  text: "#7c3aed",
  tint: "#f5f3ff",
  border: "#ddd6fe",
});

/** Engine key → palette (the keys are the surface "type" tokens). */
const ENGINE_COLORS = Object.freeze({
  google: GOOGLE_ENGINE_COLORS,
  ai: AI_ENGINE_COLORS,
});

/**
 * Normalize an engine color to the `rgb(r, g, b)` form the DOM serializes
 * inline styles into, so callers that compare `element.style.color` against
 * the palette do not have to know the input notation.
 *
 * @param {string} hex - `#rrggbb`
 * @returns {string} `rgb(r, g, b)`
 */
function engineColorToRgb(hex) {
  const value = String(hex || "").replace("#", "");
  const r = parseInt(value.slice(0, 2), 16);
  const g = parseInt(value.slice(2, 4), 16);
  const b = parseInt(value.slice(4, 6), 16);
  return `rgb(${r}, ${g}, ${b})`;
}

export { GOOGLE_ENGINE_COLORS, AI_ENGINE_COLORS, ENGINE_COLORS, engineColorToRgb };
