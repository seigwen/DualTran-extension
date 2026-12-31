/**
 * Plain text (TXT) document adapter (plan 180 P1).
 */

import {
  decodeText,
  escapeHtml,
  exportedFileName,
  textOfSegment,
  translationMap,
  wrapHtmlDocument,
} from "./util.js";
import { createSegment, shouldSkipSegment } from "../../core/document/segments.js";

function splitParagraphs(text, blankLinesOnly) {
  const normalized = String(text ?? "").replace(/\r\n?/g, "\n");
  if (blankLinesOnly) {
    return normalized
      .split(/\n\s*\n+/)
      .map((p) => p.replace(/\n+/g, " ").trim())
      .filter(Boolean);
  }
  return normalized
    .split(/\n+/)
    .map((p) => p.trim())
    .filter(Boolean);
}

export function parseTxt(buffer, { options = {} } = {}) {
  const raw = decodeText(buffer);
  const paragraphs = splitParagraphs(raw, options.documentTranslationTxtBlankLines === true);
  const segments = [];
  paragraphs.forEach((text, index) => {
    const id = `s${segments.length}`;
    const segment = createSegment(id, text, { index, sourceText: text });
    if (shouldSkipSegment(text)) segment.status = "skipped";
    segments.push(segment);
  });
  return { format: "txt", segments, doc: { paragraphs }, meta: { paragraphCount: paragraphs.length }, warnings: [] };
}

function renderParagraphs(parsed, segments, mode) {
  const map = translationMap(segments);
  return parsed.segments.map((seg) => {
    const source = parsed.doc.paragraphs[seg.meta.index] ?? seg.text;
    const trans = map.get(seg.id) || "";
    return { source, trans };
  }).filter((p) => mode === "translation" || p.source.length > 0);
}

export function previewTxtHtml(parsed, segments, { mode = "bilingual", title = "TXT" } = {}) {
  const list = renderParagraphs(parsed, segments, mode);
  const body = list.map(({ source, trans }) => {
    if (mode === "translation") {
      return `<p class="dt-trans-only">${escapeHtml(trans || source)}</p>`;
    }
    return `<p class="dt-src">${escapeHtml(source)}</p><p class="dt-trans">${escapeHtml(trans || "")}</p>`;
  }).join("\n");
  return wrapHtmlDocument(title, body);
}

export function exportTxt(parsed, segments, { mode = "bilingual", fileName = "document.txt" } = {}) {
  const list = renderParagraphs(parsed, segments, mode);
  let text;
  if (mode === "translation") {
    text = list.map((p) => p.trans || p.source).join("\n\n") + "\n";
  } else {
    text = list.map((p) => `${p.source}\n${p.trans || ""}`.trimEnd()).join("\n\n") + "\n";
  }
  return {
    blob: new Blob([text], { type: "text/plain;charset=utf-8" }),
    fileName: exportedFileName(fileName, mode, "txt"),
    mime: "text/plain",
  };
}

export function exportTxtHtml(parsed, segments, { mode = "bilingual", fileName = "document.txt" } = {}) {
  return {
    blob: new Blob([previewTxtHtml(parsed, segments, { mode, title: fileName })], { type: "text/html" }),
    fileName: exportedFileName(fileName, mode, "html"),
    mime: "text/html",
  };
}
