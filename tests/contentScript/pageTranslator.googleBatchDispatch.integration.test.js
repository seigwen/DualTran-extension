import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { JSDOM } from "jsdom";
import { getBlockState } from "../../src/contentScript/singletonBtnGroup.js";

const { configValues, sendMessageMock, toastMock } = vi.hoisted(() => ({
  configValues: {
    aiImproveForLongerThan: 0,
    translatedColor: "#1d4ed8",
    aiTranslatedColor: "#7c3aed",
    whereToDisplayTranslatedText: "newLine",
    dontSortResults: "yes",
    aiProvider: "openai",
    apiKeyOpenAI: "test-key",
    providerConfigs: {},
    enableAiTranslationCache: "no",
    translateLongerThan: 0,
    targetLanguage: "fr",
    targetLanguageTextTranslation: "fr",
    customDictionary: new Map(),
    alwaysTranslateSites: [],
    neverTranslateSites: [],
    neverTranslateLangs: [],
    alwaysTranslateLangs: [],
    alwaysTranslateLangsAI: [],
  },
  sendMessageMock: vi.fn(),
  toastMock: vi.fn(),
}));

vi.mock("../../src/lib/config.js", () => ({
  default: {
    get: vi.fn((key) => configValues[key]),
    set: vi.fn((key, value) => { configValues[key] = value; }),
    onReady: vi.fn(() => Promise.resolve()),
    onChanged: vi.fn(),
  },
}));

vi.mock("../../src/lib/languages.js", () => ({
  default: {
    fixTLanguageCode: (c) => c,
    codeToLanguageNameInEnglish: (c) => c,
    getAlternativeService: (lang, service) => service,
    otherConfigs: {},
  },
}));
vi.mock("../../src/lib/platformInfo.js", () => ({ default: {} }));
vi.mock("../../src/contentScript/showOriginal.js", () => ({
  default: {
    get isEnabled() { return false; },
    enable: vi.fn(),
    disable: vi.fn(),
    add: vi.fn(),
    enabledObserverSubscribe: vi.fn(),
  },
}));
// mock-fidelity-allow: this suite observes Google request shaping, not the AI transport
vi.mock("../../src/contentScript/fetchSSE.js", () => ({
  translateWithAI: vi.fn(),
}));
// mock-fidelity-allow: AI stream parsing is out of scope; the Google batch dispatcher is under test
vi.mock("../../src/contentScript/aiStreamMessage.js", () => ({
  parseOpenAiStyleStreamMessage: vi.fn(() => ({ kind: "done" })),
  parseTaggedPageTranslationProgress: vi.fn(() => null),
  notifyAiStreamParseError: vi.fn(),
}));
vi.mock("toastify-js", () => ({ default: () => ({ showToast: toastMock }) }));
vi.mock("gpt-tokenizer", () => ({ encode: (t) => Array.from(t || "") }));
vi.mock("../../src/lib/ai/providerRegistry.js", () => ({
  createProviderRegistry: () => ({
    getProvider: (id) => ({ id, name: id }),
    listProviders: () => [],
  }),
  BUILT_IN_PROVIDERS: [],
}));

function installDom() {
  const dom = new JSDOM("<!DOCTYPE html><html><head><title>Batch test</title></head><body></body></html>", {
    url: "https://example.com/article",
    pretendToBeVisual: true,
  });
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.location = dom.window.location;
  globalThis.top = dom.window;
  globalThis.self = dom.window;
  globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    writable: true,
    value: dom.window.navigator,
  });
  globalThis.chrome = {
    runtime: {
      id: "test-id",
      getURL: (p) => p,
      sendMessage: sendMessageMock.mockImplementation((payload, callback) => {
        if (typeof callback === "function") {
          callback(payload?.action === "getTabHostName" ? "example.com" : undefined);
        }
      }),
      onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
    },
    tabs: { query: vi.fn(() => Promise.resolve([{ url: "https://example.com" }])) },
    storage: {
      local: { get: vi.fn(() => Promise.resolve({})), set: vi.fn(() => Promise.resolve()) },
      onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
    },
    i18n: { getMessage: vi.fn((k) => k) },
  };
}

