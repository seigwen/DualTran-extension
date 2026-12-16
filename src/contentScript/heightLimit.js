/**
 * Release height limits on ancestors of a translated block.
 *
 * addTranslatedContent appends a block-level <translated> element inside the
 * source text's container. Sites often clamp that container (fixed height,
 * max-height or line-clamp), which would clip the translation, so those
 * ancestors receive the unlimit-height classes.
 *
 * Applying height:auto !important to every ancestor breaks app-shell layouts:
 * a viewport-filling shell (h-dvh / h-full with overflow clip/hidden) grows to
 * its content height, the inner scroll container loses its scroll range, and
 * body overflow hidden/clip leaves wheel and keyboard scrolling dead.
 *
 * Rules:
 * - Stop at scroll containers (overflow-y scroll/auto): their height defines
 *   the scroll range.
 * - Stop at a viewport-filling layout shell: releasing its height lets the
 *   whole app grow past the viewport.
 * - Only release ancestors whose content is actually height-limited
 *   (max-height / line-clamp) or overflowing their box.
 */

const VIEWPORT_SHELL_TOLERANCE_PX = 2;

function isHeightLimited(node, style) {
  const maxHeight = style.maxHeight;
  if (maxHeight && maxHeight !== "none") return true;
  const lineClamp =
    style.webkitLineClamp ||
    (typeof style.getPropertyValue === "function" ? style.getPropertyValue("-webkit-line-clamp") : "");
  if (lineClamp && lineClamp !== "none" && lineClamp !== "") return true;
  return node.scrollHeight > node.clientHeight + 1;
}

/**
 * Walk from a translated element's parent up to (but not through) the document
 * body and add the unlimit-height classes only where they are needed.
 *
 * @param {Element} translatedElement - The inserted <translated> element.
 * @param {number} [viewportHeight] - Viewport height override for tests.
 */
export function releaseAncestorHeightLimits(translatedElement, viewportHeight) {
  const viewport = typeof viewportHeight === "number" ? viewportHeight : window.innerHeight;
  let node = translatedElement?.parentNode;
  let steps = 0;
  while (node && node.nodeType === 1 && steps < 500) {
    steps++;
    const tagName = node.nodeName;
    if (tagName === "BODY" || tagName === "HTML") break;

    let style;
    try {
      style = window.getComputedStyle(node);
    } catch (e) {
      break;
    }
    if (!style) break;

    const overflowY = style.overflowY;
    if (overflowY === "auto" || overflowY === "scroll") break;

    const rect = node.getBoundingClientRect ? node.getBoundingClientRect() : null;
    const height = rect ? rect.height : 0;
    if (viewport > 0 && Math.abs(height - viewport) <= VIEWPORT_SHELL_TOLERANCE_PX) break;

    if (isHeightLimited(node, style)) {
      node.classList?.add?.("unlimit-height");
      node.classList?.add?.("unlimit-height-2");
    }

    node = node.parentNode || node.parentElement;
  }
}
