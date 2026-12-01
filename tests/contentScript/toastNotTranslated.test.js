/**
 * Toast 不被页面翻译管道拾取 — 端到端回归（observer 层）
 *
 * 用户症状：Google/AI 按钮高亮（页面翻译工作中）时，扩展自己的 Toastify
 * toast 文字被当成页面内容翻译。
 *
 * 修复契约：
 *   1. 统一入口 showToast() 的 root 带 dualtran-toast + notranslate；
 *   2. 即使未来某个调用点漏掉 notranslate，isDualTranGeneratedNode 认
 *      dualtran-toast，仍能挡住 addedNodes / characterData 两个通道；
 *   3. 普通页面新增节点仍必须被拾取（负向对照，防止过度豁免）。
 */

import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mockState = vi.hoisted(() => {
  const configValues = {
    aiImproveForLongerThan: 0,
    translatedColor: "rgba(11, 112, 33, 1)",
    aiTranslatedColor: "#2041FF",
    whereToDisplayTranslatedText: "newLine",
    dontSortResults: "yes",
    autoImproveByAI: "no",
    aiProvider: "openai",
    apiKeyOpenAI: "test-key",
    translateLongerThan: 0,
    customDictionary: new Map(),
    alwaysTranslateSites: [],
    neverTranslateSites: [],
    neverTranslateLangs: [],
    translateDynamicallyCreatedContent: "yes",
  };
  return {
    configValues,
    registerBlockMock: vi.fn(),
    ensureSingletonInitMock: vi.fn(),
    getBlockStateMock: vi.fn(() => null),
    showOriginalIsEnabled: false,
    showOriginalAddMock: vi.fn(),
  };
});

vi.mock("../../src/lib/config.js", () => ({
  default: {
    get: vi.fn((key) => mockState.configValues[key]),
    set: vi.fn((key, value) => { mockState.configValues[key] = value; }),
    onReady: vi.fn(() => Promise.resolve()),
    onChanged: vi.fn(),
    ready: true,
  },
}));

vi.mock("../../src/lib/languages.js", () => ({ default: { fixTLanguageCode: (c) => c } }));
vi.mock("../../src/lib/platformInfo.js", () => ({ default: { isMobile: { any: false } } }));
vi.mock("../../src/contentScript/showOriginal.js", () => ({
  default: {
    get isEnabled() { return mockState.showOriginalIsEnabled; },
    add: mockState.showOriginalAddMock,
    enable: vi.fn(),
    disable: vi.fn(),
    enabledObserverSubscribe: vi.fn(),
  },
}));
// mock-fidelity-allow: 本文件只测 observer 对 toast 节点的过滤；SSE/arrival 语义由 hoverBtnStreamArrival 与矩阵测试锁定
vi.mock("../../src/contentScript/fetchSSE.js", () => ({ translateWithAI: vi.fn() }));
// mock-fidelity-allow: 流解析不是本文件主题；流语义由 hoverBtnStreamArrival + 矩阵测试覆盖
vi.mock("../../src/contentScript/aiStreamMessage.js", () => ({
  parseOpenAiStyleStreamMessage: vi.fn(() => ({ type: "done" })),
  parseTaggedPageTranslationProgress: vi.fn(() => ({ done: true })),
  notifyAiStreamParseError: vi.fn(),
}));
vi.mock("../../src/contentScript/aiUiState.js", async () => {
  const actual = await vi.importActual("../../src/contentScript/aiUiState.js");
  return {
    ...actual,
    applyAiErrorState: vi.fn(),
    applyAiSuccessState: vi.fn(),
    applyAiTranslatingState: actual.applyAiTranslatingState,
    ERROR_CROSS_COLOR: "red",
    formatAiTranslationError: vi.fn((e) => e?.message || "error"),
    renderAiErrorIndicator: vi.fn(),
  };
});
vi.mock("../../src/contentScript/i18n.js", async () => {
  const actual = await vi.importActual("../../src/contentScript/i18n.js");
  return {
    ...actual,
    getMessageWithFallback: vi.fn((key, fallback) => fallback),
  };
});
// NOTE: toastify-js is intentionally NOT mocked — showToast must build a real
// toast DOM so the observer sees exactly what production sees.
vi.mock("gpt-tokenizer", () => ({ encode: vi.fn(() => []) }));
vi.mock("../../src/util/globalWordsCount.js", () => ({ wordsCount: (t) => t.split(/\s+/).filter(Boolean).length }));
vi.mock("../../src/contentScript/singletonBtnGroup.js", () => ({
  registerBlock: mockState.registerBlockMock,
  createSingletonButtonGroup: vi.fn(),
  destroySingletonButtonGroup: vi.fn(),
  attachHoverDelegation: vi.fn(),
  hideButtonGroup: vi.fn(),
  setEntryPolicyProvider: vi.fn(),
  syncBlockBadges: vi.fn(),
  syncAllBlockBadgeActiveStates: vi.fn(),
  setCallbacks: vi.fn(),
  getProxiesForTranslation: vi.fn(() => []),
  getAllProxies: vi.fn(() => []),
  updateSingletonUI: vi.fn(),
  getBlockState: mockState.getBlockStateMock,
  ensureSingletonInit: mockState.ensureSingletonInitMock,
}));
vi.mock("../../src/lib/ai/providerRegistry.js", () => ({
  createProviderRegistry: () => ({ getProvider: () => null }),
  BUILT_IN_PROVIDERS: [],
}));
vi.mock("../../src/lib/ai/providerTypes.js", () => ({}));
vi.mock("../../src/lib/ai/providerModelPreview.js", () => ({}));