let pageTranslator;

beforeAll(async () => {
  installDom();
  const mod = await import("../../src/contentScript/pageTranslator.js");
  pageTranslator = mod.pageTranslator;
  await vi.waitFor(() => {
    expect(pageTranslator._translateDynamically).toBeTypeOf("function");
  }, { timeout: 5000 });
});

afterAll(() => {
  try { pageTranslator?.restorePage?.(); } catch (_) {}
});

beforeEach(() => {
  toastMock.mockClear();
  sendMessageMock.mockClear();
  document.body.innerHTML = "";
  configValues.whereToDisplayTranslatedText = "newLine";
});

function buildParagraphs(count, fillerLength = 0) {
  const filler = fillerLength > 0 ? ` ${"x".repeat(fillerLength)}` : "";
  for (let i = 0; i < count; i++) {
    const p = document.createElement("p");
    p.style.display = "flex";
    p.textContent = `Paragraph ${i}: a unique sentence for the batch dispatcher.${filler}`;
    document.body.appendChild(p);
  }
}

function googleCalls() {
  return sendMessageMock.mock.calls
    .map(([payload]) => payload)
    .filter((payload) => payload?.action === "translateHTMLDetailed");
}

function translatedCount() {
  // Fixture paragraphs use display:flex, which takes the inline layout form
  // (NBSP gap before the box), so read the Google engine span directly.
  return [...document.querySelectorAll("translated")].filter((el) =>
    (el.querySelector(".dualtran-google")?.textContent || "").startsWith("T:")
  ).length;
}

function installImmediateGoogleResponder() {
  sendMessageMock.mockImplementation((payload, callback) => {
    if (payload?.action === "getTabHostName") {
      callback?.("example.com");
      return;
    }
    if (payload?.action === "translateHTMLDetailed") {
      const sourceArray2d = payload.sourceArray2d || [];
      const results = sourceArray2d.map((row) => row.map((text) => `T:${text}`));
      const outcomes = results.map((row, i) => ({
        status: "complete",
        errorMessage: "",
        errorCode: null,
        retryAfterMs: null,
        originalText: (sourceArray2d[i] || []).join("\n\n\n"),
        translatedText: row.join("\n\n\n"),
        detectedLanguage: "en",
      }));
      callback?.({ results, outcomes });
      return;
    }
    callback?.(undefined);
  });
}

function googleSourceLength(sourceArray2d) {
  return sourceArray2d.reduce(
    (total, row) => total + row.join("").length,
    0
  );
}

function respondToGoogleCall({ payload, callback }) {
  const sourceArray2d = payload.sourceArray2d || [];
  const results = sourceArray2d.map((row) => row.map((text) => `T:${text}`));
  const outcomes = results.map((row, i) => ({
    status: "complete",
    errorMessage: "",
    errorCode: null,
    retryAfterMs: null,
    originalText: (sourceArray2d[i] || []).join("\n\n\n"),
    translatedText: row.join("\n\n\n"),
    detectedLanguage: "en",
  }));
  callback?.({ results, outcomes });
}

