import { describe, expect, it } from "vitest";
import {
  CANVAS_RECORD_ATTRIBUTE,
  buildCanvasReplayPlan,
  decodeCanvasRecord,
  encodeCanvasRecord,
  normalizeCanvasDrawRecord,
  normalizeDrawImageArgs,
  parseBackgroundImageUrl,
} from "../../src/core/imageTranslation/canvasArgs.js";

describe("imageTranslation canvas draw args + record", () => {
  it("normalizes the three drawImage call shapes", () => {
    expect(normalizeDrawImageArgs([10, 20], 800, 1200)).toEqual({
      hasSourceRect: false,
      sx: 0,
      sy: 0,
      sWidth: 800,
      sHeight: 1200,
      dx: 10,
      dy: 20,
      dWidth: 800,
      dHeight: 1200,
    });
    expect(normalizeDrawImageArgs([10, 20, 400, 600], 800, 1200)).toEqual({
      hasSourceRect: false,
      sx: 0,
      sy: 0,
      sWidth: 800,
      sHeight: 1200,
      dx: 10,
      dy: 20,
      dWidth: 400,
      dHeight: 600,
    });
    expect(normalizeDrawImageArgs([0, 100, 800, 1000, 0, 0, 400, 500], 800, 1200)).toEqual({
      hasSourceRect: true,
      sx: 0,
      sy: 100,
      sWidth: 800,
      sHeight: 1000,
      dx: 0,
      dy: 0,
      dWidth: 400,
      dHeight: 500,
    });
    expect(normalizeDrawImageArgs([], 800, 1200)).toBeNull();
    expect(normalizeDrawImageArgs([NaN, 0], 800, 1200)).toBeNull();
    expect(normalizeDrawImageArgs([0, 0, 0, 100], 800, 1200)).toBeNull();
  });

  it("validates canvas records, including URL length and scheme caps", () => {
    const record = normalizeCanvasDrawRecord({
      url: "https://cdn.example.com/page-1.webp?x=1",
      imageWidth: 800,
      imageHeight: 1200,
      hasSourceRect: false,
      dx: 0,
      dy: 0,
      dWidth: 800,
      dHeight: 1200,
      canvasWidth: 800,
      canvasHeight: 1200,
      ts: 123,
    });
    expect(record).toMatchObject({
      url: "https://cdn.example.com/page-1.webp?x=1",
      canvasWidth: 800,
      canvasHeight: 1200,
      dx: 0,
      dy: 0,
      dWidth: 800,
      dHeight: 1200,
      ts: 123,
    });

    expect(normalizeCanvasDrawRecord(null)).toBeNull();
    expect(normalizeCanvasDrawRecord({ url: "", canvasWidth: 10, canvasHeight: 10 })).toBeNull();
    expect(normalizeCanvasDrawRecord({ url: "javascript:alert(1)", canvasWidth: 10, canvasHeight: 10 })).toBeNull();
    expect(normalizeCanvasDrawRecord({ url: "https://x.test/a.png", canvasWidth: 0, canvasHeight: 10 })).toBeNull();
    expect(
      normalizeCanvasDrawRecord({ url: `https://x.test/${"a".repeat(5000)}.png`, canvasWidth: 10, canvasHeight: 10 })
    ).toBeNull();
    const dataUrl = `data:image/png;base64,${"A".repeat(6000)}`;
    expect(normalizeCanvasDrawRecord({ url: dataUrl, canvasWidth: 10, canvasHeight: 10 }).url).toBe(dataUrl);
  });

  it("encodes and decodes records through base64 and rejects bad payloads", () => {
    const record = normalizeCanvasDrawRecord({
      url: "https://cdn.example.com/漫画/页1.webp",
      imageWidth: 800,
      imageHeight: 1200,
      hasSourceRect: true,
      sx: 0,
      sy: 0,
      sWidth: 800,
      sHeight: 1200,
      dx: 0,
      dy: 0,
      dWidth: 800,
      dHeight: 1200,
      canvasWidth: 800,
      canvasHeight: 1200,
      ts: 42,
    });
    const encoded = encodeCanvasRecord(record);
    expect(typeof encoded).toBe("string");
    expect(encoded.length).toBeGreaterThan(10);
    expect(decodeCanvasRecord(encoded)).toEqual(record);
    expect(decodeCanvasRecord("not-base64-$$$")).toBeNull();
    expect(decodeCanvasRecord(encodeCanvasRecord({ bogus: true }))).toBeNull();
    expect(CANVAS_RECORD_ATTRIBUTE).toBe("data-dualtran-canvas");
  });

  it("builds an 8-argument replay plan at the canvas dimensions", () => {
    const record = normalizeCanvasDrawRecord({
      url: "https://cdn.example.com/page.jpg",
      imageWidth: 800,
      imageHeight: 1200,
      hasSourceRect: false,
      dx: 0,
      dy: 0,
      dWidth: 400,
      dHeight: 600,
      canvasWidth: 400,
      canvasHeight: 600,
    });
    expect(buildCanvasReplayPlan(record)).toEqual({
      width: 400,
      height: 600,
      args: [0, 0, 800, 1200, 0, 0, 400, 600],
    });
    expect(buildCanvasReplayPlan({})).toBeNull();
  });

  it("parses background-image URLs from computed or inline style strings", () => {
    expect(parseBackgroundImageUrl('url("https://a.test/b.png")')).toBe("https://a.test/b.png");
    expect(parseBackgroundImageUrl("url('https://a.test/b.png?x=1')")).toBe("https://a.test/b.png?x=1");
    expect(parseBackgroundImageUrl("url(https://a.test/b.png)")).toBe("https://a.test/b.png");
    expect(
      parseBackgroundImageUrl('linear-gradient(#fff, #000), url("data:image/png;base64,QUJD")')
    ).toBe("data:image/png;base64,QUJD");
    expect(parseBackgroundImageUrl("none")).toBeNull();
    expect(parseBackgroundImageUrl("")).toBeNull();
    expect(parseBackgroundImageUrl("url(javascript:alert(1))")).toBeNull();
  });
});
