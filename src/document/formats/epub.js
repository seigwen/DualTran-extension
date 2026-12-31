/**
 * EPUB adapter (plan 180 P1/P2) — chapter parsing, bilingual export, reader preview.
 */

import JSZip from "jszip";
import { exportedFileName, escapeHtml, wrapHtmlDocument } from "./util.js";
import { createSegment, shouldSkipSegment } from "../../core/document/segments.js";
import {
  applyTranslationsToDom,
  blockHasInlineElement,
  collectBlockTextNodes,
  collectHtmlBlocks,
} from "./domBlocks.js";

const XHTML_NS = "http://www.w3.org/1999/xhtml";
const EPUB_MIME = "application/epub+zip";

function parseXml(text, mime = "application/xhtml+xml") {
  const parser = new DOMParser();
  let doc = parser.parseFromString(text, mime);
  if (!doc || !doc.documentElement || doc.getElementsByTagName("parsererror").length) {
    doc = parser.parseFromString(text, "text/html");
  }
  return doc;
}

function resolveZipPath(baseFilePath, href) {
  const cleanHref = decodeURIComponent(String(href || "").split("#")[0]);
  if (!cleanHref) return baseFilePath;
  const baseParts = baseFilePath.split("/");
  baseParts.pop();
  const parts = [...baseParts];
  for (const piece of cleanHref.split("/")) {
    if (!piece || piece === ".") continue;
    if (piece === "..") parts.pop();
    else parts.push(piece);
  }
  return parts.join("/");
}

async function readChapterList(zip) {
  const containerFile = zip.file("META-INF/container.xml");
  if (!containerFile) {
    const err = new Error("epub_invalid");
    err.code = "epub_invalid";
    throw err;
  }
  const container = parseXml(await containerFile.async("string"), "application/xml");
  const rootfile = container.getElementsByTagName("rootfile")[0];
  const opfPath = rootfile?.getAttribute("full-path");
  if (!opfPath || !zip.file(opfPath)) {
    const err = new Error("epub_invalid");
    err.code = "epub_invalid";
    throw err;
  }
  const opfText = await zip.file(opfPath).async("string");
  const opf = parseXml(opfText, "application/xml");
  const manifest = new Map();
  for (const item of Array.from(opf.getElementsByTagName("item"))) {
    manifest.set(item.getAttribute("id"), {
      href: item.getAttribute("href"),
      mediaType: item.getAttribute("media-type") || "",
      path: resolveZipPath(opfPath, item.getAttribute("href") || ""),
    });
  }
  const spine = [];
  for (const itemref of Array.from(opf.getElementsByTagName("itemref"))) {
    const item = manifest.get(itemref.getAttribute("idref"));
    if (!item) continue;
    if (item.mediaType && !/xhtml|html/.test(item.mediaType)) continue;
    if (!item.path || !zip.file(item.path)) continue;
    spine.push({ path: item.path, href: item.href, mediaType: item.mediaType });
  }
  return { opfPath, spine };
}

function chapterTitleOf(doc, href) {
  const heading = doc.getElementsByTagName("h1")[0] || doc.getElementsByTagName("h2")[0];
  const title = String(heading?.textContent || doc.getElementsByTagName("title")[0]?.textContent || "").trim();
  if (title) return title;
  return String(href || "").split("/").pop() || "Chapter";
}

export async function parseEpub(buffer, { options = {} } = {}) {
  let zip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch (error) {
    const err = new Error("epub_invalid");
    err.code = "epub_invalid";
    throw err;
  }
  const { opfPath, spine } = await readChapterList(zip);
  const inlineMode = options.documentTranslationDisplayMode === "translation";
  const parser = new DOMParser();
  const chapters = [];
  const segments = [];

  for (const entry of spine) {
    const sourceText = await zip.file(entry.path).async("string");
    const dom = parseXml(sourceText, "application/xhtml+xml");
    const blocks = collectHtmlBlocks(dom);
    const chapterIndex = chapters.length;
    const chapterTitle = chapterTitleOf(dom, entry.href);
    chapters.push({
      index: chapterIndex,
      path: entry.path,
      href: entry.href,
      title: chapterTitle,
      sourceText,
      blockCount: blocks.length,
    });
    blocks.forEach((block, blockIndex) => {
      const metaBase = { chapterIndex, chapterPath: entry.path, chapterTitle, blockIndex, tag: block.tag };
      if (inlineMode && blockHasInlineElement(block.el)) {
        const nodes = collectBlockTextNodes(block.el);
        nodes.forEach((node, textNodeIndex) => {
          const text = String(node.nodeValue || "").replace(/\s+/g, " ").trim();
          if (!text) return;
          const seg = createSegment(`s${segments.length}`, text, {
            ...metaBase,
            kind: "inline",
            textNodeIndex,
            sourceText: text,
          });
          if (shouldSkipSegment(text)) seg.status = "skipped";
          segments.push(seg);
        });
      } else {
        const seg = createSegment(`s${segments.length}`, block.text, { ...metaBase, kind: "block", sourceText: block.text });
        if (shouldSkipSegment(block.text)) seg.status = "skipped";
        segments.push(seg);
      }
    });
  }

  if (!chapters.length) {
    const err = new Error("epub_invalid");
    err.code = "epub_invalid";
    throw err;
  }

  return {
    format: "epub",
    segments,
    doc: { zip, chapters, opfPath, inlineMode },
    meta: { chapterCount: chapters.length, charCount: chapters.reduce((n, c) => n + c.sourceText.length, 0) },
    warnings: [],
  };
}

