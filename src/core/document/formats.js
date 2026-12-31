/**
 * Document translation format table (plan 180 P1) — pure, host-free.
 */

export const DOCUMENT_FORMATS = Object.freeze({
  pdf: { id: "pdf", extensions: [".pdf"], labelKey: "documentFormatPdf", mimes: ["application/pdf"] },
  epub: { id: "epub", extensions: [".epub"], labelKey: "documentFormatEpub", mimes: ["application/epub+zip"] },
  docx: {
    id: "docx",
    extensions: [".docx"],
    labelKey: "documentFormatDocx",
    mimes: ["application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
  },
  markdown: { id: "markdown", extensions: [".md", ".markdown"], labelKey: "documentFormatMarkdown", mimes: ["text/markdown", "text/x-markdown"] },
  html: { id: "html", extensions: [".html", ".htm", ".xhtml"], labelKey: "documentFormatHtml", mimes: ["text/html", "application/xhtml+xml"] },
  txt: { id: "txt", extensions: [".txt"], labelKey: "documentFormatTxt", mimes: ["text/plain"] },
  json: { id: "json", extensions: [".json"], labelKey: "documentFormatJson", mimes: ["application/json", "text/json"] },
  subtitle: {
    id: "subtitle",
    extensions: [".srt", ".ass", ".vtt", ".lrc"],
    labelKey: "documentFormatSubtitle",
    mimes: ["application/x-subrip", "text/vtt"],
  },
});

export const DOCUMENT_FORMAT_LIST = Object.freeze(
  Object.keys(DOCUMENT_FORMATS).map((id) => DOCUMENT_FORMATS[id])
);

const EXTENSION_INDEX = (() => {
  const map = new Map();
  for (const format of DOCUMENT_FORMAT_LIST) {
    for (const ext of format.extensions) map.set(ext, format.id);
  }
  return map;
})();

const MIME_INDEX = (() => {
  const map = new Map();
  for (const format of DOCUMENT_FORMAT_LIST) {
    for (const mime of format.mimes) map.set(mime.toLowerCase(), format.id);
  }
  return map;
})();

export function fileExtension(fileName) {
  const name = String(fileName || "");
  const dot = name.lastIndexOf(".");
  if (dot === -1) return "";
  return name.slice(dot).toLowerCase();
}

/** Resolve a document format id from file name + optional MIME type. */
export function detectDocumentFormat(fileName, mimeType = "") {
  const ext = fileExtension(fileName);
  if (ext && EXTENSION_INDEX.has(ext)) return EXTENSION_INDEX.get(ext);
  const mime = String(mimeType || "").split(";")[0].trim().toLowerCase();
  if (mime && MIME_INDEX.has(mime)) return MIME_INDEX.get(mime);
  return null;
}

export function documentAcceptAttribute() {
  return DOCUMENT_FORMAT_LIST.flatMap((format) => format.extensions).join(",");
}

export function formatLabelKey(formatId) {
  return DOCUMENT_FORMATS[formatId]?.labelKey || "documentFormatFile";
}

export function isSupportedDocumentFormat(formatId) {
  return Boolean(formatId && DOCUMENT_FORMATS[formatId]);
}

/** Export capabilities per format (used by the export dialog). */
export function getExportKinds(formatId) {
  switch (formatId) {
    case "pdf":
      return ["html", "print", "imagePdf"];
    case "txt":
      return ["original", "html", "print"];
    case "markdown":
      return ["original", "html", "print"];
    case "html":
      return ["original", "print"];
    case "docx":
      return ["original", "print"];
    case "epub":
      return ["original"];
    case "json":
      return ["original"];
    case "subtitle":
      return ["original", "plainText"];
    default:
      return ["original"];
  }
}
