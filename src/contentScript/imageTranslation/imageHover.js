/**
 * Hover-shortcut bridge for image translation (plan 152 P1).
 *
 * Reuses the existing "double-press Ctrl over the mouse target" gesture in
 * showTranslated.js. The image-translation controller registers a handler
 * only while `imageTranslationEnabled` is on; the handler returns true when it
 * took over the gesture (hovered element or its ancestor is a large image).
 */

let hoverHandler = null;

export function setImageHoverHandler(handler) {
  hoverHandler = typeof handler === "function" ? handler : null;
}

/**
 * Find the hovered <img> (the element itself or its closest image ancestor)
 * when it is at least `minSize` square. Returns null otherwise.
 */
export function findHoveredImage(elements, minSize = 100) {
  if (!elements || typeof elements.length !== "number" || elements.length === 0) return null;
  for (let i = elements.length - 1; i >= 0; i--) {
    const el = elements[i];
    if (!el || typeof el !== "object") continue;
    let img = null;
    if (el.tagName === "IMG") img = el;
    else if (typeof el.closest === "function") img = el.closest("img");
    if (!img) continue;
    const width = Number(img.naturalWidth || img.width) || 0;
    const height = Number(img.naturalHeight || img.height) || 0;
    return width >= minSize && height >= minSize ? img : null;
  }
  return null;
}

/** Try to route the double-Ctrl hover gesture to image translation. */
export function tryTranslateHoveredImage(elements) {
  if (!hoverHandler) return false;
  try {
    return hoverHandler(elements) === true;
  } catch (_) {
    return false;
  }
}
