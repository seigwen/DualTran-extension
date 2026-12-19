/**
 * Video subtitle style model (plan 148 P1) — pure functions.
 *
 * Single source of truth for the `videoSubtitleStyle` config object, the
 * display-mode / position / service resolution rules, and the CSS variable
 * map shared by the in-player overlay and the options preview.
 */

export const DEFAULT_VIDEO_SUBTITLE_STYLE = Object.freeze({
  sourceFontFamily: "none",
  sourceFontSize: 100,
  sourceFontWeight: "400",
  sourceTextColor: "#FFFFFF",
  translationFontFamily: "none",
  translationFontSize: 100,
  translationFontWeight: "400",
  translationTextColor: "#FFFFFF",
  backgroundColor: "#080808",
  backgroundOpacity: 75,
  textShadowType: "shadow",
});

export const VIDEO_SUBTITLE_FONT_FAMILIES = Object.freeze(["none", "serif", "sans-serif", "monospace"]);
export const VIDEO_SUBTITLE_FONT_WEIGHTS = Object.freeze(["300", "400", "500", "600", "700", "800"]);
export const VIDEO_SUBTITLE_SHADOW_TYPES = Object.freeze(["none", "shadow", "raised", "depressed", "outline"]);
export const VIDEO_SUBTITLE_DISPLAY_MODES = Object.freeze(["dual", "translation", "inherit"]);
export const VIDEO_SUBTITLE_POSITIONS = Object.freeze(["bottom", "top"]);
export const VIDEO_SUBTITLE_SERVICES = Object.freeze(["google", "ai"]);

export const VIDEO_SUBTITLE_STYLE_LIMITS = Object.freeze({
  fontSizeMin: 50,
  fontSizeMax: 200,
  opacityMin: 0,
  opacityMax: 100,
});

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

function clampNumber(value, fallback, min, max) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  return Math.min(max, Math.max(min, Math.round(numeric)));
}

function normalizeColor(value, fallback) {
  const raw = typeof value === "string" ? value.trim() : "";
  return HEX_COLOR.test(raw) ? raw.toUpperCase() : fallback;
}

/** Merge arbitrary stored input onto the defaults with type/range guards. */
export function normalizeVideoSubtitleStyle(input) {
  const source = input && typeof input === "object" ? input : {};
  const defaults = DEFAULT_VIDEO_SUBTITLE_STYLE;
  const family = (value, fallback) => (VIDEO_SUBTITLE_FONT_FAMILIES.includes(value) ? value : fallback);
  const weight = (value, fallback) => {
    const text = value == null ? "" : String(value);
    return VIDEO_SUBTITLE_FONT_WEIGHTS.includes(text) ? text : fallback;
  };
  return {
    sourceFontFamily: family(source.sourceFontFamily, defaults.sourceFontFamily),
    sourceFontSize: clampNumber(source.sourceFontSize, defaults.sourceFontSize, VIDEO_SUBTITLE_STYLE_LIMITS.fontSizeMin, VIDEO_SUBTITLE_STYLE_LIMITS.fontSizeMax),
    sourceFontWeight: weight(source.sourceFontWeight, defaults.sourceFontWeight),
    sourceTextColor: normalizeColor(source.sourceTextColor, defaults.sourceTextColor),
    translationFontFamily: family(source.translationFontFamily, defaults.translationFontFamily),
    translationFontSize: clampNumber(source.translationFontSize, defaults.translationFontSize, VIDEO_SUBTITLE_STYLE_LIMITS.fontSizeMin, VIDEO_SUBTITLE_STYLE_LIMITS.fontSizeMax),
    translationFontWeight: weight(source.translationFontWeight, defaults.translationFontWeight),
    translationTextColor: normalizeColor(source.translationTextColor, defaults.translationTextColor),
    backgroundColor: normalizeColor(source.backgroundColor, defaults.backgroundColor),
    backgroundOpacity: clampNumber(source.backgroundOpacity, defaults.backgroundOpacity, VIDEO_SUBTITLE_STYLE_LIMITS.opacityMin, VIDEO_SUBTITLE_STYLE_LIMITS.opacityMax),
    textShadowType: VIDEO_SUBTITLE_SHADOW_TYPES.includes(source.textShadowType)
      ? source.textShadowType
      : defaults.textShadowType,
  };
}

/** Resolve the effective display mode (`dual` | `translation`). */
export function resolveDisplayMode(displayMode, whereToDisplayTranslatedText) {
  if (displayMode === "translation") return "translation";
  if (displayMode === "dual") return "dual";
  if (displayMode === "inherit") {
    return whereToDisplayTranslatedText === "replaceOriginal" ? "translation" : "dual";
  }
  return "dual";
}

/** `bottom` = source above translation; `top` = translation above source. */
export function resolveTranslationPosition(position) {
  return position === "top" ? "top" : "bottom";
}

export function resolveVideoSubtitleService(service) {
  return service === "ai" ? "ai" : "google";
}

export function isHexColor(value) {
  return HEX_COLOR.test(String(value ?? "").trim());
}

