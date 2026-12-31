/**
 * DOCX adapter (plan 180 P1/P2) — body + tables + headers/footers/footnotes/endnotes.
 */

import JSZip from "jszip";
import { exportedFileName, escapeHtml, wrapHtmlDocument } from "./util.js";
import { createSegment, shouldSkipSegment } from "../../core/document/segments.js";

const W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

function localNameOf(el) {
  return String(el?.localName || el?.nodeName || "").split(":").pop();
}

function wEl(doc, name) {
  return doc.createElementNS(W_NS, `w:${name}`);
}

function descendantsByLocalName(root, name) {
  const out = [];
  const all = root.getElementsByTagName("*");
  for (const el of all) {
    if (localNameOf(el) === name) out.push(el);
  }
  return out;
}

function isInElement(el, ancestorLocalName) {
  let node = el.parentNode;
  while (node && node.nodeType === 1) {
    if (localNameOf(node) === ancestorLocalName) return true;
    node = node.parentNode;
  }
  return false;
}

function listDocxParts(zip) {
  const parts = ["word/document.xml"];
  const names = Object.keys(zip.files);
  const headers = names.filter((n) => /^word\/header\d*\.xml$/i.test(n)).sort();
  const footers = names.filter((n) => /^word\/footer\d*\.xml$/i.test(n)).sort();
  parts.push(...headers, ...footers);
  for (const extra of ["word/footnotes.xml", "word/endnotes.xml"]) {
    if (zip.file(extra)) parts.push(extra);
  }
  return parts;
}

function collectParagraphs(xmlDoc) {
  const paragraphs = descendantsByLocalName(xmlDoc.documentElement, "p");
  return paragraphs;
}

function paragraphText(p) {
  const texts = descendantsByLocalName(p, "t");
  let out = "";
  for (const t of texts) {
    if (isInElement(t, "del")) continue;
    out += t.textContent || "";
  }
  return out.replace(/\s+/g, " ").trim();
}

function paragraphStyle(p) {
  for (const child of Array.from(p.childNodes)) {
    if (child.nodeType !== 1 || localNameOf(child) !== "pPr") continue;
    for (const pr of Array.from(child.childNodes)) {
      if (pr.nodeType === 1 && localNameOf(pr) === "pStyle") {
        return pr.getAttribute("w:val") || pr.getAttributeNS(W_NS, "val") || "";
      }
    }
  }
  return "";
}

export async function parseDocx(buffer) {
  let zip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch (error) {
    const err = new Error("docx_invalid");
    err.code = "docx_invalid";
    throw err;
  }
  if (!zip.file("word/document.xml")) {
    const err = new Error("docx_invalid");
    err.code = "docx_invalid";
    throw err;
  }
  const parts = listDocxParts(zip);
  const partTexts = {};
  const segments = [];
  const parser = new DOMParser();

  for (const partName of parts) {
    const text = await zip.file(partName).async("string");
    partTexts[partName] = text;
    const xmlDoc = parser.parseFromString(text, "application/xml");
    const paragraphs = collectParagraphs(xmlDoc);
    paragraphs.forEach((p, paragraphIndex) => {
      if (isInElement(p, "del")) return;
      if (descendantsByLocalName(p, "instrText").length > 0) return;
      const text = paragraphText(p);
      if (!text) return;
      const seg = createSegment(`s${segments.length}`, text, {
        kind: "docx",
        part: partName,
        paragraphIndex,
        sourceText: text,
        style: paragraphStyle(p),
      });
      if (shouldSkipSegment(text)) seg.status = "skipped";
      segments.push(seg);
    });
  }

  return {
    format: "docx",
    segments,
    doc: { zip, partTexts, parts },
    meta: { partCount: parts.length, charCount: Object.values(partTexts).reduce((n, t) => n + t.length, 0) },
    warnings: [],
  };
}

function stripNumbering(pPr) {
  if (!pPr) return pPr;
  for (const child of Array.from(pPr.childNodes)) {
    if (child.nodeType === 1 && localNameOf(child) === "numPr") pPr.removeChild(child);
  }
  return pPr;
}