describe("Google batch dispatch", () => {
  it("splits a 30-paragraph page into at most two Google calls and renders every piece", async () => {
    installImmediateGoogleResponder();
    buildParagraphs(30);

    pageTranslator.translatePage("fr");

    await vi.waitFor(() => {
      const pieces = pageTranslator._getPiecesToTranslateArray() || [];
      expect(pieces.length).toBe(30);
      expect(googleCalls().length).toBe(2);
      expect(translatedCount()).toBe(30);
    }, { timeout: 5000 });

    const calls = googleCalls();
    expect(calls[0].sourceArray2d.length).toBe(24);
    expect(calls[1].sourceArray2d.length).toBe(6);
    expect(translatedCount()).toBe(30);
  });

  it("splits a 300-piece page by the 4000-char / 24-piece budget and renders the first batch before the rest", async () => {
    const pending = [];
    sendMessageMock.mockImplementation((payload, callback) => {
      if (payload?.action === "getTabHostName") {
        callback?.("example.com");
        return;
      }
      if (payload?.action === "translateHTMLDetailed") {
        pending.push({ payload, callback });
        return;
      }
      callback?.(undefined);
    });
    buildParagraphs(300, 180);

    pageTranslator.translatePage("fr");

    await vi.waitFor(() => {
      expect(pending.length).toBe(2);
    }, { timeout: 5000 });

    const firstBatch = pending[0].payload.sourceArray2d;
    expect(firstBatch.length).toBeGreaterThan(0);
    expect(firstBatch.length).toBeLessThanOrEqual(24);
    expect(googleSourceLength(firstBatch)).toBeLessThanOrEqual(4000);

    respondToGoogleCall(pending.shift());
    await vi.waitFor(() => {
      expect(translatedCount()).toBe(firstBatch.length);
    }, { timeout: 3000 });

    // The first batch must be visible before the remaining batches are released.
    expect(translatedCount()).toBe(firstBatch.length);

    installImmediateGoogleResponder();
    while (pending.length > 0) {
      respondToGoogleCall(pending.shift());
    }

    await vi.waitFor(() => {
      expect(translatedCount()).toBe(300);
    }, { timeout: 20000 });

    const calls = googleCalls();
    expect(calls.length).toBeGreaterThan(1);
    expect(
      calls.reduce((total, call) => total + call.sourceArray2d.length, 0)
    ).toBe(300);
    for (const call of calls) {
      expect(call.sourceArray2d.length).toBeLessThanOrEqual(24);
      expect(googleSourceLength(call.sourceArray2d)).toBeLessThanOrEqual(4000);
    }
  });

  it("renders the first batch before the second batch resolves", async () => {
    const pending = [];
    sendMessageMock.mockImplementation((payload, callback) => {
      if (payload?.action === "getTabHostName") {
        callback?.("example.com");
        return;
      }
      if (payload?.action === "translateHTMLDetailed") {
        pending.push({ payload, callback });
        return;
      }
      callback?.(undefined);
    });
    buildParagraphs(30);

    pageTranslator.translatePage("fr");

    await vi.waitFor(() => {
      expect(pending.length).toBe(2);
    }, { timeout: 5000 });

    const renderPending = (entry) => {
      const sourceArray2d = entry.payload.sourceArray2d || [];
      const results = sourceArray2d.map((row) => row.map((text) => `T:${text}`));
      const outcomes = results.map((row, i) => ({
        status: "complete",
        errorMessage: "",
        errorCode: null,
        retryAfterMs: null,
        originalText: (sourceArray2d[i] || []).join("\n\n\n"),
        translatedText: row.join("\n\n\n"),
        detectedLanguage: "en",
      }));
      entry.callback({ results, outcomes });
    };

    renderPending(pending[0]);
    await vi.waitFor(() => expect(translatedCount()).toBe(24), { timeout: 3000 });
    expect(translatedCount()).toBe(24);

    renderPending(pending[1]);
    await vi.waitFor(() => expect(translatedCount()).toBe(30), { timeout: 3000 });
  });

  it("clears Google loading spinners when AI becomes the page engine", async () => {
    const pending = [];
    sendMessageMock.mockImplementation((payload, callback) => {
      if (payload?.action === "getTabHostName") {
        callback?.("example.com");
        return;
      }
      if (payload?.action === "translateHTMLDetailed") {
        pending.push({ payload, callback });
        return;
      }
      callback?.(undefined);
    });
    buildParagraphs(30);

    pageTranslator.translatePage("fr");
    await vi.waitFor(() => expect(pending.length).toBe(2), { timeout: 5000 });
    expect(
      document.querySelectorAll(
        '.dualtran-block-indicator[data-type="google"][data-state="loading"]'
      ).length
    ).toBeGreaterThan(0);

    pageTranslator.translatePageAi("fr");

    await vi.waitFor(() => {
      expect(
        document.querySelectorAll(
          '.dualtran-block-indicator[data-type="google"][data-state="loading"]'
        ).length
      ).toBe(0);
    }, { timeout: 3000 });
  });

  it("stops dispatching after a rate-limit outcome", async () => {
    buildParagraphs(60);
    let googleCallCount = 0;
    sendMessageMock.mockImplementation((payload, callback) => {
      if (payload?.action === "getTabHostName") {
        callback?.("example.com");
        return;
      }
      if (payload?.action === "translateHTMLDetailed") {
        googleCallCount++;
        const sourceArray2d = payload.sourceArray2d || [];
        if (googleCallCount === 1) {
          const outcomes = sourceArray2d.map((row, i) => ({
            status: "error",
            errorMessage: "HTTP 429 Too Many Requests",
            errorCode: "rate_limited",
            retryAfterMs: 60000,
            originalText: (sourceArray2d[i] || []).join("\n\n\n"),
            translatedText: null,
            detectedLanguage: null,
          }));
          callback?.({ results: sourceArray2d.map(() => [""]), outcomes });
          return;
        }
        const results = sourceArray2d.map((row) => row.map((text) => `T:${text}`));
        const outcomes = results.map((row, i) => ({
          status: "complete",
          errorMessage: "",
          errorCode: null,
          retryAfterMs: null,
          originalText: (sourceArray2d[i] || []).join("\n\n\n"),
          translatedText: row.join("\n\n\n"),
          detectedLanguage: "en",
        }));
        callback?.({ results, outcomes });
        return;
      }
      callback?.(undefined);
    });

    pageTranslator.translatePage("fr");

    await vi.waitFor(() => expect(googleCallCount).toBeGreaterThan(0), { timeout: 5000 });
    const callsAtAbort = googleCallCount;
    expect(callsAtAbort).toBeLessThanOrEqual(2);

    await new Promise((resolve) => setTimeout(resolve, 900));
    expect(googleCallCount).toBe(callsAtAbort);
    expect(toastMock).toHaveBeenCalled();
  });
});

