import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createImageTranslationController } from "../../src/contentScript/imageTranslation/controller.js";
import { setImageHoverHandler } from "../../src/contentScript/imageTranslation/imageHover.js";

const PROVIDERS_DATA = {
  openai: {
    models: {
      "gpt-4o": { modalities: { input: ["text", "image"] } },
      "gpt-3.5": { modalities: { input: ["text"] } },
    },
  },
};

function baseConfig(overrides = {}) {
  return {
    imageTranslationEnabled: true,
    imageMangaEntry: true,
    imageToolsEnabled: false,
    imageToolsBlockedSites: [],
    imageHoverTranslate: true,
    imageToolsDelayTime: 200,
    imageTranslationProvider: "auto",
    aiProvider: "",
    providerConfigs: {},
    targetLanguage: "zh-CN",
    ...overrides,
  };
}

function createConfig(values) {
  return {
    values,
    get(name) {
      return values[name];
    },
    set(name, value) {
      values[name] = value;
    },
  };
}

function makeImg({ src = "https://example.com/a.png", w = 400, h = 300 } = {}) {
  const img = document.createElement("img");
  img.src = src;
  Object.defineProperty(img, "naturalWidth", { value: w, configurable: true });
  Object.defineProperty(img, "naturalHeight", { value: h, configurable: true });
  img.getBoundingClientRect = () => ({
    left: 10,
    top: 20,
    right: 10 + w,
    bottom: 20 + h,
    width: w,
    height: h,
  });
  return img;
}

function createDeps(config, overrides = {}) {
  const revokeObjectURL = vi.fn();
  const deps = {
    document,
    win: window,
    config,
    hostname: "example.com",
    t: (key) => key,
    fetchImage: vi.fn(async () => ({ ok: true, base64: "QUJD", mediaType: "image/png" })),
    readLocalImage: vi.fn(async () => ({ ok: false, error: "fetch_failed" })),
    getProvidersData: vi.fn(async () => PROVIDERS_DATA),
    translateVision: vi.fn(async () => ({
      blocks: [{ box: [10, 10, 500, 300], original: "Hello", translation: "你好" }],
    })),
    recognizeLocal: vi.fn(async () => ({ ok: false, error: "ocr_unavailable" })),
    translateTexts: vi.fn(async ({ texts }) => texts.map((text) => `译:${text}`)),
    renderImage: vi.fn(async () => ({ ok: true, url: "blob:translated-1" })),
    showToast: vi.fn(),
    openOptions: vi.fn(),
    URLImpl: { revokeObjectURL },
    ...overrides,
  };
  return { deps, revokeObjectURL };
}

async function flush(times = 16) {
  for (let i = 0; i < times; i++) await Promise.resolve();
}

function translatedClones() {
  return Array.from(document.querySelectorAll("img.dualtran-img-translated"));
}

