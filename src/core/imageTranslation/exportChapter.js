/**
 * Chapter export for image translation (plan 152 P3).
 *
 * Pure, host-free (lint:core-boundary). Collects already-translated images in
 * document order and builds a local ZIP (store method, dependency-free) with
 * numbered files and a manifest.json. No network, no storage.
 */

export const EXPORT_MAX_TOTAL_BYTES = 64 * 1024 * 1024;

const FALLBACK_BASE_NAME = "dualtran-images";

/** Strip characters that are unsafe in file names; keep readable CJK/etc. */
export function sanitizeExportBaseName(value, fallback = FALLBACK_BASE_NAME) {
  let base = value == null ? "" : String(value).trim();
  base = base.replace(/[\u0000-\u001f\u007f]+/g, " ");
  base = base.replace(/[<>:"/\\|?*]+/g, " ");
  base = base.replace(/\s+/g, "-");
  base = base.replace(/-+/g, "-");
  base = base.replace(/^[-.]+|[-.]+$/g, "");
  if (base.length > 80) base = base.slice(0, 80).replace(/[-.]+$/g, "");
  return base || fallback;
}

/** Format a Date as YYYY-MM-DD (UTC, deterministic). */
export function formatExportDate(date = new Date()) {
  const value = date instanceof Date ? date : new Date(date);
  if (!Number.isFinite(value.getTime())) return formatExportDate(new Date());
  const y = value.getUTCFullYear();
  const m = String(value.getUTCMonth() + 1).padStart(2, "0");
  const d = String(value.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** Build `<title-or-host>-<date>.zip`. */
export function buildExportFileName({ title = "", host = "", date = new Date() } = {}) {
  const fromTitle = sanitizeExportBaseName(title, "");
  const base = fromTitle || sanitizeExportBaseName(host, FALLBACK_BASE_NAME);
  return `${base}-${formatExportDate(date)}.zip`;
}

const MEDIA_EXTENSIONS = Object.freeze({
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/avif": "avif",
});

/** 0-based index → `001.png` (extension follows the media type). */
export function exportImageFileName(index, mediaType = "image/png") {
  const position = Math.max(0, Math.floor(Number(index) || 0)) + 1;
  const ext = MEDIA_EXTENSIONS[String(mediaType || "").toLowerCase()] || "png";
  return `${String(position).padStart(3, "0")}.${ext}`;
}

function originalFileNameFromUrl(sourceUrl, index) {
  const fallback = `source-${String(index + 1).padStart(3, "0")}`;
  const raw = String(sourceUrl || "").trim();
  if (!raw) return fallback;
  let path = raw;
  try {
    path = new URL(raw).pathname;
  } catch (_) {
    path = raw.split(/[?#]/)[0];
  }
  const last = decodeSafe(path.split("/").filter(Boolean).pop() || "");
  const cleaned = sanitizeExportBaseName(last, "");
  return cleaned || fallback;
}

function decodeSafe(text) {
  try {
    return decodeURIComponent(text);
  } catch (_) {
    return text;
  }
}

/** Build the manifest object stored in manifest.json. */
export function buildExportManifest({
  title = "",
  host = "",
  pageUrl = "",
  targetLanguage = "",
  createdAt = new Date().toISOString(),
  truncated = false,
  images = [],
  skipped = [],
} = {}) {
  const manifestImages = (Array.isArray(images) ? images : []).map((image, index) => ({
    index: index + 1,
    originalFileName: originalFileNameFromUrl(image.sourceUrl, index),
    translatedFileName: image.translatedFileName || exportImageFileName(index, image.mediaType),
    mediaType: image.mediaType || "image/png",
    sourceUrl: image.sourceUrl || "",
    mode: image.mode || "overlay",
  }));
  const manifestSkipped = (Array.isArray(skipped) ? skipped : [])
    .filter((entry) => entry && typeof entry === "object")
    .map((entry) => ({
      sourceUrl: String(entry.sourceUrl || ""),
      status: String(entry.status || "skipped"),
      error: entry.error ? String(entry.error) : null,
    }));
  return {
    version: 1,
    title: String(title || ""),
    host: String(host || ""),
    pageUrl: String(pageUrl || ""),
    targetLanguage: String(targetLanguage || ""),
    createdAt,
    truncated: truncated === true,
    images: manifestImages,
    skipped: manifestSkipped,
  };
}

// ── ZIP (store-only) ─────────────────────────────────────────────────────

let crcTable = null;

function getCrcTable() {
  if (crcTable) return crcTable;
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  crcTable = table;
  return table;
}

/** CRC-32 (IEEE 802.3) over a Uint8Array. */
export function crc32(bytes) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  const table = getCrcTable();
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    crc = table[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function encodeUtf8(text) {
  if (typeof TextEncoder !== "undefined") return new TextEncoder().encode(String(text));
  const encoded = unescape(encodeURIComponent(String(text)));
  const out = new Uint8Array(encoded.length);
  for (let i = 0; i < encoded.length; i++) out[i] = encoded.charCodeAt(i);
  return out;
}

function toDosDateTime(date) {
  const value = date instanceof Date && Number.isFinite(date.getTime()) ? date : new Date();
  const year = Math.max(1980, value.getFullYear());
  const dosTime =
    (value.getHours() & 0x1f) << 11 |
    (value.getMinutes() & 0x3f) << 5 |
    (Math.floor(value.getSeconds() / 2) & 0x1f);
  const dosDate =
    ((year - 1980) & 0x7f) << 9 |
    ((value.getMonth() + 1) & 0x0f) << 5 |
    (value.getDate() & 0x1f);
  return { dosTime, dosDate };
}

function writeUint16(view, offset, value) {
  view.setUint16(offset, value & 0xffff, true);
}

function writeUint32(view, offset, value) {
  view.setUint32(offset, value >>> 0, true);
}

/**
 * Create a store-only (uncompressed) ZIP archive from `{name, data}` entries.
 * UTF-8 file names (flag 0x0800) are used so localized file names survive.
 * @returns {Uint8Array}
 */
export function createZipStore(entries, { date = new Date() } = {}) {
  const list = Array.isArray(entries) ? entries : [];
  const { dosTime, dosDate } = toDosDateTime(date);
  const prepared = list.map((entry) => {
    const nameBytes = encodeUtf8(entry && entry.name ? entry.name : "");
    const data =
      entry && entry.data instanceof Uint8Array
        ? entry.data
        : entry && entry.data
          ? new Uint8Array(entry.data)
          : new Uint8Array(0);
    return { nameBytes, data, crc: crc32(data) };
  });

  let localSize = 0;
  let centralSize = 0;
  for (const item of prepared) {
    localSize += 30 + item.nameBytes.length + item.data.length;
    centralSize += 46 + item.nameBytes.length;
  }
  const totalSize = localSize + centralSize + 22;
  const output = new Uint8Array(totalSize);
  const view = new DataView(output.buffer);
  let offset = 0;
  const localOffsets = [];

  for (const item of prepared) {
    localOffsets.push(offset);
    writeUint32(view, offset, 0x04034b50);
    writeUint16(view, offset + 4, 20); // version needed
    writeUint16(view, offset + 6, 0x0800); // UTF-8 names
    writeUint16(view, offset + 8, 0); // stored
    writeUint16(view, offset + 10, dosTime);
    writeUint16(view, offset + 12, dosDate);
    writeUint32(view, offset + 14, item.crc);
    writeUint32(view, offset + 18, item.data.length);
    writeUint32(view, offset + 22, item.data.length);
    writeUint16(view, offset + 26, item.nameBytes.length);
    writeUint16(view, offset + 28, 0);
    output.set(item.nameBytes, offset + 30);
    output.set(item.data, offset + 30 + item.nameBytes.length);
    offset += 30 + item.nameBytes.length + item.data.length;
  }

  const centralOffset = offset;
  for (let i = 0; i < prepared.length; i++) {
    const item = prepared[i];
    writeUint32(view, offset, 0x02014b50);
    writeUint16(view, offset + 4, 20); // version made by
    writeUint16(view, offset + 6, 20); // version needed
    writeUint16(view, offset + 8, 0x0800);
    writeUint16(view, offset + 10, 0);
    writeUint16(view, offset + 12, dosTime);
    writeUint16(view, offset + 14, dosDate);
    writeUint32(view, offset + 16, item.crc);
    writeUint32(view, offset + 20, item.data.length);
    writeUint32(view, offset + 24, item.data.length);
    writeUint16(view, offset + 28, item.nameBytes.length);
    writeUint16(view, offset + 30, 0); // extra length
    writeUint16(view, offset + 32, 0); // comment length
    writeUint16(view, offset + 34, 0); // disk number
    writeUint16(view, offset + 36, 0); // internal attrs
    writeUint32(view, offset + 38, 0); // external attrs
    writeUint32(view, offset + 42, localOffsets[i]);
    output.set(item.nameBytes, offset + 46);
    offset += 46 + item.nameBytes.length;
  }

  writeUint32(view, offset, 0x06054b50);
  writeUint16(view, offset + 4, 0);
  writeUint16(view, offset + 6, 0);
  writeUint16(view, offset + 8, prepared.length);
  writeUint16(view, offset + 10, prepared.length);
  writeUint32(view, offset + 12, offset - centralOffset);
  writeUint32(view, offset + 16, centralOffset);
  writeUint16(view, offset + 20, 0);
  return output;
}

/**
 * Build the complete chapter export: numbered image entries + manifest.json.
 * Images beyond the byte budget (and any remaining after that point) are
 * recorded in `manifest.skipped` with error "size_limit" and `truncated` is set.
 */
export function buildChapterExport({
  title = "",
  host = "",
  pageUrl = "",
  targetLanguage = "",
  date = new Date(),
  images = [],
  skipped = [],
  maxBytes = EXPORT_MAX_TOTAL_BYTES,
} = {}) {
  const limit = Number.isFinite(Number(maxBytes)) && Number(maxBytes) > 0
    ? Number(maxBytes)
    : EXPORT_MAX_TOTAL_BYTES;
  const list = Array.isArray(images) ? images : [];
  const allSkipped = Array.isArray(skipped) ? skipped.slice() : [];
  const included = [];
  let usedBytes = 0;
  let truncated = false;

  for (let i = 0; i < list.length; i++) {
    const image = list[i];
    const data = image && image.data instanceof Uint8Array ? image.data : new Uint8Array(0);
    if (usedBytes + data.length > limit) {
      truncated = true;
      for (let rest = i; rest < list.length; rest++) {
        allSkipped.push({
          sourceUrl: list[rest] && list[rest].sourceUrl ? list[rest].sourceUrl : "",
          status: "skipped",
          error: "size_limit",
        });
      }
      break;
    }
    usedBytes += data.length;
    included.push({
      sourceUrl: image && image.sourceUrl ? image.sourceUrl : "",
      mediaType: image && image.mediaType ? image.mediaType : "image/png",
      mode: image && image.mode ? image.mode : "overlay",
      data,
      translatedFileName: exportImageFileName(included.length, image && image.mediaType),
    });
  }

  const createdAt = (date instanceof Date && Number.isFinite(date.getTime()) ? date : new Date()).toISOString();
  const manifest = buildExportManifest({
    title,
    host,
    pageUrl,
    targetLanguage,
    createdAt,
    truncated,
    images: included,
    skipped: allSkipped,
  });
  const entries = included.map((image) => ({
    name: image.translatedFileName,
    data: image.data,
  }));
  entries.push({
    name: "manifest.json",
    data: encodeUtf8(JSON.stringify(manifest, null, 2)),
  });

  return {
    fileName: buildExportFileName({ title, host, date }),
    zipBytes: createZipStore(entries, { date }),
    manifest,
    exportedCount: included.length,
    truncated,
  };
}
