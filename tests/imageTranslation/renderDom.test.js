import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  TRANSLATED_IMAGE_CLASS,
  applyTranslatedImage,
  createTranslatedImageClone,
  renderImageFromBase64,
  renderInpaintedImageFromBase64,
  replaceTranslatedImageUrl,
  restoreTranslatedImage,
} from "../../src/contentScript/imageTranslation/renderDom.js";

const realCreateElement = document.createElement.bind(document);

beforeEach(() => {
  document.documentElement.innerHTML = "<head></head><body></body>";
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("renderDom image swap", () => {
  it("clones the img without srcset/sizes and marks it non-translatable", () => {
    const img = document.createElement("img");
    img.setAttribute("src", "https://example.com/a.png");
    img.setAttribute("srcset", "a.png 1x, b.png 2x");
    img.setAttribute("sizes", "100vw");
    img.setAttribute("loading", "lazy");
    img.setAttribute("id", "site-img-id");
    img.className = "site-img";
    const clone = createTranslatedImageClone(document, img, "blob:1");
    expect(clone.getAttribute("src")).toBe("blob:1");
    expect(clone.hasAttribute("id")).toBe(false);
    expect(clone.hasAttribute("srcset")).toBe(false);
    expect(clone.hasAttribute("sizes")).toBe(false);
    expect(clone.hasAttribute("loading")).toBe(false);
    expect(clone.classList.contains(TRANSLATED_IMAGE_CLASS)).toBe(true);
    expect(clone.classList.contains("site-img")).toBe(true);
    expect(clone.getAttribute("data-dualtran-image-translation")).toBe("1");
    expect(clone.getAttribute("translate")).toBe("no");
  });

  it("inserts the clone after the original, hides it, swaps URL and restores", () => {
    const container = document.createElement("div");
    const img = document.createElement("img");
    const sibling = document.createElement("span");
    container.append(img, sibling);
    document.body.appendChild(container);

    const state = applyTranslatedImage({ doc: document, img, url: "blob:1" });
    expect(img.style.display).toBe("none");
    expect(img.nextSibling).toBe(state.clone);
    expect(state.clone.getAttribute("src")).toBe("blob:1");
    expect(img.dualtranImageState).toBe(state);

    const revokeObjectURL = vi.fn();
    replaceTranslatedImageUrl({ img, state, url: "blob:2", URLImpl: { revokeObjectURL } });
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:1");
    expect(state.blobUrl).toBe("blob:2");
    expect(state.clone.getAttribute("src")).toBe("blob:2");

    restoreTranslatedImage({ img, state, URLImpl: { revokeObjectURL } });
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:2");
    expect(container.querySelector("img")).toBe(img);
    expect(container.children).toHaveLength(2);
    expect(img.style.display).toBe("");
    expect(img.dualtranImageState).toBeUndefined();
  });
});

describe("renderDom renderImageFromBase64", () => {
  function stubCanvas({ context = {}, toBlobResult = new Blob(["x"], { type: "image/png" }), imageOk = true } = {}) {
    const fakeImage = { naturalWidth: 100, naturalHeight: 50, width: 100, height: 50 };
    Object.defineProperty(fakeImage, "src", {
      set() {
        setTimeout(() => {
          if (imageOk && typeof fakeImage.onload === "function") fakeImage.onload();
          if (!imageOk && typeof fakeImage.onerror === "function") fakeImage.onerror();
        }, 0);
      },
    });
    const fakeCanvas = {
      width: 0,
      height: 0,
      getContext: vi.fn(() => context),
      toBlob: vi.fn((cb) => cb(toBlobResult)),
    };
    vi.spyOn(document, "createElement").mockImplementation((tag) => {
      if (tag === "img") return fakeImage;
      if (tag === "canvas") return fakeCanvas;
      return realCreateElement(tag);
    });
    return { fakeCanvas, fakeImage };
  }

  it("draws the image + blocks on a canvas and returns a blob URL", async () => {
    const ctx = {
      fillStyle: "",
      font: "",
      textAlign: "",
      textBaseline: "",
      drawImage: vi.fn(),
      getImageData: vi.fn(() => ({ data: new Uint8ClampedArray(100 * 50 * 4), width: 100, height: 50 })),
      measureText: vi.fn((text) => ({ width: String(text).length * 6 })),
      fillRect: vi.fn(),
      fillText: vi.fn(),
    };
    stubCanvas({ context: ctx });
    const createObjectURL = vi.fn(() => "blob:rendered");
    const result = await renderImageFromBase64({
      doc: document,
      base64: "QUJD",
      mediaType: "image/png",
      blocks: [{ box: [100, 100, 900, 600], original: "Hello", translation: "你好" }],
      URLImpl: { createObjectURL },
    });
    expect(result).toEqual({ ok: true, url: "blob:rendered", width: 100, height: 50 });
    expect(ctx.drawImage).toHaveBeenCalledTimes(1);
    expect(ctx.fillRect).toHaveBeenCalledTimes(1);
    expect(ctx.fillText).toHaveBeenCalledWith("你好", expect.any(Number), expect.any(Number));
    expect(createObjectURL).toHaveBeenCalledTimes(1);
  });

  it("returns canvas_unavailable when getContext returns null (jsdom)", async () => {
    stubCanvas({ context: null });
    const result = await renderImageFromBase64({
      doc: document,
      base64: "QUJD",
      mediaType: "image/png",
      blocks: [],
      URLImpl: { createObjectURL: () => "blob:x" },
    });
    expect(result).toEqual({ ok: false, error: "canvas_unavailable" });
  });

  it("returns image_load_failed when the data URL cannot be decoded", async () => {
    stubCanvas({ imageOk: false });
    const result = await renderImageFromBase64({
      doc: document,
      base64: "QUJD",
      mediaType: "image/png",
      blocks: [],
      URLImpl: { createObjectURL: () => "blob:x" },
    });
    expect(result).toEqual({ ok: false, error: "image_load_failed" });
  });

  it("rejects empty base64 before touching the DOM", async () => {
    const result = await renderImageFromBase64({ doc: document, base64: "", blocks: [] });
    expect(result).toEqual({ ok: false, error: "invalid_image" });
  });
});

describe("renderDom renderInpaintedImageFromBase64", () => {
  function stubImage({ imageOk = true } = {}) {
    const fakeImage = {};
    Object.defineProperty(fakeImage, "src", {
      set() {
        setTimeout(() => {
          if (imageOk && typeof fakeImage.onload === "function") fakeImage.onload();
          if (!imageOk && typeof fakeImage.onerror === "function") fakeImage.onerror();
        }, 0);
      },
    });
    vi.spyOn(document, "createElement").mockImplementation((tag) => {
      if (tag === "img") return fakeImage;
      return realCreateElement(tag);
    });
  }

  it("validates the generated image and returns a blob URL", async () => {
    stubImage();
    const createObjectURL = vi.fn(() => "blob:inpainted");
    const result = await renderInpaintedImageFromBase64({
      doc: document,
      base64: "QUJD",
      mediaType: "image/png",
      URLImpl: { createObjectURL },
    });
    expect(result).toEqual({ ok: true, url: "blob:inpainted" });
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(createObjectURL.mock.calls[0][0].type).toBe("image/png");
  });

  it("returns image_load_failed for corrupt image data and rejects empty input", async () => {
    stubImage({ imageOk: false });
    expect(
      await renderInpaintedImageFromBase64({
        doc: document,
        base64: "QUJD",
        URLImpl: { createObjectURL: () => "blob:x" },
      })
    ).toEqual({ ok: false, error: "image_load_failed" });
    expect(await renderInpaintedImageFromBase64({ doc: document, base64: "" })).toEqual({
      ok: false,
      error: "invalid_image",
    });
  });
});
