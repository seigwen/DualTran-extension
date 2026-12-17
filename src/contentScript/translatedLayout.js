/**
 * DOM helpers for the bilingual line-break layout of <translated> blocks.
 *
 * The <translated> element keeps its identity (data-dualtran-block, class,
 * colors, events, registration). Its INNER structure changes to match
 * Immersive Translate's "dual" bilingual layout (plan 145):
 *
 *   block form:
 *     <translated data-dualtran-layout="block">
 *       <br class="dualtran-layout-br">
 *       <span class="dualtran-layout-box" style="display:inline-block; ...">
 *         <span class="dualtran-google">...</span>
 *         <span class="dualtran-ai" style="display:none">...</span>
 *       </span>
 *     </translated>
 *
 *   inline form (smart line break for short paragraphs):
 *     <translated data-dualtran-layout="inline">
 *       <span class="dualtran-inline-gap" aria-hidden="true">&nbsp;&nbsp;</span>
 *       <span class="dualtran-layout-box" style="display:inline">
 *         ... engine spans ...
 *       </span>
 *     </translated>
 *
 * The outer element is displayed as inline (shown) / none (hidden) by
 * showTranslatedElement / hideTranslatedElement. The block box is an
 * inline-block with 8px vertical margins and no padding, so it shrinks to fit
 * short translations and fills the available width for long ones.
 */

export const LAYOUT_BLOCK = "block";
export const LAYOUT_INLINE = "inline";

const BR_CLASS = "dualtran-layout-br";
const GAP_CLASS = "dualtran-inline-gap";
const BOX_CLASS = "dualtran-layout-box";
const GOOGLE_CLASS = "dualtran-google";
const AI_CLASS = "dualtran-ai";
const BLOCK_MARGIN = "8px";

function ownerDocumentOf(element) {
  return (
    element?.ownerDocument ||
    (typeof document !== "undefined" ? document : null)
  );
}

function findDirectChildByClass(parent, className) {
  if (!parent || !parent.children) return null;
  for (const child of parent.children) {
    if (child.classList && child.classList.contains(className)) return child;
  }
  return null;
}

function createScaffoldSpan(doc, className) {
  const span = doc.createElement("span");
  span.className = className;
  return span;
}

/**
 * Return the layout box child of a <translated> element, if present.
 *
 * @param {Element|null} translatedElement
 * @returns {Element|null}
 */
export function getTranslatedLayoutBox(translatedElement) {
  return findDirectChildByClass(translatedElement, BOX_CLASS);
}

function applyBoxStyle(box, inline) {
  if (inline) {
    box.style.display = "inline";
    box.style.marginTop = "";
    box.style.marginBottom = "";
    box.style.marginLeft = "";
    box.style.marginRight = "";
    box.style.padding = "";
    return;
  }
  box.style.display = "inline-block";
  box.style.marginTop = BLOCK_MARGIN;
  box.style.marginBottom = BLOCK_MARGIN;
  box.style.marginLeft = "0";
  box.style.marginRight = "0";
  box.style.padding = "0";
}

/**
 * Prepare (idempotently) the inner layout structure of a <translated> element.
 *
 * Existing engine spans (flat legacy children or already boxed) are preserved
 * with their node identity and moved into the box. The mode can be switched
 * back and forth; only the <br> / gap scaffold and box styles change.
 *
 * @param {Element} translatedElement
 * @param {{ inline?: boolean }} [options]
 * @returns {Element|null} the layout box
 */
