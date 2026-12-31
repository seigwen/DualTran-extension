/**
 * PDF adapter (plan 180 P1/P2) — text-layer extraction + reflow preview.
 * In-place page rendering lives in src/document/pdfInplaceView.js / pdfInplaceExport.js.
 */

import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";
import { escapeHtml, wrapHtmlDocument } from "./util.js";
import { createSegment, shouldSkipSegment } from "../../core/document/segments.js";
import {
  buildPdfBlocks,
  countEffectiveChars,
  isScannedText,
  parsePdfPageRange,
} from "../../core/document/pdfLayout.js";

export function configurePdfWorker(workerUrl) {
  if (workerUrl) pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;
}

function mapPdfError(error) {
  const name = String(error?.name || "");
  if (name === "PasswordException") {
    const err = new Error("pdf_encrypted");
    err.code = "pdf_encrypted";
    return err;
  }
  if (name === "InvalidPDFException") {
    const err = new Error("pdf_corrupt");
    err.code = "pdf_corrupt";
    return err;
  }
  const err = new Error("pdf_parse_failed");
  err.code = "pdf_parse_failed";
  err.detail = `${error?.name || ""}:${error?.message || String(error)}`;
  return err;
}

export async function openPdfDocument(buffer) {
  try {
    const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buffer) });
    return await loadingTask.promise;
  } catch (error) {
    throw mapPdfError(error);
  }
}

/** Extract page blocks (with normalized boxes) for the given page numbers. */
export async function extractPdfPageBlocks(pdfDocument, pages, { lineSpacing = 0 } = {}) {
  const pagesOut = [];
  for (const pageNumber of pages) {
    const page = await pdfDocument.getPage(pageNumber);
    const viewport = page.getViewport({ scale: 1 });
    const textContent = await page.getTextContent();
    const items = [];
    for (const item of textContent.items || []) {
      const str = String(item.str || "");
      if (!str.trim()) continue;
      const tx = pdfjsLib.Util.transform(viewport.transform, item.transform);
      const fontSize = Math.hypot(tx[2], tx[3]) || Number(item.height) || 10;
      const x = tx[4];
      const baselineY = tx[5];
      const top = baselineY - fontSize * 0.8;
      const width = Math.max(1, (Number(item.width) || fontSize * 0.5 * str.length) * viewport.scale);
      items.push({ str, x, y: top, width, height: fontSize, fontSize });
    }
    const blocks = buildPdfBlocks({
      items,
      pageWidth: viewport.width,
      pageHeight: viewport.height,
      lineSpacing,
    });
    pagesOut.push({
      page: pageNumber,
      width: viewport.width,
      height: viewport.height,
      blocks,
      effectiveChars: blocks.reduce((n, b) => n + countEffectiveChars(b.text), 0),
    });
  }
  return pagesOut;
}

export async function parsePdf(buffer, { fileName = "document.pdf", options = {}, pdfStyle = {} } = {}) {
  void fileName;
  const pdfDocument = await openPdfDocument(buffer);
  const pageCount = pdfDocument.numPages;
  const range = parsePdfPageRange(options.pdfPageRange || "", pageCount);
  if (!range.ok) {
    const err = new Error("invalid_range");
    err.code = "invalid_range";
    err.pageCount = pageCount;
    throw err;
  }
  const pagesOut = await extractPdfPageBlocks(pdfDocument, range.pages, { lineSpacing: pdfStyle.lineSpacing || 0 });
  const effectiveChars = pagesOut.reduce((n, p) => n + p.effectiveChars, 0);
  if (isScannedText(effectiveChars, pagesOut.length)) {
    const err = new Error("pdf_scanned");
    err.code = "pdf_scanned";
    err.pageCount = pageCount;
    err.selectedPages = range.pages;
    err.pdfDocument = pdfDocument;
    throw err;
  }

  const segments = [];
  const blocksByPage = new Map();
  for (const pageOut of pagesOut) {
    const pageBlocks = [];
    pageOut.blocks.forEach((block, blockIndex) => {
      const seg = createSegment(`s${segments.length}`, block.text, {
        kind: "pdf",
        page: pageOut.page,
        blockIndex,
        pdfKind: block.kind,
        box: block.box,
        sourceText: block.text,
      });
      if (shouldSkipSegment(block.text)) seg.status = "skipped";
      segments.push(seg);
      pageBlocks.push({ ...block, id: seg.id, segmentId: seg.id });
    });
    blocksByPage.set(pageOut.page, { page: pageOut.page, width: pageOut.width, height: pageOut.height, blocks: pageBlocks });
  }

  return {
    format: "pdf",
    segments,
    doc: {
      pdfDocument,
      pageCount,
      selectedPages: range.pages,
      pages: pagesOut,
      blocksByPage,
    },
    meta: { pageCount, selectedPageCount: range.pages.length, effectiveChars, pdfMode: options.documentTranslationPdfMode || "reflow" },
    warnings: [],
  };
}