function serializeXhtml(doc) {
  const serializer = new XMLSerializer();
  const xml = serializer.serializeToString(doc);
  return xml.startsWith("<?xml") ? xml : `<?xml version="1.0" encoding="UTF-8"?>\n${xml}`;
}

export async function exportEpub(parsed, segments, { mode = "bilingual", fileName = "book.epub" } = {}) {
  const parser = new DOMParser();
  const newZip = new JSZip();
  newZip.file("mimetype", "application/epub+zip", { compression: "STORE" });

  const byChapter = new Map();
  for (const seg of segments) {
    const ci = seg.meta?.chapterIndex;
    if (ci === undefined) continue;
    if (!byChapter.has(ci)) byChapter.set(ci, []);
    byChapter.get(ci).push(seg);
  }

  const modified = new Map();
  for (const chapter of parsed.doc.chapters) {
    const segs = byChapter.get(chapter.index);
    if (!segs || !segs.some((s) => s.translation)) continue;
    const dom = parseXml(chapter.sourceText, "application/xhtml+xml");
    applyTranslationsToDom(dom, segs, { mode });
    modified.set(chapter.path, serializeXhtml(dom));
  }

  const names = Object.keys(parsed.doc.zip.files);
  for (const name of names) {
    const entry = parsed.doc.zip.files[name];
    if (entry.dir) continue;
    if (name === "mimetype") continue;
    if (modified.has(name)) {
      newZip.file(name, modified.get(name));
    } else {
      const bytes = await entry.async("uint8array");
      newZip.file(name, bytes);
    }
  }
  const blob = await newZip.generateAsync({ type: "blob", mimeType: EPUB_MIME });
  return {
    blob,
    fileName: exportedFileName(fileName, mode, "epub"),
    mime: EPUB_MIME,
  };
}

function chapterPreviewBody(chapter, segments, mode, imageUrls) {
  const dom = parseXml(chapter.sourceText, "application/xhtml+xml");
  const chapterSegs = segments.filter((s) => s.meta?.chapterIndex === chapter.index);
  if (chapterSegs.length) applyTranslationsToDom(dom, chapterSegs, { mode });
  // Resolve local images to blob URLs for the sandbox preview.
  for (const img of Array.from(dom.getElementsByTagName("img"))) {
    const src = img.getAttribute("src");
    if (!src || /^(https?:|data:|blob:)/i.test(src)) continue;
    const path = resolveZipPath(chapter.path, src);
    const url = imageUrls.get(path);
    if (url) img.setAttribute("src", url);
  }
  const body = dom.getElementsByTagName("body")[0];
  return body ? new XMLSerializer().serializeToString(body) : "";
}

export function previewEpubChapterHtml(parsed, segments, chapterIndex, { mode = "bilingual", imageUrls = new Map(), title = "EPUB" } = {}) {
  const chapter = parsed.doc.chapters[chapterIndex] || parsed.doc.chapters[0];
  if (!chapter) return wrapHtmlDocument(title, "");
  const body = chapterPreviewBody(chapter, segments, mode, imageUrls);
  return wrapHtmlDocument(title, body);
}

/** Build blob URLs for images referenced by EPUB chapters (caller revokes when done). */
export async function buildEpubImageUrls(parsed) {
  const urls = new Map();
  for (const chapter of parsed.doc.chapters) {
    const dom = parseXml(chapter.sourceText, "application/xhtml+xml");
    for (const img of Array.from(dom.getElementsByTagName("img"))) {
      const src = img.getAttribute("src");
      if (!src || /^(https?:|data:|blob:)/i.test(src)) continue;
      const path = resolveZipPath(chapter.path, src);
      if (urls.has(path)) continue;
      const file = parsed.doc.zip.file(path);
      if (!file) continue;
      const bytes = await file.async("uint8array");
      const mime = /\.png$/i.test(path) ? "image/png" : /\.gif$/i.test(path) ? "image/gif" : /\.svg$/i.test(path) ? "image/svg+xml" : "image/jpeg";
      urls.set(path, URL.createObjectURL(new Blob([bytes], { type: mime })));
    }
  }
  return urls;
}

export function previewEpubHtml(parsed, segments, { mode = "bilingual", title = "EPUB" } = {}) {
  const htmlParts = [];
  for (const chapter of parsed.doc.chapters) {
    const segs = segments.filter((s) => s.meta?.chapterIndex === chapter.index);
    const dom = parseXml(chapter.sourceText, "application/xhtml+xml");
    if (segs.length) applyTranslationsToDom(dom, segs, { mode });
    const body = dom.getElementsByTagName("body")[0];
    htmlParts.push(`<section><h2>${escapeHtml(chapter.title)}</h2>${body ? new XMLSerializer().serializeToString(body) : ""}</section>`);
  }
  return wrapHtmlDocument(title, htmlParts.join("\n"));
}
