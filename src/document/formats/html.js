/**
 * HTML document adapter (plan 180 P1/P2).
 */

import { decodeText, exportedFileName, wrapHtmlDocument } from "./util.js";
import { createSegment, shouldSkipSegment } from "../../core/document/segments.js";
import {
  applyTranslationsToDom,
  blockHasInlineElement,
  collectBlockTextNodes,
  collectHtmlBlocks,
} from "./domBlocks.js";

function parseHtmlString(raw) {
  return new DOMParser().parseFromString(raw, "text/html");
}

export function parseHtml(buffer, { options = {} } = {}) {
  const raw = decodeText(buffer);
  const dom = parseHtmlString(raw);
  const blocks = collectHtmlBlocks(dom);
  const inlineMode = options.documentTranslationDisplayMode === "translation";
  const segments = [];
  blocks.forEach((block, blockIndex) => {
    if (inlineMode && blockHasInlineElement(block.el)) {
      const nodes = collectBlockTextNodes(block.el);
      nodes.forEach((node, textNodeIndex) => {
        const text = String(node.nodeValue || "").replace(/\s+/g, " ").trim();
        if (!text) return;
        const seg = createSegment(`s${segments.length}`, text, {
          kind: "inline",
          blockIndex,
          textNodeIndex,
          sourceText: text,
          tag: block.tag,
        });
        if (shouldSkipSegment(text)) seg.status = "skipped";
        segments.push(seg);
      });
      if (nodes.length === 0) {
        const seg = createSegment(`s${segments.length}`, block.text, { kind: "block", blockIndex, sourceText: block.text, tag: block.tag });
        if (shouldSkipSegment(block.text)) seg.status = "skipped";
        segments.push(seg);
      }
    } else {
      const seg = createSegment(`s${segments.length}`, block.text, {
        kind: "block",
        blockIndex,
        sourceText: block.text,
        tag: block.tag,
      });
      if (shouldSkipSegment(block.text)) seg.status = "skipped";
      segments.push(seg);
    }
  });
  return {
    format: "html",
    segments,
    doc: { raw, inlineMode },
    meta: { blockCount: blocks.length, charCount: raw.length },
    warnings: [],
  };
}

function buildHtml(parsed, segments, { mode = "bilingual" } = {}) {
  const dom = parseHtmlString(parsed.doc.raw);
  applyTranslationsToDom(dom, segments, { mode });
  const doctype = dom.doctype ? `<!DOCTYPE ${dom.doctype.name}>\n` : "<!DOCTYPE html>\n";
  return `${doctype}${dom.documentElement.outerHTML}`;
}

export function previewHtmlDocument(parsed, segments, { mode = "bilingual", title = "HTML" } = {}) {
  const html = buildHtml(parsed, segments, { mode });
  void title;
  return html;
}

export function exportHtml(parsed, segments, { mode = "bilingual", fileName = "document.html" } = {}) {
  const html = buildHtml(parsed, segments, { mode });
  return {
    blob: new Blob([html], { type: "text/html;charset=utf-8" }),
    fileName: exportedFileName(fileName, mode, "html"),
    mime: "text/html",
  };
}

export function previewHtmlFallback(parsed, segments, { mode = "bilingual", title = "HTML" } = {}) {
  return previewHtmlDocument(parsed, segments, { mode, title }) || wrapHtmlDocument(title, "");
}
