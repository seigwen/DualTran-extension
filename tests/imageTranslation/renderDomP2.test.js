import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  TRANSLATED_IMAGE_CLASS,
  applyTranslatedTarget,
  replaceTranslatedTargetUrl,
  restoreTranslatedImage,
} from "../../src/contentScript/imageTranslation/renderDom.js";

beforeEach(() => {
  document.documentElement.innerHTML = "<head></head><body></body>";
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("renderDom non-img targets (canvas / background)", () => {
  it("clones a background-image element, swaps the background to the translated blob and restores", async () => {
    const container = document.createElement("div");
    const target = document.createElement("div");
    target.id = "reader-bg";
    target.className = "page-bg";
    target.setAttribute("style", "width:480px;height:320px;background-image:url('https://example.com/a.png')");
    container.appendChild(target);
    document.body.appendChild(container);

    const state = await applyTranslatedTarget({ doc: document, target, url: "blob:translated-bg" });
    expect(state.kind).toBe("background");
    expect(target.style.display).toBe("none");
    expect(target.dualtranImageState).toBe(state);
    const clone = target.nextSibling;
    expect(clone.tagName).toBe("DIV");
    expect(clone.hasAttribute("id")).toBe(false);
    expect(clone.classList.contains(TRANSLATED_IMAGE_CLASS)).toBe(true);
    expect(clone.getAttribute("data-dualtran-image-translation")).toBe("1");
    expect(clone.getAttribute("translate")).toBe("no");
    expect(clone.dualtranOriginalImage).toBe(target);
    expect(clone.style.backgroundImage).toContain("blob:translated-bg");
    expect(clone.style.backgroundImage).toContain("url(");

    await replaceTranslatedTargetUrl({
      doc: document,
      target,
      state,
      url: "blob:translated-bg-2",
      URLImpl: { revokeObjectURL: vi.fn() },
    });
    expect(clone.style.backgroundImage).toContain("blob:translated-bg-2");

    const revokeObjectURL = vi.fn();
    restoreTranslatedImage({ img: target, state, URLImpl: { revokeObjectURL } });
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:translated-bg-2");
    expect(container.children).toHaveLength(1);
    expect(target.style.display).toBe("");
    expect(target.dualtranImageState).toBeUndefined();
  });

  it("clones a canvas as a translated canvas, hides the original and restores", async () => {
    const container = document.createElement("div");
    const canvas = document.createElement("canvas");
    canvas.id = "reader-canvas";
    canvas.className = "reader-canvas";
    canvas.width = 480;
    canvas.height = 320;
    canvas.setAttribute("width", "480");
    canvas.setAttribute("height", "320");
    container.appendChild(canvas);
    document.body.appendChild(container);

    const state = await applyTranslatedTarget({
      doc: document,
      target: canvas,
      url: "blob:translated-canvas",
      loadImage: vi.fn(async () => ({ naturalWidth: 480, naturalHeight: 320 })),
    });
    expect(state.kind).toBe("canvas");
    expect(canvas.style.display).toBe("none");
    const clone = canvas.nextSibling;
    expect(clone.tagName).toBe("CANVAS");
    expect(clone.hasAttribute("id")).toBe(false);
    expect(clone.classList.contains(TRANSLATED_IMAGE_CLASS)).toBe(true);
    expect(clone.getAttribute("data-dualtran-image-translation")).toBe("1");
    expect(clone.dualtranOriginalImage).toBe(canvas);
    expect(clone.width).toBe(480);
    expect(clone.height).toBe(320);

    await replaceTranslatedTargetUrl({
      doc: document,
      target: canvas,
      state,
      url: "blob:translated-canvas-2",
      URLImpl: { revokeObjectURL: vi.fn() },
      loadImage: vi.fn(async () => ({ naturalWidth: 480, naturalHeight: 320 })),
    });
    expect(state.blobUrl).toBe("blob:translated-canvas-2");

    restoreTranslatedImage({ img: canvas, state, URLImpl: { revokeObjectURL: vi.fn() } });
    expect(container.children).toHaveLength(1);
    expect(canvas.style.display).toBe("");
  });

  it("keeps the P1 <img> clone path through applyTranslatedTarget", async () => {
    const img = document.createElement("img");
    img.setAttribute("src", "https://example.com/a.png");
    document.body.appendChild(img);
    const state = await applyTranslatedTarget({ doc: document, target: img, url: "blob:img" });
    expect(state.kind).toBe("img");
    expect(img.nextSibling.tagName).toBe("IMG");
    expect(img.nextSibling.getAttribute("src")).toBe("blob:img");
    expect(img.style.display).toBe("none");
  });
});
