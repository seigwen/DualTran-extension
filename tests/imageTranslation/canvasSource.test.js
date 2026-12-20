import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reconstructCanvasImage } from "../../src/contentScript/imageTranslation/canvasSource.js";

const realCreateElement = document.createElement.bind(document);

beforeEach(() => {
  document.documentElement.innerHTML = "<head></head><body></body>";
});

afterEach(() => {
  vi.restoreAllMocks();
});

function stubElements() {
  const ctx = { drawImage: vi.fn() };
  const fakeImage = { naturalWidth: 800, naturalHeight: 1200, width: 800, height: 1200 };
  Object.defineProperty(fakeImage, "src", {
    set() {
      setTimeout(() => {
        if (typeof fakeImage.onload === "function") fakeImage.onload();
      }, 0);
    },
  });
  const fakeCanvas = {
    width: 0,
    height: 0,
    getContext: vi.fn(() => ctx),
    toDataURL: vi.fn(() => "data:image/png;base64,UE5H"),
  };
  vi.spyOn(document, "createElement").mockImplementation((tag) => {
    if (tag === "img") return fakeImage;
    if (tag === "canvas") return fakeCanvas;
    return realCreateElement(tag);
  });
  return { ctx, fakeCanvas };
}

describe("canvas source reconstruction", () => {
  const record = {
    url: "https://cdn.example.com/page-1.jpg",
    imageWidth: 800,
    imageHeight: 1200,
    hasSourceRect: false,
    sx: 0,
    sy: 0,
    sWidth: 800,
    sHeight: 1200,
    dx: 0,
    dy: 0,
    dWidth: 400,
    dHeight: 600,
    canvasWidth: 400,
    canvasHeight: 600,
    ts: 1,
  };

  it("replays drawImage onto a canvas of the original size and returns PNG base64", async () => {
    const { ctx, fakeCanvas } = stubElements();
    const loadUrlBytes = vi.fn(async () => ({ ok: true, base64: "QUJD", mediaType: "image/jpeg" }));
    const result = await reconstructCanvasImage({ doc: document, record, loadUrlBytes });
    expect(result).toEqual({
      ok: true,
      base64: "UE5H",
      mediaType: "image/png",
      width: 400,
      height: 600,
    });
    expect(loadUrlBytes).toHaveBeenCalledWith("https://cdn.example.com/page-1.jpg");
    expect(fakeCanvas.width).toBe(400);
    expect(fakeCanvas.height).toBe(600);
    expect(ctx.drawImage).toHaveBeenCalledWith(expect.any(Object), 0, 0, 800, 1200, 0, 0, 400, 600);
  });

  it("reports no_canvas_source for malformed records and propagates fetch errors", async () => {
    const loadUrlBytes = vi.fn(async () => ({ ok: true, base64: "QUJD", mediaType: "image/jpeg" }));
    expect(await reconstructCanvasImage({ doc: document, record: null, loadUrlBytes })).toEqual({
      ok: false,
      error: "no_canvas_source",
    });
    expect(loadUrlBytes).not.toHaveBeenCalled();

    stubElements();
    const failed = await reconstructCanvasImage({
      doc: document,
      record,
      loadUrlBytes: vi.fn(async () => ({ ok: false, error: "fetch_failed" })),
    });
    expect(failed).toEqual({ ok: false, error: "fetch_failed" });
  });

  it("returns canvas_reconstruct_failed when canvas export fails", async () => {
    const { fakeCanvas } = stubElements();
    fakeCanvas.toDataURL = vi.fn(() => "data:image/png;base64,");
    const result = await reconstructCanvasImage({
      doc: document,
      record,
      loadUrlBytes: vi.fn(async () => ({ ok: true, base64: "QUJD", mediaType: "image/jpeg" })),
    });
    expect(result).toEqual({ ok: false, error: "canvas_reconstruct_failed" });
  });
});