function buildTranslationParagraph(xmlDoc, sourceP, translation) {
  const p = wEl(xmlDoc, "p");
  for (const child of Array.from(sourceP.childNodes)) {
    if (child.nodeType === 1 && localNameOf(child) === "pPr") {
      const pPr = stripNumbering(child.cloneNode(true));
      p.appendChild(pPr);
      break;
    }
  }
  const runs = descendantsByLocalName(sourceP, "r");
  let rPr = null;
  for (const run of runs) {
    const hasText = descendantsByLocalName(run, "t").length > 0;
    if (!hasText) continue;
    for (const child of Array.from(run.childNodes)) {
      if (child.nodeType === 1 && localNameOf(child) === "rPr") {
        rPr = child.cloneNode(true);
        break;
      }
    }
    break;
  }
  const run = wEl(xmlDoc, "r");
  if (rPr) run.appendChild(rPr);
  const t = wEl(xmlDoc, "t");
  t.setAttribute("xml:space", "preserve");
  t.textContent = translation;
  run.appendChild(t);
  p.appendChild(run);
  return p;
}

function applyParagraphTranslations(xmlDoc, updatesByIndex, mode) {
  const paragraphs = collectParagraphs(xmlDoc);
  for (const [paragraphIndex, translation] of updatesByIndex.entries()) {
    const p = paragraphs[paragraphIndex];
    if (!p || !translation) continue;
    const texts = descendantsByLocalName(p, "t").filter((t) => !isInElement(t, "del"));
    if (!texts.length) continue;
    if (mode === "translation") {
      texts[0].textContent = translation;
      texts[0].setAttribute("xml:space", "preserve");
      for (let i = 1; i < texts.length; i += 1) texts[i].textContent = "";
    } else {
      const newP = buildTranslationParagraph(xmlDoc, p, translation);
      p.parentNode.insertBefore(newP, p.nextSibling);
    }
  }
}

export async function exportDocx(parsed, segments, { mode = "bilingual", fileName = "document.docx" } = {}) {
  const updatesByPart = new Map();
  for (const seg of segments) {
    if (!seg.translation || seg.status === "failed") continue;
    const part = seg.meta?.part;
    const idx = seg.meta?.paragraphIndex;
    if (!part || idx === undefined) continue;
    if (!updatesByPart.has(part)) updatesByPart.set(part, new Map());
    updatesByPart.get(part).set(idx, seg.translation);
  }
  const parser = new DOMParser();
  const serializer = new XMLSerializer();
  const zip = await JSZip.loadAsync(parsed.doc.zip === undefined ? new Uint8Array() : await parsed.doc.zip.generateAsync({ type: "uint8array" }));
  for (const [part, updates] of updatesByPart.entries()) {
    const source = parsed.doc.partTexts[part];
    if (!source) continue;
    const xmlDoc = parser.parseFromString(source, "application/xml");
    applyParagraphTranslations(xmlDoc, updates, mode);
    zip.file(part, serializer.serializeToString(xmlDoc));
  }
  const blob = await zip.generateAsync({ type: "blob", mimeType: DOCX_MIME });
  return {
    blob,
    fileName: exportedFileName(fileName, mode, "docx"),
    mime: DOCX_MIME,
  };
}

export function previewDocxHtml(parsed, segments, { mode = "bilingual", title = "DOCX" } = {}) {
  const bySeg = new Map(segments.map((seg) => [seg.id, seg]));
  const chunks = [];
  for (const seg of parsed.segments) {
    if (seg.status === "skipped" && !bySeg.get(seg.id)?.translation) continue;
    const live = bySeg.get(seg.id) || seg;
    const trans = live.translation || "";
    const isHeading = /heading/i.test(seg.meta?.style || "");
    const tag = isHeading ? "h2" : "p";
    if (mode === "translation") {
      chunks.push(`<${tag} class="dt-trans-only">${escapeHtml(trans || seg.text)}</${tag}>`);
    } else {
      chunks.push(`<${tag} class="dt-src">${escapeHtml(seg.text)}</${tag}>${trans ? `<p class="dt-trans">${escapeHtml(trans)}</p>` : ""}`);
    }
  }
  return wrapHtmlDocument(title, chunks.join("\n"));
}

export const DOCX_MIME_TYPE = DOCX_MIME;
