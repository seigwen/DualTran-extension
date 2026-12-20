import { describe, expect, it } from "vitest";
import {
  EXPORT_MAX_TOTAL_BYTES,
  buildChapterExport,
  buildExportFileName,
  buildExportManifest,
  createZipStore,
  crc32,
  exportImageFileName,
  formatExportDate,
  sanitizeExportBaseName,
} from "../../src/core/imageTranslation/exportChapter.js";

const utf8 = (text) => new TextEncoder().encode(text);

/** Tiny store-only ZIP reader for assertions (local headers only, no compression). */
function readZipEntries(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder();
  const entries = [];
  let offset = 0;
  while (offset + 4 <= bytes.length) {
    const signature = view.getUint32(offset, true);
    if (signature === 0x04034b50) {
      const flags = view.getUint16(offset + 6, true);
      const compression = view.getUint16(offset + 8, true);
      const crc = view.getUint32(offset + 14, true);
      const compressedSize = view.getUint32(offset + 18, true);
      const uncompressedSize = view.getUint32(offset + 22, true);
      const nameLength = view.getUint16(offset + 26, true);
      const extraLength = view.getUint16(offset + 28, true);
      const nameStart = offset + 30;
      const name = decoder.decode(bytes.subarray(nameStart, nameStart + nameLength));
      const dataStart = nameStart + nameLength + extraLength;
      const data = bytes.slice(dataStart, dataStart + compressedSize);
      entries.push({
        name,
        flags,
        compression,
        crc,
        compressedSize,
        uncompressedSize,
        data,
      });
      offset = dataStart + compressedSize;
      continue;
    }
    if (signature === 0x02014b50) break; // central directory reached
    offset += 1;
  }
  const eocdOffset = bytes.length - 22;
  const eocdSignature = view.getUint32(eocdOffset, true);
  const totalEntries = view.getUint16(eocdOffset + 10, true);
  return { entries, eocdSignature, totalEntries };
}

