/**
 * Local OCR engine for the offscreen document (plan 152 P1).
 *
 * Bundled as its own webpack entry (`background/offscreen-ocr.js`) and loaded
 * lazily by `background/offscreen-audio.js` via dynamic import. Tesseract.js
 * runs with the extension-packaged worker, SIMD LSTM core and English trained
 * data (vendor/tesseract/*), so no network access is needed.
 */

import { createWorker } from "tesseract.js";

export const OCR_LANG = "eng";
export const OCR_ENGINE_OEM = 1; // LSTM_ONLY
export const OCR_VENDOR_BASE = "vendor/tesseract";

/** Pure: Tesseract result → line list with pixel bboxes. */
export function extractOcrLines(data) {
  const lines = [];
  const blocks = data && Array.isArray(data.blocks) ? data.blocks : [];
  for (const block of blocks) {
    const paragraphs = block && Array.isArray(block.paragraphs) ? block.paragraphs : [];
    for (const paragraph of paragraphs) {
      const paragraphLines =
        paragraph && Array.isArray(paragraph.lines) ? paragraph.lines : [];
      for (const line of paragraphLines) {
        if (!line) continue;
        const text = String(line.text || "").replace(/\s+/g, " ").trim();
        if (!text) continue;
        const bbox = line.bbox;
        if (
          !bbox ||
          !Number.isFinite(bbox.x0) ||
          !Number.isFinite(bbox.y0) ||
          !Number.isFinite(bbox.x1) ||
          !Number.isFinite(bbox.y1)
        ) {
          continue;
        }
        lines.push({
          text,
          bbox: { x0: bbox.x0, y0: bbox.y0, x1: bbox.x1, y1: bbox.y1 },
        });
      }
    }
  }
  return lines;
}

/** Pure: base64 string → Uint8Array. */
export function base64ToBytes(base64) {
  const binary = atob(String(base64 || ""));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** Pure: read image dimensions from a decoded bitmap-like object. */
export function readImageSize(bitmap) {
  const width = Number(bitmap && (bitmap.width || bitmap.naturalWidth)) || 0;
  const height = Number(bitmap && (bitmap.height || bitmap.naturalHeight)) || 0;
  return { width, height };
}

/**
 * Build a recognizer over injected `createWorker` + `assetUrl` (tests inject
 * fakes; the offscreen document injects Tesseract + chrome.runtime.getURL).
 */
export function createOcrEngine({
  createWorkerImpl = createWorker,
  assetUrl = (path) => path,
  createImageBitmapImpl = typeof createImageBitmap === "function" ? createImageBitmap : null,
  Oem = OCR_ENGINE_OEM,
} = {}) {
  let workerPromise = null;

  function getWorker() {
    if (workerPromise) return workerPromise;
    workerPromise = Promise.resolve()
      .then(() =>
        createWorkerImpl(OCR_LANG, Oem, {
          workerPath: assetUrl(`${OCR_VENDOR_BASE}/worker.min.js`),
          corePath: assetUrl(`${OCR_VENDOR_BASE}/tesseract-core-simd-lstm.wasm.js`),
          langPath: assetUrl(`${OCR_VENDOR_BASE}/lang`),
          workerBlobURL: false,
          gzip: true,
          cacheMethod: "none",
        })
      )
      .catch((error) => {
        workerPromise = null;
        throw error;
      });
    return workerPromise;
  }

  async function recognizeImage({ base64, mediaType = "image/png" }) {
    if (typeof base64 !== "string" || !base64) {
      return { ok: false, error: "invalid_request" };
    }
    const bytes = base64ToBytes(base64);
    const blob = new Blob([bytes], { type: mediaType });
    let size = { width: 0, height: 0 };
    if (typeof createImageBitmapImpl === "function") {
      const bitmap = await createImageBitmapImpl(blob);
      size = readImageSize(bitmap);
      try {
        if (bitmap && typeof bitmap.close === "function") bitmap.close();
      } catch (_) {
        /* ignore */
      }
    }
    const worker = await getWorker();
    const result = await worker.recognize(blob, {}, { blocks: true, text: true });
    const data = result && result.data ? result.data : result;
    const lines = extractOcrLines(data);
    return { ok: true, lines, width: size.width, height: size.height };
  }

  async function terminate() {
    if (!workerPromise) return;
    try {
      const worker = await workerPromise;
      if (worker && typeof worker.terminate === "function") await worker.terminate();
    } catch (_) {
      /* ignore */
    }
    workerPromise = null;
  }

  return { recognizeImage, terminate, getWorker };
}

/** Default engine bound to the extension's packaged assets. */
export function createExtensionOcrEngine() {
  const assetUrl = (path) => chrome.runtime.getURL(path);
  return createOcrEngine({ assetUrl });
}

// The offscreen bundle is a classic webpack entry (no ESM namespace at
// runtime), so expose the engine factory on globalThis for the lazily
// importing offscreen-audio.js bridge.
if (typeof globalThis !== "undefined") {
  globalThis.__dualtranOffscreenOcr = {
    createOcrEngine,
    createExtensionOcrEngine,
    extractOcrLines,
  };
}