beforeEach(() => {
  document.body.innerHTML = "";
  document.documentElement.innerHTML = "<head></head><body></body>";
  setImageHoverHandler(null);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("imageTranslation controller — opt-in gate", () => {
  it("stays completely inert while imageTranslationEnabled is false", async () => {
    const config = createConfig(baseConfig({ imageTranslationEnabled: false }));
    const { deps } = createDeps(config);
    const controller = createImageTranslationController(deps);
    controller.start();
    expect(controller.isActive()).toBe(false);

    const img = makeImg();
    document.body.appendChild(img);
    await controller.translateImage(img);
    await flush();
    expect(deps.fetchImage).not.toHaveBeenCalled();
    expect(deps.translateVision).not.toHaveBeenCalled();
    expect(deps.renderImage).not.toHaveBeenCalled();
    expect(document.getElementById("dualtran-image-entry-host")).toBeNull();
    expect(document.getElementById("dualtran-image-tools-host")).toBeNull();
    expect(controller.getState(img)).toBe("original");
  });

  it("ignores runtime commands and hover gestures when disabled", () => {
    const config = createConfig(baseConfig({ imageTranslationEnabled: false }));
    const { deps } = createDeps(config);
    const controller = createImageTranslationController(deps);
    controller.start();
    const img = makeImg();
    document.body.appendChild(img);
    controller.handleRuntimeCommand({ action: "dualtranImageCommand", cmd: "translatePage" });
    expect(controller.getPageState()).toBe("original");
    expect(controller.handleHoverElements([img])).toBe(false);
  });
});

describe("imageTranslation controller — AI vision path", () => {
  it("translates an image, swaps in a clone, restores it and hits the cache", async () => {
    const config = createConfig(
      baseConfig({
        aiProvider: "openai",
        providerConfigs: { openai: { model: "gpt-4o" } },
        imageTranslationProvider: "auto",
      })
    );
    const { deps, revokeObjectURL } = createDeps(config);
    const controller = createImageTranslationController(deps);
    controller.start();
    const img = makeImg();
    document.body.appendChild(img);

    await controller.translateImage(img);
    expect(controller.getState(img)).toBe("translated");
    const clones = translatedClones();
    expect(clones).toHaveLength(1);
    expect(clones[0].getAttribute("src")).toBe("blob:translated-1");
    expect(clones[0].getAttribute("translate")).toBe("no");
    expect(img.style.display).toBe("none");
    expect(deps.fetchImage).toHaveBeenCalledTimes(1);
    expect(deps.translateVision).toHaveBeenCalledTimes(1);
    expect(deps.translateVision).toHaveBeenCalledWith(
      expect.objectContaining({ base64: "QUJD", mediaType: "image/png" })
    );
    expect(controller.getStatusLayer().count()).toBe(0);

    controller.restoreImage(img);
    expect(translatedClones()).toHaveLength(0);
    expect(img.style.display).toBe("");
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:translated-1");
    expect(controller.getState(img)).toBe("original");

    // Same image + same target + same provider/model → cache hit (no network).
    await controller.translateImage(img);
    expect(controller.getState(img)).toBe("translated");
    expect(deps.fetchImage).toHaveBeenCalledTimes(1);
    expect(deps.translateVision).toHaveBeenCalledTimes(1);
    expect(deps.renderImage).toHaveBeenCalledTimes(2);

    // Retranslate forces a fresh request and replaces the cloned source.
    deps.renderImage.mockResolvedValueOnce({ ok: true, url: "blob:translated-2" });
    await controller.retranslateImage(img);
    expect(deps.fetchImage).toHaveBeenCalledTimes(2);
    expect(deps.translateVision).toHaveBeenCalledTimes(2);
    expect(translatedClones()).toHaveLength(1);
    expect(translatedClones()[0].getAttribute("src")).toBe("blob:translated-2");
    expect(controller.getState(img)).toBe("translated");
  });

  it("reports provider_required when no AI provider is configured in explicit AI mode", async () => {
    const config = createConfig(baseConfig({ imageTranslationProvider: "ai", aiProvider: "" }));
    const { deps } = createDeps(config);
    const controller = createImageTranslationController(deps);
    controller.start();
    const img = makeImg();
    document.body.appendChild(img);

    await controller.translateImage(img);
    expect(controller.getState(img)).toBe("error");
    expect(controller.getStatusLayer().has(img)).toBe(true);
    expect(controller.getStatusLayer().count()).toBe(1);
    expect(deps.translateVision).not.toHaveBeenCalled();
    expect(deps.fetchImage).not.toHaveBeenCalled();

    // The retry button re-runs the pipeline after the provider is configured.
    config.set("aiProvider", "openai");
    config.set("providerConfigs", { openai: { model: "gpt-4o" } });
    const retryButton = controller
      .getStatusLayer()
      .has(img) && document.querySelector(".dualtran-image-status-host");
    expect(retryButton).not.toBeNull();
    const button = document
      .querySelector(".dualtran-image-status-host")
      .shadowRoot.querySelector("[data-dualtran-image-status-retry]");
    button.click();
    await flush();
    expect(controller.getState(img)).toBe("translated");
    expect(deps.translateVision).toHaveBeenCalledTimes(1);
  });

  it("blocks models that do not support image input with no_vision", async () => {
    const config = createConfig(
      baseConfig({
        imageTranslationProvider: "ai",
        aiProvider: "openai",
        providerConfigs: { openai: { model: "gpt-3.5" } },
      })
    );
    const { deps } = createDeps(config);
    const controller = createImageTranslationController(deps);
    controller.start();
    const img = makeImg();
    document.body.appendChild(img);
    await controller.translateImage(img);
    expect(controller.getState(img)).toBe("error");
    expect(deps.translateVision).not.toHaveBeenCalled();
    expect(deps.fetchImage).not.toHaveBeenCalled();
  });
});

describe("imageTranslation controller — local OCR path", () => {
  it("OCR → Google translation → redraw with normalized blocks", async () => {
    const config = createConfig(baseConfig({ imageTranslationProvider: "local" }));
    const { deps } = createDeps(config, {
      recognizeLocal: vi.fn(async () => ({
        ok: true,
        width: 1000,
        height: 1000,
        lines: [
          { text: "Hello world", bbox: { x0: 100, y0: 200, x1: 400, y1: 260 } },
          { text: "42", bbox: { x0: 0, y0: 0, x1: 50, y1: 50 } },
        ],
      })),
    });
    const controller = createImageTranslationController(deps);
    controller.start();
    const img = makeImg();
    document.body.appendChild(img);

    await controller.translateImage(img);
    expect(controller.getState(img)).toBe("translated");
    expect(deps.translateTexts).toHaveBeenCalledWith(
      expect.objectContaining({ texts: ["Hello world"], targetLanguage: "zh-CN" })
    );
    const renderArg = deps.renderImage.mock.calls[0][0];
    expect(renderArg.blocks).toEqual([
      {
        box: [100, 200, 400, 260],
        original: "Hello world",
        translation: "译:Hello world",
      },
    ]);
  });

  it("shows no_text when OCR returns nothing translatable", async () => {
    const config = createConfig(baseConfig({ imageTranslationProvider: "local" }));
    const { deps } = createDeps(config, {
      recognizeLocal: vi.fn(async () => ({ ok: true, width: 100, height: 100, lines: [] })),
    });
    const controller = createImageTranslationController(deps);
    controller.start();
    const img = makeImg();
    document.body.appendChild(img);
    await controller.translateImage(img);
    expect(controller.getState(img)).toBe("error");
    expect(deps.renderImage).not.toHaveBeenCalled();
    expect(deps.translateTexts).not.toHaveBeenCalled();
  });

  it("rejects non-Latin OCR text with local_lang_unsupported", async () => {
    const config = createConfig(baseConfig({ imageTranslationProvider: "local" }));
    const { deps } = createDeps(config, {
      recognizeLocal: vi.fn(async () => ({
        ok: true,
        width: 1000,
        height: 1000,
        lines: [{ text: "你好世界", bbox: { x0: 10, y0: 10, x1: 300, y1: 100 } }],
      })),
    });
    const controller = createImageTranslationController(deps);
    controller.start();
    const img = makeImg();
    document.body.appendChild(img);
    await controller.translateImage(img);
    expect(controller.getState(img)).toBe("error");
    expect(deps.translateTexts).not.toHaveBeenCalled();
  });

  it("maps ocr_unavailable (e.g. Firefox) to an error state", async () => {
    const config = createConfig(baseConfig({ imageTranslationProvider: "local" }));
    const { deps } = createDeps(config);
    const controller = createImageTranslationController(deps);
    controller.start();
    const img = makeImg();
    document.body.appendChild(img);
    await controller.translateImage(img);
    expect(controller.getState(img)).toBe("error");
    expect(controller.getStatusLayer().has(img)).toBe(true);
  });
});

describe("imageTranslation controller — fetch errors and fallbacks", () => {
  it("falls back to page-side fetch when host permission is denied, else permission_needed", async () => {
    const config = createConfig(baseConfig({ imageTranslationProvider: "local" }));
    const { deps } = createDeps(config, {
      fetchImage: vi.fn(async () => ({ ok: false, error: "permission_denied" })),
      readLocalImage: vi.fn(async () => ({ ok: false, error: "fetch_failed" })),
    });
    const controller = createImageTranslationController(deps);
    controller.start();
    const img = makeImg();
    document.body.appendChild(img);
    await controller.translateImage(img);
    expect(controller.getState(img)).toBe("error");
    expect(deps.readLocalImage).toHaveBeenCalledWith({ url: "https://example.com/a.png" });

    controller.restoreImage(img);
    deps.readLocalImage.mockResolvedValueOnce({ ok: true, base64: "QUJD", mediaType: "image/png" });
    deps.recognizeLocal.mockResolvedValueOnce({
      ok: true,
      width: 1000,
      height: 1000,
      lines: [{ text: "Hello world", bbox: { x0: 10, y0: 10, x1: 300, y1: 100 } }],
    });
    await controller.translateImage(img);
    expect(controller.getState(img)).toBe("translated");
  });

  it("surfaces gif_not_supported as an error state", async () => {
    const config = createConfig(baseConfig({ imageTranslationProvider: "local" }));
    const { deps } = createDeps(config, {
      fetchImage: vi.fn(async () => ({ ok: false, error: "gif_not_supported" })),
    });
    const controller = createImageTranslationController(deps);
    controller.start();
    const img = makeImg({ src: "https://example.com/a.gif" });
    document.body.appendChild(img);
    await controller.translateImage(img);
    expect(controller.getState(img)).toBe("error");
    expect(deps.recognizeLocal).not.toHaveBeenCalled();
  });

  it("decodes data: URLs locally without calling the background fetch", async () => {
    const config = createConfig(baseConfig({ imageTranslationProvider: "local" }));
    const { deps } = createDeps(config, {
      recognizeLocal: vi.fn(async () => ({
        ok: true,
        width: 1000,
        height: 1000,
        lines: [{ text: "Hello world", bbox: { x0: 10, y0: 10, x1: 300, y1: 100 } }],
      })),
    });
    const controller = createImageTranslationController(deps);
    controller.start();
    const img = makeImg({ src: "data:image/png;base64,QUJD" });
    document.body.appendChild(img);
    await controller.translateImage(img);
    expect(controller.getState(img)).toBe("translated");
    expect(deps.fetchImage).not.toHaveBeenCalled();
    expect(deps.recognizeLocal).toHaveBeenCalledWith({ base64: "QUJD", mediaType: "image/png" });
  });
});

describe("imageTranslation controller — manga entry + page mode", () => {
  function setupMangaPage(overrides = {}) {
    const config = createConfig(baseConfig({ imageTranslationProvider: "ai", aiProvider: "openai", providerConfigs: { openai: { model: "gpt-4o" } } }));
    const { deps } = createDeps(config, overrides);
    const controller = createImageTranslationController({ ...deps, hostname: "www.pixiv.net" });
    controller.start();
    return { config, deps, controller };
  }

  it("shows the entry button only on built-in manga sites and when imageMangaEntry is on", () => {
    const nonManga = createConfig(baseConfig());
    const nonMangaCtl = createImageTranslationController({
      ...createDeps(nonManga).deps,
      hostname: "example.com",
    });
    nonMangaCtl.start();
    expect(document.getElementById("dualtran-image-entry-host")).toBeNull();
    nonMangaCtl.destroy();

    const { controller } = setupMangaPage();
    const host = document.getElementById("dualtran-image-entry-host");
    expect(host).not.toBeNull();
    expect(host.className).toContain("notranslate");
    expect(host.getAttribute("translate")).toBe("no");
    const button = host.shadowRoot.getElementById("dualtran-image-entry-btn");
    expect(button.getAttribute("data-state")).toBe("original");
    expect(button.getAttribute("title")).toBe("imageEntryTranslate");

    controller.destroy();
    expect(document.getElementById("dualtran-image-entry-host")).toBeNull();
  });

  it("translates all large images, restores them, and continues for newly added images", async () => {
    const { deps, controller } = setupMangaPage();
    const big1 = makeImg({ src: "https://example.com/1.png" });
    const big2 = makeImg({ src: "https://example.com/2.png", w: 320, h: 1000 });
    const small = makeImg({ src: "https://example.com/small.png", w: 200, h: 200 });
    document.body.append(big1, big2, small);

    controller.translatePageImages();
    await flush(40);
    expect(controller.getPageState()).toBe("translated");
    expect(controller.getState(big1)).toBe("translated");
    expect(controller.getState(big2)).toBe("translated");
    expect(controller.getState(small)).toBe("original");
    const button = document
      .getElementById("dualtran-image-entry-host")
      .shadowRoot.getElementById("dualtran-image-entry-btn");
    expect(button.getAttribute("data-state")).toBe("translated");
    expect(button.getAttribute("title")).toBe("imageEntryRestore");

    // New large image appended while translated → auto-translated by the observer.
    const big3 = makeImg({ src: "https://example.com/3.png", w: 600, h: 800 });
    document.body.appendChild(big3);
    await new Promise((resolve) => setTimeout(resolve, 0));
    await flush(40);
    expect(controller.getState(big3)).toBe("translated");

    // Clicking the entry button restores every translated image.
    button.click();
    await flush();
    expect(controller.getPageState()).toBe("original");
    expect(controller.getState(big1)).toBe("original");
    expect(controller.getState(big2)).toBe("original");
    expect(controller.getState(big3)).toBe("original");
    expect(translatedClones()).toHaveLength(0);
    expect(button.getAttribute("data-state")).toBe("original");

    controller.translatePageImages();
    await flush(40);
    expect(controller.getState(big1)).toBe("translated");
    button.click();
    controller.destroy();
  });

  it("limits page translation concurrency to 2", async () => {
    const resolvers = [];
    const { deps, controller } = setupMangaPage({
      translateVision: vi.fn(
        () =>
          new Promise((resolve) => {
            resolvers.push(() => resolve({ blocks: [{ box: [0, 0, 500, 500], original: "Hi", translation: "嗨" }] }));
          })
      ),
    });
    const images = [1, 2, 3, 4].map((n) => makeImg({ src: `https://example.com/${n}.png` }));
    document.body.append(...images);
    controller.translatePageImages();
    await flush(20);
    expect(deps.translateVision).toHaveBeenCalledTimes(2);
    resolvers[0]();
    await flush(20);
    expect(deps.translateVision).toHaveBeenCalledTimes(3);
    resolvers[1]();
    resolvers[2]();
    await flush(20);
    expect(deps.translateVision).toHaveBeenCalledTimes(4);
    resolvers[3]();
    await flush(40);
    expect(controller.getPageState()).toBe("translated");
    controller.destroy();
  });
});

describe("imageTranslation controller — quick button enable", () => {
  it("enables the image tools layer on start and shows the button on pointerover", async () => {
    const config = createConfig(baseConfig({ imageToolsEnabled: true, imageToolsDelayTime: 0 }));
    const { deps } = createDeps(config);
    const controller = createImageTranslationController(deps);
    controller.start();
    const img = makeImg();
    document.body.appendChild(img);
    img.dispatchEvent(new Event("pointerover", { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(controller.getTools().isVisible()).toBe(true);
    expect(controller.getTools().getVisibleImage()).toBe(img);
    controller.destroy();
  });
});

describe("imageTranslation controller — visible clone maps back to the original", () => {
  it("treats the translated clone as the original image for state, restore and retranslate", async () => {
    const config = createConfig(
      baseConfig({ imageTranslationProvider: "ai", aiProvider: "openai", providerConfigs: { openai: { model: "gpt-4o" } } })
    );
    const { deps } = createDeps(config);
    const controller = createImageTranslationController(deps);
    controller.start();
    const img = makeImg();
    document.body.appendChild(img);
    await controller.translateImage(img);
    const clone = translatedClones()[0];
    expect(clone.dualtranOriginalImage).toBe(img);
    expect(controller.getState(clone)).toBe("translated");
    // jsdom does not load blob URLs — emulate the loaded clone size.
    Object.defineProperty(clone, "naturalWidth", { value: 400, configurable: true });
    Object.defineProperty(clone, "naturalHeight", { value: 300, configurable: true });

    // Hover handler over the clone resolves to the original translation state
    // (second gesture restores rather than re-translating the blob URL).
    expect(controller.handleHoverElements([document.body, clone])).toBe(true);
    await flush();
    expect(controller.getState(img)).toBe("original");
    expect(translatedClones()).toHaveLength(0);
    expect(deps.translateVision).toHaveBeenCalledTimes(1);

    await controller.translateImage(img);
    const clone2 = translatedClones()[0];
    await controller.retranslateImage(clone2);
    // 1st translate = request #1, cache-hit translate = none, retranslate = request #2.
    expect(deps.translateVision).toHaveBeenCalledTimes(2);
    expect(controller.getState(img)).toBe("translated");
    controller.destroy();
  });
});

describe("imageTranslation controller — page mode manual restore (DUAA-46)", () => {
  const controllersForCleanup = [];

  afterEach(() => {
    while (controllersForCleanup.length) {
      controllersForCleanup.pop().destroy();
    }
  });

  function setupPage(depOverrides = {}, configOverrides = {}) {
    const config = createConfig(
      baseConfig({
        imageTranslationProvider: "ai",
        aiProvider: "openai",
        providerConfigs: { openai: { model: "gpt-4o" } },
        imageToolsEnabled: true,
        imageToolsDelayTime: 0,
        ...configOverrides,
      })
    );
    const { deps } = createDeps(config, depOverrides);
    const controller = createImageTranslationController({ ...deps, hostname: "www.pixiv.net" });
    controllersForCleanup.push(controller);
    controller.start();
    return { config, deps, controller };
  }

  async function settle(ms = 30) {
    await new Promise((resolve) => setTimeout(resolve, ms));
    await flush(40);
  }

  function toolsButton(action) {
    const host = document.getElementById("dualtran-image-tools-host");
    return host && host.shadowRoot
      ? host.shadowRoot.querySelector(`[data-action="${action}"]`)
      : null;
  }

  async function openToolsOn(element) {
    Object.defineProperty(element, "naturalWidth", { value: 400, configurable: true });
    Object.defineProperty(element, "naturalHeight", { value: 300, configurable: true });
    element.dispatchEvent(new Event("pointerover", { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 10));
  }

  it("keeps a manually restored image original in page mode and re-translates on demand", async () => {
    const { deps, controller } = setupPage();
    const img = makeImg({ src: "https://example.com/p1.png" });
    document.body.appendChild(img);

    controller.translatePageImages();
    await flush(40);
    expect(controller.getPageState()).toBe("translated");
    expect(controller.getState(img)).toBe("translated");
    expect(translatedClones()).toHaveLength(1);
    expect(deps.translateVision).toHaveBeenCalledTimes(1);
    expect(controller.getPageStats()).toEqual({ done: 1, total: 1, errors: 0 });

    // Hover the translated clone → "Show original" in the quick tools bar.
    await openToolsOn(translatedClones()[0]);
    const showOriginal = toolsButton("show-original");
    expect(showOriginal).not.toBeNull();
    showOriginal.click();
    await settle(60);

    expect(controller.getState(img)).toBe("original");
    expect(img.style.display).toBe("");
    expect(translatedClones()).toHaveLength(0);

    // The restore's own `style.display` write must not look like a new page
    // candidate to the page observer — the image stays original.
    await settle(1000);
    expect(controller.getState(img)).toBe("original");
    expect(translatedClones()).toHaveLength(0);
    expect(deps.translateVision).toHaveBeenCalledTimes(1);
    expect(deps.renderImage).toHaveBeenCalledTimes(1);
    expect(controller.getPageState()).toBe("translated");
    expect(controller.getPageStats()).toEqual({ done: 1, total: 1, errors: 0 });

    // The quick tools bar now offers "Translate image" again → cache hit.
    await openToolsOn(img);
    const translateButton = toolsButton("translate");
    expect(translateButton).not.toBeNull();
    translateButton.click();
    await settle();
    expect(controller.getState(img)).toBe("translated");
    expect(translatedClones()).toHaveLength(1);
    expect(deps.translateVision).toHaveBeenCalledTimes(1);
    expect(deps.renderImage).toHaveBeenCalledTimes(2);

    // "Translate again" still forces a fresh request.
    await openToolsOn(translatedClones()[0]);
    const retranslateButton = toolsButton("retranslate");
    expect(retranslateButton).not.toBeNull();
    retranslateButton.click();
    await settle();
    expect(controller.getState(img)).toBe("translated");
    expect(deps.translateVision).toHaveBeenCalledTimes(2);
    controller.destroy();
  });

  it("keeps a context-menu restored image original and toggles back on the next command", async () => {
    const { deps, controller } = setupPage();
    const img = makeImg({ src: "https://example.com/ctx.png" });
    document.body.appendChild(img);
    controller.translatePageImages();
    await flush(40);
    expect(controller.getState(img)).toBe("translated");

    controller.handleRuntimeCommand({
      action: "dualtranImageCommand",
      cmd: "translate",
      srcUrl: "https://example.com/ctx.png",
    });
    await settle(60);
    expect(controller.getState(img)).toBe("original");
    expect(translatedClones()).toHaveLength(0);
    await settle(300);
    expect(controller.getState(img)).toBe("original");
    expect(translatedClones()).toHaveLength(0);

    controller.handleRuntimeCommand({
      action: "dualtranImageCommand",
      cmd: "translate",
      srcUrl: "https://example.com/ctx.png",
    });
    await settle();
    expect(controller.getState(img)).toBe("translated");
    expect(translatedClones()).toHaveLength(1);
    expect(deps.translateVision).toHaveBeenCalledTimes(1);
    controller.destroy();
  });

  it("re-translates a manually restored image after the page entry is toggled off and on", async () => {
    const { deps, controller } = setupPage();
    const img1 = makeImg({ src: "https://example.com/e1.png" });
    const img2 = makeImg({ src: "https://example.com/e2.png" });
    document.body.append(img1, img2);
    controller.translatePageImages();
    await flush(60);
    expect(translatedClones()).toHaveLength(2);
    expect(deps.translateVision).toHaveBeenCalledTimes(2);

    controller.handleRuntimeCommand({
      action: "dualtranImageCommand",
      cmd: "translate",
      srcUrl: "https://example.com/e1.png",
    });
    await settle(60);
    expect(controller.getState(img1)).toBe("original");
    expect(controller.getState(img2)).toBe("translated");
    expect(translatedClones()).toHaveLength(1);
    await settle(200);
    expect(translatedClones()).toHaveLength(1);

    const button = document
      .getElementById("dualtran-image-entry-host")
      .shadowRoot.getElementById("dualtran-image-entry-btn");
    button.click();
    await settle();
    expect(controller.getPageState()).toBe("original");
    expect(controller.getState(img1)).toBe("original");
    expect(controller.getState(img2)).toBe("original");
    expect(translatedClones()).toHaveLength(0);

    button.click();
    await settle(60);
    expect(controller.getPageState()).toBe("translated");
    expect(controller.getState(img1)).toBe("translated");
    expect(controller.getState(img2)).toBe("translated");
    expect(translatedClones()).toHaveLength(2);
    expect(deps.translateVision).toHaveBeenCalledTimes(2);
    controller.destroy();
  });

  it("auto-translates a manually restored element again when its source changes", async () => {
    const { deps, controller } = setupPage();
    const img = makeImg({ src: "https://example.com/src1.png" });
    document.body.appendChild(img);
    controller.translatePageImages();
    await flush(40);
    controller.handleRuntimeCommand({
      action: "dualtranImageCommand",
      cmd: "translate",
      srcUrl: "https://example.com/src1.png",
    });
    await settle(60);
    expect(controller.getState(img)).toBe("original");
    await settle(200);
    expect(controller.getState(img)).toBe("original");

    img.setAttribute("src", "https://example.com/src2.png");
    await settle(60);
    expect(controller.getState(img)).toBe("translated");
    expect(translatedClones()).toHaveLength(1);
    expect(deps.translateVision).toHaveBeenCalledTimes(2);
    controller.destroy();
  });
});

describe("imageTranslation controller — runtime commands + hover shortcut", () => {
  it("toggles a single image via the context-menu command (second trigger restores)", async () => {
    const config = createConfig(
      baseConfig({ imageTranslationProvider: "ai", aiProvider: "openai", providerConfigs: { openai: { model: "gpt-4o" } } })
    );
    const { deps } = createDeps(config);
    const controller = createImageTranslationController(deps);
    controller.start();
    const img = makeImg({ src: "https://example.com/context.png" });
    document.body.appendChild(img);

    controller.handleRuntimeCommand({
      action: "dualtranImageCommand",
      cmd: "translate",
      srcUrl: "https://example.com/context.png",
    });
    await flush(30);
    expect(controller.getState(img)).toBe("translated");
    expect(translatedClones()).toHaveLength(1);

    controller.handleRuntimeCommand({
      action: "dualtranImageCommand",
      cmd: "translate",
      srcUrl: "https://example.com/context.png",
    });
    await flush();
    expect(controller.getState(img)).toBe("original");
    expect(translatedClones()).toHaveLength(0);

    controller.handleRuntimeCommand({ action: "other", cmd: "translatePage" });
    expect(controller.getPageState()).toBe("original");
    controller.destroy();
  });

  it("toggles page translation via the page command", async () => {
    const config = createConfig(
      baseConfig({ imageTranslationProvider: "ai", aiProvider: "openai", providerConfigs: { openai: { model: "gpt-4o" } } })
    );
    const { deps } = createDeps(config);
    const controller = createImageTranslationController(deps);
    controller.start();
    const img = makeImg({ src: "https://example.com/page.png" });
    document.body.appendChild(img);

    controller.handleRuntimeCommand({ action: "dualtranImageCommand", cmd: "translatePage" });
    await flush(30);
    expect(controller.getPageState()).toBe("translated");
    expect(controller.getState(img)).toBe("translated");

    controller.handleRuntimeCommand({ action: "dualtranImageCommand", cmd: "translatePage" });
    await flush();
    expect(controller.getPageState()).toBe("original");
    expect(controller.getState(img)).toBe("original");
    controller.destroy();
  });

  it("routes the double-Ctrl hover gesture only for large images and when enabled", async () => {
    const config = createConfig(
      baseConfig({ imageTranslationProvider: "ai", aiProvider: "openai", providerConfigs: { openai: { model: "gpt-4o" } } })
    );
    const { deps } = createDeps(config);
    const controller = createImageTranslationController(deps);
    controller.start();
    const large = makeImg({ src: "https://example.com/hover-big.png", w: 150, h: 150 });
    const small = makeImg({ src: "https://example.com/hover-small.png", w: 90, h: 90 });
    document.body.append(large, small);

    expect(controller.handleHoverElements([document.body, small])).toBe(false);
    expect(controller.handleHoverElements([document.body, large])).toBe(true);
    await flush(30);
    expect(controller.getState(large)).toBe("translated");

    // Second double-Ctrl restores the translated image.
    expect(controller.handleHoverElements([document.body, large])).toBe(true);
    await flush();
    expect(controller.getState(large)).toBe("original");

    config.set("imageHoverTranslate", false);
    expect(controller.handleHoverElements([document.body, large])).toBe(false);
    controller.destroy();
  });
});

describe("imageTranslation controller — per-site image referer", () => {
  it("passes the pixiv site referer to the background image fetch", async () => {
    const config = createConfig(
      baseConfig({ imageTranslationProvider: "ai", aiProvider: "openai", providerConfigs: { openai: { model: "gpt-4o" } } })
    );
    const { deps } = createDeps(config, { hostname: "www.pixiv.net" });
    const controller = createImageTranslationController(deps);
    controller.start();
    const src = "https://i.pximg.net/img-original/img/2024/01/01/00/00/00/153483227_p0_master1200.jpg";
    const img = makeImg({ src });
    document.body.appendChild(img);

    await controller.translateImage(img);
    expect(controller.getState(img)).toBe("translated");
    expect(deps.fetchImage).toHaveBeenCalledWith({
      url: src,
      referer: "https://www.pixiv.net/",
    });
    controller.destroy();
  });

  it("does not send a referer on sites whose rule has none", async () => {
    const config = createConfig(
      baseConfig({ imageTranslationProvider: "ai", aiProvider: "openai", providerConfigs: { openai: { model: "gpt-4o" } } })
    );
    const { deps } = createDeps(config, { hostname: "example.com" });
    const controller = createImageTranslationController(deps);
    controller.start();
    const img = makeImg({ src: "https://example.com/a.png" });
    document.body.appendChild(img);

    await controller.translateImage(img);
    expect(controller.getState(img)).toBe("translated");
    expect(deps.fetchImage).toHaveBeenCalledWith({ url: "https://example.com/a.png" });
    controller.destroy();
  });
});
