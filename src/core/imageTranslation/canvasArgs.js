/**
 * Canvas drawImage record + background-image URL helpers (plan 152 P2).
 *
 * The MAIN-world page hook records the latest `drawImage` call on a canvas as
 * a base64 JSON attribute (`data-dualtran-canvas`). The isolated controller
 * decodes it and replays the call on an offscreen canvas to rebuild the source
 * image. Pure, host-free (lint:core-boundary).
 */

export const CANVAS_RECORD_ATTRIBUTE = "data-dualtran-canvas";
export const CANVAS_RECORD_ID_ATTRIBUTE = "data-dualtran-canvas-id";
export const CANVAS_HOOK_GLOBAL = "__dualtranImageHook";

export const MAX_CANVAS_URL_LENGTH = 4096;
export const MAX_CANVAS_DATA_URL_LENGTH = 2 * 1024 * 1024;
export const MAX_CANVAS_EDGE = 32768;

function finiteNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function positiveNumber(value) {
  const number = finiteNumber(value);
  return number !== null && number > 0 ? number : null;
}

/**
 * Normalize the arguments passed to canvas `drawImage` after the image source
 * argument: (dx, dy), (dx, dy, dw, dh) or (sx, sy, sw, sh, dx, dy, dw, dh).
 * @returns {object|null}
 */
export function normalizeDrawImageArgs(args, sourceWidth, sourceHeight) {
  if (!Array.isArray(args)) return null;
  const sourceW = positiveNumber(sourceWidth);
  const sourceH = positiveNumber(sourceHeight);
  if (args.length === 2) {
    const dx = finiteNumber(args[0]);
    const dy = finiteNumber(args[1]);
    if (dx === null || dy === null || sourceW === null || sourceH === null) return null;
    return {
      hasSourceRect: false,
      sx: 0,
      sy: 0,
      sWidth: sourceW,
      sHeight: sourceH,
      dx,
      dy,
      dWidth: sourceW,
      dHeight: sourceH,
    };
  }
  if (args.length === 4) {
    const dx = finiteNumber(args[0]);
    const dy = finiteNumber(args[1]);
    const dWidth = positiveNumber(args[2]);
    const dHeight = positiveNumber(args[3]);
    if (dx === null || dy === null || dWidth === null || dHeight === null || sourceW === null || sourceH === null) {
      return null;
    }
    return {
      hasSourceRect: false,
      sx: 0,
      sy: 0,
      sWidth: sourceW,
      sHeight: sourceH,
      dx,
      dy,
      dWidth,
      dHeight,
    };
  }
  if (args.length === 8) {
    const sx = finiteNumber(args[0]);
    const sy = finiteNumber(args[1]);
    const sWidth = positiveNumber(args[2]);
    const sHeight = positiveNumber(args[3]);
    const dx = finiteNumber(args[4]);
    const dy = finiteNumber(args[5]);
    const dWidth = positiveNumber(args[6]);
    const dHeight = positiveNumber(args[7]);
    if (
      sx === null || sy === null || sWidth === null || sHeight === null ||
      dx === null || dy === null || dWidth === null || dHeight === null
    ) {
      return null;
    }
    return {
      hasSourceRect: true,
      sx,
      sy,
      sWidth,
      sHeight,
      dx,
      dy,
      dWidth,
      dHeight,
    };
  }
  return null;
}

/** True when a URL is safe to store/replay (http, https, blob or image data URL). */
export function isAllowedCanvasSourceUrl(url) {
  if (typeof url !== "string") return false;
  const value = url.trim();
  if (!value) return false;
  const isData = /^data:image\//i.test(value);
  const isHttp = /^https?:\/\//i.test(value);
  const isBlob = /^blob:/i.test(value);
  if (!isData && !isHttp && !isBlob) return false;
  return value.length <= (isData ? MAX_CANVAS_DATA_URL_LENGTH : MAX_CANVAS_URL_LENGTH);
}

