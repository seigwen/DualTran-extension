/**
 * In-place PDF viewer: original + translated page pairs rendered on canvases
 * (plan 180 P2). Lazy-renders visible pages; redraws when translations arrive.
 */

import { layoutBlockText, drawTextLines } from "../core/document/pdfInplace.js";
import { PDF_INPLACE_LIMITS } from "../core/document/options.js";

function createMeasureContext() {
  const canvas = document.createElement("canvas");
  return canvas.getContext("2d");
}

let sharedMeasureCtx = null;
function measureText(text, fontPx) {
  if (!sharedMeasureCtx) sharedMeasureCtx = createMeasureContext();
  sharedMeasureCtx.font = `${Math.max(4, fontPx)}px system-ui, -apple-system, "Segoe UI", "Noto Sans", sans-serif`;
  return sharedMeasureCtx.measureText(String(text)).width;
}

function sampleBackgroundColor(ctx, width, height) {
  try {
    const points = [
      [2, 2],
      [width - 3, 2],
      [2, height - 3],
      [width - 3, height - 3],
    ];
    let r = 0;
    let g = 0;
    let b = 0;
    let count = 0;
    for (const [x, y] of points) {
      if (x < 0 || y < 0 || x >= width || y >= height) continue;
      const data = ctx.getImageData(x, y, 1, 1).data;
      r += data[0];
      g += data[1];
      b += data[2];
      count += 1;
    }
    if (!count) return "#ffffff";
    r = Math.round(r / count);
    g = Math.round(g / count);
    b = Math.round(b / count);
    // If the sampled corner is dark, text should stay light.
    const luminance = 0.299 * r + 0.587 * g + 0.114 * b;
    return luminance < 90 ? { fill: `rgb(${r},${g},${b})`, text: "#f9fafb" } : { fill: `rgb(${r},${g},${b})`, text: "#111827" };
  } catch (_) {
    return { fill: "#ffffff", text: "#111827" };
  }
}

export function drawTranslatedPage(canvas, { blocks, segmentById, style, scale = 1, mode = "bilingual" }) {
  const ctx = canvas.getContext("2d");
  const width = canvas.width;
  const height = canvas.height;
  const pageWidthPx = width;
  const pageHeightPx = height;
  const bg = sampleBackgroundColor(ctx, width, height);

  const ordered = Array.isArray(blocks) ? blocks : [];
  for (const block of ordered) {
    const seg = segmentById.get(block.segmentId || block.id);
    if (!seg) continue;
    const sourceText = block.text;
    const translation = seg.status === "failed" ? "" : String(seg.translation || "");
    if (mode === "bilingual" && !translation) continue;
    const box = block.box;
    if (!box) continue;
    const boxPx = {
      x: box.x * pageWidthPx,
      y: box.y * pageHeightPx,
      width: Math.max(6, box.w * pageWidthPx),
      height: Math.max(6, box.h * pageHeightPx),
    };
    // Cover the original text.
    ctx.fillStyle = typeof bg === "string" ? bg : bg.fill;
    ctx.fillRect(boxPx.x - 1, boxPx.y - 1, boxPx.width + 2, boxPx.height + 2);

    const text = mode === "translation" ? translation || sourceText : translation;
    const layout = layoutBlockText({
      text,
      boxPx,
      style,
      measureText,
      minFontPx: PDF_INPLACE_LIMITS.minFontPx * scale,
      maxFontPx: PDF_INPLACE_LIMITS.maxFontPx * scale,
      scale,
    });
    const adjustLayout = Number(style.adjustLayout) || 0;
    const x = boxPx.x - (adjustLayout / 100) * pageWidthPx + 2;
    const y = boxPx.y + layout.paddingY;
    const clipHeight = layout.clipped ? boxPx.height : layout.extendHeight;
    drawTextLines(ctx, layout, {
      x,
      y,
      color: typeof bg === "string" ? "#111827" : bg.text,
      maxHeight: clipHeight,
    });
  }
}

async function renderPageToCanvas(page, scale) {
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement("canvas");
  canvas.width = Math.min(PDF_INPLACE_LIMITS.maxCanvasEdge, Math.max(1, Math.floor(viewport.width)));
  canvas.height = Math.min(PDF_INPLACE_LIMITS.maxCanvasEdge, Math.max(1, Math.floor(viewport.height)));
  const ctx = canvas.getContext("2d");
  const renderViewport = page.getViewport({ scale: Math.min(scale, canvas.width / Math.max(1, viewport.width)) });
  await page.render({ canvasContext: ctx, viewport: renderViewport, canvas }).promise;
  return { canvas, viewport };
}