describe("blank Google results never render as empty translations (#259) — applyGoogleBatchResults guard", () => {
  function installBlankGoogleResponder() {
    sendMessageMock.mockImplementation((payload, callback) => {
      if (payload?.action === "getTabHostName") {
        callback?.("example.com");
        return;
      }
      if (payload?.action === "translateHTMLDetailed") {
        const sourceArray2d = payload.sourceArray2d || [];
        const results = sourceArray2d.map(() => [""]);
        const outcomes = results.map((_, i) => ({
          status: "complete",
          errorMessage: "",
          errorCode: null,
          retryAfterMs: null,
          originalText: (sourceArray2d[i] || []).join("\n\n\n"),
          translatedText: "",
          detectedLanguage: "en",
        }));
        callback?.({ results, outcomes });
        return;
      }
      callback?.(undefined);
    });
  }

  it("newLine: a blank row is treated as a failure even when the outcome claims complete", async () => {
    installBlankGoogleResponder();
    const p = document.createElement("p");
    p.textContent = "Show less";
    document.body.appendChild(p);
    const states = [];
    pageTranslator.onPageRenderStateChange((state) => states.push(state));

    pageTranslator.translatePage("fr");

    await vi.waitFor(() => expect(states).toContain("error"), { timeout: 5000 });
    const translated = p.querySelector(":scope > translated");
    expect(translated).not.toBeNull();
    expect(translated.style.display).toBe("none");
    expect(translated.querySelector(".dualtran-google")?.textContent || "").toBe("");
    expect(getBlockState(translated).googleBtnState).toBe("error");
    expect(p.textContent).toContain("Show less");
    expect(toastMock).toHaveBeenCalled();
  });

  it("replaceOriginal: a blank row is a failure and never clears the source text", async () => {
    configValues.whereToDisplayTranslatedText = "replaceOriginal";
    installBlankGoogleResponder();
    const p = document.createElement("p");
    const textNode = document.createTextNode("Show less");
    p.appendChild(textNode);
    document.body.appendChild(p);
    const states = [];
    pageTranslator.onPageRenderStateChange((state) => states.push(state));

    pageTranslator.translatePage("fr");

    await vi.waitFor(() => expect(states).toContain("error"), { timeout: 5000 });
    expect(textNode.textContent).toBe("Show less");
    expect(p.textContent).toContain("Show less");
    expect(getBlockState(p).googleBtnState).toBe("error");
    expect(toastMock).toHaveBeenCalled();
  });
});