/** `#RRGGBB` + 0–100 opacity → `rgba(r, g, b, a)`. */
export function hexToRgba(hex, opacityPercent) {
  const color = normalizeColor(hex, "#000000");
  const r = parseInt(color.slice(1, 3), 16);
  const g = parseInt(color.slice(3, 5), 16);
  const b = parseInt(color.slice(5, 7), 16);
  const opacity = clampNumber(opacityPercent, 100, 0, 100);
  const alpha = Math.round((opacity / 100) * 100) / 100;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function fontFamilyValue(family) {
  switch (family) {
    case "serif":
      return "Georgia, \"Times New Roman\", serif";
    case "sans-serif":
      return "Arial, \"Helvetica Neue\", sans-serif";
    case "monospace":
      return "\"Courier New\", Courier, monospace";
    default:
      return "inherit";
  }
}

export function getTextShadowValue(type) {
  switch (type) {
    case "none":
      return "none";
    case "raised":
      return "0 1px 0 #000, -1px 0 0 #000, 1px 0 0 #000, 0 -1px 0 #000";
    case "depressed":
      return "0 -1px 0 #000, 1px 0 0 #000, -1px 0 0 #000, 0 1px 0 #000";
    case "outline":
      return "-1px -1px 0 #000, 1px -1px 0 #000, -1px 1px 0 #000, 1px 1px 0 #000, 0 2px 4px rgba(0, 0, 0, 0.85)";
    case "shadow":
    default:
      return "0 2px 4px rgba(0, 0, 0, 0.9)";
  }
}

/** Overlay base font size derived from the player height (clamped 14–32px). */
export function computeBaseFontSize(playerHeight) {
  const height = Number(playerHeight) || 0;
  if (height <= 0) return 20;
  return Math.min(32, Math.max(14, Math.round(height * 0.03)));
}

function px(base, scalePercent) {
  const value = (base * scalePercent) / 100;
  return `${Math.round(value * 10) / 10}px`;
}

/** Translate the style model into the CSS custom properties the overlay uses. */
export function buildSubtitleCssVariables(styleInput, baseFontPx = 20) {
  const style = normalizeVideoSubtitleStyle(styleInput);
  const base = Number.isFinite(Number(baseFontPx)) && Number(baseFontPx) > 0 ? Number(baseFontPx) : 20;
  return {
    "--dt-sub-bg": hexToRgba(style.backgroundColor, style.backgroundOpacity),
    "--dt-sub-source-color": style.sourceTextColor,
    "--dt-sub-translation-color": style.translationTextColor,
    "--dt-sub-source-size": px(base, style.sourceFontSize),
    "--dt-sub-translation-size": px(base, style.translationFontSize),
    "--dt-sub-source-weight": style.sourceFontWeight,
    "--dt-sub-translation-weight": style.translationFontWeight,
    "--dt-sub-source-family": fontFamilyValue(style.sourceFontFamily),
    "--dt-sub-translation-family": fontFamilyValue(style.translationFontFamily),
    "--dt-sub-text-shadow": getTextShadowValue(style.textShadowType),
  };
}

/**
 * Draggable subtitle window position (plan 148 P3).
 * Stored shape: `{ leftPct, bottomPct } | null` — percentages of the player
 * box. `.dt-sub-window` spans 90% width, so its left edge ranges 0–10%; the
 * bottom offset ranges 0–85% so the window stays inside the player.
 */
export const VIDEO_SUBTITLE_WINDOW_LIMITS = Object.freeze({
  maxLeftPct: 10,
  maxBottomPct: 85,
  defaultLeftPct: 5,
  defaultBottomPct: 8,
});

function roundPercent(value) {
  return Math.round(value * 100) / 100;
}

/** Validate/clamp a stored window position; malformed input → null. */
export function normalizeVideoSubtitleWindowPosition(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const left = Number(input.leftPct);
  const bottom = Number(input.bottomPct);
  if (!Number.isFinite(left) || !Number.isFinite(bottom)) return null;
  return {
    leftPct: roundPercent(Math.min(VIDEO_SUBTITLE_WINDOW_LIMITS.maxLeftPct, Math.max(0, left))),
    bottomPct: roundPercent(Math.min(VIDEO_SUBTITLE_WINDOW_LIMITS.maxBottomPct, Math.max(0, bottom))),
  };
}

/** CSS left/bottom strings for the window (defaults when unset). */
export function resolveSubtitleWindowCss(position) {
  const normalized = normalizeVideoSubtitleWindowPosition(position);
  if (!normalized) {
    return {
      left: `${VIDEO_SUBTITLE_WINDOW_LIMITS.defaultLeftPct}%`,
      bottom: `${VIDEO_SUBTITLE_WINDOW_LIMITS.defaultBottomPct}%`,
    };
  }
  return { left: `${normalized.leftPct}%`, bottom: `${normalized.bottomPct}%` };
}

/**
 * Convert a pointer drag (pixel deltas) into a clamped percentage position.
 * Dragging right increases leftPct; dragging up increases bottomPct.
 */
export function computeDraggedWindowPosition({
  startLeftPct,
  startBottomPct,
  deltaX = 0,
  deltaY = 0,
  playerWidth,
  playerHeight,
} = {}) {
  const startLeft = Number.isFinite(Number(startLeftPct))
    ? Number(startLeftPct)
    : VIDEO_SUBTITLE_WINDOW_LIMITS.defaultLeftPct;
  const startBottom = Number.isFinite(Number(startBottomPct))
    ? Number(startBottomPct)
    : VIDEO_SUBTITLE_WINDOW_LIMITS.defaultBottomPct;
  const width = Number(playerWidth);
  const height = Number(playerHeight);
  if (!Number.isFinite(width) || width <= 0 || !Number.isFinite(height) || height <= 0) {
    return (
      normalizeVideoSubtitleWindowPosition({ leftPct: startLeft, bottomPct: startBottom }) || {
        leftPct: VIDEO_SUBTITLE_WINDOW_LIMITS.defaultLeftPct,
        bottomPct: VIDEO_SUBTITLE_WINDOW_LIMITS.defaultBottomPct,
      }
    );
  }
  const dx = Number(deltaX) || 0;
  const dy = Number(deltaY) || 0;
  return normalizeVideoSubtitleWindowPosition({
    leftPct: startLeft + (dx / width) * 100,
    bottomPct: startBottom - (dy / height) * 100,
  });
}
