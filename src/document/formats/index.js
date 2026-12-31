/**
 * Document format adapter dispatcher (plan 180 P1).
 */

import { detectDocumentFormat } from "../../core/document/formats.js";
import { parseTxt, previewTxtHtml, exportTxt, exportTxtHtml } from "./text.js";
import { parseMarkdown, previewMarkdownHtml, exportMarkdown } from "./markdown.js";
import { parseHtml, previewHtmlDocument, exportHtml } from "./html.js";
import { parseJson, exportJson, originalJsonText, translatedJsonText } from "./json.js";
import {
  parseSubtitle,
  exportSubtitle,
  exportSubtitlePlainText,
  previewSubtitleHtml,
} from "./subtitle.js";
import { parseDocx, exportDocx, previewDocxHtml } from "./docx.js";
import { parseEpub, exportEpub, previewEpubHtml, previewEpubChapterHtml, buildEpubImageUrls } from "./epub.js";
import { parsePdf, previewPdfHtml } from "./pdf.js";

export async function parseDocumentFile(file, context = {}) {
  const format = context.format || detectDocumentFormat(file.name, file.type);
  if (!format) {
    const err = new Error("unsupported_format");
    err.code = "unsupported_format";
    throw err;
  }
  const buffer = await file.arrayBuffer();
  const options = context.options || {};
  const fileName = file.name || "document";
  switch (format) {
    case "txt":
      return parseTxt(buffer, { options });
    case "markdown":
      return parseMarkdown(new TextDecoder("utf-8").decode(buffer), { options });
    case "html":
      return parseHtml(buffer, { options });
    case "json":
      return parseJson(buffer, { options });
    case "subtitle":
      return parseSubtitle(buffer, { fileName, options });
    case "docx":
      return parseDocx(buffer, { fileName, options });
    case "epub":
      return parseEpub(buffer, { options });
    case "pdf":
      return parsePdf(buffer, { fileName, options, pdfStyle: context.pdfStyle || {} });
    default: {
      const err = new Error("unsupported_format");
      err.code = "unsupported_format";
      throw err;
    }
  }
}

export function previewDocumentHtml(parsed, segments, context = {}) {
  const { mode = "bilingual", title = "Document", chapterIndex = 0, imageUrls = new Map() } = context;
  switch (parsed.format) {
    case "txt":
      return previewTxtHtml(parsed, segments, { mode, title });
    case "markdown":
      return previewMarkdownHtml(parsed, segments, { mode, title });
    case "html":
      return previewHtmlDocument(parsed, segments, { mode, title });
    case "subtitle":
      return previewSubtitleHtml(parsed, segments, { title });
    case "docx":
      return previewDocxHtml(parsed, segments, { mode, title });
    case "epub":
      if (context.chapterIndex !== undefined) {
        return previewEpubChapterHtml(parsed, segments, chapterIndex, { mode, title, imageUrls });
      }
      return previewEpubHtml(parsed, segments, { mode, title });
    case "pdf":
      return previewPdfHtml(parsed, segments, { mode, title });
    default:
      return "";
  }
}

export async function exportDocumentFile(parsed, segments, context = {}) {
  const { mode = "bilingual", fileName = "document", exportKind = "original", settings = {} } = context;
  switch (parsed.format) {
    case "txt":
      if (exportKind === "html") return exportTxtHtml(parsed, segments, { mode, fileName });
      return exportTxt(parsed, segments, { mode, fileName });
    case "markdown":
      return exportMarkdown(parsed, segments, { mode, fileName });
    case "html":
      return exportHtml(parsed, segments, { mode, fileName });
    case "json":
      return exportJson(parsed, segments, { mode, fileName });
    case "subtitle":
      if (exportKind === "plainText") {
        return exportSubtitlePlainText(parsed, segments, { mode, fileName, subtitleOrder: settings.subtitleOrder });
      }
      return exportSubtitle(parsed, segments, {
        mode,
        fileName,
        subtitleOrder: settings.subtitleOrder,
        subtitleTrack: settings.subtitleTrack,
        includeTimestamp: settings.includeTimestamp,
      });
    case "docx":
      return exportDocx(parsed, segments, { mode, fileName });
    case "epub":
      return exportEpub(parsed, segments, { mode, fileName });
    default: {
      const err = new Error("unsupported_export");
      err.code = "unsupported_export";
      throw err;
    }
  }
}

export {
  originalJsonText,
  translatedJsonText,
  buildEpubImageUrls,
  previewEpubChapterHtml,
};
