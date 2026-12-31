/**
 * Local OCR for scanned PDF pages (plan 180 P2) — reuses the background
 * imageOcrRecognize bridge (Tesseract eng via offscreen document).
 */

import { buildBlocksFromOcrLines } from "../core/document/pdfLayout.js";
import { createSegment, shouldSkipSegment } from "../core/document/segments.js";
import { isLocalOcrTextSupported } from "../core/imageTranslation/provider.js";
import { DOCUMENT_OCR_MAX_EDGE } from "../core/document/options.js";

function sendMessage(message) {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage(message, (response) => resolve(response));
    } catch (_) {
      resolve(undefined);
    }
  });
}

async function renderPageForOcr(page) {
  const base = page.getViewport({ scale: 1 });
  const scale = Math.min(2, DOCUMENT_OCR_MAX_EDGE / Math.max(base.width, base.height));
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.floor(viewport.width));
  canvas.height = Math.max(1, Math.floor(viewport.height));
  const ctx = canvas.getContext("2d");
  await page.render({ canvasContext: ctx, viewport, canvas }).promise;
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
  return { canvas, blob, width: canvas.width, height: canvas.height };
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || "");
      resolve(result.slice(result.indexOf(",") + 1));
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/**
 * OCR the selected pages and return a parsed-PDF-like object built from OCR text.
 * Throws errors with code: ocr_unavailable, ocr_failed, local_lang_unsupported.
 */
export async function ocrPdfPages(parsed, { onProgress, signal, pageNumbers } = {}) {
  const pages = pageNumbers || parsed.doc.selectedPages || [];
  const pagesOut = [];
  const allText = [];
  for (let i = 0; i < pages.length; i += 1) {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    const pageNumber = pages[i];
    onProgress?.({ page: pageNumber, index: i, total: pages.length, phase: "render" });
    const page = await parsed.doc.pdfDocument.getPage(pageNumber);
    const { blob, width, height } = await renderPageForOcr(page);
    const base64 = await blobToBase64(blob);
    const response = await sendMessage({ action: "imageOcrRecognize", base64, mediaType: "image/jpeg" });
    if (!response || response.ok !== true) {
      const error = new Error(response?.error || "ocr_failed");
      error.code = response?.error || "ocr_failed";
      throw error;
    }
    const lines = Array.isArray(response.lines) ? response.lines : [];
    const blocks = buildBlocksFromOcrLines(lines, response.width || width, response.height || height, { lineSpacing: 0 });
    const pageOut = {
      page: pageNumber,
      width,
      height,
      blocks,
      effectiveChars: blocks.reduce((n, b) => n + b.text.length, 0),
    };
    pagesOut.push(pageOut);
    allText.push(...blocks.map((b) => b.text));
    onProgress?.({ page: pageNumber, index: i, total: pages.length, phase: "done" });
  }

  const combined = allText.join(" ");
  if (!isLocalOcrTextSupported(combined)) {
    const error = new Error("local_lang_unsupported");
    error.code = "local_lang_unsupported";
    throw error;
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
        ocr: true,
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
      pdfDocument: parsed.doc.pdfDocument,
      pageCount: parsed.doc.pageCount,
      selectedPages: pages,
      pages: pagesOut,
      blocksByPage,
      ocr: true,
    },
    meta: { ...parsed.meta, ocr: true },
    warnings: [],
  };
}