/** Validate and normalize one canvas draw record. Returns null for bad data. */
export function normalizeCanvasDrawRecord(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const url = typeof input.url === "string" ? input.url.trim() : "";
  if (!isAllowedCanvasSourceUrl(url)) return null;
  const canvasWidth = positiveNumber(input.canvasWidth);
  const canvasHeight = positiveNumber(input.canvasHeight);
  if (
    canvasWidth === null || canvasHeight === null ||
    canvasWidth > MAX_CANVAS_EDGE || canvasHeight > MAX_CANVAS_EDGE
  ) {
    return null;
  }
  const sWidth = positiveNumber(input.sWidth);
  const sHeight = positiveNumber(input.sHeight);
  const imageWidth =
    positiveNumber(input.imageWidth) ||
    sWidth ||
    positiveNumber(input.dWidth) ||
    Math.round(canvasWidth);
  const imageHeight =
    positiveNumber(input.imageHeight) ||
    sHeight ||
    positiveNumber(input.dHeight) ||
    Math.round(canvasHeight);
  if (imageWidth === null || imageHeight === null) return null;
  const hasSourceRect = input.hasSourceRect === true;
  const sx = finiteNumber(input.sx ?? 0);
  const sy = finiteNumber(input.sy ?? 0);
  const sw = hasSourceRect ? (sWidth === null ? imageWidth : sWidth) : imageWidth;
  const sh = hasSourceRect ? (sHeight === null ? imageHeight : sHeight) : imageHeight;
  const dx = finiteNumber(input.dx ?? 0);
  const dy = finiteNumber(input.dy ?? 0);
  const dWidth = positiveNumber(input.dWidth) || sw;
  const dHeight = positiveNumber(input.dHeight) || sh;
  const ts = finiteNumber(input.ts);
  if (sx === null || sy === null || dx === null || dy === null) return null;
  return {
    url,
    imageWidth,
    imageHeight,
    hasSourceRect,
    sx,
    sy,
    sWidth: sw,
    sHeight: sh,
    dx,
    dy,
    dWidth,
    dHeight,
    canvasWidth: Math.round(canvasWidth),
    canvasHeight: Math.round(canvasHeight),
    ts: ts === null ? 0 : ts,
  };
}

function utf8ToBase64(text) {
  const bytes = typeof TextEncoder !== "undefined"
    ? new TextEncoder().encode(text)
    : Uint8Array.from(text, (ch) => ch.charCodeAt(0));
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function base64ToUtf8(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  if (typeof TextDecoder !== "undefined") return new TextDecoder().decode(bytes);
  let text = "";
  for (let i = 0; i < bytes.length; i++) text += String.fromCharCode(bytes[i]);
  return text;
}

/** Encode a normalized canvas record for the canvas data attribute. */
export function encodeCanvasRecord(record) {
  const normalized = normalizeCanvasDrawRecord(record);
  if (!normalized) return "";
  try {
    return utf8ToBase64(JSON.stringify(normalized));
  } catch (_) {
    return "";
  }
}

/** Decode a canvas data-attribute value back into a normalized record. */
export function decodeCanvasRecord(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const json = base64ToUtf8(value.trim());
    const parsed = JSON.parse(json);
    return normalizeCanvasDrawRecord(parsed);
  } catch (_) {
    return null;
  }
}

/**
 * Build the offscreen replay plan: output size + the 8-argument drawImage call.
 * @returns {{width:number,height:number,args:number[]}|null}
 */
export function buildCanvasReplayPlan(record, fallbackWidth, fallbackHeight) {
  if (!record || typeof record !== "object") return null;
  const normalized = normalizeCanvasDrawRecord({
    ...record,
    canvasWidth: record.canvasWidth || fallbackWidth,
    canvasHeight: record.canvasHeight || fallbackHeight,
  });
  if (!normalized) return null;
  return {
    width: normalized.canvasWidth,
    height: normalized.canvasHeight,
    args: [
      normalized.sx,
      normalized.sy,
      normalized.sWidth,
      normalized.sHeight,
      normalized.dx,
      normalized.dy,
      normalized.dWidth,
      normalized.dHeight,
    ],
  };
}

/**
 * Parse the first usable image URL from a CSS background-image value.
 * Accepts computed style (`url("...")`) and inline style strings.
 */
export function parseBackgroundImageUrl(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  const pattern = /url\(\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|([^)\s"']+))\s*\)/gi;
  let match;
  while ((match = pattern.exec(value)) !== null) {
    const raw = match[1] ?? match[2] ?? match[3] ?? "";
    const url = raw.replace(/\\(["'])/g, "$1").trim();
    if (/^(https?:\/\/|data:image\/|blob:)/i.test(url)) {
      return isAllowedCanvasSourceUrl(url) ? url : null;
    }
  }
  return null;
}
