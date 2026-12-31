import { describe, expect, it } from "vitest";
import {
  detectDocumentFormat,
  getExportKinds,
  formatLabelKey,
} from "../../src/core/document/formats.js";
import {
  normalizePdfStyle,
  PDF_STYLE_DEFAULTS,
} from "../../src/core/document/options.js";
import {
  shouldSkipSegment,
  dedupeSegments,
  planBatches,
  segmentStats,
  splitBatchInHalf,
  resetSegmentsForRetry,
  createSegment,
} from "../../src/core/document/segments.js";
import { protectInline, restoreInline } from "../../src/core/document/inline.js";
import {
  buildPdfBlocks,
  parsePdfPageRange,
  isScannedText,
  buildBlocksFromOcrLines,
} from "../../src/core/document/pdfLayout.js";
import {
  addQueueItems,
  applyItemUpdate,
  clearFinishedQueueItems,
  nextQueueItem,
  queueSummary,
  removeQueueItem,
  stopQueue,
} from "../../src/core/document/queue.js";
import {
  buildOptionsFingerprintInput,
  stableStringify,
  buildServiceKey,
} from "../../src/core/document/fingerprint.js";
import { sameLanguage } from "../../src/core/document/language.js";
import { buildRollingContext } from "../../src/core/document/context.js";
import {
  parseDocumentGlossaryText,
  formatDocumentGlossaryText,
  normalizeDocumentGlossary,
  normalizeDocumentCustomPrompt,
} from "../../src/core/document/glossary.js";
import { layoutBlockText } from "../../src/core/document/pdfInplace.js";

describe("document formats", () => {
  it("detects formats from extensions and mime types", () => {
    expect(detectDocumentFormat("paper.PDF")).toBe("pdf");
    expect(detectDocumentFormat("book.epub")).toBe("epub");
    expect(detectDocumentFormat("doc.docx")).toBe("docx");
    expect(detectDocumentFormat("a.md")).toBe("markdown");
    expect(detectDocumentFormat("a.htm")).toBe("html");
    expect(detectDocumentFormat("a.txt")).toBe("txt");
    expect(detectDocumentFormat("a.json")).toBe("json");
    expect(detectDocumentFormat("a.srt")).toBe("subtitle");
    expect(detectDocumentFormat("a.vtt")).toBe("subtitle");
    expect(detectDocumentFormat("a.ass")).toBe("subtitle");
    expect(detectDocumentFormat("a.lrc")).toBe("subtitle");
    expect(detectDocumentFormat("unknown.xyz", "application/pdf")).toBe("pdf");
    expect(detectDocumentFormat("unknown.xyz")).toBeNull();
  });

  it("exposes export kinds and label keys", () => {
    expect(getExportKinds("pdf")).toContain("imagePdf");
    expect(getExportKinds("subtitle")).toContain("plainText");
    expect(getExportKinds("json")).toEqual(["original"]);
    expect(formatLabelKey("pdf")).toBe("documentFormatPdf");
  });
});

describe("pdf style options", () => {
  it("merges and clamps values", () => {
    expect(normalizePdfStyle(null)).toEqual(PDF_STYLE_DEFAULTS);
    const normalized = normalizePdfStyle({ readingTone: "sepia", adjustLayout: 99, adjustFontSize: 10, lineSpacing: -5 });
    expect(normalized.readingTone).toBe("sepia");
    expect(normalized.adjustLayout).toBe(30);
    expect(normalized.adjustFontSize).toBe(60);
    expect(normalized.lineSpacing).toBe(0);
  });
});

