/**
 * DOM position helpers for the replaceOriginal-mode AI translation span.
 *
 * In replaceOriginal mode a block's AI translation lives in a
 * `.dualtran-aitranslatedtext-replacemode` span owned by the block anchor.
 * Appending that span to the anchor put it after trailing inline icons — on
 * GitHub's pagination the "Next" link is `Next<svg chevron-right/>`, so the
 * merged AI text rendered as "›Next" instead of "Next ›". The span must sit
 * where the source text was: before the first cleared node's top-level
 * ancestor inside the anchor.
 */

/**
 * Top-level ancestor of the first source node inside the anchor.
 * Returns null when no position reference can be resolved (caller appends).
 *
 * @param {Element} anchor - block anchor element
 * @param {Array<Node>} nodes - source text nodes the block cleared
 * @returns {Node|null}
 */
export function findReplaceModeInsertionReference(anchor, nodes) {
  if (!anchor) return null;
  const list = Array.isArray(nodes) ? nodes : [];
  const first = list.find((node) => node && node.parentNode);
  if (!first) return null;
  let current = first;
  while (current && current.parentNode && current.parentNode !== anchor) {
    current = current.parentNode;
  }
  if (current && current !== anchor && current.parentNode === anchor) {
    return current;
  }
  return null;
}

/**
 * Move an existing span to its source-text position when possible.
 *
 * @param {Element} span - replacemode AI span
 * @param {Element} anchor - block anchor element
 * @param {Array<Node>} nodes - source text nodes the block cleared
 * @returns {Element} span
 */
export function placeReplaceModeAiSpan(span, anchor, nodes) {
  if (!span || !anchor) return span;
  const reference = findReplaceModeInsertionReference(anchor, nodes);
  if (reference && reference !== span && reference.parentNode === anchor) {
    anchor.insertBefore(span, reference);
    return span;
  }
  if (span.parentNode !== anchor) {
    anchor.appendChild(span);
  }
  return span;
}

/**
 * Find the block's AI span or create it at the source-text position.
 *
 * @param {Element} anchor - block anchor element
 * @param {Array<Node>} nodes - source text nodes the block cleared
 * @returns {Element} the live AI span
 */
export function ensureReplaceModeAiSpan(anchor, nodes) {
  let span = anchor.querySelector(
    ":scope > .dualtran-aitranslatedtext-replacemode"
  );
  if (span) return span;
  const doc = anchor.ownerDocument;
  span = doc.createElement("span");
  span.classList.add("dualtran-aitranslatedtext-replacemode");
  const reference = findReplaceModeInsertionReference(anchor, nodes);
  if (reference && reference.parentNode === anchor) {
    anchor.insertBefore(span, reference);
  } else {
    anchor.appendChild(span);
  }
  return span;
}
