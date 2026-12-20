/**
 * Rebuild a canvas reader's source image from the MAIN-world drawImage record
 * (plan 152 P2, IT `urlFetchType: "canvasArgs"` equivalent).
 *
 * The hook stores the source URL + drawImage args; we fetch the source bytes,
 * replay the drawImage call on an offscreen canvas at the original canvas
 * dimensions and return PNG base64 that goes through the existing AI / local
 * OCR pipeline.
 */

import { buildCanvasReplayPlan } from "../../core/imageTranslation/canvasArgs.js";

function loadDataUrlImage(doc, dataUrl) {
  return new Promise((resolve, reject) => {
    const image = doc.createElement("img");
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("image_load_failed"));
    image.src = dataUrl;
  });
}

export async function reconstructCanvasImage({
  doc = typeof document !== "undefined" ? document : null,
  record,
  loadUrlBytes,
  fallbackWidth,
  fallbackHeight,
} = {}) {
  if (!doc || typeof loadUrlBytes !== "function") {
    return { ok: false, error: "canvas_reconstruct_failed" };
  }
  const plan = buildCanvasReplayPlan(record, fallbackWidth, fallbackHeight);
  if (!plan) return { ok: false, error: "no_canvas_source" };
  let bytes;
  try {
    bytes = await loadUrlBytes(record.url);
  } catch (_) {
    bytes = null;
  }
  if (!bytes || bytes.ok !== true || typeof bytes.base64 !== "string" || !bytes.base64) {
    return { ok: false, error: (bytes && bytes.error) || "fetch_failed" };
  }
  let image;
  try {
    const mediaType = bytes.mediaType || "image/jpeg";
    image = await loadDataUrlImage(doc, `data:${mediaType};base64,${bytes.base64}`);
  } catch (_) {
    return { ok: false, error: "canvas_reconstruct_failed" };
  }
  let canvas;
  let ctx = null;
  try {
    canvas = doc.createElement("canvas");
    canvas.width = plan.width;
    canvas.height = plan.height;
    ctx = typeof canvas.getContext === "function" ? canvas.getContext("2d") : null;
  } catch (_) {
    ctx = null;
  }
  if (!ctx || typeof ctx.drawImage !== "function") {
    return { ok: false, error: "canvas_reconstruct_failed" };
  }
  try {
    ctx.drawImage(image, ...plan.args);
  } catch (_) {
    return { ok: false, error: "canvas_reconstruct_failed" };
  }
  let dataUrl = "";
  try {
    dataUrl = typeof canvas.toDataURL === "function" ? String(canvas.toDataURL("image/png") || "") : "";
  } catch (_) {
    dataUrl = "";
  }
  const comma = dataUrl.indexOf(",");
  if (!dataUrl.startsWith("data:image/") || comma === -1) {
    return { ok: false, error: "canvas_reconstruct_failed" };
  }
  const base64 = dataUrl.slice(comma + 1).trim();
  if (!base64) return { ok: false, error: "canvas_reconstruct_failed" };
  return {
    ok: true,
    base64,
    mediaType: "image/png",
    width: plan.width,
    height: plan.height,
  };
}
