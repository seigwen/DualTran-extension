import { beforeEach, describe, expect, it, vi } from "vitest";

const { configValues, saveHandoff } = vi.hoisted(() => ({
  configValues: { targetLanguage: "fr", darkMode: "no" },
  saveHandoff: vi.fn(async ({ name }) => `handoff-for-${name}`),
}));

vi.mock("../../src/lib/config.js", () => ({
  default: {
    get: (key) => configValues[key],
    onReady: vi.fn((callback) => {
      if (typeof callback === "function") callback();
      return Promise.resolve();
    }),
  },
}));

vi.mock("../../src/lib/languages.js", () => ({ default: {} }));
vi.mock("../../src/lib/i18n.js", () => ({}));
vi.mock("../../src/lib/documentHandoff.js", () => ({ saveHandoff }));

describe("popup-translate-document", () => {
  let xhrResponse;
  let xhrMode;
  let xhrProgressEvent;

  class FakeXMLHttpRequest {
    open = vi.fn();

    send = vi.fn(() => {
      if (xhrProgressEvent && this.onprogress) this.onprogress(xhrProgressEvent);
      if (xhrMode === "error") {
        this.onerror?.(new Error("network error"));
        return;
      }
      this.onload?.({ target: { response: xhrResponse } });
    });
  }

  function renderDom() {
    document.head.innerHTML = "";
    document.body.innerHTML = `
      <button id="docTranslateBtn"></button>
      <div id="pleasewait" style="display:none"></div>
      <div id="errorBox" style="display:none"><span id="errorMsg"></span></div>
      <button id="openDocumentBtn" style="display:none"></button>
    `;
  }

  async function flushMicrotasks(times = 8) {
    for (let index = 0; index < times; index += 1) await Promise.resolve();
  }

  async function loadModule() {
    await import("../../src/popup/popup-translate-document.js");
    await flushMicrotasks();
  }

  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    configValues.targetLanguage = "fr";
    configValues.darkMode = "no";
    xhrResponse = new Uint8Array([1, 2, 3]).buffer;
    xhrMode = "success";
    xhrProgressEvent = { lengthComputable: true, loaded: 5, total: 10 };
    renderDom();
    globalThis.matchMedia = vi.fn(() => ({ matches: false }));
    globalThis.XMLHttpRequest = FakeXMLHttpRequest;
    window.close = vi.fn();
    globalThis.chrome = {
      i18n: {
        getMessage: vi.fn((key) => (key === "msgPleaseWait" ? "Please wait" : key)),
      },
      tabs: {
        query: vi.fn((_opts, callback) => callback([{ id: 7, url: "https://example.com/docs/paper.pdf" }])),
        create: vi.fn(),
      },
      runtime: {
        getURL: vi.fn((path) => `chrome-extension://test/${path}`),
      },
    };
  });

  it("downloads the PDF, stores a handoff and opens the document workspace", async () => {
    await loadModule();
    document.getElementById("docTranslateBtn").click();
    await flushMicrotasks(20);

    expect(saveHandoff).toHaveBeenCalledOnce();
    const arg = saveHandoff.mock.calls[0][0];
    expect(arg.name).toBe("paper.pdf");
    expect(arg.type).toBe("application/pdf");
    expect(arg.blob).toBeInstanceOf(Blob);
    expect(chrome.tabs.create).toHaveBeenCalledWith({
      url: "chrome-extension://test/document/document.html?handoff=handoff-for-paper.pdf",
    });
    expect(window.close).toHaveBeenCalledOnce();
  });

  it("updates the progress text while downloading", async () => {
    await loadModule();
    document.getElementById("docTranslateBtn").click();
    await flushMicrotasks(20);
    expect(document.getElementById("pleasewait").textContent).toContain("50.0%");
  });

  it("shows the fallback error state when the XHR request fails", async () => {
    xhrMode = "error";
    await loadModule();
    document.getElementById("docTranslateBtn").click();
    await flushMicrotasks(20);

    expect(document.getElementById("errorBox").style.display).toBe("block");
    expect(document.getElementById("openDocumentBtn").style.display).toBe("block");
    expect(document.getElementById("docTranslateBtn").style.display).toBe("none");
    expect(saveHandoff).not.toHaveBeenCalled();
  });

  it("shows the fallback error state for non-http tabs without downloading", async () => {
    chrome.tabs.query.mockImplementation((_opts, callback) => callback([{ id: 7, url: "file:///tmp/document.pdf" }]));
    await loadModule();
    document.getElementById("docTranslateBtn").click();
    await flushMicrotasks(10);

    expect(document.getElementById("errorBox").style.display).toBe("block");
    expect(saveHandoff).not.toHaveBeenCalled();
  });

  it("opens the document translator from the fallback button", async () => {
    await loadModule();
    document.getElementById("openDocumentBtn").click();
    expect(chrome.tabs.create).toHaveBeenCalledWith({ url: "chrome-extension://test/document/document.html" });
    expect(window.close).toHaveBeenCalledOnce();
  });

  it("adds the light mode stylesheet when dark mode is disabled", async () => {
    configValues.darkMode = "no";
    await loadModule();
    expect(document.getElementById("lightModeElement")).not.toBeNull();
  });

  it("does not add the light mode stylesheet when dark mode is enabled", async () => {
    configValues.darkMode = "yes";
    await loadModule();
    expect(document.getElementById("lightModeElement")).toBeNull();
  });

  it("uses the system preference when dark mode is auto", async () => {
    configValues.darkMode = "auto";
    globalThis.matchMedia = vi.fn(() => ({ matches: false }));
    await loadModule();
    expect(document.getElementById("lightModeElement")).not.toBeNull();
  });
});
