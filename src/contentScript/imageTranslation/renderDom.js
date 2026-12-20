/**
 * DOM integration for image translation (plan 152 P1).
 *
 * Renders translated blocks onto a canvas built from the fetched image bytes
 * and swaps the original `<img>` for a clone showing the translated picture.
 * The original element is never mutated beyond `display:none` — restoring
 * removes the clone, revokes the blob URL and restores the original display.
 */

import { drawImageBlocks } from "../../core/imageTranslation/render.js";

export const TRANSLATED_IMAGE_CLASS = "dualtran-img-translated";

/**
 * Clone the original <img> and point it at the translated image URL.
 * `srcset`/`sizes` are stripped so the browser keeps using our `src`.
 */
export function createTranslatedImageClone(doc, img, url) {
  const clone = img.cloneNode(false);
  // A duplicate id breaks site CSS/JS that addresses the original image.
  clone.removeAttribute("id");
  clone.removeAttribute("srcset");
  clone.removeAttribute("sizes");
  clone.removeAttribute("data-src");
  clone.removeAttribute("data-srcset");
  clone.removeAttribute("loading");
  if (typeof clone.classList !== "undefined") {
    clone.classList.add(TRANSLATED_IMAGE_CLASS);
  } else {
    clone.setAttribute("class", `${clone.getAttribute("class") || ""} ${TRANSLATED_IMAGE_CLASS}`.trim());
  }
  clone.setAttribute("data-dualtran-image-translation", "1");
  clone.setAttribute("translate", "no");
  clone.setAttribute("src", url);
  // Back-reference so hover/tools/clicks on the visible clone address the
  // original image's translation state (state lives on the original).
  clone.dualtranOriginalImage = img;
  return clone;
}

/**
 * Insert the translated clone after the original image and hide the original.
 * Returns the state record used by `restoreTranslatedImage`.
 */
export function applyTranslatedImage({ doc, img, url }) {
  const previous = img.dualtranImageState;
  if (previous) restoreTranslatedImage({ img, state: previous });
  const state = {
    clone: null,
    blobUrl: url,
    originalDisplay: img.style.display,
  };
  const clone = createTranslatedImageClone(doc, img, url);
  state.clone = clone;
  if (img.parentNode) {
    img.parentNode.insertBefore(clone, img.nextSibling);
  }
  img.style.display = "none";
  img.dualtranImageState = state;
  return state;
}

/** Swap the displayed translated image to a new URL (retranslate). */
export function replaceTranslatedImageUrl({ img, state, url, URLImpl }) {
  if (state && state.blobUrl && URLImpl && typeof URLImpl.revokeObjectURL === "function") {
    try {
      URLImpl.revokeObjectURL(state.blobUrl);
    } catch (_) {
      /* ignore */
    }
  }
  if (state && state.clone) state.clone.setAttribute("src", url);
  if (state) state.blobUrl = url;
  if (img) img.dualtranImageState = state;
  return state;
}

/** Remove the clone, revoke its blob URL and restore the original image. */
export function restoreTranslatedImage({ img, state, URLImpl }) {
  if (!state) return;
  if (state.clone && state.clone.parentNode) state.clone.parentNode.removeChild(state.clone);
  if (state.blobUrl && URLImpl && typeof URLImpl.revokeObjectURL === "function") {
    try {
      URLImpl.revokeObjectURL(state.blobUrl);
    } catch (_) {
      /* ignore */
    }
  }
  if (state.originalDisplay !== undefined && state.originalDisplay !== null) {
    img.style.display = state.originalDisplay;
  }
  state.clone = null;
  state.blobUrl = null;
  if (img.dualtranImageState === state) delete img.dualtranImageState;
}

function loadDataUrlImage(doc, dataUrl) {
  return new Promise((resolve, reject) => {
    const image = doc.createElement("img");
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("image_load_failed"));
    image.src = dataUrl;
  });
}

function canvasToBlob(canvas) {
  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error("blob_failed"));
      }, "image/png");
    } catch (error) {
      reject(error);
    }
  });
}

/**
 * Render the source image + translated blocks into a blob URL.
 * @returns {Promise<{ok: boolean, url?: string, width?: number, height?: number, error?: string}>}
 */
export async function renderImageFromBase64({
  doc = document,
  base64,
  mediaType = "image/png",
  blocks,
  URLImpl = typeof URL !== "undefined" ? URL : null,
}) {
  if (typeof base64 !== "string" || !base64) return { ok: false, error: "invalid_image" };
  let image;
  try {
    image = await loadDataUrlImage(doc, `data:${mediaType || "image/png"};base64,${base64}`);
  } catch (_) {
    return { ok: false, error: "image_load_failed" };
  }
  const width = Number(image.naturalWidth || image.width) || 0;
  const height = Number(image.naturalHeight || image.height) || 0;
  if (!(width > 0) || !(height > 0)) return { ok: false, error: "image_load_failed" };
  const canvas = doc.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  let ctx = null;
  try {
    ctx = canvas.getContext("2d");
  } catch (_) {
    ctx = null;
  }
  if (!ctx) return { ok: false, error: "canvas_unavailable" };
  ctx.drawImage(image, 0, 0, width, height);
  let imageData = null;
  try {
    imageData = ctx.getImageData(0, 0, width, height);
  } catch (_) {
    imageData = null;
  }
  drawImageBlocks(ctx, { blocks, imageData, width, height });
  let blob;
  try {
    blob = await canvasToBlob(canvas);
  } catch (_) {
    return { ok: false, error: "blob_failed" };
  }
  if (!URLImpl || typeof URLImpl.createObjectURL !== "function") {
    return { ok: false, error: "blob_failed" };
  }
  return { ok: true, url: URLImpl.createObjectURL(blob), width, height };
}