describe("document segments", () => {
  it("skips empty, URL-only, numeric-only content", () => {
    expect(shouldSkipSegment("")).toBe(true);
    expect(shouldSkipSegment("   ")).toBe(true);
    expect(shouldSkipSegment("https://example.com/a")).toBe(true);
    expect(shouldSkipSegment("12,345.00")).toBe(true);
    expect(shouldSkipSegment("Hello world")).toBe(false);
    expect(shouldSkipSegment("你好")).toBe(false);
  });

  it("dedupes pending segments by text and plans bounded batches", () => {
    const segments = [
      { ...createSegment("s0", "same"), status: "pending" },
      { ...createSegment("s1", "same"), status: "pending" },
      { ...createSegment("s2", "other"), status: "pending" },
      { ...createSegment("s3", "done"), status: "done" },
    ];
    const groups = dedupeSegments(segments);
    expect(groups).toHaveLength(2);
    expect(groups[0].segments).toHaveLength(2);
    const batches = planBatches(
      groups.map((g) => ({ text: g.text, key: g.key })),
      { maxSegments: 1, maxChars: 100 }
    );
    expect(batches).toHaveLength(2);
  });

  it("computes stats, splits batches and resets failed segments", () => {
    const segments = [
      { status: "done" },
      { status: "failed" },
      { status: "skipped" },
      { status: "pending" },
    ];
    const stats = segmentStats(segments);
    expect(stats.total).toBe(4);
    expect(stats.totalActive).toBe(3);
    expect(splitBatchInHalf([1, 2, 3])[0]).toEqual([1, 2]);
    resetSegmentsForRetry(segments);
    expect(segments[1].status).toBe("pending");
  });
});

describe("inline protection", () => {
  it("keeps code, links and html tags intact", () => {
    const { text, tokens } = protectInline('Use `npm` with [docs](https://x.y) <b>now</b>');
    expect(text).not.toContain("npm");
    expect(text).toContain("⟦0⟧");
    const restored = restoreInline(`${text} translated`, tokens);
    expect(restored).toContain("`npm`");
    expect(restored).toContain("(https://x.y)");
    expect(restored).toContain("<b>");
  });

  it("returns null when a token was lost", () => {
    const { text, tokens } = protectInline("a `code` b");
    expect(restoreInline("missing token", tokens)).toBeNull();
    expect(text).toContain("⟦0⟧");
  });
});

describe("pdf layout", () => {
  it("parses page ranges including the from-end syntax", () => {
    expect(parsePdfPageRange("", 10).pages).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(parsePdfPageRange("1,3-5", 10).pages).toEqual([1, 3, 4, 5]);
    expect(parsePdfPageRange("3--2", 10).pages).toEqual([3, 4, 5, 6, 7, 8, 9]);
    expect(parsePdfPageRange("0", 10).ok).toBe(false);
    expect(parsePdfPageRange("11", 10).ok).toBe(false);
    expect(parsePdfPageRange("5-3", 10).ok).toBe(false);
    expect(parsePdfPageRange("bad", 10).ok).toBe(false);
  });

  it("flags scanned text by effective character count", () => {
    expect(isScannedText(5, 1)).toBe(true);
    expect(isScannedText(500, 1)).toBe(false);
  });

  it("builds paragraph blocks with normalized boxes", () => {
    const blocks = buildPdfBlocks({
      pageWidth: 600,
      pageHeight: 800,
      items: [
        { str: "Hello", x: 50, y: 100, width: 60, height: 12, fontSize: 12 },
        { str: "world", x: 115, y: 100, width: 30, height: 12, fontSize: 12 },
        { str: "Second paragraph.", x: 50, y: 300, width: 120, height: 12, fontSize: 12 },
      ],
    });
    expect(blocks.length).toBe(2);
    expect(blocks[0].text).toBe("Hello world");
    expect(blocks[0].box.x).toBeCloseTo(50 / 600);
    expect(blocks[1].text).toContain("Second");
  });

  it("orders two-column pages left column first", () => {
    const items = [];
    // Right column lines appear first in the raw item order.
    for (let i = 0; i < 4; i += 1) {
      items.push({ str: `R${i}`, x: 340, y: 100 + i * 20, width: 120, height: 12, fontSize: 12 });
      items.push({ str: `L${i}`, x: 40, y: 100 + i * 20, width: 120, height: 12, fontSize: 12 });
    }
    const blocks = buildPdfBlocks({ items, pageWidth: 600, pageHeight: 800 });
    expect(blocks.length).toBeGreaterThanOrEqual(2);
    expect(blocks[0].text).toContain("L0");
    expect(blocks[blocks.length - 1].text).toContain("R3");
  });

  it("converts OCR lines into blocks", () => {
    const blocks = buildBlocksFromOcrLines(
      [
        { text: "OCR line one", bbox: { x0: 10, y0: 10, x1: 110, y1: 22 } },
        { text: "OCR line two", bbox: { x0: 10, y0: 30, x1: 110, y1: 42 } },
      ],
      200,
      100
    );
    expect(blocks.length).toBe(1);
    expect(blocks[0].text).toBe("OCR line one OCR line two");
  });
});

