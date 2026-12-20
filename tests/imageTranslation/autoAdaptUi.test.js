import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  collectAutoAdaptInput,
  createAutoAdaptBanner,
  createAutoAdaptIgnoreStore,
} from "../../src/contentScript/imageTranslation/autoAdaptUi.js";

function defineImageSizes(img, width, height) {
  Object.defineProperty(img, "naturalWidth", { value: width, configurable: true });
  Object.defineProperty(img, "naturalHeight", { value: height, configurable: true });
}

beforeEach(() => {
  document.documentElement.innerHTML = "<head></head><body></body>";
});

describe("autoAdapt DOM collector", () => {
  it("collects image sizes, pagination controls and the main container hint", () => {
    const main = document.createElement("main");
    const img = document.createElement("img");
    defineImageSizes(img, 800, 1200);
    main.appendChild(img);
    const next = document.createElement("a");
    next.setAttribute("rel", "next");
    next.textContent = "Next";
    document.body.append(main, next);
    document.body.appendChild(document.createTextNode("Chapter 12"));

    const input = collectAutoAdaptInput({
      document,
      url: "https://reader.example.com/manga/one-piece/chapter-12",
    });
    expect(input.url).toBe("https://reader.example.com/manga/one-piece/chapter-12");
    expect(input.images).toEqual([{ width: 800, height: 1200 }]);
    expect(input.hasPaginationControls).toBe(true);
    expect(input.textLength).toBeGreaterThan(0);
    expect(input.containerSelector).toBe("main img");
  });

  it("reports canvas size and prefers the canvas container hint", () => {
    const canvas = document.createElement("canvas");
    canvas.setAttribute("width", "900");
    canvas.setAttribute("height", "1200");
    canvas.setAttribute("data-dualtran-canvas", "x");
    document.body.appendChild(canvas);
    const button = document.createElement("button");
    button.setAttribute("aria-label", "Next page");
    document.body.appendChild(button);

    const input = collectAutoAdaptInput({ document, url: "https://reader.example.com/comic/1" });
    expect(input.canvasCount).toBe(1);
    expect(input.canvasWidth).toBe(900);
    expect(input.canvasHeight).toBe(1200);
    expect(input.containerSelector).toBe("canvas");
    expect(input.hasPaginationControls).toBe(true);
  });

  it("detects common previous/next control text and does not mistake plain links", () => {
    const plain = document.createElement("a");
    plain.href = "/about";
    plain.textContent = "About us";
    document.body.appendChild(plain);
    expect(
      collectAutoAdaptInput({ document, url: "https://example.com/article" }).hasPaginationControls
    ).toBe(false);

    const prev = document.createElement("button");
    prev.textContent = "上一页";
    document.body.appendChild(prev);
    expect(
      collectAutoAdaptInput({ document, url: "https://example.com/article" }).hasPaginationControls
    ).toBe(true);
  });
});

describe("autoAdapt banner", () => {
  it("renders a non-translatable shadow-DOM prompt and wires confirm/dismiss", () => {
    const onConfirm = vi.fn();
    const onDismiss = vi.fn();
    const t = vi.fn((key) => `T:${key}`);
    const banner = createAutoAdaptBanner({
      document,
      t,
      host: "reader.example.com",
      onConfirm,
      onDismiss,
    });
    const host = document.getElementById("dualtran-image-auto-adapt-host");
    expect(host).not.toBeNull();
    expect(host.className).toContain("notranslate");
    expect(host.getAttribute("translate")).toBe("no");
    const shadow = host.shadowRoot;
    expect(shadow.textContent).toContain("T:imageAutoAdaptBannerTitle");

    shadow.querySelector('[data-action="confirm"]').click();
    expect(onConfirm).toHaveBeenCalledTimes(1);
    shadow.querySelector('[data-action="dismiss"]').click();
    expect(onDismiss).toHaveBeenCalledTimes(1);

    banner.destroy();
    expect(document.getElementById("dualtran-image-auto-adapt-host")).toBeNull();
  });
});

describe("autoAdapt ignore store", () => {
  function makeStorage() {
    const map = new Map();
    return {
      getItem: (key) => (map.has(key) ? map.get(key) : null),
      setItem: (key, value) => map.set(key, String(value)),
    };
  }

  it("marks and reads normalized hosts per session storage", () => {
    const storage = makeStorage();
    const store = createAutoAdaptIgnoreStore({ storage });
    expect(store.isIgnored("www.Reader.Example.com")).toBe(false);
    store.markIgnored("https://www.Reader.Example.com/manga/1");
    expect(store.isIgnored("reader.example.com")).toBe(true);
    expect(store.isIgnored("sub.reader.example.com")).toBe(false);
    expect(storage.getItem("dualtran:imageAutoAdapt:ignored:reader.example.com")).toBe("1");
  });

  it("degrades to an in-memory set when sessionStorage is unavailable", () => {
    const store = createAutoAdaptIgnoreStore({ storage: null });
    expect(store.isIgnored("reader.example.com")).toBe(false);
    store.markIgnored("reader.example.com");
    expect(store.isIgnored("reader.example.com")).toBe(true);
  });
});
