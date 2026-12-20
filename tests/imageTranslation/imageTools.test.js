import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createImageTools } from "../../src/contentScript/imageTranslation/imageTools.js";

function makeImg({ w = 400, h = 400 } = {}) {
  const img = document.createElement("img");
  img.src = "https://example.com/a.png";
  Object.defineProperty(img, "naturalWidth", { value: w, configurable: true });
  Object.defineProperty(img, "naturalHeight", { value: h, configurable: true });
  img.getBoundingClientRect = () => ({ left: 10, top: 20, right: 10 + w, bottom: 20 + h });
  document.body.appendChild(img);
  return img;
}

function pointer(type, target) {
  target.dispatchEvent(new Event(type, { bubbles: true }));
}

function createTools(overrides = {}) {
  const state = { value: "original" };
  const handlers = {
    onTranslate: vi.fn(),
    onRestore: vi.fn(),
    onRetranslate: vi.fn(),
  };
  const tools = createImageTools({
    document,
    win: window,
    t: (key) => key,
    getDelayMs: () => 200,
    getState: () => state.value,
    ...handlers,
    ...overrides,
  });
  return { tools, state, handlers };
}

beforeEach(() => {
  document.body.innerHTML = "";
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("imageTools quick button", () => {
  it("shows the translate button after the configured delay and triggers onTranslate", () => {
    const img = makeImg();
    const { tools, handlers } = createTools();
    tools.enable();

    pointer("pointerover", img);
    vi.advanceTimersByTime(199);
    expect(tools.isVisible()).toBe(false);
    vi.advanceTimersByTime(1);
    expect(tools.isVisible()).toBe(true);
    expect(tools.getVisibleImage()).toBe(img);
    const host = tools.getHost();
    expect(host.className).toContain("notranslate");
    expect(host.getAttribute("translate")).toBe("no");
    const button = host.shadowRoot.querySelector('[data-action="translate"]');
    expect(button.textContent).toBe("imageToolsTranslate");
    button.click();
    expect(handlers.onTranslate).toHaveBeenCalledWith(img);
    tools.disable();
  });

  it("ignores small images and blocked hosts", () => {
    const small = makeImg({ w: 200, h: 200 });
    const big = makeImg({ w: 400, h: 400 });
    let blocked = false;
    const { tools } = createTools({ isBlockedHost: () => blocked });
    tools.enable();

    pointer("pointerover", small);
    vi.advanceTimersByTime(500);
    expect(tools.isVisible()).toBe(false);

    blocked = true;
    pointer("pointerover", big);
    vi.advanceTimersByTime(500);
    expect(tools.isVisible()).toBe(false);
    tools.disable();
  });

  it("renders translated / loading / retranslate button states", () => {
    const img = makeImg();
    const { tools, state, handlers } = createTools();
    tools.enable();

    state.value = "translated";
    pointer("pointerover", img);
    vi.advanceTimersByTime(200);
    let host = tools.getHost();
    expect(host.shadowRoot.querySelector('[data-action="show-original"]').textContent).toBe(
      "imageToolsShowOriginal"
    );
    host.shadowRoot.querySelector('[data-action="show-original"]').click();
    expect(handlers.onRestore).toHaveBeenCalledWith(img);
    host.shadowRoot.querySelector('[data-action="retranslate"]').click();
    expect(handlers.onRetranslate).toHaveBeenCalledWith(img);

    state.value = "translating";
    tools.refresh(img);
    host = tools.getHost();
    const loadingButton = host.shadowRoot.querySelector('[data-action="loading"]');
    expect(loadingButton.textContent).toBe("imageStateTranslating");
    expect(loadingButton.disabled).toBe(true);
    tools.disable();
  });

  it("hides after pointerout (with grace delay) and removes the host on disable", () => {
    const img = makeImg();
    const { tools } = createTools();
    tools.enable();
    pointer("pointerover", img);
    vi.advanceTimersByTime(200);
    expect(tools.isVisible()).toBe(true);

    pointer("pointerout", img);
    vi.advanceTimersByTime(149);
    expect(tools.isVisible()).toBe(true);
    vi.advanceTimersByTime(1);
    expect(tools.isVisible()).toBe(false);

    pointer("pointerover", img);
    vi.advanceTimersByTime(200);
    expect(tools.isVisible()).toBe(true);
    tools.disable();
    expect(document.getElementById("dualtran-image-tools-host")).toBeNull();
    pointer("pointerover", img);
    vi.advanceTimersByTime(500);
    expect(tools.isVisible()).toBe(false);
  });

  it("cancels the pending show when the pointer leaves before the delay", () => {
    const img = makeImg();
    const { tools } = createTools();
    tools.enable();
    pointer("pointerover", img);
    vi.advanceTimersByTime(100);
    pointer("pointerout", img);
    vi.advanceTimersByTime(500);
    expect(tools.isVisible()).toBe(false);
    tools.disable();
  });
});