describe("batch queue state", () => {
  it("caps files and total size, supports stop/clear", () => {
    const entry = (id, size = 1) => ({ id, file: { name: `${id}.txt` }, format: "txt", name: `${id}.txt`, size });
    const result = addQueueItems({ items: [] }, [entry("a"), entry("b"), entry("c")], {
      maxFiles: 2,
      maxFileBytes: 10,
      maxTotalBytes: 10,
    });
    expect(result.state.items).toHaveLength(2);
    expect(result.rejected[0].reason).toBe("too_many_files");
    const next = nextQueueItem(result.state);
    expect(next.id).toBe("a");
    const updated = applyItemUpdate(result.state, "a", { status: "done" });
    expect(queueSummary(updated).done).toBe(1);
    expect(nextQueueItem(updated).id).toBe("b");
    const stopped = stopQueue(updated);
    expect(stopped.stopRequested).toBe(true);
    expect(clearFinishedQueueItems(stopped).items).toHaveLength(1);
    expect(removeQueueItem(stopped, "b").items).toHaveLength(1);
  });
});

describe("fingerprint + language + context + glossary", () => {
  it("builds stable fingerprints", () => {
    const a = buildOptionsFingerprintInput({
      format: "pdf",
      targetLanguage: "zh-CN",
      serviceKey: buildServiceKey({ documentTranslationService: "ai" }, { provider: "openai", model: "gpt", reasoningDepth: "low" }),
      options: { documentTranslationJsonScope: "value" },
      parserVersion: "doc-v1",
    });
    const b = buildOptionsFingerprintInput({
      format: "pdf",
      targetLanguage: "zh-CN",
      serviceKey: "ai:openai:gpt:low",
      options: { documentTranslationJsonScope: "value" },
      parserVersion: "doc-v1",
    });
    expect(stableStringify(a)).toBe(stableStringify(b));
  });

  it("compares language codes", () => {
    expect(sameLanguage("zh-CN", "zh-TW")).toBe(true);
    expect(sameLanguage("en", "fr")).toBe(false);
    expect(sameLanguage("", "en")).toBe(false);
  });

  it("builds rolling context from preceding translated segments", () => {
    const segments = [
      { text: "First source", translation: "First translation", status: "done", meta: { chapterTitle: "Chapter 1" } },
      { text: "Second source", translation: "Second translation", status: "done", meta: {} },
      { text: "Current source", translation: "", status: "pending", meta: { chapterTitle: "Chapter 1" } },
    ];
    const context = buildRollingContext(segments, 2, { maxPrevSegments: 2, maxChars: 600 });
    expect(context).toContain("do NOT translate");
    expect(context).toContain("First translation");
    expect(context).toContain("Second translation");
    expect(context).toContain("Chapter: Chapter 1");
    expect(buildRollingContext(segments, 0)).toBe("");
  });

  it("parses, normalizes and formats glossary text", () => {
    const entries = parseDocumentGlossaryText("DualTran => DualTran\n# comment\nTransformer = Transformer model\nbroken line");
    expect(entries).toHaveLength(2);
    expect(formatDocumentGlossaryText(entries)).toContain("DualTran => DualTran");
    expect(normalizeDocumentGlossary([{ from: "A", to: "甲" }, { from: "a", to: "乙" }])).toHaveLength(1);
    expect(normalizeDocumentCustomPrompt("  keep names  ")).toBe("keep names");
  });
});

describe("in-place text layout", () => {
  const measure = (text, fontPx) => String(text).length * fontPx * 0.5;
  it("fits text by shrinking the font and reports clipping", () => {
    const layout = layoutBlockText({
      text: "A fairly long sentence that needs to wrap across multiple lines ".repeat(6),
      boxPx: { width: 80, height: 24 },
      style: { overflowRestriction: true },
      measureText: measure,
    });
    expect(layout.lines.length).toBeGreaterThan(1);
    expect(layout.fontPx).toBeLessThanOrEqual(24);
    expect(layout.overflow).toBe(true);
    expect(layout.clipped).toBe(true);
  });

  it("respects first-line indent and left shift helpers", () => {
    const layout = layoutBlockText({
      text: "Short",
      boxPx: { width: 200, height: 60 },
      style: { firstLineIndent: true, adjustFontSize: 100 },
      measureText: measure,
    });
    expect(layout.firstLineIndent).toBeGreaterThan(0);
  });
});
