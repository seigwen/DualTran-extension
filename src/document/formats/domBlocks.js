/**
 * Deterministic DOM block collection shared by the HTML and EPUB adapters.
 * Works on HTML documents and XHTML (XML) documents alike.
 */

export const BLOCK_TAGS = new Set([
  "p", "h1", "h2", "h3", "h4", "h5", "h6", "li", "blockquote", "td", "th",
  "dt", "dd", "figcaption", "caption", "pre",
]);

export const EXCLUDED_TAGS = new Set([
  "script", "style", "noscript", "template", "code", "pre", "textarea", "svg", "canvas", "head", "title", "meta", "link",
]);

export const INLINE_TAGS = new Set([
  "a", "b", "strong", "em", "i", "u", "s", "code", "span", "sub", "sup", "mark", "small", "abbr", "cite", "q", "bdi", "bdo",
]);

export const TRANSLATION_CLASS = "dualtran-translation";
export const TRANSLATION_STYLE =
  ".dualtran-translation{display:block;color:#666;font-size:.92em;font-weight:400;margin:.15em 0 .65em;line-height:1.5;}";

export function tagNameOf(node) {
  return String(node?.localName || node?.tagName || "").toLowerCase();
}

function isExcludedElement(el) {
  const tag = tagNameOf(el);
  if (EXCLUDED_TAGS.has(tag)) return true;
  const attr = el.getAttribute && (el.getAttribute("translate") || "");
  if (String(attr).toLowerCase() === "no") return true;
  const cls = el.getAttribute && (el.getAttribute("class") || "");
  if (/(^|\s)notranslate(\s|$)/i.test(cls)) return true;
  return false;
}

export function hasExcludedAncestor(node, stopAt) {
  let el = node?.parentElement || node?.parentNode;
  while (el && el !== stopAt) {
    if (el.nodeType === 1 && isExcludedElement(el)) return true;
    el = el.parentElement || el.parentNode;
  }
  return false;
}

/** Collect block elements that own translatable text, in document order. */
export function collectHtmlBlocks(doc) {
  const root = doc.body || doc.documentElement;
  if (!root) return [];
  const docRef = doc;
  const walker = docRef.createTreeWalker(root, 4 /* SHOW_TEXT */);
  const blocks = [];
  const seen = new Set();
  let node = walker.nextNode();
  while (node) {
    if (node.nodeValue && node.nodeValue.trim() && !hasExcludedAncestor(node, root)) {
      let block = null;
      let el = node.parentElement;
      while (el && el !== root) {
        if (BLOCK_TAGS.has(tagNameOf(el))) {
          block = el;
          break;
        }
        el = el.parentElement;
      }
      if (!block) {
        el = node.parentElement;
        while (el && el.parentElement && el.parentElement !== root) el = el.parentElement;
        if (el && el !== root && el.parentElement === root) block = el;
      }
      if (block && !seen.has(block)) {
        seen.add(block);
        const text = String(block.textContent || "").replace(/\s+/g, " ").trim();
        if (text) blocks.push({ el: block, tag: tagNameOf(block), text });
      }
    }
    node = walker.nextNode();
  }
  return blocks;
}

/** Text nodes directly owned by `block` (skips nested block elements and excluded spans). */
export function collectBlockTextNodes(block) {
  const out = [];
  if (!block) return out;
  const doc = block.ownerDocument;
  const walker = doc.createTreeWalker(block, 4 /* SHOW_TEXT */);
  let node = walker.nextNode();
  while (node) {
    const value = node.nodeValue || "";
    if (value.trim()) {
      let el = node.parentElement;
      let nested = false;
      while (el && el !== block) {
        if (BLOCK_TAGS.has(tagNameOf(el)) || (el.nodeType === 1 && isExcludedElement(el))) {
          nested = true;
          break;
        }
        el = el.parentElement;
      }
      if (!nested) out.push(node);
    }
    node = walker.nextNode();
  }
  return out;
}

export function blockHasInlineElement(block) {
  if (!block || !block.querySelectorAll) return false;
  const nodes = block.querySelectorAll("*");
  for (const el of nodes) {
    if (BLOCK_TAGS.has(tagNameOf(el))) continue;
    if (INLINE_TAGS.has(tagNameOf(el))) return true;
  }
  return false;
}

export function injectTranslationStyle(doc) {
  if (!doc || !doc.documentElement) return;
  const head = doc.head || doc.getElementsByTagName("head")[0] || doc.documentElement;
  if (!head) return;
  const existing = head.querySelector ? head.querySelector("style[data-dualtran-doc-style]") : null;
  const style = doc.createElementNS ? doc.createElementNS(head.namespaceURI || "http://www.w3.org/1999/xhtml", "style") : doc.createElement("style");
  if (existing) return;
  style.setAttribute("data-dualtran-doc-style", "1");
  style.textContent = TRANSLATION_STYLE;
  head.appendChild(style);
}

function createTranslationElement(doc, sourceBlock, text) {
  const tag = tagNameOf(sourceBlock);
  let el;
  if (tag === "li" || tag === "td" || tag === "th" || tag === "dd" || tag === "dt") {
    // Keep the bullet/cell structure: append a block inside the item.
    el = doc.createElementNS ? doc.createElementNS(sourceBlock.namespaceURI || "http://www.w3.org/1999/xhtml", "div") : doc.createElement("div");
    el.setAttribute("class", TRANSLATION_CLASS);
    el.textContent = text;
    sourceBlock.appendChild(el);
    return;
  }
  el = doc.createElementNS ? doc.createElementNS(sourceBlock.namespaceURI || "http://www.w3.org/1999/xhtml", tag) : doc.createElement(tag);
  el.setAttribute("class", TRANSLATION_CLASS);
  el.textContent = text;
  sourceBlock.parentNode.insertBefore(el, sourceBlock.nextSibling);
}

/**
 * Apply translations onto a parsed DOM (which should be a fresh clone).
 * `segments` must come from the same document with blockIndex/textNodeIndex meta.
 */
export function applyTranslationsToDom(doc, segments, { mode = "bilingual" } = {}) {
  const blocks = collectHtmlBlocks(doc);
  injectTranslationStyle(doc);
  const byBlock = new Map();
  for (const seg of segments) {
    const bi = seg.meta?.blockIndex;
    if (bi === undefined) continue;
    if (!byBlock.has(bi)) byBlock.set(bi, []);
    byBlock.get(bi).push(seg);
  }
  const inlineSegments = segments.some((s) => s.meta?.kind === "inline");

  if (inlineSegments && mode === "translation") {
    for (const [bi, blockSegs] of byBlock.entries()) {
      const block = blocks[bi];
      if (!block) continue;
      const textNodes = collectBlockTextNodes(block.el);
      for (const seg of blockSegs) {
        const idx = seg.meta?.textNodeIndex;
        if (idx === undefined || !textNodes[idx]) continue;
        const out = seg.status === "failed" ? seg.text : seg.translation || seg.text;
        textNodes[idx].nodeValue = out;
      }
    }
    return doc;
  }

  // Block-level path (also the bilingual fallback for inline-parsed segments).
  for (const [bi, blockSegs] of byBlock.entries()) {
    const block = blocks[bi];
    if (!block) continue;
    if (mode === "translation") {
      const text = blockSegs.map((s) => (s.status === "failed" ? s.text : s.translation || s.text)).join(" ");
      block.el.textContent = text;
    } else {
      const text = blockSegs.map((s) => (s.status === "failed" ? "" : s.translation || "")).filter(Boolean).join(" ");
      if (!text) continue;
      createTranslationElement(doc, block.el, text);
    }
  }
  return doc;
}
