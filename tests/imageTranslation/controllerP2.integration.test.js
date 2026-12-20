import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createImageTranslationController } from "../../src/contentScript/imageTranslation/controller.js";
import { setImageHoverHandler } from "../../src/contentScript/imageTranslation/imageHover.js";
import {
  AUTO_ADAPT_RULE_TTL_MS,
  createAutoAdaptRule,
  upsertAutoAdaptRule,
} from "../../src/core/imageTranslation/autoAdapt.js";
import {
  computeImageCacheKey,
  } from "../../src/core/imageTranslation/cachePolicy.js";
import { sha256Hex } from "../../src/core/imageTranslation/hash.js";
import {
  encodeCanvasRecord,
  normalizeCanvasDrawRecord,
} from "../../src/core/imageTranslation/canvasArgs.js";

const PROVIDERS_DATA = {
  openai: {
    models: {
      "gpt-4o": { modalities: { input: ["text", "image"] } },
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
    imageAutoAdapt: true,
    imageAutoAdaptRules: [],
    imageTouchGesture: true,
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

function makeImg({ src = "data:image/png;base64,QUJD", w = 400, h = 300 } = {}) {
  const img = document.createElement("img");
  img.setAttribute("src", src);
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
  const deps = {
    document,
    win: window,
    config,
    hostname: "example.com",
    pageUrl: "https://example.com/page",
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
    URLImpl: { revokeObjectURL: vi.fn() },
    isTouchDevice: () => false,
    cacheStore: null,
    collectAutoAdaptInput: () => null,
    createAutoAdaptPrompt: null,
    isAutoAdaptIgnored: () => false,
    markAutoAdaptIgnored: vi.fn(),
    getAutoAdaptRetry: vi.fn(async () => null),
    clearAutoAdaptRetry: vi.fn(async () => {}),
    now: () => Date.now(),
    ...overrides,
  };
  return { deps };
}

async function flush(times = 24) {
  for (let i = 0; i < times; i++) await Promise.resolve();
}

function mangaDetectionInput() {
  return {
    url: "https://reader.example.com/manga/one-piece/chapter-12?x=1#p2",
    images: [
      { width: 800, height: 1200 },
      { width: 800, height: 1200 },
      { width: 800, height: 1200 },
    ],
    hasPaginationControls: true,
    textLength: 40,
    containerSelector: "main img",
  };
}

function createFakeCacheStore(sharedMap = new Map()) {
  const map = sharedMap;
  return {
    map,
    get: vi.fn(async (key) => {
      const entry = map.get(key);
      return entry ? { ...entry } : null;
    }),
    set: vi.fn(async (key, entry) => {
      map.set(key, { ...entry, key });
      return true;
    }),
    clear: vi.fn(async () => {
      map.clear();
    }),
  };
}

beforeEach(() => {
  document.documentElement.innerHTML = "<head></head><body></body>";
  setImageHoverHandler(null);
});

afterEach(() => {
  for (const controller of controllersForCleanup.splice(0)) {
    try {
      controller.destroy();
    } catch (_) {
      /* ignore */
    }
  }
  vi.restoreAllMocks();
});

const controllersForCleanup = [];

// ────────────────────────────────────────────────────────────────────────
// 3.1 auto-adapt manga
// ──────────────────────────────────────────────────────────────────────────
describe("imageTranslation controller — auto-adapt manga (P2)", () => {
  function setupAutoAdapt(overrides = {}, configOverrides = {}) {
    const config = createConfig(
      baseConfig({
        aiProvider: "openai",
        providerConfigs: { openai: { model: "gpt-4o" } },
        ...configOverrides,
      })
    );
    const prompts = [];
    const promptHandles = [];
    const createAutoAdaptPrompt = vi.fn((options) => {
      prompts.push(options);
      const handle = { destroy: vi.fn() };
      promptHandles.push(handle);
      return handle;
    });
    const { deps } = createDeps(config, {
      hostname: "reader.example.com",
      pageUrl: "https://reader.example.com/manga/one-piece/chapter-12?x=1#p2",
      collectAutoAdaptInput: vi.fn(() => mangaDetectionInput()),
      createAutoAdaptPrompt,
      setTimeoutFn: vi.fn(() => 1),
      clearTimeoutFn: vi.fn(),
      ...overrides,
    });
    const controller = createImageTranslationController(deps);
    controllersForCleanup.push(controller);
    return { config, deps, controller, prompts, promptHandles, createAutoAdaptPrompt };
  }

  it("prompts when an unadapted manga reader is detected and applies the rule on confirm", async () => {
    const { config, deps, controller, prompts, promptHandles } = setupAutoAdapt();
    const img = makeImg();
    const main = document.createElement("main");
    main.appendChild(img);
    document.body.appendChild(main);
    controller.start();
    expect(document.getElementById("dualtran-image-auto-adapt-host")).toBeNull();
    expect(document.getElementById("dualtran-image-entry-host")).toBeNull();

    await controller.checkAutoAdapt();
    expect(prompts).toHaveLength(1);
    expect(prompts[0].host).toBe("reader.example.com");
    expect(prompts[0].detection).toMatchObject({ detected: true, kind: "manga" });

    prompts[0].onConfirm();
    const rules = config.get("imageAutoAdaptRules");
    expect(rules).toHaveLength(1);
    expect(rules[0]).toMatchObject({
      host: "reader.example.com",
      kind: "manga",
      selectors: { images: "main img" },
      reopenUrl: "https://reader.example.com/manga/one-piece/chapter-12",
    });
    expect(rules[0].expiresAt - rules[0].createdAt).toBe(AUTO_ADAPT_RULE_TTL_MS);
    expect(promptHandles[0].destroy).toHaveBeenCalled();

    await flush(40);
    expect(document.getElementById("dualtran-image-entry-host")).not.toBeNull();
    expect(controller.getState(img)).toBe("translated");
    expect(deps.translateVision).toHaveBeenCalledTimes(1);

    // A second check must not prompt again now that the rule is active.
    await controller.checkAutoAdapt();
    expect(prompts).toHaveLength(1);
  });

  it("dismissing ignores the host for the session and saves nothing", async () => {
    const ignored = new Set();
    const { config, controller, prompts, promptHandles, deps } = setupAutoAdapt({
      isAutoAdaptIgnored: (host) => ignored.has(host),
      markAutoAdaptIgnored: (host) => ignored.add(host),
    });
    controller.start();
    await controller.checkAutoAdapt();
    expect(prompts).toHaveLength(1);
    prompts[0].onDismiss();
    expect(ignored.has("reader.example.com")).toBe(true);
    expect(config.get("imageAutoAdaptRules")).toEqual([]);
    expect(promptHandles[0].destroy).toHaveBeenCalled();

    // Same host on the next controller (same session) stays silent.
    const second = createImageTranslationController(
      createDeps(createConfig(baseConfig({ aiProvider: "openai", providerConfigs: { openai: { model: "gpt-4o" } } })), {
        hostname: "reader.example.com",
        collectAutoAdaptInput: vi.fn(() => mangaDetectionInput()),
        createAutoAdaptPrompt: vi.fn(),
        isAutoAdaptIgnored: (host) => ignored.has(host),
      }).deps
    );
    second.start();
    await second.checkAutoAdapt();
    expect(deps.collectAutoAdaptInput).toHaveBeenCalledTimes(1);
    second.destroy();
  });

  it("does not detect or prompt when imageAutoAdapt is off", async () => {
    const { controller, deps, createAutoAdaptPrompt } = setupAutoAdapt(
      {},
      { imageAutoAdapt: false }
    );
    controller.start();
    const result = await controller.checkAutoAdapt();
    expect(result.prompted).toBe(false);
    expect(deps.collectAutoAdaptInput).not.toHaveBeenCalled();
    expect(createAutoAdaptPrompt).not.toHaveBeenCalled();
  });

  it("ignores expired rules, treats active rules as manga sites and skips re-detection", async () => {
    const now = 2_000_000_000_000;
    const active = createAutoAdaptRule({
      host: "reader.example.com",
      kind: "manga",
      selectors: { images: "main img" },
      now,
    });
    const activeSetup = setupAutoAdapt({ now: () => now }, { imageAutoAdaptRules: [active] });
    activeSetup.controller.start();
    expect(document.getElementById("dualtran-image-entry-host")).not.toBeNull();
    await activeSetup.controller.checkAutoAdapt();
    expect(activeSetup.deps.collectAutoAdaptInput).not.toHaveBeenCalled();
    expect(activeSetup.prompts).toHaveLength(0);
    activeSetup.controller.destroy();

    const expired = { ...active, expiresAt: now - 1 };
    const expiredSetup = setupAutoAdapt({ now: () => now }, { imageAutoAdaptRules: [expired] });
    expiredSetup.controller.start();
    expect(document.getElementById("dualtran-image-entry-host")).toBeNull();
    await expiredSetup.controller.checkAutoAdapt();
    expect(expiredSetup.deps.collectAutoAdaptInput).toHaveBeenCalledTimes(1);
    expect(expiredSetup.prompts).toHaveLength(1);
  });

  it("re-runs detection for a pending retry marker and updates the saved rule", async () => {
    const now = 3_000_000_000_000;
    const existing = createAutoAdaptRule({
      host: "reader.example.com",
      kind: "manga",
      selectors: { images: "img" },
      now: now - 1000,
    });
    const { config, controller } = setupAutoAdapt(
      {
        now: () => now,
        getAutoAdaptRetry: vi.fn(async () => ({ host: "reader.example.com", at: now - 10 })),
      },
      { imageAutoAdaptRules: [existing] }
    );
    controller.start();
    await controller.runAutoAdaptRetry();
    const rules = config.get("imageAutoAdaptRules");
    expect(rules).toHaveLength(1);
    expect(rules[0].id).toBe(existing.id);
    expect(rules[0].createdAt).toBe(existing.createdAt);
    expect(rules[0].selectors).toEqual({ images: "main img" });
    expect(rules[0].expiresAt).toBe(createAutoAdaptRule({ host: "reader.example.com", now }).expiresAt);
    expect(controller.getSiteRule().source).toBe("auto");
  });
});

// ──────────────────────────────────────────────────────────────────────────
// 3.5 site-specific rules + 3.2 canvas / background targets
// ──────────────────────────────────────────────────────────────────────────
describe("imageTranslation controller — site rules, canvas and background targets (P2)", () => {
  function setup(hostname, configOverrides = {}, depOverrides = {}) {
    const config = createConfig(
      baseConfig({
        aiProvider: "openai",
        providerConfigs: { openai: { model: "gpt-4o" } },
        ...configOverrides,
      })
    );
    const { deps } = createDeps(config, { hostname, ...depOverrides });
    const controller = createImageTranslationController(deps);
    controller.start();
    controllersForCleanup.push(controller);
    return { config, deps, controller };
  }

  it("applies auto-adapted imageSelectors to page discovery", async () => {
    const now = 2_000_000_000_000;
    const rule = createAutoAdaptRule({
      host: "reader.example.com",
      kind: "manga",
      selectors: { images: "main img" },
      now,
    });
    const main = document.createElement("main");
    const inside = makeImg();
    main.appendChild(inside);
    const outside = makeImg();
    document.body.append(main, outside);

    const { controller } = setup(
      "reader.example.com",
      { imageAutoAdaptRules: [rule] },
      { now: () => now }
    );
    controller.translatePageImages();
    await flush(40);
    expect(controller.getState(inside)).toBe("translated");
    expect(controller.getState(outside)).toBe("original");
  });

  it("re-scans after a click on a site refresh selector", async () => {
    const now = 2_000_000_000_000;
    const rule = createAutoAdaptRule({
      host: "reader.example.com",
      kind: "manga",
      selectors: { images: "img", refresh: "a.next-page" },
      now,
    });
    const next = document.createElement("a");
    next.className = "next-page";
    next.textContent = "Next";
    document.body.appendChild(next);
    const { controller } = setup(
      "reader.example.com",
      { imageAutoAdaptRules: [rule] },
      { now: () => now, MutationObserverImpl: null }
    );
    const first = makeImg();
    document.body.appendChild(first);
    controller.translatePageImages();
    await flush(40);
    expect(controller.getState(first)).toBe("translated");
    const img = makeImg();
    document.body.appendChild(img);
    next.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await flush(40);
    expect(controller.getState(img)).toBe("translated");
  });

  it("discovers canvas elements from the MAIN-world hook record and translates them", async () => {
    const now = 2_000_000_000_000;
    const rule = createAutoAdaptRule({
      host: "reader.example.com",
      kind: "reader",
      selectors: { images: "canvas" },
      now,
    });
    const record = normalizeCanvasDrawRecord({
      url: "https://cdn.example.com/page-1.jpg",
      imageWidth: 800,
      imageHeight: 1200,
      hasSourceRect: false,
      dx: 0,
      dy: 0,
      dWidth: 800,
      dHeight: 1200,
      canvasWidth: 480,
      canvasHeight: 320,
      ts: 10,
    });
    const canvas = document.createElement("canvas");
    canvas.width = 480;
    canvas.height = 320;
    canvas.setAttribute("width", "480");
    canvas.setAttribute("height", "320");
    canvas.setAttribute("data-dualtran-canvas", encodeCanvasRecord(record));
    canvas.getBoundingClientRect = () => ({ left: 0, top: 0, right: 480, bottom: 320, width: 480, height: 320 });
    document.body.appendChild(canvas);

    const reconstructCanvas = vi.fn(async ({ record }) => ({
      ok: true,
      base64: "QUJD",
      mediaType: "image/png",
      width: record.canvasWidth,
      height: record.canvasHeight,
    }));
    const { deps, controller } = setup(
      "reader.example.com",
      { imageAutoAdaptRules: [rule] },
      { now: () => now, reconstructCanvas }
    );
    controller.translatePageImages();
    await flush(60);
    expect(reconstructCanvas).toHaveBeenCalledTimes(1);
    expect(reconstructCanvas.mock.calls[0][0].record.url).toBe("https://cdn.example.com/page-1.jpg");
    expect(deps.translateVision).toHaveBeenCalledWith(
      expect.objectContaining({ base64: "QUJD", mediaType: "image/png" })
    );
    expect(controller.getState(canvas)).toBe("translated");
    const clone = canvas.nextSibling;
    expect(clone.tagName).toBe("CANVAS");
    expect(clone.classList.contains("dualtran-img-translated")).toBe(true);
    expect(canvas.style.display).toBe("none");

    controller.restorePageImages();
    await flush();
    expect(canvas.style.display).toBe("");
    expect(canvas.nextSibling).toBeNull();
  });

  it("discovers CSS background-image elements, translates and restores them", async () => {
    const now = 2_000_000_000_000;
    const rule = createAutoAdaptRule({
      host: "reader.example.com",
      kind: "reader",
      selectors: { images: "img", background: ".page-bg" },
      now,
    });
    const bg = document.createElement("div");
    bg.className = "page-bg";
    bg.setAttribute("style", "width:420px;height:300px;background-image:url('https://cdn.example.com/bg.png')");
    bg.getBoundingClientRect = () => ({ left: 0, top: 0, right: 420, bottom: 300, width: 420, height: 300 });
    document.body.appendChild(bg);

    const { deps, controller } = setup(
      "reader.example.com",
      { imageAutoAdaptRules: [rule] },
      { now: () => now }
    );
    controller.translatePageImages();
    await flush(60);
    expect(deps.fetchImage).toHaveBeenCalledWith({ url: "https://cdn.example.com/bg.png" });
    expect(deps.translateVision).toHaveBeenCalledTimes(1);
    expect(controller.getState(bg)).toBe("translated");
    const clone = bg.nextSibling;
    expect(clone.tagName).toBe("DIV");
    expect(clone.style.backgroundImage).toContain("blob:translated-1");
    expect(bg.style.display).toBe("none");

    controller.restorePageImages();
    await flush();
    expect(bg.style.display).toBe("");
    expect(bg.nextSibling).toBeNull();
  });

  it("keeps built-in pixiv candidates working through the built-in rules", async () => {
    const img = makeImg({ src: "data:image/png;base64,QUJD" });
    document.body.appendChild(img);
    const { controller } = setup("www.pixiv.net");
    expect(controller.getSiteRule()).toMatchObject({ source: "builtin", siteId: "pixiv" });
    controller.translatePageImages();
    await flush(40);
    expect(controller.getState(img)).toBe("translated");
  });

  function createMangadexReader() {
    const nav = document.createElement("nav");
    nav.className = "reader";
    const logo = makeImg({ src: "https://mangadex.org/img/logo", w: 300, h: 75 });
    nav.appendChild(logo);
    const chapter = document.createElement("div");
    chapter.className = "md--reader-chapter";
    const pages = document.createElement("div");
    pages.className = "md--reader-pages";
    const images = [0, 1, 2].map((index) => {
      const page = document.createElement("div");
      page.className = "md--page";
      const img = makeImg({
        src: `blob:https://mangadex.org/chapter-page-${index}`,
        w: 480,
        h: 320,
      });
      page.appendChild(img);
      pages.appendChild(page);
      return img;
    });
    chapter.appendChild(pages);
    document.body.append(nav, chapter);
    return { logo, images, pages };
  }

  it("translates MangaDex blob: chapter images on the first page scan (DUAA-45)", async () => {
    const { logo, images } = createMangadexReader();
    const blobs = {
      "blob:https://mangadex.org/chapter-page-0": "QUJD",
      "blob:https://mangadex.org/chapter-page-1": "QUJF",
      "blob:https://mangadex.org/chapter-page-2": "QUJG",
    };
    const readLocalImage = vi.fn(async ({ url }) => ({
      ok: true,
      base64: blobs[url] || "QUJD",
      mediaType: "image/png",
    }));
    const { deps, controller } = setup("mangadex.org", {}, { readLocalImage });
    expect(controller.getSiteRule()).toMatchObject({ source: "builtin", siteId: "mangadex" });
    controller.translatePageImages();
    await flush(80);
    expect(controller.getPageStats()).toMatchObject({ total: 3, done: 3, errors: 0 });
    for (const img of images) {
      expect(controller.getState(img)).toBe("translated");
    }
    expect(controller.getState(logo)).toBe("original");
    expect(deps.translateVision).toHaveBeenCalledTimes(3);
    expect(deps.fetchImage).not.toHaveBeenCalled();
    expect(readLocalImage).toHaveBeenCalledWith({
      url: "blob:https://mangadex.org/chapter-page-0",
    });
    expect(document.querySelectorAll("img.dualtran-img-translated")).toHaveLength(3);
  });

  it("only re-translates MangaDex images that match the site selectors on mutation/insertion", async () => {
    const { images } = createMangadexReader();
    const outside = makeImg({
      src: "blob:https://mangadex.org/outside-large",
      w: 480,
      h: 320,
    });
    document.body.appendChild(outside);
    const readLocalImage = vi.fn(async () => ({
      ok: true,
      base64: "QUJD",
      mediaType: "image/png",
    }));
    const { controller } = setup("mangadex.org", {}, { readLocalImage });
    controller.translatePageImages();
    await flush(80);
    expect(controller.getPageState()).toBe("translated");
    expect(controller.getState(images[0])).toBe("translated");
    expect(controller.getState(outside)).toBe("original");

    // MangaDex flips page visibility via the style attribute (ArrowRight);
    // the attribute branch must not translate images outside the site rule.
    outside.setAttribute("style", "display: block; opacity: 1");
    await new Promise((resolve) => setTimeout(resolve, 0));
    await flush(40);
    expect(controller.getState(outside)).toBe("original");

    // An inserted large image outside the reader must stay untouched too.
    const added = makeImg({
      src: "blob:https://mangadex.org/inserted-large",
      w: 480,
      h: 320,
    });
    document.body.appendChild(added);
    await new Promise((resolve) => setTimeout(resolve, 0));
    await flush(40);
    expect(controller.getState(added)).toBe("original");
    expect(document.querySelectorAll("img.dualtran-img-translated")).toHaveLength(3);
  });

  it("adopts images already translated via the quick button when page mode starts", async () => {
    const img = makeImg({ src: "data:image/png;base64,QUJD" });
    document.body.appendChild(img);
    const { controller } = setup("www.pixiv.net");
    await controller.translateImage(img);
    await flush(40);
    expect(controller.getState(img)).toBe("translated");
    expect(controller.getPageState()).toBe("original");
    controller.translatePageImages();
    await flush(40);
    expect(controller.getPageState()).toBe("translated");
    expect(controller.getState(img)).toBe("translated");
    const button = document
      .getElementById("dualtran-image-entry-host")
      .shadowRoot.getElementById("dualtran-image-entry-btn");
    expect(button.getAttribute("data-state")).toBe("translated");
  });

  it("keeps the entry button original and hints when no manga images are found (DUAA-45)", async () => {
    const nav = document.createElement("nav");
    nav.className = "reader";
    const logo = makeImg({ src: "https://mangadex.org/img/logo", w: 300, h: 75 });
    nav.appendChild(logo);
    document.body.appendChild(nav);
    const { deps, controller } = setup("mangadex.org");
    controller.translatePageImages();
    await flush(40);
    expect(controller.getPageState()).toBe("original");
    expect(controller.getPageStats()).toMatchObject({ total: 0, done: 0 });
    expect(deps.showToast).toHaveBeenCalledWith("imageEntryNoImages");
    const button = document
      .getElementById("dualtran-image-entry-host")
      .shadowRoot.getElementById("dualtran-image-entry-btn");
    expect(button.getAttribute("data-state")).toBe("original");

    // The zero-candidate path must not leave an observer behind that would
    // translate later insertions while the button still reads "original".
    const pages = document.createElement("div");
    pages.className = "md--reader-pages";
    const late = makeImg({
      src: "blob:https://mangadex.org/late-page",
      w: 480,
      h: 320,
    });
    pages.appendChild(late);
    document.body.appendChild(pages);
    await new Promise((resolve) => setTimeout(resolve, 0));
    await flush(40);
    expect(controller.getState(late)).toBe("original");
    expect(deps.translateVision).not.toHaveBeenCalled();
  });
});

// ──────────────────────────────────────────────────────────────────────────
// 3.4 persistent cache
// ──────────────────────────────────────────────────────────────────────────
describe("imageTranslation controller — persistent cache (P2)", () => {
  function setupCache(configOverrides = {}, depOverrides = {}, sharedMap = new Map()) {
    const config = createConfig(
      baseConfig({
        aiProvider: "openai",
        providerConfigs: { openai: { model: "gpt-4o" } },
        imageTranslationProvider: "ai",
        ...configOverrides,
      })
    );
    const cacheStore = createFakeCacheStore(sharedMap);
    const { deps } = createDeps(config, {
      hostname: "www.pixiv.net",
      cacheStore,
      fetchImage: vi.fn(async () => ({ ok: false, error: "fetch_failed" })),
      ...depOverrides,
    });
    const controller = createImageTranslationController(deps);
    controller.start();
    controllersForCleanup.push(controller);
    return { config, deps, cacheStore, controller };
  }

  const expectedKey = computeImageCacheKey({
    contentHash: sha256Hex("ABC"),
    targetLanguage: "zh-CN",
    engine: "ai",
    model: "openai/gpt-4o",
  });

  it("stores translation results keyed by content hash + language + provider/model", async () => {
    const { deps, cacheStore, controller } = setupCache();
    const img = makeImg({ src: "data:image/png;base64,QUJD" });
    document.body.appendChild(img);
    await controller.translateImage(img);
    await flush();
    expect(controller.getState(img)).toBe("translated");
    expect(deps.translateVision).toHaveBeenCalledTimes(1);
    expect(cacheStore.set).toHaveBeenCalledTimes(1);
    expect(cacheStore.set.mock.calls[0][0]).toBe(expectedKey);
    expect(expectedKey).not.toContain("QUJD");
    expect(expectedKey).not.toContain("http");
    const entry = cacheStore.map.get(expectedKey);
    expect(entry).toMatchObject({
      base64: "QUJD",
      mediaType: "image/png",
      targetLanguage: "zh-CN",
      engine: "ai",
      model: "openai/gpt-4o",
    });
    expect(Array.isArray(entry.blocks)).toBe(true);
    expect(entry.blocks[0].translation).toBe("你好");
  });

  it("serves a persistent hit with zero fetch/vision requests on a fresh page", async () => {
    const sharedMap = new Map();
    const first = setupCache({}, {}, sharedMap);
    const img1 = makeImg({ src: "data:image/png;base64,QUJD" });
    document.body.appendChild(img1);
    await first.controller.translateImage(img1);
    await flush();
    first.controller.destroy();

    document.body.innerHTML = "";
    const second = setupCache({}, {}, sharedMap);
    const img2 = makeImg({ src: "data:image/png;base64,QUJD" });
    document.body.appendChild(img2);
    await second.controller.translateImage(img2);
    await flush();
    expect(second.controller.getState(img2)).toBe("translated");
    expect(second.deps.translateVision).not.toHaveBeenCalled();
    expect(second.deps.fetchImage).not.toHaveBeenCalled();
    expect(second.deps.recognizeLocal).not.toHaveBeenCalled();
    expect(second.deps.renderImage).toHaveBeenCalledWith(
      expect.objectContaining({ base64: "QUJD", mediaType: "image/png" })
    );
    expect(second.cacheStore.get).toHaveBeenCalledWith(expectedKey);
    expect(second.cacheStore.set).not.toHaveBeenCalled();
  });

  it("bypasses the persistent cache on retranslate and refreshes the entry", async () => {
    const sharedMap = new Map();
    const first = setupCache({}, {}, sharedMap);
    const img = makeImg({ src: "data:image/png;base64,QUJD" });
    document.body.appendChild(img);
    await first.controller.translateImage(img);
    await flush();
    expect(first.deps.translateVision).toHaveBeenCalledTimes(1);
    expect(first.cacheStore.get).toHaveBeenCalledTimes(1);
    expect(first.cacheStore.set).toHaveBeenCalledTimes(1);

    first.deps.translateVision.mockClear();
    first.cacheStore.get.mockClear();
    await first.controller.retranslateImage(img);
    await flush();
    expect(first.deps.translateVision).toHaveBeenCalledTimes(1);
    expect(first.cacheStore.get).not.toHaveBeenCalled();
    expect(first.cacheStore.set).toHaveBeenCalledTimes(2);
  });

  it("does not delete cached entries on restore and keeps working when persistence fails", async () => {
    const sharedMap = new Map();
    const first = setupCache({}, {}, sharedMap);
    const img = makeImg({ src: "data:image/png;base64,QUJD" });
    document.body.appendChild(img);
    await first.controller.translateImage(img);
    await flush();
    first.controller.restoreImage(img);
    expect(first.controller.getState(img)).toBe("original");
    expect(first.cacheStore.clear).not.toHaveBeenCalled();
    expect(sharedMap.size).toBe(1);

    const failing = setupCache({}, { cacheStore: {
      get: vi.fn(async () => { throw new Error("idb broken"); }),
      set: vi.fn(async () => { throw new Error("idb broken"); }),
      clear: vi.fn(async () => {}),
    }});
    const img2 = makeImg({ src: "data:image/png;base64,QUJD" });
    document.body.appendChild(img2);
    await failing.controller.translateImage(img2);
    await flush();
    expect(failing.controller.getState(img2)).toBe("translated");
    expect(failing.deps.translateVision).toHaveBeenCalledTimes(1);
  });

  it("re-translates restored MangaDex blob: chapters from cache with zero new vision requests", async () => {
    const sharedMap = new Map();
    const readLocalImage = vi.fn(async ({ url }) => ({
      ok: true,
      base64: url.endsWith("-0") ? "QUJD" : url.endsWith("-1") ? "QUJF" : "QUJG",
      mediaType: "image/png",
    }));
    const first = setupCache(
      {},
      {
        hostname: "mangadex.org",
        readLocalImage,
        fetchImage: vi.fn(async () => ({ ok: false, error: "fetch_failed" })),
      },
      sharedMap
    );
    const chapter = document.createElement("div");
    chapter.className = "md--reader-chapter";
    const pages = document.createElement("div");
    pages.className = "md--reader-pages";
    chapter.appendChild(pages);
    const images = [0, 1, 2].map((index) => {
      const page = document.createElement("div");
      page.className = "md--page";
      const img = makeImg({
        src: `blob:https://mangadex.org/chapter-page-${index}`,
        w: 480,
        h: 320,
      });
      page.appendChild(img);
      pages.appendChild(page);
      return img;
    });
    document.body.appendChild(chapter);

    first.controller.translatePageImages();
    await flush(120);
    expect(first.controller.getPageState()).toBe("translated");
    for (const img of images) {
      expect(first.controller.getState(img)).toBe("translated");
    }
    expect(first.deps.translateVision).toHaveBeenCalledTimes(3);
    expect(sharedMap.size).toBe(3);

    first.controller.restorePageImages();
    await flush();
    expect(first.controller.getPageState()).toBe("original");
    expect(document.querySelectorAll("img.dualtran-img-translated")).toHaveLength(0);

    first.deps.translateVision.mockClear();
    first.controller.handleRuntimeCommand({ action: "dualtranImageCommand", cmd: "translatePage" });
    await flush(120);
    expect(first.controller.getPageState()).toBe("translated");
    expect(first.controller.getState(images[0])).toBe("translated");
    expect(first.deps.translateVision).not.toHaveBeenCalled();
    expect(document.querySelectorAll("img.dualtran-img-translated")).toHaveLength(3);
    first.controller.destroy();

    // A fresh page gets new blob URLs; the persistent cache is content-keyed
    // so a reload still produces clones with zero vision requests.
    document.body.innerHTML = "";
    const second = setupCache(
      {},
      {
        hostname: "mangadex.org",
        readLocalImage,
        fetchImage: vi.fn(async () => ({ ok: false, error: "fetch_failed" })),
      },
      sharedMap
    );
    const secondChapter = document.createElement("div");
    secondChapter.className = "md--reader-chapter";
    const secondPages = document.createElement("div");
    secondPages.className = "md--reader-pages";
    secondChapter.appendChild(secondPages);
    const secondImages = [0, 1, 2].map((index) => {
      const page = document.createElement("div");
      page.className = "md--page";
      const img = makeImg({
        src: `blob:https://mangadex.org/reloaded-page-${index}`,
        w: 480,
        h: 320,
      });
      page.appendChild(img);
      secondPages.appendChild(page);
      return img;
    });
    document.body.appendChild(secondChapter);
    second.controller.translatePageImages();
    await flush(120);
    expect(second.controller.getPageState()).toBe("translated");
    expect(second.controller.getState(secondImages[0])).toBe("translated");
    expect(second.deps.translateVision).not.toHaveBeenCalled();
  });
});

// ──────────────────────────────────────────────────────────────────────────
// 3.3 touch gesture integration
// ──────────────────────────────────────────────────────────────────────────
describe("imageTranslation controller — touch gesture (P2)", () => {
  function setupTouch(configOverrides = {}, depOverrides = {}) {
    const config = createConfig(
      baseConfig({
        aiProvider: "openai",
        providerConfigs: { openai: { model: "gpt-4o" } },
        ...configOverrides,
      })
    );
    const timers = new Map();
    let nextId = 0;
    const setTimeoutFn = vi.fn((fn, ms) => {
      const id = ++nextId;
      timers.set(id, { fn, ms });
      return id;
    });
    const clearTimeoutFn = vi.fn((id) => timers.delete(id));
    const { deps } = createDeps(config, {
      hostname: "www.pixiv.net",
      isTouchDevice: () => true,
      setTimeoutFn,
      clearTimeoutFn,
      ...depOverrides,
    });
    const controller = createImageTranslationController(deps);
    controller.start();
    controllersForCleanup.push(controller);
    return { config, deps, controller, timers, setTimeoutFn };
  }

  function touch(type, target, clientX = 10, clientY = 10) {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, "touches", {
      value: [{ clientX, clientY }],
      configurable: true,
    });
    return event;
  }

  it("long-press translates and a second long-press restores", async () => {
    const { controller, timers } = setupTouch();
    const img = makeImg();
    document.body.appendChild(img);
    img.dispatchEvent(touch("touchstart", img));
    const longPressTimers = [...timers.values()].filter((entry) => entry.ms >= 400);
    expect(longPressTimers.length).toBeGreaterThanOrEqual(1);
    longPressTimers.forEach((entry) => entry.fn());
    await flush(40);
    expect(controller.getState(img)).toBe("translated");

    img.dispatchEvent(touch("touchstart", img));
    const second = [...timers.values()].filter((entry) => entry.ms >= 400);
    second.forEach((entry) => entry.fn());
    await flush();
    expect(controller.getState(img)).toBe("original");
    expect(document.querySelectorAll("img.dualtran-img-translated").length).toBe(0);
  });

  it("does not attach touch timers when the config key is off or the device has no touch", async () => {
    const off = setupTouch({ imageTouchGesture: false });
    const img = makeImg();
    document.body.appendChild(img);
    img.dispatchEvent(touch("touchstart", img));
    expect([...off.timers.values()].filter((entry) => entry.ms >= 400)).toHaveLength(0);

    document.body.innerHTML = "";
    const desktop = setupTouch({}, { isTouchDevice: () => false });
    const img2 = makeImg();
    document.body.appendChild(img2);
    img2.dispatchEvent(touch("touchstart", img2));
    expect([...desktop.timers.values()].filter((entry) => entry.ms >= 400)).toHaveLength(0);
  });
});
