import { describe, expect, it } from "vitest";
import {
  NO_LINE_END,
  NO_LINE_START,
  TEXT_LAYOUT,
  contrastTextColor,
  drawImageBlocks,
  fitFontSize,
  isCjkChar,
  isRtlText,
  pickColors,
  relativeLuminance,
  rgbToHex,
  wrapText,
} from "../../src/core/imageTranslation/render.js";

function makeImageData(width, height, fill, regions = []) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = fill[0];
    data[i * 4 + 1] = fill[1];
    data[i * 4 + 2] = fill[2];
    data[i * 4 + 3] = 255;
  }
  for (const region of regions) {
    for (let y = region.y; y < region.y + region.h; y++) {
      for (let x = region.x; x < region.x + region.w; x++) {
        const idx = (y * width + x) * 4;
        data[idx] = region.color[0];
        data[idx + 1] = region.color[1];
        data[idx + 2] = region.color[2];
      }
    }
  }
  return { data, width, height };
}

/** Approximate glyph widths: CJK = 1em, Latin = 0.55em. */
function measureText(text, size) {
  let width = 0;
  for (const ch of String(text || "")) width += (isCjkChar(ch) ? 1 : 0.55) * size;
  return width;
}

describe("imageTranslation render helpers", () => {
  it("converts RGB to hex and luminance, picks contrasting colors", () => {
    expect(rgbToHex(0, 128, 255)).toBe("#0080ff");
    expect(rgbToHex(300, -5, 10)).toBe("#ff000a");
    expect(relativeLuminance(255, 255, 255)).toBeGreaterThan(relativeLuminance(0, 0, 0));
    expect(contrastTextColor([0, 0, 0])).toBe("#ffffff");
    expect(contrastTextColor([255, 255, 255])).toBe("#000000");
  });

  it("picks dominant background + secondary text color from a region", () => {
    const image = makeImageData(20, 20, [255, 255, 255], [
      { x: 0, y: 0, w: 4, h: 20, color: [20, 20, 20] }, // 20% dark stripes
    ]);
    const colors = pickColors(image, { x: 0, y: 0, w: 20, h: 20 });
    expect(colors.background).toBe("#ffffff");
    expect(colors.text).toBe("#141414");
  });

  it("falls back to black/white text when the top two colors are too close in luminance", () => {
    const image = makeImageData(20, 20, [128, 128, 128], [
      { x: 0, y: 0, w: 5, h: 20, color: [150, 150, 150] },
    ]);
    const colors = pickColors(image, { x: 0, y: 0, w: 20, h: 20 });
    expect(colors.text).toBe("#ffffff");
  });

  it("uses a single color as background with contrasting text when the region is flat", () => {
    const image = makeImageData(10, 10, [200, 20, 20]);
    const colors = pickColors(image, { x: 0, y: 0, w: 10, h: 10 });
    expect(colors.background).toBe("#c81414");
    expect(colors.text).toBe("#ffffff");
    expect(pickColors(null, { x: 0, y: 0, w: 10, h: 10 }).background).toBe("#ffffff");
  });

  it("wraps Latin text per word and CJK text per character", () => {
    const measure = (text) => String(text).length * 10;
    expect(wrapText("The quick brown fox jumps", 90, measure)).toEqual([
      "The quick",
      "brown fox",
      "jumps",
    ]);
    expect(wrapText("你好世界和平", 30, (text) => text.length * 10)).toEqual([
      "你好世",
      "界和平",
    ]);
  });

  it("keeps closing punctuation off line starts and opening punctuation off line ends", () => {
    expect(NO_LINE_START).toContain("。");
    expect(NO_LINE_END).toContain("（");
    const measure = (text) => String(text).length * 10;
    const linesA = wrapText("Hello ,", 50, measure);
    expect(linesA).toEqual(["Hello ,"]);
    const linesB = wrapText("hello (world)", 60, measure);
    expect(linesB).toEqual(["hello", "(world)"]);
    for (const line of linesB) {
      expect(line.startsWith("(") ? line : line).not.toBe("");
      expect(NO_LINE_END.includes(line.slice(-1))).toBe(false);
    }
    const linesC = wrapText("ab (cd", 50, measure);
    for (const line of linesC) {
      expect(line.endsWith("(")).toBe(false);
    }
  });

  it("hard-breaks a single Latin token longer than the line", () => {
    const lines = wrapText("Supercalifragilistic", 50, (text) => text.length * 10);
    expect(lines).toEqual(["Super", "calif", "ragil", "istic"]);
  });

  it("fits the font size from the sqrt(area/chars)*0.7 estimate and shrinks to fit", () => {
    const result = fitFontSize({
      text: "Hello",
      width: 100,
      height: 40,
      measure: measureText,
    });
    expect(result.fontSize).toBe(20);
    expect(result.lines).toEqual(["Hello"]);
    expect(result.lineHeight).toBeCloseTo(24, 5);

    const tiny = fitFontSize({
      text: "A very long sentence that cannot fit into a tiny box",
      width: 10,
      height: 10,
      measure: measureText,
    });
    expect(tiny.fontSize).toBe(TEXT_LAYOUT.minFontSize);
    expect(tiny.lines.length).toBeGreaterThan(1);

    const huge = fitFontSize({ text: "x", width: 2000, height: 2000, measure: measureText });
    expect(huge.fontSize).toBe(TEXT_LAYOUT.maxFontSize);
  });

  it("detects CJK characters and RTL text", () => {
    expect(isCjkChar("你")).toBe(true);
    expect(isCjkChar("あ")).toBe(true);
    expect(isCjkChar("A")).toBe(false);
    expect(isRtlText("\u05e9\u05dc\u05d5\u05dd")).toBe(true);
    expect(isRtlText("hello")).toBe(false);
  });

  it("draws each block with a background fill and centered text", () => {
    const image = makeImageData(100, 100, [240, 240, 240]);
    const calls = [];
    const ctx = {
      fillStyle: "",
      font: "",
      textAlign: "",
      textBaseline: "",
      measureText: (text) => ({ width: measureText(text, 16) }),
      fillRect: (...args) => calls.push({ kind: "rect", args, fillStyle: ctx.fillStyle }),
      fillText: (...args) => calls.push({ kind: "text", args, fillStyle: ctx.fillStyle, align: ctx.textAlign }),
    };
    const drawn = drawImageBlocks(ctx, {
      blocks: [{ box: [100, 100, 500, 300], original: "Hi", translation: "Hi" }],
      imageData: image,
      width: 100,
      height: 100,
    });
    expect(drawn).toBe(1);
    const rect = calls.find((c) => c.kind === "rect");
    expect(rect.args).toEqual([10, 10, 40, 20]);
    expect(rect.fillStyle).toBe("#f0f0f0");
    const text = calls.find((c) => c.kind === "text");
    expect(text.args[0]).toBe("Hi");
    expect(text.align).toBe("center");
    expect(text.fillStyle).toBe("#000000");
  });

  it("right-aligns RTL translations and skips empty translations", () => {
    const image = makeImageData(100, 100, [0, 0, 0]);
    const calls = [];
    const ctx = {
      fillStyle: "",
      font: "",
      textAlign: "",
      textBaseline: "",
      measureText: (text) => ({ width: measureText(text, 12) }),
      fillRect: () => {},
      fillText: (...args) => calls.push({ args, align: ctx.textAlign }),
    };
    const drawn = drawImageBlocks(ctx, {
      blocks: [
        { box: [0, 0, 500, 500], original: "x", translation: "\u05e9\u05dc\u05d5\u05dd" },
        { box: [0, 500, 500, 900], original: "x", translation: "   " },
      ],
      imageData: image,
      width: 100,
      height: 100,
    });
    expect(drawn).toBe(1);
    expect(calls).toHaveLength(1);
    expect(calls[0].align).toBe("right");
  });
});