vi.stubGlobal("chrome", {
  runtime: {
    sendMessage: vi.fn((payload, callback) => {
      if (typeof callback === "function") {
        if (payload?.action === "getTabHostName") {
          callback("example.com");
        } else {
          callback(undefined);
        }
      }
    }),
    onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
    getURL: vi.fn((p) => p),
    id: "test-id",
  },
  tabs: { query: vi.fn(() => Promise.resolve([{ url: "https://example.com" }])) },
  storage: {
    local: { get: vi.fn(() => Promise.resolve({})), set: vi.fn(() => Promise.resolve()) },
    onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
  },
  i18n: { getMessage: vi.fn((k) => k) },
});

vi.stubGlobal("top", window);
vi.stubGlobal("self", window);
vi.stubGlobal("fetch", vi.fn(() => Promise.resolve({ text: () => Promise.resolve(""), ok: true })));

let pageTranslator;
let handleObserverMutations;
let updatePiecesToTranslateWithNewNodes;
let getPiecesToTranslateArray;
let getHostUpdatedTextNodes;
let getNewNodes;
let showToast;

beforeAll(async () => {
  const mod = await import("../../src/contentScript/pageTranslator.js");
  const toastMod = await import("../../src/contentScript/toast.js");
  pageTranslator = mod.pageTranslator;
  await vi.waitFor(() => {
    expect(pageTranslator._handleObserverMutations).toBeTypeOf("function");
    expect(pageTranslator._updatePiecesToTranslateWithNewNodes).toBeTypeOf("function");
    expect(pageTranslator._getPiecesToTranslateArray).toBeTypeOf("function");
    expect(pageTranslator._isDualTranGeneratedNode).toBeTypeOf("function");
    expect(toastMod.showToast).toBeTypeOf("function");
  }, { timeout: 5000 });
  handleObserverMutations = pageTranslator._handleObserverMutations;
  updatePiecesToTranslateWithNewNodes = pageTranslator._updatePiecesToTranslateWithNewNodes;
  getPiecesToTranslateArray = pageTranslator._getPiecesToTranslateArray;
  getHostUpdatedTextNodes = pageTranslator._getHostUpdatedTextNodes;
  getNewNodes = pageTranslator._getNewNodes;
  showToast = toastMod.showToast;
});

/** Synthetic childList record for an appended node. */
function childListRecord(node) {
  return {
    type: "childList",
    target: document.body,
    addedNodes: [node],
    removedNodes: [],
    oldValue: null,
  };
}

/** Synthetic characterData record. */
function charDataRecord(textNode, oldValue) {
  return {
    type: "characterData",
    target: textNode,
    addedNodes: [],
    removedNodes: [],
    oldValue,
  };
}

function isReferencedInPieces(textNode) {
  return getPiecesToTranslateArray().some(
    (ptt) => ptt.nodes && ptt.nodes.some((n) => n === textNode)
  );
}

beforeEach(() => {
  document.body.innerHTML = "";
  getPiecesToTranslateArray().length = 0;
  getNewNodes().length = 0;
  getHostUpdatedTextNodes().clear();
});

describe("toast 不得被页面翻译管道拾取", () => {
  it("统一入口生成的 toast 经 addedNodes → 不进入 piecesToTranslate", () => {
    const toast = showToast({ text: "Translation failed: HTTP 429" });
    const toastEl = toast.toastElement;
    // Toastify writes the label via innerText; jsdom does not implement it, so
    // add the text node the browser would have created.
    const textNode = document.createTextNode("Translation failed: HTTP 429");
    toastEl.appendChild(textNode);

    handleObserverMutations([childListRecord(toastEl)]);
    updatePiecesToTranslateWithNewNodes();

    expect(pageTranslator._isDualTranGeneratedNode(toastEl)).toBe(true);
    expect(isReferencedInPieces(textNode)).toBe(false);
  });

  it("扫描器兜底：仅带 dualtran-toast（模拟未来漏掉 notranslate）仍不进入管道", () => {
    const toastEl = document.createElement("div");
    toastEl.className = "toastify on dualtran-toast toastify-right toastify-top";
    toastEl.textContent = "Translation failed: HTTP 429";
    document.body.appendChild(toastEl);

    handleObserverMutations([childListRecord(toastEl)]);
    updatePiecesToTranslateWithNewNodes();

    expect(pageTranslator._isDualTranGeneratedNode(toastEl)).toBe(true);
    expect(isReferencedInPieces(toastEl.firstChild)).toBe(false);
  });

  it("toast 内文本被原地改写（characterData）→ 不进入 hostUpdatedTextNodes", () => {
    const toast = showToast({ text: "Translation failed" });
    // Same jsdom innerText gap as above: attach the text node explicitly.
    const textNode = document.createTextNode("Translation failed");
    toast.toastElement.appendChild(textNode);
    const oldValue = textNode.data;
    textNode.data = "Traduction échouée";

    handleObserverMutations([charDataRecord(textNode, oldValue)]);

    expect(getHostUpdatedTextNodes().has(textNode)).toBe(false);
  });

  it("负向对照：普通页面新增 div 的文本仍必须进入 piecesToTranslate", () => {
    const p = document.createElement("div");
    p.textContent = "Site content that still needs translation";
    document.body.appendChild(p);

    handleObserverMutations([childListRecord(p)]);
    updatePiecesToTranslateWithNewNodes();

    expect(isReferencedInPieces(p.firstChild)).toBe(true);
  });
});
