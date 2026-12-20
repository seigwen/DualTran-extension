import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createImageTranslationController } from "../../src/contentScript/imageTranslation/controller.js";
import { setImageHoverHandler } from "../../src/contentScript/imageTranslation/imageHover.js";

const PROVIDERS_DATA = {
  openai: {
    models: {
      "gpt-4o": { modalities: { input: ["text", "image"], output: ["text"] } },
      "gpt-image-2": { modalities: { input: ["text", "image"], output: ["image"] } },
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
    imageInpaintEnabled: false,
    imageInpaintModel: "",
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
  let renderCount = 0;
  let inpaintRenderCount = 0;
  const deps = {
    document,
    win: window,
    config,
    hostname: "example.com",
    pageUrl: "https://example.com/page",
    t: (key, subs) => (subs ? `${key}:${subs.join("/")}` : key),
    fetchImage: vi.fn(async () => ({ ok: true, base64: "QUJD", mediaType: "image/png" })),
    readLocalImage: vi.fn(async () => ({ ok: false, error: "fetch_failed" })),
    getProvidersData: vi.fn(async () => PROVIDERS_DATA),
    translateVision: vi.fn(async () => ({
      blocks: [{ box: [10, 10, 500, 300], original: "Hello", translation: "你好" }],
    })),
    inpaintImage: vi.fn(async () => ({
      base64: "TUlO",
      mediaType: "image/png",
      model: "gpt-image-2",
    })),
    recognizeLocal: vi.fn(async () => ({ ok: false, error: "ocr_unavailable" })),
    translateTexts: vi.fn(async ({ texts }) => texts.map((text) => `译:${text}`)),
    renderImage: vi.fn(async () => ({ ok: true, url: `blob:translated-${++renderCount}` })),
    renderInpaintedImage: vi.fn(async () => ({
      ok: true,
      url: `blob:inpainted-${++inpaintRenderCount}`,
    })),
    readTranslatedBytes: vi.fn(async ({ url }) => ({
      ok: true,
      base64: Buffer.from(String(url)).toString("base64"),
      mediaType: "image/png",
    })),
    downloadFile: vi.fn(async () => {}),
    showToast: vi.fn(),
    openOptions: vi.fn(),
    now: () => Date.UTC(2026, 11, 20, 12, 0, 0),
    URLImpl: { revokeObjectURL },
    ...overrides,
  };
  return { deps, revokeObjectURL };
}

async function flush(times = 20) {
  for (let i = 0; i < times; i++) await Promise.resolve();
}

function translatedClones() {
  return Array.from(document.querySelectorAll("img.dualtran-img-translated"));
}

/** Read local file headers (store-only zip) until the central directory. */
function readZipLocalEntries(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder();
  const entries = [];
  let offset = 0;
  while (offset + 30 <= bytes.length) {
    const signature = view.getUint32(offset, true);
    if (signature !== 0x04034b50) break;
    const size = view.getUint32(offset + 18, true);
    const nameLength = view.getUint16(offset + 26, true);
    const extraLength = view.getUint16(offset + 28, true);
    const name = decoder.decode(bytes.subarray(offset + 30, offset + 30 + nameLength));
    const dataStart = offset + 30 + nameLength + extraLength;
    entries.push({ name, data: bytes.slice(dataStart, dataStart + size) });
    offset = dataStart + size;
  }
  return entries;
}

beforeEach(() => {
  document.body.innerHTML = "";
  document.documentElement.innerHTML = "<head></head><body></body>";
  document.title = "Fixture";
  setImageHoverHandler(null);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("imageTranslation controller — P3 inpainting", () => {
  it("redraws with the image-output model and caches under an inpaint key", async () => {
    const config = createConfig(
      baseConfig({
        aiProvider: "openai",
        providerConfigs: { openai: { model: "gpt-4o" } },
        imageInpaintEnabled: true,
        imageInpaintModel: "gpt-image-2",
      })
    );
    const { deps } = createDeps(config);
    const controller = createImageTranslationController(deps);
    controller.start();
    const img = makeImg();
    document.body.appendChild(img);

    await controller.translateImage(img);
    expect(controller.getState(img)).toBe("translated");
    expect(deps.inpaintImage).toHaveBeenCalledTimes(1);
    expect(deps.inpaintImage).toHaveBeenCalledWith(
      expect.objectContaining({
        base64: "QUJD",
        mediaType: "image/png",
        model: "gpt-image-2",
      })
    );
    expect(deps.translateVision).not.toHaveBeenCalled();
    expect(deps.renderImage).not.toHaveBeenCalled();
    expect(deps.renderInpaintedImage).toHaveBeenCalledWith(
      expect.objectContaining({ base64: "TUlO", mediaType: "image/png" })
    );
    expect(translatedClones()).toHaveLength(1);
    expect(translatedClones()[0].getAttribute("src")).toBe("blob:inpainted-1");

    controller.restoreImage(img);
    await flush();
    await controller.translateImage(img);
    expect(deps.inpaintImage).toHaveBeenCalledTimes(1);
    expect(deps.renderInpaintedImage).toHaveBeenCalledTimes(2);
    expect(translatedClones()[0].getAttribute("src")).toBe("blob:inpainted-2");

    await controller.retranslateImage(img);
    expect(deps.inpaintImage).toHaveBeenCalledTimes(2);
    expect(deps.renderInpaintedImage).toHaveBeenCalledTimes(3);
    expect(translatedClones()[0].getAttribute("src")).toBe("blob:inpainted-3");
  });

  it("falls back to the text overlay with a toast when the model has no image output", async () => {
    const config = createConfig(
      baseConfig({
        aiProvider: "openai",
        providerConfigs: { openai: { model: "gpt-4o" } },
        imageInpaintEnabled: true,
        imageInpaintModel: "",
      })
    );
    const { deps } = createDeps(config);
    const controller = createImageTranslationController(deps);
    controller.start();
    const img = makeImg();
    document.body.appendChild(img);

    await controller.translateImage(img);
    expect(controller.getState(img)).toBe("translated");
    expect(deps.inpaintImage).not.toHaveBeenCalled();
    expect(deps.translateVision).toHaveBeenCalledTimes(1);
    expect(deps.renderImage).toHaveBeenCalledTimes(1);
    expect(deps.showToast).toHaveBeenCalledWith("imageErrorNoImageOutput");
    expect(translatedClones()[0].getAttribute("src")).toBe("blob:translated-1");

    const second = makeImg({ src: "https://example.com/b.png" });
    document.body.appendChild(second);
    await controller.translateImage(second);
    expect(deps.showToast).toHaveBeenCalledTimes(1);
  });

  it("falls back to the text overlay when inpainting fails or times out", async () => {
    const config = createConfig(
      baseConfig({
        aiProvider: "openai",
        providerConfigs: { openai: { model: "gpt-4o" } },
        imageInpaintEnabled: true,
        imageInpaintModel: "gpt-image-2",
      })
    );
    const timeoutError = new Error("timeout");
    timeoutError.code = "inpaint_timeout";
    const { deps } = createDeps(config, {
      inpaintImage: vi.fn(async () => {
        throw timeoutError;
      }),
    });
    const controller = createImageTranslationController(deps);
    controller.start();
    const img = makeImg();
    document.body.appendChild(img);

    await controller.translateImage(img);
    expect(controller.getState(img)).toBe("translated");
    expect(deps.showToast).toHaveBeenCalledWith("imageErrorInpaintTimeout");
    expect(deps.translateVision).toHaveBeenCalledTimes(1);
    expect(deps.renderImage).toHaveBeenCalledTimes(1);
    expect(translatedClones()[0].getAttribute("src")).toBe("blob:translated-1");
  });

  it("keeps overlay and inpaint cache entries separate when the switch toggles", async () => {
    const config = createConfig(
      baseConfig({
        aiProvider: "openai",
        providerConfigs: { openai: { model: "gpt-4o" } },
        imageInpaintEnabled: true,
        imageInpaintModel: "gpt-image-2",
      })
    );
    const { deps } = createDeps(config);
    const controller = createImageTranslationController(deps);
    controller.start();
    const img = makeImg();
    document.body.appendChild(img);

    await controller.translateImage(img);
    expect(deps.inpaintImage).toHaveBeenCalledTimes(1);
    controller.restoreImage(img);

    config.set("imageInpaintEnabled", false);
    await controller.translateImage(img);
    expect(deps.translateVision).toHaveBeenCalledTimes(1);
    expect(deps.renderImage).toHaveBeenCalledTimes(1);
    expect(deps.inpaintImage).toHaveBeenCalledTimes(1);
    expect(translatedClones()[0].getAttribute("src")).toBe("blob:translated-1");
    controller.restoreImage(img);

    config.set("imageInpaintEnabled", true);
    await controller.translateImage(img);
    expect(deps.inpaintImage).toHaveBeenCalledTimes(1);
    expect(deps.renderInpaintedImage).toHaveBeenCalledTimes(2);
    expect(translatedClones()[0].getAttribute("src")).toBe("blob:inpainted-2");
  });
});

describe("imageTranslation controller — P3 chapter export", () => {
  it("exports translated images in document order with manifest and skipped entries", async () => {
    const config = createConfig(
      baseConfig({
        aiProvider: "openai",
        providerConfigs: { openai: { model: "gpt-4o" } },
        imageInpaintEnabled: false,
      })
    );
    const { deps } = createDeps(config, {
      hostname: "www.pixiv.net",
      fetchImage: vi.fn(async ({ url }) => {
        if (url.includes("bad")) return { ok: false, error: "fetch_failed" };
        return { ok: true, base64: "QUJD", mediaType: "image/png" };
      }),
    });
    const controller = createImageTranslationController(deps);
    controller.start();
    const first = makeImg({ src: "https://example.com/one.png" });
    const bad = makeImg({ src: "https://example.com/bad.png" });
    const third = makeImg({ src: "https://example.com/three.png" });
    document.body.append(first, bad, third);

    await controller.translateImage(first);
    await controller.translateImage(bad);
    await controller.translateImage(third);
    expect(controller.getState(first)).toBe("translated");
    expect(controller.getState(bad)).toBe("error");
    expect(controller.getState(third)).toBe("translated");

    const entry = controller.getEntryButton();
    const exportButton = entry.getExportButton();
    expect(exportButton.disabled).toBe(false);

    const result = await controller.exportTranslatedImages();
    expect(result.ok).toBe(true);
    expect(result.count).toBe(2);
    expect(result.fileName).toBe("Fixture-2026-12-20.zip");
    expect(deps.downloadFile).toHaveBeenCalledTimes(1);
    const download = deps.downloadFile.mock.calls[0][0];
    expect(download.fileName).toBe("Fixture-2026-12-20.zip");
    expect(download.blob).toBeInstanceOf(Blob);
    const entries = readZipLocalEntries(download.zipBytes);
    expect(entries.map((item) => item.name)).toEqual(["001.png", "002.png", "manifest.json"]);
    const manifest = JSON.parse(new TextDecoder().decode(entries[2].data));
    expect(manifest.targetLanguage).toBe("zh-CN");
    expect(manifest.images.map((image) => image.sourceUrl)).toEqual([
      "https://example.com/one.png",
      "https://example.com/three.png",
    ]);
    expect(manifest.skipped).toEqual([
      expect.objectContaining({
        sourceUrl: "https://example.com/bad.png",
        status: "error",
        error: "fetch_failed",
      }),
    ]);
    expect(deps.showToast).toHaveBeenCalledWith("imageExportDone:2");
  });

  it("reports an empty export and leaves the export button disabled when nothing is translated", async () => {
    const config = createConfig(baseConfig({ imageTranslationProvider: "local" }));
    const { deps } = createDeps(config);
    const controller = createImageTranslationController(deps);
    controller.start();
    const img = makeImg();
    document.body.appendChild(img);

    const result = await controller.exportTranslatedImages();
    expect(result).toEqual({ ok: false, reason: "empty", fileName: "", count: 0, skipped: [] });
    expect(deps.downloadFile).not.toHaveBeenCalled();
    expect(deps.showToast).toHaveBeenCalledWith("imageExportNone");
    expect(controller.getTranslatedCount()).toBe(0);
  });

  it("records a translated image whose bytes cannot be read and still exports the rest", async () => {
    const config = createConfig(
      baseConfig({
        aiProvider: "openai",
        providerConfigs: { openai: { model: "gpt-4o" } },
      })
    );
    const { deps } = createDeps(config, {
      readTranslatedBytes: vi.fn(async ({ url }) =>
        url === "blob:translated-2"
          ? { ok: false, error: "fetch_failed" }
          : { ok: true, base64: "AQID", mediaType: "image/png" }
      ),
    });
    const controller = createImageTranslationController(deps);
    controller.start();
    const first = makeImg({ src: "https://example.com/a1.png" });
    const second = makeImg({ src: "https://example.com/a2.png" });
    document.body.append(first, second);

    await controller.translateImage(first);
    await controller.translateImage(second);
    const result = await controller.exportTranslatedImages();
    expect(result.ok).toBe(true);
    expect(result.count).toBe(1);
    expect(result.skipped).toEqual([
      expect.objectContaining({ sourceUrl: "https://example.com/a2.png", error: "fetch_failed" }),
    ]);
  });
});