export function prepareTranslatedLayout(translatedElement, { inline = false } = {}) {
  if (!translatedElement || !translatedElement.style) return null;
  const doc = ownerDocumentOf(translatedElement);
  if (!doc) return null;

  let box = getTranslatedLayoutBox(translatedElement);
  if (!box) {
    box = createScaffoldSpan(doc, BOX_CLASS);
    translatedElement.appendChild(box);
  }

  // Move any non-scaffold direct children (legacy flat engine spans, re-sorted
  // text nodes cloned by old code paths) into the box, preserving their order.
  const strays = [];
  for (const child of Array.from(translatedElement.childNodes)) {
    if (child === box) continue;
    if (child.nodeType === 1) {
      if (child.classList && child.classList.contains(BR_CLASS)) continue;
      if (child.classList && child.classList.contains(GAP_CLASS)) continue;
    }
    strays.push(child);
  }
  for (const stray of strays) {
    box.appendChild(stray);
  }

  let br = findDirectChildByClass(translatedElement, BR_CLASS);
  let gap = findDirectChildByClass(translatedElement, GAP_CLASS);

  if (inline) {
    if (br && br.parentNode) br.parentNode.removeChild(br);
    if (!gap) {
      gap = createScaffoldSpan(doc, GAP_CLASS);
      gap.setAttribute("aria-hidden", "true");
      gap.textContent = "\u00a0\u00a0";
    }
    if (translatedElement.firstChild !== gap) {
      translatedElement.insertBefore(gap, translatedElement.firstChild);
    }
    if (gap.nextSibling !== box) {
      translatedElement.insertBefore(box, gap.nextSibling);
    }
  } else {
    if (gap && gap.parentNode) gap.parentNode.removeChild(gap);
    if (!br) {
      br = doc.createElement("br");
      br.className = BR_CLASS;
    }
    if (translatedElement.firstChild !== br) {
      translatedElement.insertBefore(br, translatedElement.firstChild);
    }
    if (br.nextSibling !== box) {
      translatedElement.insertBefore(box, br.nextSibling);
    }
  }

  applyBoxStyle(box, inline);
  translatedElement.dataset.dualtranLayout = inline ? LAYOUT_INLINE : LAYOUT_BLOCK;
  return box;
}

/**
 * Find or create the Google/AI engine spans inside the layout box.
 *
 * @param {Element} translatedElement
 * @returns {{ googleSpan: Element, aiSpan: Element, box: Element }}
 */
export function getOrCreateEngineSpans(translatedElement) {
  const doc = ownerDocumentOf(translatedElement);
  let box = getTranslatedLayoutBox(translatedElement);
  if (!box) {
    box = prepareTranslatedLayout(translatedElement, { inline: false });
  }

  let googleSpan = findDirectChildByClass(box, GOOGLE_CLASS);
  if (!googleSpan) {
    googleSpan = createScaffoldSpan(doc, GOOGLE_CLASS);
    box.appendChild(googleSpan);
  }

  let aiSpan = findDirectChildByClass(box, AI_CLASS);
  if (!aiSpan) {
    aiSpan = createScaffoldSpan(doc, AI_CLASS);
    aiSpan.style.display = "none";
    box.appendChild(aiSpan);
  }

  return { googleSpan, aiSpan, box };
}

/**
 * Show a <translated> container as an inline wrapper.
 *
 * @param {Element|null} translatedElement
 */
export function showTranslatedElement(translatedElement) {
  if (translatedElement?.style) translatedElement.style.display = "inline";
}

/**
 * Hide a <translated> container.
 *
 * @param {Element|null} translatedElement
 */
export function hideTranslatedElement(translatedElement) {
  if (translatedElement?.style) translatedElement.style.display = "none";
}

/**
 * Resolve the owning <translated> container for an engine span. Engine spans
 * now live inside the layout box, so `span.parentNode` is NOT the container.
 *
 * @param {Node|null} span
 * @returns {Element|null}
 */
export function getTranslatedContainerForSpan(span) {
  if (!span) return null;
  if (typeof span.closest === "function") {
    try {
      return span.closest("translated");
    } catch (_) {
      // Fall through to manual walk.
    }
  }
  let node = span.parentNode;
  while (node) {
    if (node.nodeName && node.nodeName.toLowerCase() === "translated") {
      return node;
    }
    node = node.parentNode;
  }
  return null;
}

/**
 * Toggle visibility of an engine span while respecting the layout form:
 * block-form spans keep the historical "block" display; inline-form spans
 * must stay inline or they break the same-line layout.
 *
 * @param {Element|null} span
 * @param {boolean} visible
 * @param {Element|null} [translatedElement]
 */
export function setEngineSpanVisible(span, visible, translatedElement) {
  if (!span || !span.style) return;
  if (!visible) {
    span.style.display = "none";
    return;
  }
  const container = translatedElement || getTranslatedContainerForSpan(span);
  const layout = container?.dataset?.dualtranLayout;
  span.style.display = layout === LAYOUT_INLINE ? "inline" : "block";
}
