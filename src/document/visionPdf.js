/**
 * AI-vision PDF translation (plan 180 P3) — per page, send the rendered page
 * image to the user's BYOK vision model, parse a JSON block list and build
 * page blocks with original + translation (OCR + translation in one request).
 */

import twpLang from "../lib/languages.js";
import twpConfig from "../lib/config.js";
import { fetchSSE } from "../lib/ai/sseClient.js";
import { resolveDocumentAiSettings } from "./translators.js";
import {
  buildImageTranslationMessages,
  buildVisionRetryMessages,
  parseVisionBlocks,
  shouldRetryVisionResponse,
} from "../core/imageTranslation/prompt.js";
import { createSegment } from "../core/document/segments.js";
import { DOCUMENT_VISION_MAX_EDGE } from "../core/document/options.js";

function readConfiguredAiModel() {
  const providerId = String(twpConfig.get("aiProvider") || "").trim();
  const providerConfigs = twpConfig.get("providerConfigs") || {};
  const providerConfig = (providerId && providerConfigs[providerId]) || {};
  return { providerId, model: String(providerConfig.model || "").trim() };
}

async function renderPageForVision(page) {
  const base = page.getViewport({ scale: 1 });
  const scale = Math.min(2, DOCUMENT_VISION_MAX_EDGE / Math.max(base.width, base.height));
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.floor(viewport.width));
  canvas.height = Math.max(1, Math.floor(viewport.height));
  const ctx = canvas.getContext("2d");
  await page.render({ canvasContext: ctx, viewport, canvas }).promise;
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
  const base64 = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const value = String(reader.result || "");
      resolve(value.slice(value.indexOf(",") + 1));
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
  return { base64, width: canvas.width, height: canvas.height };
}

function streamVision({ settings, messages, signal }) {
  return new Promise((resolve, reject) => {
    let text = "";
    let settled = false;
    const finish = (error) => {
      if (settled) return;
      settled = true;
      if (error) reject(error);
      else resolve(text);
    };
    try {
      fetchSSE({
        provider: settings.provider,
        apiKey: settings.apiKey,
        model: settings.model,
        messages,
        temperature: 0.1,
        topP: 0.1,
        reasoningDepth: settings.reasoningDepth,
        onMessage: (chunk) => {
          if (typeof chunk === "string") text += chunk;
        },
        onError: (error) => finish(new Error(error?.error?.message || error?.message || "ai_request_failed")),
        onFinished: () => finish(),
        signal,
        inactivityTimeoutMs: 60_000,
        extra: settings.extra,
      });
    } catch (error) {
      finish(error);
    }
  });
}

/**
 * Run AI vision over the selected pages. Returns a parsed-PDF-like object whose
 * segments are already translated (status=done) and whose blocks carry boxes.
 */
export async function visionPdfPages(parsed, { targetLanguage, glossary = [], customPrompt = "", onProgress, signal } = {}) {
  const settings = resolveDocumentAiSettings();
  if (!settings) {
    const error = new Error("provider_required");
    error.code = "provider_required";
    throw error;
  }
  const targetLanguageName = twpLang.codeToLanguageNameInEnglish(targetLanguage) || "English";
  const pages = parsed.doc.selectedPages || [];
  const pagesOut = [];
  const blocksByPage = new Map();
  const segments = [];

  for (let i = 0; i < pages.length; i += 1) {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    const pageNumber = pages[i];
    onProgress?.({ page: pageNumber, index: i, total: pages.length, phase: "render" });
    const page = await parsed.doc.pdfDocument.getPage(pageNumber);
    const { base64, width, height } = await renderPageForVision(page);
    const messages = buildImageTranslationMessages({
      base64,
      mediaType: "image/jpeg",
      targetLanguageName,
      glossary,
      customPrompt,
    });
    let raw = await streamVision({ settings, messages, signal });
    let result = parseVisionBlocks(raw);
    if (shouldRetryVisionResponse(result)) {
      const retryMessages = buildVisionRetryMessages(messages);
      raw = await streamVision({ settings, messages: retryMessages, signal });
      result = parseVisionBlocks(raw);
    }
    if (!result.ok) {
      const error = new Error(result.error || "vision_parse_failed");
      error.code = "vision_parse_failed";
      error.page = pageNumber;
      throw error;
    }
    const blocks = [];
    result.blocks.forEach((block, index) => {
      const [x1, y1, x2, y2] = block.box;
      const box = {
        x: Math.min(1, Math.max(0, x1 / 1000)),
        y: Math.min(1, Math.max(0, y1 / 1000)),
        w: Math.min(1, Math.max(0, (x2 - x1) / 1000)),
        h: Math.min(1, Math.max(0, (y2 - y1) / 1000)),
      };
      const seg = createSegment(`s${segments.length}`, block.original, {
        kind: "pdf",
        page: pageNumber,
        blockIndex: index,
        pdfKind: "paragraph",
        box,
        sourceText: block.original,
        vision: true,
      });
      seg.translation = block.translation;
      seg.status = "done";
      segments.push(seg);
      blocks.push({
        kind: "paragraph",
        text: block.original,
        box,
        lines: [],
        id: seg.id,
        segmentId: seg.id,
      });
    });
    pagesOut.push({ page: pageNumber, width, height, blocks, effectiveChars: blocks.reduce((n, b) => n + b.text.length, 0) });
    blocksByPage.set(pageNumber, { page: pageNumber, width, height, blocks });
    onProgress?.({ page: pageNumber, index: i, total: pages.length, phase: "done" });
  }

  const model = readConfiguredAiModel();
  return {
    format: "pdf",
    segments,
    doc: {
      pdfDocument: parsed.doc.pdfDocument,
      pageCount: parsed.doc.pageCount,
      selectedPages: pages,
      pages: pagesOut,
      blocksByPage,
      vision: true,
    },
    meta: { ...parsed.meta, vision: true, provider: model.providerId, model: model.model },
    warnings: [],
  };
}
