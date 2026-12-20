import { describe, expect, it } from "vitest";
import {
  IMAGE_BLOCK_LIMITS,
  boxArea,
  boxToPixelRect,
  normalizeBlock,
  normalizeBlocks,
  normalizeBox,
  ocrLinesToBlocks,
  pixelBoxToNormalized,
} from "../../src/core/imageTranslation/blocks.js";

describe("imageTranslation blocks", () => {
  it("clamps a box into 0-1000 and rejects degenerate boxes", () => {
    expect(normalizeBox([-20, 10, 1200, 500])).toEqual([0, 10, 1000, 500]);
    expect(normalizeBox([100, 100, 100, 200])).toBeNull();
    expect(normalizeBox([200, 100, 100, 200])).toBeNull();
    expect(normalizeBox([10, 10, 11, 11])).toBeNull(); // area 1 < minArea
    expect(normalizeBox([0, 0, 100, 100, 5])).toBeNull();
    expect(normalizeBox(["a", 0, 100, 100])).toBeNull();
    expect(normalizeBox([0, 0, Number.NaN, 100])).toBeNull();
    expect(boxArea([0, 0, 100, 100])).toBe(10000);
  });

  it("requires a non-empty translation when translating, keeps OCR blocks otherwise", () => {
    expect(normalizeBlock({ box: [0, 0, 100, 100], original: "Hi", translation: "" })).toBeNull();
    expect(
      normalizeBlock({ box: [0, 0, 100, 100], original: "Hi", translation: "你好" })
    ).toEqual({ box: [0, 0, 100, 100], original: "Hi", translation: "你好" });
    const ocr = normalizeBlock(
      { box: [0, 0, 100, 100], original: "Hi" },
      { requireTranslation: false }
    );
    expect(ocr).toEqual({ box: [0, 0, 100, 100], original: "Hi", translation: "" });
  });

  it("drops invalid blocks, sorts top-to-bottom then left-to-right and caps at maxBlocks", () => {
    const blocks = normalizeBlocks([
      { box: [500, 500, 900, 600], original: "c", translation: "C" },
      { box: [10, 10, 200, 80], original: "a", translation: "A" },
      { box: [50, 8, 90, 60], original: "b", translation: "B" },
      { box: [0, 0, 10, 10], original: "x", translation: "" },
      null,
      { box: [1, 2], original: "bad", translation: "bad" },
    ]);
    expect(blocks.map((b) => b.original)).toEqual(["b", "a", "c"]);
    const capped = normalizeBlocks(
      [
        { box: [0, 0, 100, 100], original: "1", translation: "1" },
        { box: [0, 200, 100, 300], original: "2", translation: "2" },
        { box: [0, 400, 100, 500], original: "3", translation: "3" },
      ],
      { maxBlocks: 2 }
    );
    expect(capped).toHaveLength(2);
  });

  it("truncates overly long translation and original text", () => {
    const block = normalizeBlock({
      box: [0, 0, 100, 100],
      original: "o".repeat(IMAGE_BLOCK_LIMITS.maxOriginalChars + 50),
      translation: "t".repeat(IMAGE_BLOCK_LIMITS.maxTranslationChars + 50),
    });
    expect(block.original).toHaveLength(IMAGE_BLOCK_LIMITS.maxOriginalChars);
    expect(block.translation).toHaveLength(IMAGE_BLOCK_LIMITS.maxTranslationChars);
  });

  it("converts normalized boxes to pixel rects", () => {
    expect(boxToPixelRect([0, 0, 1000, 1000], 800, 600)).toEqual({ x: 0, y: 0, w: 800, h: 600 });
    expect(boxToPixelRect([250, 500, 750, 1000], 800, 600)).toEqual({ x: 200, y: 300, w: 400, h: 300 });
    expect(pixelBoxToNormalized(200, 300, 600, 600, 800, 600)).toEqual([250, 500, 750, 1000]);
    expect(pixelBoxToNormalized(0, 0, 10, 10, 0, 600)).toBeNull();
  });

  it("converts OCR lines to normalized blocks and drops empty lines", () => {
    const blocks = ocrLinesToBlocks(
      [
        { text: "Hello there", bbox: { x0: 100, y0: 200, x1: 300, y1: 260 } },
        { text: "   ", bbox: { x0: 0, y0: 0, x1: 100, y1: 100 } },
        { text: "Second line", bbox: [150, 700, 500, 760] },
      ],
      1000,
      1000
    );
    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toEqual({
      box: [100, 200, 300, 260],
      original: "Hello there",
      translation: "Hello there",
    });
    expect(blocks[1].box).toEqual([150, 700, 500, 760]);
  });
});
