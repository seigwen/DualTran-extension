/**
 * Document translation shared constants and pure option normalizers (plan 180).
 */

export const PDF_STYLE_DEFAULTS = Object.freeze({
  readingTone: "off", // off | dark | green | sepia | auto
  overflowRestriction: true,
  compactSpacing: false,
  firstLineIndent: false,
  lineSpacing: 0,
  adjustLayout: 0,
  adjustFontSize: 100,
});

export const PDF_READING_TONES = Object.freeze(["off", "dark", "green", "sepia", "auto"]);

function clampNumber(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

/** Merge + clamp a stored PDF style object with the defaults. */
export function normalizePdfStyle(value) {
  const raw = value && typeof value === "object" ? value : {};
  const tone = PDF_READING_TONES.includes(raw.readingTone) ? raw.readingTone : PDF_STYLE_DEFAULTS.readingTone;
  return {
    readingTone: tone,
    overflowRestriction: raw.overflowRestriction === undefined ? PDF_STYLE_DEFAULTS.overflowRestriction : Boolean(raw.overflowRestriction),
    compactSpacing: raw.compactSpacing === undefined ? PDF_STYLE_DEFAULTS.compactSpacing : Boolean(raw.compactSpacing),
    firstLineIndent: raw.firstLineIndent === undefined ? PDF_STYLE_DEFAULTS.firstLineIndent : Boolean(raw.firstLineIndent),
    lineSpacing: clampNumber(raw.lineSpacing, 0, 60, PDF_STYLE_DEFAULTS.lineSpacing),
    adjustLayout: clampNumber(raw.adjustLayout, -20, 30, PDF_STYLE_DEFAULTS.adjustLayout),
    adjustFontSize: clampNumber(raw.adjustFontSize, 60, 140, PDF_STYLE_DEFAULTS.adjustFontSize),
  };
}

export const DOCUMENT_QUEUE_LIMITS = Object.freeze({
  maxFiles: 20,
  maxFileBytes: 50 * 1024 * 1024,
  maxTotalBytes: 200 * 1024 * 1024,
});

export const DOCUMENT_JOB_CACHE_LIMITS = Object.freeze({
  maxJobs: 5,
  maxTotalBytes: 200 * 1024 * 1024,
  maxAgeMs: 14 * 24 * 60 * 60 * 1000,
  parserVersion: "doc-v1",
});

export const DOCUMENT_HISTORY_LIMITS = Object.freeze({
  maxEntries: 20,
  maxAgeMs: 30 * 24 * 60 * 60 * 1000,
});

export const PDF_INPLACE_LIMITS = Object.freeze({
  viewScale: 1.5,
  maxCanvasEdge: 4096,
  exportDpi: 150,
  jpegQuality: 0.9,
  minFontPx: 6,
  maxFontPx: 28,
});

export const DOCUMENT_PDF_MAX_PAGES_WARN = 300;
export const DOCUMENT_PDF_MAX_PAGES_CONFIRM = 500;
export const DOCUMENT_OCR_MAX_EDGE = 2000;
export const DOCUMENT_VISION_MAX_EDGE = 1800;
export const DOCUMENT_HANDOFF_MAX_BYTES = 50 * 1024 * 1024;
export const DOCUMENT_HANDOFF_MAX_AGE_MS = 60 * 60 * 1000;

export const DOCUMENT_MAX_FILE_BYTES = DOCUMENT_QUEUE_LIMITS.maxFileBytes;
