/**
 * Text-block model shared by the AI-vision and local-OCR paths (plan 152 P1).
 *
 * A "block" is one bubble/text group inside an image, in normalized 0–1000
 * coordinates (left, top, right, bottom) so it is independent of the image's
 * pixel size. Pure, host-free (lint:core-boundary).
 */

import { DEFAULT_IMAGE_TRANSLATION_OPTIONS } from "./options.js";

export const IMAGE_BLOCK_LIMITS = Object.freeze({
  minArea: 4, // (0–1000)^2 units — rejects 1px hairlines / degenerate boxes
  maxTranslationChars: 500,
  maxOriginalChars: 2000,
  maxBlocks: DEFAULT_IMAGE_TRANSLATION_OPTIONS.maxBlocks,
});

/**
 * Parse a `data:` image URL into base64 + media type. Returns null when the
 * URL is not a base64-encoded data image.
 */
export function parseImageDataUrl(dataUrl) {
  if (typeof dataUrl !== "string" || !dataUrl.startsWith("data:")) return null;
  const comma = dataUrl.indexOf(",");
  if (comma === -1) return null;
  const header = dataUrl.slice(5, comma);
  if (!header.includes(";base64")) return null;
  const mediaType = header.split(";")[0].trim().toLowerCase() || "image/png";
  const base64 = dataUrl.slice(comma + 1).trim();
  if (!base64) return null;
  return { base64, mediaType };
}

/** Local OCR filter: drop punctuation-only, numeric-only and single-char texts. */
export function filterLocalOcrBlocks(blocks) {
  if (!Array.isArray(blocks)) return [];
  return blocks.filter((block) => {
    const text = String((block && block.original) || "").trim();
    if (!text) return false;
    if (Array.from(text).length <= 1) return false;
    if (!/\p{L}/u.test(text)) return false;
    return true;
  });
}

export function clampNumber(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/** Area of a normalized box (0–1000 coordinate space). */
export function boxArea(box) {
  if (!Array.isArray(box) || box.length !== 4) return 0;
  const [x1, y1, x2, y2] = box;
  return Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
}

/**
 * Validate + clamp a raw box. Returns null when it can never be a usable
 * bubble (wrong arity, non-finite values, zero/negative area, too small).
 */
export function normalizeBox(rawBox, { minArea = IMAGE_BLOCK_LIMITS.minArea } = {}) {
  if (!Array.isArray(rawBox) || rawBox.length !== 4) return null;
  const nums = rawBox.map((v) => (typeof v === "number" ? v : Number(v)));
  if (nums.some((v) => !Number.isFinite(v))) return null;
  const x1 = clampNumber(nums[0], 0, 1000);
  const y1 = clampNumber(nums[1], 0, 1000);
  const x2 = clampNumber(nums[2], 0, 1000);
  const y2 = clampNumber(nums[3], 0, 1000);
  if (!(x2 > x1) || !(y2 > y1)) return null;
  const box = [x1, y1, x2, y2];
  if (boxArea(box) < minArea) return null;
  return box;
}

function normalizeText(value, maxChars) {
  if (typeof value !== "string") return "";
  const text = value.replace(/\s+/g, " ").trim();
  if (!text) return "";
  return text.length > maxChars ? text.slice(0, maxChars).trim() : text;
}

/**
 * Normalize one raw block object `{box, original, translation}`.
 * Returns null when invalid.
 */
export function normalizeBlock(raw, opts = {}) {
  if (!raw || typeof raw !== "object") return null;
  const requireTranslation = opts.requireTranslation !== false;
  const box = normalizeBox(raw.box, opts);
  if (!box) return null;
  const original = normalizeText(raw.original, IMAGE_BLOCK_LIMITS.maxOriginalChars);
  const translation = normalizeText(raw.translation, IMAGE_BLOCK_LIMITS.maxTranslationChars);
  if (requireTranslation && !translation) return null;
  if (!original && !translation) return null;
  return { box, original, translation };
}

/**
 * Normalize a raw block array: validate, clamp, filter bad entries, sort
 * top-to-bottom then left-to-right, cap at `maxBlocks`.
 */
export function normalizeBlocks(rawBlocks, opts = {}) {
  const maxBlocks = Number.isFinite(opts.maxBlocks) ? opts.maxBlocks : IMAGE_BLOCK_LIMITS.maxBlocks;
  if (!Array.isArray(rawBlocks)) return [];
  const out = [];
  for (const raw of rawBlocks) {
    const block = normalizeBlock(raw, opts);
    if (block) out.push(block);
    if (out.length >= maxBlocks) break;
  }
  out.sort((a, b) => {
    const dy = a.box[1] - b.box[1];
    if (Math.abs(dy) > 1e-6) return dy;
    return a.box[0] - b.box[0];
  });
  return out;
}

/** Convert a normalized box to a pixel rect (width/height of the image). */
export function boxToPixelRect(box, width, height) {
  const [x1, y1, x2, y2] = box;
  const x = Math.round((x1 / 1000) * width);
  const y = Math.round((y1 / 1000) * height);
  const right = Math.round((x2 / 1000) * width);
  const bottom = Math.round((y2 / 1000) * height);
  return {
    x: clampNumber(x, 0, width),
    y: clampNumber(y, 0, height),
    w: Math.max(1, clampNumber(right - x, 1, width)),
    h: Math.max(1, clampNumber(bottom - y, 1, height)),
  };
}

/** Convert a pixel bbox to a normalized 0–1000 box. */
export function pixelBoxToNormalized(x0, y0, x1, y1, width, height) {
  if (!(width > 0) || !(height > 0)) return null;
  return normalizeBox([
    (x0 / width) * 1000,
    (y0 / height) * 1000,
    (x1 / width) * 1000,
    (y1 / height) * 1000,
  ]);
}

/**
 * Convert raw OCR lines (`[{text, bbox:{x0,y0,x1,y1}}]` or `[x0,y0,x1,y1]`)
 * into normalized blocks (no translation yet). Drops lines without letters.
 */
export function ocrLinesToBlocks(lines, width, height, opts = {}) {
  if (!Array.isArray(lines)) return [];
  const raw = [];
  for (const line of lines) {
    if (!line || typeof line !== "object") continue;
    const text = normalizeText(line.text, IMAGE_BLOCK_LIMITS.maxOriginalChars);
    if (!text) continue;
    const bbox = line.bbox;
    let normBox = null;
    if (Array.isArray(bbox) && bbox.length === 4) {
      normBox = pixelBoxToNormalized(bbox[0], bbox[1], bbox[2], bbox[3], width, height);
    } else if (bbox && typeof bbox === "object") {
      normBox = pixelBoxToNormalized(bbox.x0, bbox.y0, bbox.x1, bbox.y1, width, height);
    }
    if (!normBox) continue;
    raw.push({ box: normBox, original: text, translation: text });
  }
  return normalizeBlocks(raw, opts);
}