export class PdfInplaceViewer {
  constructor(container, { onRequestRender } = {}) {
    this.container = container;
    this.onRequestRender = onRequestRender;
    this.state = null;
    this.observer = null;
    this.renderedPages = new Map();
    this.zoom = 1;
  }

  destroy() {
    if (this.observer) this.observer.disconnect();
    this.observer = null;
    this.container.textContent = "";
    this.renderedPages.clear();
  }

  setState({ parsed, segments, mode = "bilingual", style = {}, zoom = 1 }) {
    this.destroy();
    this.state = {
      parsed,
      segments,
      mode,
      style,
      segmentById: new Map(segments.map((s) => [s.id, s])),
    };
    this.zoom = zoom;
    this.container.className = `dt-pdf-inplace dt-tone-${style.readingTone || "off"}`;
    this.container.textContent = "";
    this._buildPages();
  }

  _pageScale() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    return PDF_INPLACE_LIMITS.viewScale * this.zoom * dpr;
  }

  _buildPages() {
    const { parsed, mode } = this.state;
    const pages = parsed.doc.selectedPages || [];
    const fragment = document.createDocumentFragment();
    for (const pageNumber of pages) {
      const wrapper = document.createElement("div");
      wrapper.className = "dt-pdf-pair";
      wrapper.dataset.page = String(pageNumber);

      const label = document.createElement("div");
      label.className = "dt-pdf-pair-label";
      label.textContent = `${pageNumber}`;
      wrapper.appendChild(label);

      const canvases = document.createElement("div");
      canvases.className = "dt-pdf-pair-canvases";
      if (mode === "bilingual") {
        const orig = document.createElement("canvas");
        orig.className = "dt-pdf-canvas dt-pdf-original";
        orig.dataset.role = "original";
        canvases.appendChild(orig);
      }
      const trans = document.createElement("canvas");
      trans.className = "dt-pdf-canvas dt-pdf-translated";
      trans.dataset.role = "translated";
      canvases.appendChild(trans);
      wrapper.appendChild(canvases);
      fragment.appendChild(wrapper);
    }
    this.container.appendChild(fragment);

    this.observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) this._renderPage(entry.target);
        }
      },
      { root: this.container, rootMargin: "400px 0px" }
    );
    for (const child of this.container.querySelectorAll(".dt-pdf-pair")) this.observer.observe(child);
  }

  async _renderPage(wrapper) {
    const pageNumber = Number(wrapper.dataset.page);
    if (!pageNumber || wrapper.dataset.rendered === "1") return;
    wrapper.dataset.rendered = "1";
    const { parsed, mode, style, segmentById } = this.state;
    const pageInfo = parsed.doc.blocksByPage?.get(pageNumber);
    if (!pageInfo) return;
    try {
      const page = await parsed.doc.pdfDocument.getPage(pageNumber);
      const scale = this._pageScale();
      const { canvas: originalCanvas } = await renderPageToCanvas(page, scale);
      const origEl = wrapper.querySelector('canvas[data-role="original"]');
      const transEl = wrapper.querySelector('canvas[data-role="translated"]');
      if (origEl) {
        origEl.width = originalCanvas.width;
        origEl.height = originalCanvas.height;
        origEl.getContext("2d").drawImage(originalCanvas, 0, 0);
      }
      if (transEl) {
        transEl.width = originalCanvas.width;
        transEl.height = originalCanvas.height;
        const ctx = transEl.getContext("2d");
        ctx.drawImage(originalCanvas, 0, 0);
        drawTranslatedPage(transEl, { blocks: pageInfo.blocks, segmentById, style, scale, mode });
      }
    } catch (error) {
      wrapper.dataset.rendered = "0";
      wrapper.textContent = "";
      const errEl = document.createElement("p");
      errEl.className = "dt-pdf-error";
      errEl.textContent = String(error?.message || error);
      wrapper.appendChild(errEl);
    }
  }

  /** Re-render visible pages after translations/style change. */
  refresh({ segments, mode, style, zoom } = {}) {
    if (!this.state) return;
    if (segments) {
      this.state.segments = segments;
      this.state.segmentById = new Map(segments.map((s) => [s.id, s]));
    }
    if (mode) this.state.mode = mode;
    if (style) {
      this.state.style = style;
      this.container.className = `dt-pdf-inplace dt-tone-${style.readingTone || "off"}`;
    }
    if (zoom !== undefined) this.zoom = zoom;
    for (const wrapper of this.container.querySelectorAll(".dt-pdf-pair")) {
      wrapper.dataset.rendered = "0";
      for (const canvas of wrapper.querySelectorAll("canvas")) {
        canvas.width = 0;
        canvas.height = 0;
      }
      this._renderPage(wrapper).catch(() => {});
    }
  }
}

export { renderPageToCanvas };