/**
 * Rebuild a parsed-PDF object from stored OCR/vision page blocks (no re-parse).
 * `pages` are [{page,width,height,blocks}] as stored in the job record.
 */
export function buildParsedFromStoredPages({
  pdfDocument,
  pageCount,
  selectedPages,
  pages,
  ocr = false,
  vision = false,
}) {
  const pagesOut = [];
  const segments = [];
  const blocksByPage = new Map();
  for (const pageOut of pages || []) {
    const pageBlocks = [];
    (pageOut.blocks || []).forEach((block, blockIndex) => {
      const seg = createSegment(`s${segments.length}`, block.text, {
        kind: "pdf",
        page: pageOut.page,
        blockIndex,
        pdfKind: block.kind || "paragraph",
        box: block.box,
        sourceText: block.text,
        ocr: Boolean(ocr),
        vision: Boolean(vision),
      });
      if (shouldSkipSegment(block.text)) seg.status = "skipped";
      segments.push(seg);
      pageBlocks.push({ ...block, id: seg.id, segmentId: seg.id });
    });
    pagesOut.push({
      page: pageOut.page,
      width: pageOut.width,
      height: pageOut.height,
      blocks: pageBlocks,
      effectiveChars: pageBlocks.reduce((n, b) => n + b.text.length, 0),
    });
    blocksByPage.set(pageOut.page, {
      page: pageOut.page,
      width: pageOut.width,
      height: pageOut.height,
      blocks: pageBlocks,
    });
  }
  const pagesList = selectedPages || pagesOut.map((p) => p.page);
  return {
    format: "pdf",
    segments,
    doc: {
      pdfDocument,
      pageCount: pageCount || pdfDocument?.numPages || 0,
      selectedPages: pagesList,
      pages: pagesOut,
      blocksByPage,
      ocr: Boolean(ocr),
      vision: Boolean(vision),
    },
    meta: { pageCount: pageCount || pdfDocument?.numPages || 0, selectedPageCount: pagesList.length },
    warnings: [],
  };
}

export function previewPdfHtml(parsed, segments, { mode = "bilingual", title = "PDF" } = {}) {
  const byId = new Map(segments.map((s) => [s.id, s]));
  const chunks = [];
  for (const pageOut of parsed.doc.pages) {
    const pageBlocks = parsed.doc.blocksByPage.get(pageOut.page)?.blocks || [];
    if (!pageBlocks.length) continue;
    const inner = pageBlocks.map((block) => {
      const seg = byId.get(block.segmentId);
      const trans = seg?.translation || "";
      const tag = block.kind === "heading" ? "h2" : "p";
      if (mode === "translation") return `<${tag} class="dt-trans-only">${escapeHtml(trans || block.text)}</${tag}>`;
      return `<${tag} class="dt-src">${escapeHtml(block.text)}</${tag}>${trans ? `<p class="dt-trans">${escapeHtml(trans)}</p>` : ""}`;
    }).join("\n");
    chunks.push(`<section class="dt-pdf-page" data-page="${pageOut.page}"><h3 class="dt-pdf-page-label">Page ${pageOut.page}</h3>${inner}</section>`);
  }
  return wrapHtmlDocument(title, chunks.join("\n"), ".dt-pdf-page{margin-bottom:2em}.dt-pdf-page-label{font-size:.8em;color:#9ca3af;font-weight:400}");
}