describe("imageTranslation exportChapter", () => {
  it("sanitizes file names, dates and builds the zip name", () => {
    expect(sanitizeExportBaseName("My: Comic / Vol? 1*")).toBe("My-Comic-Vol-1");
    expect(sanitizeExportBaseName("  ...  ")).toBe("dualtran-images");
    expect(sanitizeExportBaseName(null)).toBe("dualtran-images");
    expect(sanitizeExportBaseName("x".repeat(200)).length).toBeLessThanOrEqual(80);
    const date = new Date(Date.UTC(2026, 11, 20, 12, 0, 0));
    expect(formatExportDate(date)).toBe("2026-12-20");
    expect(buildExportFileName({ title: "Chapter 1: The Beginning?", date })).toBe(
      "Chapter-1-The-Beginning-2026-12-20.zip"
    );
    expect(buildExportFileName({ title: "", host: "www.pixiv.net", date })).toBe(
      "www.pixiv.net-2026-12-20.zip"
    );
    expect(buildExportFileName({ date })).toBe("dualtran-images-2026-12-20.zip");
  });

  it("numbers exported images in order with the media-type extension", () => {
    expect(exportImageFileName(0)).toBe("001.png");
    expect(exportImageFileName(11, "image/png")).toBe("012.png");
    expect(exportImageFileName(2, "image/jpeg")).toBe("003.jpg");
    expect(exportImageFileName(3, "image/webp")).toBe("004.webp");
  });

  it("computes the standard CRC-32 test vector", () => {
    expect(crc32(utf8("123456789"))).toBe(0xcbf43926);
    expect(crc32(new Uint8Array(0))).toBe(0);
  });

  it("writes a readable store-only zip with UTF-8 names, data and EOCD", () => {
    const png = new Uint8Array([1, 2, 3, 4, 250]);
    const manifest = utf8('{"version":1,"title":"漫画"}');
    const zip = createZipStore(
      [
        { name: "001.png", data: png },
        { name: "manifest.json", data: manifest },
      ],
      { date: new Date(Date.UTC(2026, 11, 20, 12, 0, 0)) }
    );
    expect(zip).toBeInstanceOf(Uint8Array);
    const parsed = readZipEntries(zip);
    expect(parsed.eocdSignature).toBe(0x06054b50);
    expect(parsed.totalEntries).toBe(2);
    expect(parsed.entries).toHaveLength(2);
    expect(parsed.entries[0].name).toBe("001.png");
    expect(parsed.entries[0].flags & 0x0800).toBe(0x0800);
    expect(parsed.entries[0].compression).toBe(0);
    expect(parsed.entries[0].uncompressedSize).toBe(png.length);
    expect(Array.from(parsed.entries[0].data)).toEqual(Array.from(png));
    expect(parsed.entries[0].crc).toBe(crc32(png));
    expect(parsed.entries[1].name).toBe("manifest.json");
    expect(new TextDecoder().decode(parsed.entries[1].data)).toBe('{"version":1,"title":"漫画"}');

    const empty = createZipStore([]);
    expect(readZipEntries(empty).totalEntries).toBe(0);
  });

  it("builds a manifest with source/translated names, language, time and skipped entries", () => {
    const createdAt = "2026-12-20T12:00:00.000Z";
    const manifest = buildExportManifest({
      title: "Chapter 1",
      host: "pixiv.net",
      pageUrl: "https://www.pixiv.net/artworks/1",
      targetLanguage: "zh-CN",
      createdAt,
      truncated: false,
      images: [
        {
          index: 0,
          sourceUrl: "https://i.pximg.net/img/page-1.jpg?x=1",
          translatedFileName: "001.png",
          mediaType: "image/png",
          mode: "overlay",
        },
      ],
      skipped: [{ sourceUrl: "https://i.pximg.net/img/page-2.jpg", status: "error", error: "fetch_failed" }],
    });
    expect(manifest.version).toBe(1);
    expect(manifest.targetLanguage).toBe("zh-CN");
    expect(manifest.createdAt).toBe(createdAt);
    expect(manifest.images[0]).toEqual({
      index: 1,
      originalFileName: "page-1.jpg",
      translatedFileName: "001.png",
      mediaType: "image/png",
      sourceUrl: "https://i.pximg.net/img/page-1.jpg?x=1",
      mode: "overlay",
    });
    expect(manifest.skipped).toEqual([
      { sourceUrl: "https://i.pximg.net/img/page-2.jpg", status: "error", error: "fetch_failed" },
    ]);
  });

  it("builds a chapter zip with 001.png… then manifest.json in order", () => {
    const date = new Date(Date.UTC(2026, 11, 20, 12, 0, 0));
    const images = [
      { sourceUrl: "https://example.com/a.png", mediaType: "image/png", data: new Uint8Array([9, 9]) },
      { sourceUrl: "https://example.com/b.jpg", mediaType: "image/jpeg", data: new Uint8Array([7, 7, 7]) },
    ];
    const result = buildChapterExport({
      title: "Test",
      host: "example.com",
      targetLanguage: "zh-CN",
      date,
      images,
      skipped: [{ sourceUrl: "https://example.com/c.png", status: "error", error: "too_large" }],
    });
    expect(result.exportedCount).toBe(2);
    expect(result.truncated).toBe(false);
    expect(result.fileName).toBe("Test-2026-12-20.zip");
    expect(result.manifest.images.map((image) => image.translatedFileName)).toEqual([
      "001.png",
      "002.jpg",
    ]);
    const parsed = readZipEntries(result.zipBytes);
    expect(parsed.entries.map((entry) => entry.name)).toEqual(["001.png", "002.jpg", "manifest.json"]);
    expect(Array.from(parsed.entries[0].data)).toEqual([9, 9]);
    const manifestFromZip = JSON.parse(new TextDecoder().decode(parsed.entries[2].data));
    expect(manifestFromZip.skipped).toHaveLength(1);
    expect(manifestFromZip.createdAt).toBe("2026-12-20T12:00:00.000Z");
    expect(EXPORT_MAX_TOTAL_BYTES).toBeGreaterThan(1024 * 1024);
  });

  it("stops at the byte budget and records the remaining images as skipped", () => {
    const date = new Date(Date.UTC(2026, 11, 20, 12, 0, 0));
    const result = buildChapterExport({
      title: "Big",
      host: "example.com",
      targetLanguage: "en",
      date,
      maxBytes: 10,
      images: [
        { sourceUrl: "https://example.com/1.png", mediaType: "image/png", data: new Uint8Array(6) },
        { sourceUrl: "https://example.com/2.png", mediaType: "image/png", data: new Uint8Array(6) },
        { sourceUrl: "https://example.com/3.png", mediaType: "image/png", data: new Uint8Array(2) },
      ],
    });
    expect(result.truncated).toBe(true);
    expect(result.exportedCount).toBe(1);
    expect(result.manifest.truncated).toBe(true);
    expect(result.manifest.images).toHaveLength(1);
    expect(result.manifest.skipped.map((entry) => entry.error)).toEqual(["size_limit", "size_limit"]);
    const parsed = readZipEntries(result.zipBytes);
    expect(parsed.entries.map((entry) => entry.name)).toEqual(["001.png", "manifest.json"]);
  });

  it("returns an empty manifest-only zip when there are no images", () => {
    const result = buildChapterExport({
      title: "",
      host: "site.test",
      targetLanguage: "en",
      date: new Date(Date.UTC(2026, 0, 2)),
      images: [],
    });
    expect(result.exportedCount).toBe(0);
    expect(result.fileName).toBe("site.test-2026-01-02.zip");
    expect(result.manifest.images).toEqual([]);
    const parsed = readZipEntries(result.zipBytes);
    expect(parsed.entries.map((entry) => entry.name)).toEqual(["manifest.json"]);
  });
});
