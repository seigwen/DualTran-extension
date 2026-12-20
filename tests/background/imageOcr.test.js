import { describe, expect, it, vi } from "vitest";
import {
  IMAGE_OCR_ERRORS,
  MAX_OCR_BASE64_CHARS,
  createImageOcrBridge,
  ensureOcrOffscreenDocument,
} from "../../src/background/imageOcr.js";

describe("background imageOcr", () => {
  it("ensureOcrOffscreenDocument returns false without chrome.offscreen (Firefox)", async () => {
    expect(
      await ensureOcrOffscreenDocument({ offscreen: undefined, documentUrl: "chrome-extension://x/o.html" })
    ).toBe(false);
  });

  it("reuses an existing offscreen document", async () => {
    const offscreen = {
      hasDocument: vi.fn(async () => true),
      createDocument: vi.fn(),
      Reason: { WORKERS: "WORKERS", AUDIO_PLAYBACK: "AUDIO_PLAYBACK" },
    };
    expect(await ensureOcrOffscreenDocument({ offscreen, documentUrl: "u" })).toBe(true);
    expect(offscreen.createDocument).not.toHaveBeenCalled();
  });

  it("creates the shared offscreen document with WORKERS + AUDIO_PLAYBACK reasons", async () => {
    const offscreen = {
      hasDocument: vi.fn(async () => false),
      createDocument: vi.fn(async () => {}),
      Reason: { WORKERS: "WORKERS", AUDIO_PLAYBACK: "AUDIO_PLAYBACK" },
    };
    expect(await ensureOcrOffscreenDocument({ offscreen, documentUrl: "chrome-extension://x/o.html" })).toBe(true);
    expect(offscreen.createDocument).toHaveBeenCalledWith({
      url: "chrome-extension://x/o.html",
      reasons: ["WORKERS", "AUDIO_PLAYBACK"],
      justification: expect.any(String),
    });
  });

  it("returns true when createDocument throws but the document now exists", async () => {
    let has = false;
    const offscreen = {
      hasDocument: vi.fn(async () => has),
      createDocument: vi.fn(async () => {
        has = true;
        throw new Error("already exists");
      }),
      Reason: { WORKERS: "WORKERS" },
    };
    expect(await ensureOcrOffscreenDocument({ offscreen, documentUrl: "u" })).toBe(true);
  });

  it("createImageOcrBridge validates the request before touching the offscreen document", async () => {
    const ensureOffscreen = vi.fn(async () => true);
    const sendToOffscreen = vi.fn(async () => ({ ok: true, lines: [] }));
    const handler = createImageOcrBridge({ ensureOffscreen, sendToOffscreen });

    expect(await handler({ action: "other" })).toBeNull();
    expect(await handler({ action: "imageOcrRecognize", base64: "" })).toEqual({
      ok: false,
      error: IMAGE_OCR_ERRORS.invalid_request,
    });
    expect(
      await handler({ action: "imageOcrRecognize", base64: "A".repeat(MAX_OCR_BASE64_CHARS + 1) })
    ).toEqual({ ok: false, error: IMAGE_OCR_ERRORS.too_large });
    expect(ensureOffscreen).not.toHaveBeenCalled();
    expect(sendToOffscreen).not.toHaveBeenCalled();
  });

  it("createImageOcrBridge returns ocr_unavailable when offscreen is unavailable", async () => {
    const sendToOffscreen = vi.fn();
    const handler = createImageOcrBridge({
      ensureOffscreen: async () => false,
      sendToOffscreen,
    });
    expect(await handler({ action: "imageOcrRecognize", base64: "QUJD" })).toEqual({
      ok: false,
      error: IMAGE_OCR_ERRORS.ocr_unavailable,
    });
    expect(sendToOffscreen).not.toHaveBeenCalled();
  });

  it("createImageOcrBridge forwards to the offscreen document and returns its response", async () => {
    const sendToOffscreen = vi.fn(async () => ({ ok: true, lines: [{ text: "Hi" }], width: 10, height: 10 }));
    const handler = createImageOcrBridge({
      ensureOffscreen: async () => true,
      sendToOffscreen,
    });
    const result = await handler({ action: "imageOcrRecognize", base64: "QUJD", mediaType: "image/jpeg" });
    expect(sendToOffscreen).toHaveBeenCalledWith({
      action: "imageOcrRecognizeOffscreen",
      base64: "QUJD",
      mediaType: "image/jpeg",
    });
    expect(result).toEqual({ ok: true, lines: [{ text: "Hi" }], width: 10, height: 10 });
  });

  it("createImageOcrBridge retries while the offscreen listener is not ready yet", async () => {
    const sendToOffscreen = vi
      .fn()
      .mockRejectedValueOnce(new Error("Receiving end does not exist"))
      .mockResolvedValueOnce({ ok: true, lines: [], width: 1, height: 1 });
    const sleep = vi.fn(async () => {});
    const handler = createImageOcrBridge({
      ensureOffscreen: async () => true,
      sendToOffscreen,
      sleep,
    });
    expect(await handler({ action: "imageOcrRecognize", base64: "QUJD" })).toEqual({
      ok: true,
      lines: [],
      width: 1,
      height: 1,
    });
    expect(sendToOffscreen).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledTimes(1);
  });

  it("createImageOcrBridge returns the offscreen response as-is (no retry on OCR errors)", async () => {
    const sendToOffscreen = vi.fn(async () => ({ ok: false, error: "ocr_failed", message: "wasm" }));
    const sleep = vi.fn(async () => {});
    const handler = createImageOcrBridge({
      ensureOffscreen: async () => true,
      sendToOffscreen,
      sleep,
    });
    expect(await handler({ action: "imageOcrRecognize", base64: "QUJD" })).toEqual({
      ok: false,
      error: "ocr_failed",
      message: "wasm",
    });
    expect(sendToOffscreen).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it("createImageOcrBridge maps persistent offscreen exceptions to ocr_failed after bounded retries", async () => {
    const sendToOffscreen = vi.fn(async () => {
      throw new Error("boom");
    });
    const sleep = vi.fn(async () => {});
    const handler = createImageOcrBridge({
      ensureOffscreen: async () => true,
      sendToOffscreen,
      sleep,
      maxAttempts: 3,
    });
    expect(await handler({ action: "imageOcrRecognize", base64: "QUJD" })).toEqual({
      ok: false,
      error: IMAGE_OCR_ERRORS.ocr_failed,
      message: "boom",
    });
    expect(sendToOffscreen).toHaveBeenCalledTimes(3);
    expect(sleep).toHaveBeenCalledTimes(2);
  });
});
