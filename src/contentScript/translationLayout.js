/**
 * Layout helper for <translated> blocks (newLine mode).
 *
 * A <translated> element appended to a horizontal flex container
 * (flex / inline-flex with flex-direction row or row-reverse) or a grid
 * container becomes a flex/grid item. The browser then lays it out beside
 * the container's existing items and shrinks it into the leftover row width,
 * so a long translation is squeezed into a narrow column. This helper moves
 * the <translated> element after the offending container (climbing nested
 * row-flex / grid / display:contents ancestors) until it reaches a safe
 * block or vertical-flex ancestor.
 *
 * Only the extension's own <translated> node is moved; host page elements and
 * their styles are never modified. Source typography (font size/family/weight/
 * style/line height/letter spacing) is carried over because the new parent may
 * inherit a different font. Text alignment and padding are intentionally not
 * copied: buttons carry a user-agent center alignment that would misalign the
 * translation, and padding would make the translation indent inconsistent
 * with sibling blocks.
 */

const TYPOGRAPHY_PROPERTIES = [
  "fontSize",
  "fontFamily",
  "fontWeight",
  "fontStyle",
  "lineHeight",
  "letterSpacing",
];

// Fixed icon/avatar boxes (logos, initials) are too small to host a relocated
// block; moving the translation out of them would orphan it on the page.
const TINY_BOX_MAX_SIZE = 32;

const MAX_CLIMB_STEPS = 100;

function resolveComputedStyle(element, getComputedStyleFn) {
  if (typeof getComputedStyleFn === "function") {
    return getComputedStyleFn(element) || null;
  }
  const view = element?.ownerDocument?.defaultView;
  if (!view || typeof view.getComputedStyle !== "function") return null;
  return view.getComputedStyle(element);
}

/**
 * Whether a container lays its direct children out as horizontal
 * flex/grid items (or as if the container did not exist, for
 * display:contents).
 *
 * @param {CSSStyleDeclaration|null} style
 * @returns {boolean}
 */
function isCompressingContainer(style) {
  if (!style) return false;
  const display = style.display || "";
  if (display === "contents") return true;
  if (display === "grid" || display === "inline-grid") return true;
  if (display === "flex" || display === "inline-flex") {
    const direction = style.flexDirection || "row";
    return direction === "row" || direction === "row-reverse";
  }
  return false;
}

function isTinyFixedBox(element) {
  if (!element || typeof element.getBoundingClientRect !== "function") {
    return false;
  }
  const rect = element.getBoundingClientRect();
  if (!rect) return false;
  const width = rect.width || 0;
  const height = rect.height || 0;
  return (
    width > 0 &&
    height > 0 &&
    width <= TINY_BOX_MAX_SIZE &&
    height <= TINY_BOX_MAX_SIZE
  );
}

function nextInsertionReference(parent) {
  let ref = parent.nextSibling;
  while (
    ref &&
    ref.nodeType === 1 &&
    ref.nodeName &&
    ref.nodeName.toLowerCase() === "translated"
  ) {
    ref = ref.nextSibling;
  }
  return ref;
}

/**
 * Relocate a translated element out of horizontal flex / grid containers so it
 * is laid out as a full-width block instead of a squeezed flex/grid item.
 *
 * @param {Element|null} translatedElement - the inserted <translated> element
 * @param {Function} [getComputedStyleFn] - optional cached computed-style getter
 * @returns {boolean} true when the element was moved
 */
export function relocateTranslatedElementForLayout(
  translatedElement,
  getComputedStyleFn
) {
  const originalParent = translatedElement?.parentElement;
  if (!originalParent) return false;
  if (isTinyFixedBox(originalParent)) return false;

  const originalStyle = resolveComputedStyle(originalParent, getComputedStyleFn);
  const savedTypography = {};
  for (const property of TYPOGRAPHY_PROPERTIES) {
    savedTypography[property] = originalStyle ? originalStyle[property] : "";
  }

  let moved = false;
  let node = translatedElement;
  for (let steps = 0; steps < MAX_CLIMB_STEPS; steps++) {
    const parent = node.parentElement;
    if (!parent) break;
    const doc = parent.ownerDocument;
    if (parent === doc?.body || parent === doc?.documentElement) break;
    const style = resolveComputedStyle(parent, getComputedStyleFn);
    if (!isCompressingContainer(style)) break;
    const grandParent = parent.parentNode;
    if (!grandParent) break;
    grandParent.insertBefore(node, nextInsertionReference(parent));
    moved = true;
  }

  if (moved) {
    for (const property of TYPOGRAPHY_PROPERTIES) {
      const value = savedTypography[property];
      if (value) {
        try {
          translatedElement.style[property] = value;
        } catch (_) {
          // Ignore read-only style properties on exotic documents.
        }
      }
    }
  }

  return moved;
}
