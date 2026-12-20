import { describe, expect, it, vi } from "vitest";
import {
  OCR_ENGINE_OEM,
  OCR_LANG,
  base64ToBytes,
  createOcrEngine,
  extractOcrLines,
  readImageSize,
} from "../../src/background/offscreen-ocr.js";

describe("background offscreen-ocr", () => {
  function ocrData() {
    return {
      blocks: [
        {
          paragraphs: [
            {
              lines: [
                { text: "  Hello   world ", bbox: { x0: 10, y0: 20, x1: 110, y1: 50 } },
                { text: "   ", bbox: { x0: 0, y0: 0, x1: 1, y1: 1 } },
              ],
            },
            {
              lines: [
                { text: "Second line", bbox: { x0: 5, y0: 60, x1: 200, y1: 90 } },
                { text: "bad bbox", bbox: { x0: 1, y0: 2 } },
              ],
            },
          ],
        },
        { paragraphs: [{ lines: [{ text: "No bbox", bbox: null }] }] },
        {},
      ],
    };
  }

  it("extracts whitespace-normalized lines with valid bboxes", () => {
    expect(extractOcrLines(ocrData())).toEqual([
      { text: "Hello world", bbox: { x0: 10, y0: 20, x1: 110, y1: 50 } },
      { text: "Second line", bbox: { x0: 5, y0: 60, x1: 200, y1: 90 } },
    ]);
    expect(extractOcrLines(null)).toEqual([]);
    expect(extractOcrLines({})).toEqual([]);
  });

  it("decodes base64 to bytes and reads image sizes", () => {
    expect(Array.from(base64ToBytes("QUJD"))).toEqual([65, 66, 67]);
    expect(base64ToBytes("").length).toBe(0);
    expect(readImageSize({ width: 100, height: 50 })).toEqual({ width: 100, height: 50 });
    expect(readImageSize({ naturalWidth: 20, naturalHeight: 10 })).toEqual({ width: 20, height: 10 });
    expect(readImageSize(null)).toEqual({ width: 0, height: 0 });
  });

  it("creates the worker with extension-packaged assets and reuses it", async () => {
    const recognize = vi.fn(async () => ({ data: ocrData() }));
    const terminate = vi.fn(async () => {});
    const createWorkerImpl = vi.fn(async () => ({ recognize, terminate }));
    const createImageBitmapImpl = vi.fn(async () => ({ width: 400, height: 300, close: vi.fn() }));
    const assetUrl = (path) => `chrome-extension://id/${path}`;
    const engine = createOcrEngine({
      createWorkerImpl,
      assetUrl,
      createImageBitmapImpl,
    });

    const result = await engine.recognizeImage({ base64: "QUJD", mediaType: "image/png" });
    expect(createWorkerImpl).toHaveBeenCalledWith(OCR_LANG, OCR_ENGINE_OEM, {
      workerPath: "chrome-extension://id/vendor/tesseract/worker.min.js",
      corePath: "chrome-extension://id/vendor/tesseract/tesseract-core-simd-lstm.wasm.js",
      langPath: "chrome-extension://id/vendor/tesseract/lang",
      workerBlobURL: false,
      gzip: true,
      cacheMethod: "none",
    });
    expect(recognize).toHaveBeenCalledTimes(1);
    const [blobArg, , outputArg] = recognize.mock.calls[0];
    expect(blobArg instanceof Blob).toBe(true);
    expect(blobArg.type).toBe("image/png");
    expect(outputArg).toEqual({ blocks: true, text: true });
    expect(result).toEqual({
      ok: true,
      lines: [
        { text: "Hello world", bbox: { x0: 10, y0: 20, x1: 110, y1: 50 } },
        { text: "Second line", bbox: { x0: 5, y0: 60, x1: 200, y1: 90 } },
      ],
      width: 400,
      height: 300,
    });

    await engine.recognizeImage({ base64: "QUJD", mediaType: "image/png" });
    expect(createWorkerImpl).toHaveBeenCalledTimes(1);
  });

  it("rejects empty base64 and resets the worker after a creation failure", async () => {
    const createWorkerImpl = vi
      .fn()
      .mockRejectedValueOnce(new Error("no wasm"))
      .mockResolvedValueOnce({ recognize: async () => ({ data: { blocks: [] } }) });
    const engine = createOcrEngine({ createWorkerImpl, createImageBitmapImpl: null });
    expect(await engine.recognizeImage({ base64: "" })).toEqual({ ok: false, error: "invalid_request" });
    await expect(engine.recognizeImage({ base64: "QUJD" })).rejects.toThrow("no wasm");
    const second = await engine.recognizeImage({ base64: "QUJD" });
    expect(second).toEqual({ ok: true, lines: [], width: 0, height: 0 });
    expect(createWorkerImpl).toHaveBeenCalledTimes(2);
  });
});
