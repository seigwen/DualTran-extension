/**
 * Export the in-place bilingual PDF as an image-based PDF via pdf-lib
 * (plan 180 P2). Bilingual = original page + translated page (2N pages);
 * translation-only = translated page only (N pages).
 */

import { exportedFileName } from "./formats/util.js";
import { PDF_INPLACE_LIMITS } from "../core/document/options.js";
import { drawTranslatedPage, renderPageToCanvas } from "./pdfInplaceView.js";

export async function exportInPlaceImagePdf(parsed, segments, { mode = "bilingual", style = {}, fileName = "document.pdf", onProgress, signal } = {}) {
  const { PDFDocument } = await import("pdf-lib");
  const pdfDoc = await PDFDocument.create();
  const pages = parsed.doc.selectedPages || [];
  const segmentById = new Map(segments.map((s) => [s.id, s]));
  const dpiScale = PDF_INPLACE_LIMITS.exportDpi / 72;

  for (let i = 0; i < pages.length; i += 1) {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    const pageNumber = pages[i];
    const page = await parsed.doc.pdfDocument.getPage(pageNumber);
    const baseViewport = page.getViewport({ scale: 1 });
    const maxEdge = PDF_INPLACE_LIMITS.maxCanvasEdge;
    const scale = Math.min(dpiScale, maxEdge / Math.max(baseViewport.width, baseViewport.height));
    const pageInfo = parsed.doc.blocksByPage?.get(pageNumber) || { blocks: [] };
    const { canvas: originalCanvas } = await renderPageToCanvas(page, scale);

    if (mode === "bilingual") {
      const jpeg = await new Promise((resolve) => originalCanvas.toBlob(resolve, "image/jpeg", PDF_INPLACE_LIMITS.jpegQuality));
      const bytes = new Uint8Array(await jpeg.arrayBuffer());
      const img = await pdfDoc.embedJpg(bytes);
      const pageOut = pdfDoc.addPage([baseViewport.width, baseViewport.height]);
      pageOut.drawImage(img, { x: 0, y: 0, width: baseViewport.width, height: baseViewport.height });
    }

    const translatedCanvas = document.createElement("canvas");
    translatedCanvas.width = originalCanvas.width;
    translatedCanvas.height = originalCanvas.height;
    const ctx = translatedCanvas.getContext("2d");
    ctx.drawImage(originalCanvas, 0, 0);
    drawTranslatedPage(translatedCanvas, {
      blocks: pageInfo.blocks,
      segmentById,
      style,
      scale: originalCanvas.width / Math.max(1, baseViewport.width),
      mode: "bilingual",
    });
    const transJpeg = await new Promise((resolve) => translatedCanvas.toBlob(resolve, "image/jpeg", PDF_INPLACE_LIMITS.jpegQuality));
    const transBytes = new Uint8Array(await transJpeg.arrayBuffer());
    const transImg = await pdfDoc.embedJpg(transBytes);
    const outPage = pdfDoc.addPage([baseViewport.width, baseViewport.height]);
    outPage.drawImage(transImg, { x: 0, y: 0, width: baseViewport.width, height: baseViewport.height });
    onProgress?.({ page: pageNumber, index: i, total: pages.length });
  }

  const bytes = await pdfDoc.save();
  return {
    blob: new Blob([bytes], { type: "application/pdf" }),
    fileName: exportedFileName(fileName, mode, "pdf"),
    mime: "application/pdf",
  };
}
