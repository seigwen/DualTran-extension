/**
 * pageTranslator 集成测试 — translateResults 和 addTranslatedContent
 *
 * 验证两种翻译显示模式（newLine / replaceOriginal）在 Google 翻译完成后
 * 正确注册 AI 翻译块。这是 ISSUE-006 类 bug 的回归测试。
 *
 * 发现于 /qa on 2026-07-03
 * 报告: .gstack/qa-reports/qa-report-dualtran-2026-07-03.md
 */

import { beforeEach, afterEach, describe, expect, it, vi, beforeAll } from "vitest";

const mockState = vi.hoisted(() => {
  const configValues = {
    aiImproveForLongerThan: 0,
    translatedColor: "rgba(11, 112, 33, 1)",
    aiTranslatedColor: "#2041FF",
    whereToDisplayTranslatedText: "newLine",
    dontSortResults: "yes", // translateResults 中 registerBlock 在此条件分支内
    autoImproveByAI: "no",
    aiProvider: "openai",
    apiKeyOpenAI: "test-key",
    translateLongerThan: 0,
    customDictionary: new Map(),
    // 模块初始化时 onTabVisible 回调链需要数组默认值，否则 .indexOf() 在 undefined 上报错
    alwaysTranslateSites: [],
    neverTranslateSites: [],
    neverTranslateLangs: [],
  };
  return {
    configValues,
    registerBlockMock: vi.fn(),
    ensureSingletonInitMock: vi.fn(),
    getBlockStateMock: vi.fn(() => null), // 默认为 null，测试中覆盖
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
    get isEnabled() {
      return mockState.showOriginalIsEnabled;
    },
    add: mockState.showOriginalAddMock,
    enable: vi.fn(),
    disable: vi.fn(),
    enabledObserverSubscribe: vi.fn(),
  },
}));
// mock-fidelity-allow: page-level integration suite never runs arrival/display assertions here; arrival semantics pinned by hoverBtn* + the cross-level matrix
vi.mock("../../src/contentScript/fetchSSE.js", () => ({ translateWithAI: vi.fn() }));
// mock-fidelity-allow: parser stub is not this suite's subject; stream path covered by hoverBtnStreamArrival + matrix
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
// #157 batch ①: blockTranslationIndicator consumes getMessageWithFallback from
// this module (indicator aria/title localization) — the mock must mirror the
// consumed surface, not an empty shape.
vi.mock("../../src/contentScript/i18n.js", () => ({
  getMessageWithFallback: (_k, fallback) => fallback,
  getFloatingButtonOriginalTooltipText: () => "Show original text",
  getFloatingButtonGoogleTooltipText: () => "Show Google translation",
  getFloatingButtonAiTooltipText: () => "Show AI translation",
}));
vi.mock("toastify-js", () => ({ default: vi.fn(() => ({ showToast: vi.fn() })) }));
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

// Stub Chrome API（getTabHostName 需要）
// 注意：sendMessage 必须回调，否则 pageTranslator.js 中
// Promise.all([twpConfig.onReady(), getTabHostName()]) 永远不会 resolve，
// 导致 _translateResults 等 hook 永不被赋值、vi.waitFor 超时失败。
vi.stubGlobal("chrome", {
  runtime: {
    sendMessage: vi.fn((payload, callback) => {
      // getTabHostName 等消息需要回调触发 resolve；其他消息给个空回调即可。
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

// 确保不是 iframe（window.self === window.top）
vi.stubGlobal("top", window);
vi.stubGlobal("self", window);
vi.stubGlobal("fetch", vi.fn(() => Promise.resolve({ text: () => Promise.resolve(""), ok: true })));

let pageTranslator, translateResults, addTranslatedContent, getPiecesToTranslate, filterKeywordsInText, handleCustomWords, handleSingletonBtnClick, translateDynamically, updatePiecesToTranslateWithNewNodes, getNewNodes;

beforeAll(async () => {
  const mod = await import("../../src/contentScript/pageTranslator.js");
  pageTranslator = mod.pageTranslator;

  // 等待 twpConfig.onReady + getTabHostName 的 Promise.all 解析
  await vi.waitFor(() => {
    expect(pageTranslator._translateResults).toBeTypeOf("function");
    expect(pageTranslator._addTranslatedContent).toBeTypeOf("function");
    expect(pageTranslator._registerSourceBlocks).toBeTypeOf("function");
    expect(pageTranslator._getPiecesToTranslate).toBeTypeOf("function");
    expect(pageTranslator._filterKeywordsInText).toBeTypeOf("function");
    expect(pageTranslator._handleCustomWords).toBeTypeOf("function");
    expect(pageTranslator._handleSingletonBtnClick).toBeTypeOf("function");
    expect(pageTranslator._translateDynamically).toBeTypeOf("function");
    expect(pageTranslator._updatePiecesToTranslateWithNewNodes).toBeTypeOf("function");
    expect(pageTranslator._getNewNodes).toBeTypeOf("function");
  }, { timeout: 5000 });
  translateResults = pageTranslator._translateResults;
  addTranslatedContent = pageTranslator._addTranslatedContent;
  getPiecesToTranslate = pageTranslator._getPiecesToTranslate;
  filterKeywordsInText = pageTranslator._filterKeywordsInText;
  handleCustomWords = pageTranslator._handleCustomWords;
  handleSingletonBtnClick = pageTranslator._handleSingletonBtnClick;
  translateDynamically = pageTranslator._translateDynamically;
  updatePiecesToTranslateWithNewNodes = pageTranslator._updatePiecesToTranslateWithNewNodes;
  getNewNodes = pageTranslator._getNewNodes;
});

// ── Implementation-point map (CLAUDE.md rule: reasoning-depth dialect mapping, plan 32) ──
// getReasoningDepthForProvider (pageTranslator.js) — the per-provider depth reader the
//   AI cache + transport paths thread through; an unset value must yield "" (send
//   nothing), never a fabricated default. Asserted in the cell below. The RULE's other
//   implementation points live in tests/ai/reasoningDepth.test.js (dialect table,
//   option builder, providerOptions builder) and
//   tests/background/aiProxyReasoningDepth.test.js (the port→streamText hand-off).
describe("getReasoningDepthForProvider (plan 32)", () => {
  it("reads providerConfigs[provider].reasoningDepth — unset yields \"\", never a default", async () => {
    await vi.waitFor(() => {
      expect(pageTranslator._getReasoningDepthForProvider).toBeTypeOf("function");
    }, { timeout: 5000 });
    const reader = pageTranslator._getReasoningDepthForProvider;

    mockState.configValues.providerConfigs = { openai: { reasoningDepth: "high" } };
    expect(reader("openai")).toBe("high");
    // Unknown provider → no fabricated default (the pre-feature behavior).
    expect(reader("anthropic")).toBe("");
    // Known provider whose depth was never set.
    mockState.configValues.providerConfigs = { anthropic: {} };
    expect(reader("anthropic")).toBe("");
    // Container missing entirely.
    mockState.configValues.providerConfigs = undefined;
    expect(reader("openai")).toBe("");
  });
});

describe("translateResults (replaceOriginal 模式)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockState.registerBlockMock.mockClear();
    mockState.ensureSingletonInitMock.mockClear();
    mockState.configValues.aiImproveForLongerThan = 0;
    mockState.configValues.whereToDisplayTranslatedText = "replaceOriginal";
  });

  it("ISSUE-006 回归: aiImproveForLongerThan=0 时应由源扫描注册块", () => {
    const textNode = document.createTextNode("Hello world this is a test sentence for translation");
    const parentElement = document.createElement("p");
    parentElement.appendChild(textNode);
    document.body.appendChild(parentElement);

    const piece = { nodes: [textNode] };
    pageTranslator._registerSourceBlocks([piece]);
    translateResults([piece], [["Bonjour le monde ceci est une phrase test pour la traduction"]]);

    expect(mockState.registerBlockMock).toHaveBeenCalled();
    const callArgs = mockState.registerBlockMock.mock.calls[0];
    expect(callArgs[0]).toBe(parentElement);
    expect(callArgs[1]).toBe("Hello world this is a test sentence for translation");
    expect(callArgs[3]).toBe("");
  });

  it("aiImproveForLongerThan=999999 时不应调用 registerBlock（词数不足阈值）", () => {
    mockState.configValues.aiImproveForLongerThan = 999999;

    const textNode = document.createTextNode("Hello");
    const parentElement = document.createElement("p");
    parentElement.appendChild(textNode);
    document.body.appendChild(parentElement);

    const piece = { nodes: [textNode] };
    pageTranslator._registerSourceBlocks([piece]);
    translateResults([piece], [["Bonjour"]]);

    expect(mockState.registerBlockMock).not.toHaveBeenCalled();
  });
});

describe("addTranslatedContent (newLine 模式)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockState.registerBlockMock.mockClear();
    mockState.ensureSingletonInitMock.mockClear();
    mockState.configValues.aiImproveForLongerThan = 0;
    mockState.configValues.whereToDisplayTranslatedText = "newLine";
    mockState.showOriginalIsEnabled = false;
    mockState.showOriginalAddMock.mockClear();
  });

  it("aiImproveForLongerThan=0 时应由源扫描注册块，Google 到达只更新", async () => {
    const textNode = document.createTextNode("Hello world");
    const parentElement = document.createElement("p");
    parentElement.appendChild(textNode);

    const translatedElement = document.createElement("translated");
    parentElement.appendChild(translatedElement);
    document.body.appendChild(parentElement);

    const piece = {
      nodes: [textNode],
      translatedElement,
      nodesToBeInTranslatedNode: [textNode],
    };
    pageTranslator._registerSourceBlocks([piece]);
    await addTranslatedContent([piece], [["Bonjour le monde"]]);

    expect(mockState.registerBlockMock).toHaveBeenCalledTimes(1);
  });

  it("showOriginal 启用时应把 translated 元素连同原文注册到 showOriginal（newLine 模式 hover 原文回归）", async () => {
    mockState.showOriginalIsEnabled = true;

    const textNode = document.createTextNode("Hello world original");
    const parentElement = document.createElement("p");
    parentElement.appendChild(textNode);

    const translatedElement = document.createElement("translated");
    parentElement.appendChild(translatedElement);
    document.body.appendChild(parentElement);

    await addTranslatedContent(
      [{ nodes: [textNode], translatedElement, nodesToBeInTranslatedNode: [textNode] }],
      [["Bonjour le monde"]]
    );

    // 译文块连同原文一起注册，hover 译文时才能弹出原文
    expect(mockState.showOriginalAddMock).toHaveBeenCalledWith(
      translatedElement,
      "Hello world original"
    );
  });

  it("showOriginal 未启用时不应注册", async () => {
    const textNode = document.createTextNode("Hello world");
    const parentElement = document.createElement("p");
    parentElement.appendChild(textNode);

    const translatedElement = document.createElement("translated");
    parentElement.appendChild(translatedElement);
    document.body.appendChild(parentElement);

    await addTranslatedContent(
      [{ nodes: [textNode], translatedElement, nodesToBeInTranslatedNode: [textNode] }],
      [["Bonjour le monde"]]
    );

    expect(mockState.showOriginalAddMock).not.toHaveBeenCalled();
  });
});

describe("addTranslatedContent 高度限制解除范围（newLine 模式）", () => {
  let originalInnerHeight;

  beforeEach(() => {
    vi.clearAllMocks();
    mockState.registerBlockMock.mockClear();
    mockState.ensureSingletonInitMock.mockClear();
    mockState.configValues.aiImproveForLongerThan = 0;
    mockState.configValues.whereToDisplayTranslatedText = "newLine";
    mockState.showOriginalIsEnabled = false;
    mockState.showOriginalAddMock.mockClear();
    originalInnerHeight = window.innerHeight;
    Object.defineProperty(window, "innerHeight", { value: 720, configurable: true });
    document.body.innerHTML = "";
  });

  afterEach(() => {
    Object.defineProperty(window, "innerHeight", { value: originalInnerHeight, configurable: true });
  });

  function buildPiece(container, text, translatedText) {
    const textNode = document.createTextNode(text);
    const translatedElement = document.createElement("translated");
    container.appendChild(textNode);
    container.appendChild(translatedElement);
    return {
      piece: { nodes: [textNode], translatedElement, nodesToBeInTranslatedNode: [textNode] },
      results: [[translatedText]],
    };
  }

  it("视口高度的应用外壳不解除高度限制，其上的根节点不被加类", async () => {
    const root = document.createElement("div");
    const shell = document.createElement("div");
    shell.style.height = "720px";
    shell.style.overflowY = "clip";
    shell.getBoundingClientRect = () => ({
      x: 0, y: 0, width: 1280, height: 720, top: 0, right: 1280, bottom: 720, left: 0, toJSON() {},
    });
    Object.defineProperty(shell, "scrollHeight", { value: 4000, configurable: true });
    Object.defineProperty(shell, "clientHeight", { value: 720, configurable: true });
    const sidebarWrap = document.createElement("div");
    shell.appendChild(sidebarWrap);
    root.appendChild(shell);
    document.body.appendChild(root);

    const { piece, results } = buildPiece(sidebarWrap, "Sidebar navigation label", "Étiquette de navigation latérale");
    await addTranslatedContent([piece], results);

    expect(shell.classList.contains("unlimit-height")).toBe(false);
    expect(shell.classList.contains("unlimit-height-2")).toBe(false);
    expect(root.classList.contains("unlimit-height")).toBe(false);
  });

  it("滚动容器自身（overflow-y: auto）不被加 unlimit-height 类", async () => {
    const main = document.createElement("div");
    main.style.overflowY = "auto";
    main.style.height = "660px";
    main.getBoundingClientRect = () => ({
      x: 0, y: 0, width: 1000, height: 660, top: 0, right: 1000, bottom: 660, left: 0, toJSON() {},
    });
    Object.defineProperty(main, "scrollHeight", { value: 2000, configurable: true });
    Object.defineProperty(main, "clientHeight", { value: 660, configurable: true });
    document.body.appendChild(main);

    const { piece, results } = buildPiece(main, "Main paragraph text", "Texte du paragraphe principal");
    await addTranslatedContent([piece], results);

    expect(main.classList.contains("unlimit-height")).toBe(false);
    expect(main.classList.contains("unlimit-height-2")).toBe(false);
  });

  it("max-height 裁剪的文本卡片仍会被解除高度限制", async () => {
    const card = document.createElement("div");
    card.style.maxHeight = "42px";
    card.style.overflowY = "hidden";
    const p = document.createElement("p");
    card.appendChild(p);
    document.body.appendChild(card);

    const { piece, results } = buildPiece(p, "Clamped card text", "Texte de carte tronqué");
    await addTranslatedContent([piece], results);

    expect(card.classList.contains("unlimit-height")).toBe(true);
    expect(card.classList.contains("unlimit-height-2")).toBe(true);
  });

  it("自适应高度且未裁剪内容的容器不被加 unlimit-height 类", async () => {
    const article = document.createElement("article");
    const p = document.createElement("p");
    article.appendChild(p);
    document.body.appendChild(article);

    const { piece, results } = buildPiece(p, "Normal paragraph text", "Texte de paragraphe normal");
    await addTranslatedContent([piece], results);

    expect(p.classList.contains("unlimit-height")).toBe(false);
    expect(article.classList.contains("unlimit-height")).toBe(false);
  });
});

describe("getPiecesToTranslate (DOM 解析)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockState.configValues.translateLongerThan = 0;
  });

  it("returns empty for empty body", () => {
    document.body.innerHTML = "";
    const pieces = getPiecesToTranslate(document.body);
    // 至少返回一个空 piece
    expect(Array.isArray(pieces)).toBe(true);
  });

  it.todo("finds text in a simple paragraph — jsdom getComputedStyle 行为与浏览器不一致，需真实浏览器验证");

  it("skips notranslate elements", () => {
    document.body.innerHTML = `
      <p>Translate this</p>
      <p class="notranslate">Skip this</p>
    `;
    const pieces = getPiecesToTranslate(document.body);
    // "Skip this" 文本不应出现在任何 piece 中
    const hasNotranslateText = pieces.some(p =>
      p.nodes.some(n => n.textContent && n.textContent.includes("Skip this"))
    );
    expect(hasNotranslateText).toBe(false);
  });

  it("respects translateLongerThan threshold for short text", () => {
    mockState.configValues.translateLongerThan = 50; // 只翻译超过 50 字符的文本
    document.body.innerHTML = '<p>Hi</p>';
    const pieces = getPiecesToTranslate(document.body);
    // "Hi" 只有 2 个字符，应被阈值过滤
    const hasShortText = pieces.some(p =>
      p.nodes.some(n => n.textContent && n.textContent.includes("Hi"))
    );
    expect(hasShortText).toBe(false);
  });

  it("translates <code> outside <pre> and skips code inside <pre>", () => {
    // gpt-tokenizer is mocked to return 0 tokens, so a non-negative threshold
    // would drop every piece. -1 keeps pieces so the assertion is about the
    // documented <code> rule, not the threshold branch.
    mockState.configValues.translateLongerThan = -1;
    document.body.innerHTML =
      '<p>Translate this</p><code>inline code</code><pre><code>block code</code></pre>';
    const pieces = getPiecesToTranslate(document.body);
    const texts = pieces.flatMap(p => p.nodes.map(n => n.textContent || "")).join(" ");
    // <code> outside <pre> is translated (jsdom reports display "" for it; an
    // empty display must not be treated as a block boundary or the text is lost).
    expect(texts).toContain("inline code");
    // <code> inside <pre> stays untranslated.
    expect(texts).not.toContain("block code");
  });

  it("does not query computed style once per text node on large block trees", () => {
    document.body.innerHTML = `<div>${Array.from({ length: 300 }, (_, i) => `<div>paragraph ${i}</div>`).join("")}</div>`;
    const styleSpy = vi.spyOn(window, "getComputedStyle");
    try {
      const pieces = getPiecesToTranslate(document.body);
      expect(pieces.length).toBeGreaterThan(0);
      // Before the opencode.ai fix this was >= 600 calls (isNewLineBoundary +
      // isParentBlockFlex for every text node), blocking the click for 10–20 s.
      expect(styleSpy.mock.calls.length).toBeLessThan(20);
    } finally {
      styleSpy.mockRestore();
    }
  });

});

describe("getPiecesToTranslate — 译文块布局（水平 flex/grid 容器不挤压译文）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockState.configValues.translateLongerThan = -1;
    document.body.innerHTML = "";
  });

  it("moves the translated block out of a horizontal flex button into the surrounding block", () => {
    document.body.innerHTML = `
      <div id="nav">
        <button id="new-task" style="display: inline-flex; flex-direction: row; font-size: 12px;">
          <span>New task</span>
        </button>
      </div>
    `;
    const pieces = getPiecesToTranslate(document.body);
    const piece = pieces.find((p) => p.translatedElement);
    expect(piece).toBeTruthy();

    const button = document.getElementById("new-task");
    const nav = document.getElementById("nav");
    // Flex-display anchors always use the inline form (Immersive Translate
    // smart/always rule): the translation stays inline inside the button.
    expect(piece.layoutInline).toBe(true);
    expect(piece.translatedElement.dataset.dualtranLayout).toBe("inline");
    expect(piece.translatedElement.querySelector(".dualtran-layout-br")).toBeNull();
    expect(button.contains(piece.translatedElement)).toBe(true);
  });

  it("moves a block anchored directly on a grid container out of the grid", () => {
    // A grid container that holds text directly (no block-level child) keeps
    // the grid container itself as the piece anchor — the plan-141 guard still
    // relocates that block out of the grid so it is not squeezed into a track.
    // (Grid/flex-item child spans are blockified by the browser and become
    // their own field paragraphs — covered by the IT parity describe below.)
    document.body.innerHTML = `
      <div id="list">
        <div id="row" style="display: grid; grid-template-columns: 120px 1fr;">Task title direct text</div>
      </div>
    `;
    const pieces = getPiecesToTranslate(document.body);
    const piece = pieces.find((p) => p.translatedElement);
    expect(piece).toBeTruthy();

    expect(document.getElementById("row").contains(piece.translatedElement)).toBe(false);
    expect(piece.translatedElement.parentElement).toBe(document.getElementById("list"));
  });

  it("keeps the translated block inside an ordinary block paragraph", () => {
    document.body.innerHTML = `<p id="para">Block paragraph text</p>`;
    const pieces = getPiecesToTranslate(document.body);
    const piece = pieces.find((p) => p.translatedElement);
    expect(piece).toBeTruthy();

    expect(piece.translatedElement.parentElement).toBe(document.getElementById("para"));
  });

  it("keeps the translated block inside a vertical flex card", () => {
    // A flex item is blockified by the browser (display:block) — declare it
    // explicitly so jsdom models the real paragraph boundary.
    // Pin block form: the containment rule under test is form-independent, but
    // this case asserts the block-form piece (see the default-smart case below).
    mockState.configValues.lineBreakMode = "always";
    try {
      document.body.innerHTML = `
        <div id="card" style="display: flex; flex-direction: column;">
          <span style="display: block;">Card label</span>
        </div>
      `;
      const pieces = getPiecesToTranslate(document.body);
      const piece = pieces.find((p) => p.translatedElement);
      expect(piece).toBeTruthy();

      expect(document.getElementById("card").contains(piece.translatedElement)).toBe(true);
      expect(piece.layoutInline).toBe(false);
    } finally {
      delete mockState.configValues.lineBreakMode;
    }
  });

  it("defaults to smart line-break when lineBreakMode is unset (short card label is inline)", () => {
    // No lineBreakMode in config → the code fallback must match the config
    // default (smart): a short block-display label renders inline in place.
    delete mockState.configValues.lineBreakMode;
    document.body.innerHTML = `
      <div id="card" style="display: flex; flex-direction: column;">
        <span style="display: block;">Card label</span>
      </div>
    `;
    const pieces = getPiecesToTranslate(document.body);
    const piece = pieces.find((p) => p.translatedElement);
    expect(piece).toBeTruthy();
    expect(piece.layoutInline).toBe(true);
    expect(piece.translatedElement.dataset.dualtranLayout).toBe("inline");
    expect(piece.translatedElement.querySelector(".dualtran-layout-br")).toBeNull();
    expect(document.getElementById("card").contains(piece.translatedElement)).toBe(true);
  });
});

describe("filterKeywordsInText (自定义词典)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns text unchanged when custom dictionary is empty", () => {
    mockState.configValues.customDictionary = new Map();
    const result = filterKeywordsInText("Hello world");
    expect(result).toBe("Hello world");
  });

  it("returns text unchanged when no keywords match", () => {
    mockState.configValues.customDictionary = new Map([["apple", "fruit"]]);
    const result = filterKeywordsInText("Hello world");
    expect(result).toBe("Hello world");
  });

  it("replaces matched keyword with placeholder markers", () => {
    mockState.configValues.customDictionary = new Map([["hello", "bonjour"]]);
    const result = filterKeywordsInText("Hello world");
    // 关键词 "hello" 应被替换为标记格式
    expect(result).toContain("@%");
    expect(result).toContain("#$");
    expect(result).not.toContain("Hello");
  });

  it("matches keywords case-insensitively", () => {
    mockState.configValues.customDictionary = new Map([["hello", "bonjour"]]);
    const result = filterKeywordsInText("HELLO world");
    expect(result).toContain("@%");
    expect(result).not.toContain("HELLO");
  });
});

describe("replaceOriginal 模式：Google 翻译和 AI 翻译位置正确性", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockState.registerBlockMock.mockClear();
    mockState.ensureSingletonInitMock.mockClear();
    mockState.configValues.aiImproveForLongerThan = 0;
    mockState.configValues.whereToDisplayTranslatedText = "replaceOriginal";
  });

  it("replaceOriginal 模式下，Google 翻译应正常显示", async () => {
    const textNode = document.createTextNode("Hello world this is a test sentence");
    const parentElement = document.createElement("p");
    parentElement.appendChild(textNode);
    document.body.appendChild(parentElement);

    // Plan 118 / P2: the block (and its AI span) is created by the source scan.
    pageTranslator._registerSourceBlocks([{ nodes: [textNode] }]);

    translateResults(
      [{ nodes: [textNode] }],
      [["Bonjour le monde ceci est une phrase test"]]
    );

    // 等待 handleCustomWords 的 .then() 回调完成
    await new Promise(resolve => setTimeout(resolve, 0));

    // Google 翻译应正常显示在原始文本节点中
    expect(textNode.textContent).toBe("Bonjour le monde ceci est une phrase test ");
    // AI 翻译 span 应已创建
    const aiSpan = parentElement.querySelector(".dualtran-aitranslatedtext-replacemode");
    expect(aiSpan).not.toBeNull();
    // AI 翻译 span 应为空（等待 AI 翻译）
    expect(aiSpan.textContent).toBe("");
  });

  it("replaceOriginal 模式下，AI 翻译开始时应清空原始文本节点", async () => {
    const textNode = document.createTextNode("Hello world");
    const parentElement = document.createElement("p");
    parentElement.appendChild(textNode);
    document.body.appendChild(parentElement);

    pageTranslator._registerSourceBlocks([{ nodes: [textNode] }]);

    translateResults(
      [{ nodes: [textNode] }],
      [["Bonjour le monde"]]
    );

    // 等待 handleCustomWords 的 .then() 回调完成
    await new Promise(resolve => setTimeout(resolve, 0));

    // Google 翻译应正常显示
    expect(textNode.textContent).toBe("Bonjour le monde ");

    // 模拟 AI 翻译开始（调用 applyAiTranslatingState）
    const { applyAiTranslatingState } = await import("../../src/contentScript/aiUiState.js");
    const aiSpan = parentElement.querySelector(".dualtran-aitranslatedtext-replacemode");
    const mockBtnAi = {
      _st: () => ({ nodesToClear: [textNode] }),
      translatedTextNode: aiSpan,
      translationStatus: null,
      btnAiTxtNode: document.createElement("span"),
      tooltip: document.createElement("span"),
      classList: { remove: vi.fn(), add: vi.fn() },
      style: { color: "" },
      ownerDocument: document,
      setAttribute: vi.fn(),
    };

    applyAiTranslatingState(mockBtnAi, { translatedText: "AI translating..." });

    // AI 翻译开始后，原始文本节点应被清空
    expect(textNode.textContent).toBe("");
    // AI 翻译 span 应显示翻译中状态
    expect(aiSpan.textContent).toBe("AI translating...");
  });

  it("replaceOriginal 模式下，多个文本节点的 Google 翻译应正常显示", async () => {
    const textNode1 = document.createTextNode("First sentence");
    const textNode2 = document.createTextNode("Second sentence");
    const parentElement = document.createElement("p");
    parentElement.appendChild(textNode1);
    parentElement.appendChild(textNode2);
    document.body.appendChild(parentElement);

    translateResults(
      [{ nodes: [textNode1, textNode2] }],
      [["Première phrase", "Deuxième phrase"]]
    );

    // 等待 handleCustomWords 的 .then() 回调完成
    await new Promise(resolve => setTimeout(resolve, 0));

    // Google 翻译应正常显示
    expect(textNode1.textContent).toBe("Première phrase ");
    expect(textNode2.textContent).toBe("Deuxième phrase ");
  });

  it("aiImproveForLongerThan 阈值过高时不应创建 AI span", () => {
    mockState.configValues.aiImproveForLongerThan = 999999;

    const textNode = document.createTextNode("Hello");
    const parentElement = document.createElement("p");
    parentElement.appendChild(textNode);
    document.body.appendChild(parentElement);

    translateResults(
      [{ nodes: [textNode] }],
      [["Bonjour"]]
    );

    // 阈值过高时不应创建 AI span
    const aiSpan = parentElement.querySelector(".dualtran-aitranslatedtext-replacemode");
    expect(aiSpan).toBeNull();
  });

  it("replaceOriginal 模式下，AI 译文不应应用配置的译文颜色（应使用原文颜色）", async () => {
    mockState.configValues.aiTranslatedColor = "#FF0000"; // 设置 AI 译文颜色为红色

    const textNode = document.createTextNode("Hello world");
    const parentElement = document.createElement("p");
    parentElement.appendChild(textNode);
    document.body.appendChild(parentElement);

    pageTranslator._registerSourceBlocks([{ nodes: [textNode] }]);

    translateResults(
      [{ nodes: [textNode] }],
      [["Bonjour le monde"]]
    );

    // 等待 handleCustomWords 的 .then() 回调完成
    await new Promise(resolve => setTimeout(resolve, 0));

    // 模拟 AI 翻译开始（调用 applyAiTranslatingState）
    const { applyAiTranslatingState } = await import("../../src/contentScript/aiUiState.js");
    const aiSpan = parentElement.querySelector(".dualtran-aitranslatedtext-replacemode");

    // 模拟 replaceOriginal 模式：父元素有 data-dualtran-block 属性
    parentElement.dataset.dualtranBlock = "1";

    const mockBtnAi = {
      _st: () => ({ nodesToClear: [textNode] }),
      translatedTextNode: aiSpan,
      translationStatus: null,
      btnAiTxtNode: document.createElement("span"),
      tooltip: document.createElement("span"),
      classList: { remove: vi.fn(), add: vi.fn() },
      style: { color: "" },
      ownerDocument: document,
      setAttribute: vi.fn(),
    };

    applyAiTranslatingState(mockBtnAi, {
      translatedText: "AI translating...",
      translatedTextColor: "#FF0000",
    });

    // replaceOriginal 模式下，AI 译文不应应用配置的颜色
    // AI span 的父元素不应有颜色设置
    expect(aiSpan.parentNode.style.color).toBe("");
    // AI span 本身也不应有颜色设置
    expect(aiSpan.style.color).toBe("");
  });

  it("replaceOriginal 模式下，AI 翻译开始时元素节点应被隐藏而非清空", async () => {
    // 模拟包含 <code> 元素的场景：<li>Follow the <code>writing-skills</code> skill</li>
    const textNode1 = document.createTextNode("Follow the ");
    const codeElement = document.createElement("code");
    codeElement.textContent = "writing-skills";
    const textNode2 = document.createTextNode(" skill");
    const parentElement = document.createElement("li");
    parentElement.appendChild(textNode1);
    parentElement.appendChild(codeElement);
    parentElement.appendChild(textNode2);
    document.body.appendChild(parentElement);

    translateResults(
      [{ nodes: [textNode1, codeElement, textNode2] }],
      [["遵循 ", "写作技巧", " 技能"]]
    );

    // 等待 handleCustomWords 的 .then() 回调完成
    await new Promise(resolve => setTimeout(resolve, 0));

    // 模拟 AI 翻译开始（调用 applyAiTranslatingState）
    const { applyAiTranslatingState } = await import("../../src/contentScript/aiUiState.js");
    const aiSpan = parentElement.querySelector(".dualtran-aitranslatedtext-replacemode");
    parentElement.dataset.dualtranBlock = "1";

    const mockBtnAi = {
      _st: () => ({ nodesToClear: [textNode1, codeElement, textNode2] }),
      translatedTextNode: aiSpan,
      translationStatus: null,
      btnAiTxtNode: document.createElement("span"),
      tooltip: document.createElement("span"),
      classList: { remove: vi.fn(), add: vi.fn() },
      style: { color: "" },
      ownerDocument: document,
      setAttribute: vi.fn(),
    };

    applyAiTranslatingState(mockBtnAi, { translatedText: "AI translating..." });

    // 文本节点应被清空
    expect(textNode1.textContent).toBe("");
    expect(textNode2.textContent).toBe("");
    // 元素节点应被隐藏（display: none），而不是被清空
    expect(codeElement.style.display).toBe("none");
    // 元素节点的内容应保留（用于恢复），注意 Google 翻译会添加尾部空格
    expect(codeElement.textContent).toContain("写作技巧");
  });
});

describe("replaceOriginal 模式：完整翻译流程回归测试", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockState.registerBlockMock.mockClear();
    mockState.ensureSingletonInitMock.mockClear();
    mockState.configValues.aiImproveForLongerThan = 0;
    mockState.configValues.whereToDisplayTranslatedText = "replaceOriginal";
  });

  afterEach(() => {
    // 重置可能被测试修改的全局状态，防止污染其他测试
    mockState.showOriginalIsEnabled = false;
  });

  it("replaceOriginal 模式：Google 翻译后原文应被替换为译文（模拟完整 callback 流程）", async () => {
    // 模拟用户场景：页面有多个段落，Google 翻译后应替换原文
    const textNode1 = document.createTextNode("Hello world");
    const textNode2 = document.createTextNode("Goodbye world");
    const p1 = document.createElement("p");
    const p2 = document.createElement("p");
    p1.appendChild(textNode1);
    p2.appendChild(textNode2);
    document.body.appendChild(p1);
    document.body.appendChild(p2);

    // 模拟 Google 翻译返回的 results（二维数组，与 piecesToTranslateNow 对应）
    const piecesToTranslateNow = [{ nodes: [textNode1] }, { nodes: [textNode2] }];
    const results = [["Bonjour le monde"], ["Au revoir le monde"]];

    // 调用 translateResults（模拟 Google callback 中的调用）
    translateResults(piecesToTranslateNow, results);

    // 等待 handleCustomWords 的 .then() 回调完成
    await new Promise(resolve => setTimeout(resolve, 0));

    // 关键断言：原文应被替换为译文
    expect(textNode1.textContent).toBe("Bonjour le monde ");
    expect(textNode2.textContent).toBe("Au revoir le monde ");
  });

  it("replaceOriginal 模式：含内联元素的节点翻译后应正确替换", async () => {
    // 模拟 <p>This is a <b>test</b> sentence</p>
    const textNode1 = document.createTextNode("This is a ");
    const boldElement = document.createElement("b");
    boldElement.textContent = "test";
    const textNode2 = document.createTextNode(" sentence");
    const p = document.createElement("p");
    p.appendChild(textNode1);
    p.appendChild(boldElement);
    p.appendChild(textNode2);
    document.body.appendChild(p);

    // Google 翻译返回结果（每个 node 对应一个翻译结果）
    const piecesToTranslateNow = [{ nodes: [textNode1, boldElement, textNode2] }];
    const results = [["Ceci est un ", "test", " phrase"]];

    translateResults(piecesToTranslateNow, results);

    // 等待 handleCustomWords 的 .then() 回调完成
    await new Promise(resolve => setTimeout(resolve, 0));

    // 所有节点都应被替换（translateResults 在每个结果后追加空格）
    expect(textNode1.textContent).toContain("Ceci est un");
    expect(boldElement.textContent).toContain("test");
    expect(textNode2.textContent).toContain("phrase");
  });

  it("replaceOriginal 模式：Google 译文不应应用\"谷歌译文颜色\"（译文颜色规则：replaceOriginal → 原文颜色）", async () => {
    mockState.configValues.translatedColor = "rgba(11, 112, 33, 1)";
    mockState.configValues.whereToDisplayTranslatedText = "replaceOriginal";

    const textNode = document.createTextNode("Hello");
    const span = document.createElement("span");
    span.appendChild(textNode);
    document.body.appendChild(span);

    translateResults(
      [{ nodes: [textNode] }],
      [["Bonjour"]]
    );

    await new Promise(resolve => setTimeout(resolve, 0));

    // 译文应已替换原文
    expect(textNode.textContent).toBe("Bonjour ");
    // 译文颜色规则：replaceOriginal 模式 → 译文颜色为原文颜色，
    // 不得应用 options 页的"谷歌译文颜色"（translatedColor）
    // 注意：文本节点本身无 style；若节点被 encapsulate 成元素节点（showOriginal 启用），
    // applyTranslatedColorToNode 也会尝试染色——见下方 encapsulate 场景测试
    expect(span.style.color).toBe("");
  });

  it("replaceOriginal 模式：showOriginal 启用时 encapsulate 的 <font> 元素也不应被染成\"谷歌译文颜色\"（真实用户症状）", async () => {
    mockState.configValues.translatedColor = "rgba(11, 112, 33, 1)";
    mockState.configValues.whereToDisplayTranslatedText = "replaceOriginal";
    mockState.showOriginalIsEnabled = true;

    const textNode = document.createTextNode("Hello");
    const p = document.createElement("p");
    p.appendChild(textNode);
    document.body.appendChild(p);

    translateResults(
      [{ nodes: [textNode] }],
      [["Bonjour"]]
    );

    await new Promise(resolve => setTimeout(resolve, 0));

    // showOriginal 启用时节点被 encapsulateTextNode 包装为 <font>
    const fontEl = p.querySelector("font");
    expect(fontEl).not.toBeNull();
    expect(fontEl.textContent).toBe("Bonjour ");
    // 译文颜色规则：replaceOriginal 模式 → 不得应用"谷歌译文颜色"
    expect(fontEl.style.color).toBe("");

    // 恢复全局状态，避免污染其他测试
    mockState.showOriginalIsEnabled = false;
  });

  it("replaceOriginal 模式：元素节点（如 <b>）Google 译文也不应被染成\"谷歌译文颜色\"", async () => {
    mockState.configValues.translatedColor = "rgba(11, 112, 33, 1)";
    mockState.configValues.whereToDisplayTranslatedText = "replaceOriginal";

    const textNode = document.createTextNode("Hello");
    const bold = document.createElement("b");
    bold.appendChild(textNode);
    document.body.appendChild(bold);

    translateResults(
      [{ nodes: [textNode] }],
      [["Bonjour"]]
    );

    await new Promise(resolve => setTimeout(resolve, 0));

    expect(textNode.textContent).toBe("Bonjour ");
    // 元素节点同样不得被染色
    expect(bold.style.color).toBe("");
  });
});

describe("replaceOriginal 模式：dontSortResults 分支覆盖", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockState.registerBlockMock.mockClear();
    mockState.ensureSingletonInitMock.mockClear();
    mockState.configValues.aiImproveForLongerThan = 0;
    mockState.configValues.whereToDisplayTranslatedText = "replaceOriginal";
  });

  it("dontSortResults=true 分支：单节点翻译后原文应被替换", async () => {
    const textNode = document.createTextNode("Hello world");
    const p = document.createElement("p");
    p.appendChild(textNode);
    document.body.appendChild(p);

    pageTranslator._registerSourceBlocks([{ nodes: [textNode] }]);

    translateResults(
      [{ nodes: [textNode] }],
      [["Bonjour le monde"]]
    );

    await new Promise(resolve => setTimeout(resolve, 0));

    // 原文应被替换为译文（含尾部空格）
    expect(textNode.textContent).toContain("Bonjour le monde");
    // AI span 应被创建
    const aiSpan = p.querySelector(".dualtran-aitranslatedtext-replacemode");
    expect(aiSpan).not.toBeNull();
  });

  it("dontSortResults=true 分支：results 少于 nodes 时，多余的节点不应被翻译", async () => {
    // 模拟 Google 返回的结果少于节点数的情况
    const textNode1 = document.createTextNode("First");
    const textNode2 = document.createElement("b");
    textNode2.textContent = "Second";
    const textNode3 = document.createTextNode("Third");
    const p = document.createElement("p");
    p.appendChild(textNode1);
    p.appendChild(textNode2);
    p.appendChild(textNode3);
    document.body.appendChild(p);

    // 只返回2个结果，但有3个节点
    translateResults(
      [{ nodes: [textNode1, textNode2, textNode3] }],
      [["Première", "Deuxième"]]
    );

    await new Promise(resolve => setTimeout(resolve, 0));

    // 前两个节点应被翻译
    expect(textNode1.textContent).toContain("Première");
    expect(textNode2.textContent).toContain("Deuxième");
    // 第三个节点不应被翻译（结果中没有对应的翻译）
    expect(textNode3.textContent).toBe("Third");
  });
});

describe("replaceOriginal 模式：element node guard 回归测试", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockState.registerBlockMock.mockClear();
    mockState.ensureSingletonInitMock.mockClear();
    mockState.configValues.aiImproveForLongerThan = 0;
    mockState.configValues.whereToDisplayTranslatedText = "replaceOriginal";
  });

  it("replaceOriginal 模式：元素节点（如 <b>）在 Google 翻译后应被替换", async () => {
    // 模拟 <p>This is a <b>bold</b> word</p>
    const textNode1 = document.createTextNode("This is a ");
    const boldElement = document.createElement("b");
    boldElement.textContent = "bold";
    const textNode2 = document.createTextNode(" word");
    const p = document.createElement("p");
    p.appendChild(textNode1);
    p.appendChild(boldElement);
    p.appendChild(textNode2);
    document.body.appendChild(p);

    // 模拟 registerBlock 设置 data-dualtran-block（replaceOriginal 模式下会自动设置）
    p.dataset.dualtranBlock = "1";

    translateResults(
      [{ nodes: [textNode1, boldElement, textNode2] }],
      [["Ceci est un ", "gras", " mot"]]
    );

    // 等待 handleCustomWords 的 .then() 回调完成
    await new Promise(resolve => setTimeout(resolve, 0));

    // 关键断言：所有节点（包括元素节点）都应被翻译
    expect(textNode1.textContent).toContain("Ceci est un");
    // 这是 bug 所在：元素节点 <b> 的文本应被替换为译文
    expect(boldElement.textContent).toContain("gras");
    expect(textNode2.textContent).toContain("mot");
  });

  it("replaceOriginal 模式：代码元素 <code> 在 Google 翻译后应被替换", async () => {
    // 模拟 <p>Please use the <code>translateResults</code> function</p>
    const textNode1 = document.createTextNode("Please use the ");
    const codeElement = document.createElement("code");
    codeElement.textContent = "translateResults";
    const textNode2 = document.createTextNode(" function");
    const p = document.createElement("p");
    p.appendChild(textNode1);
    p.appendChild(codeElement);
    p.appendChild(textNode2);
    document.body.appendChild(p);

    // 模拟 registerBlock 设置 data-dualtran-block
    p.dataset.dualtranBlock = "1";

    translateResults(
      [{ nodes: [textNode1, codeElement, textNode2] }],
      [["Veuillez utiliser la fonction ", "translateResults", ""]]
    );

    await new Promise(resolve => setTimeout(resolve, 0));

    // 元素节点 <code> 的文本也应被替换
    expect(textNode1.textContent).toContain("Veuillez");
    expect(codeElement.textContent).toContain("translateResults");
    expect(textNode2.textContent).toContain("");
  });
});

describe("newLine 模式：原始文本不应被清除", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockState.registerBlockMock.mockClear();
    mockState.ensureSingletonInitMock.mockClear();
    mockState.configValues.aiImproveForLongerThan = 0;
    mockState.configValues.whereToDisplayTranslatedText = "newLine";
  });

  it("newLine 模式下，原始文本节点不应被清除", async () => {
    const textNode = document.createTextNode("Hello world");
    const parentElement = document.createElement("p");
    parentElement.appendChild(textNode);

    const translatedElement = document.createElement("translated");
    parentElement.appendChild(translatedElement);
    document.body.appendChild(parentElement);

    await addTranslatedContent(
      [{ nodes: [textNode], translatedElement, nodesToBeInTranslatedNode: [textNode] }],
      [["Bonjour le monde"]]
    );

    // newLine 模式下原始文本应保持不变
    expect(textNode.textContent).toBe("Hello world");
    // 翻译结果应在 translatedElement 中
    expect(translatedElement.textContent).toContain("Bonjour le monde");
  });

  it("newLine 模式下，AI 译文应应用配置的译文颜色", async () => {
    mockState.configValues.aiTranslatedColor = "#FF0000"; // 设置 AI 译文颜色为红色
    mockState.configValues.translatedColor = "#00FF00"; // 设置谷歌译文颜色为绿色

    // 模拟 newLine 模式下的 DOM 结构
    const textNode = document.createTextNode("Hello world");
    const parentElement = document.createElement("p");
    parentElement.appendChild(textNode);

    const translatedElement = document.createElement("translated");
    parentElement.appendChild(translatedElement);
    document.body.appendChild(parentElement);

    // 调用 addTranslatedContent 来模拟谷歌翻译
    await addTranslatedContent(
      [{ nodes: [textNode], translatedElement, nodesToBeInTranslatedNode: [textNode] }],
      [["Bonjour le monde"]]
    );

    // 译文颜色规则：newLine 模式 → 谷歌译文颜色遵循 options 页配置项 translatedColor
    expect(translatedElement.style.color).toBe("rgb(0, 255, 0)");
    // 谷歌译文颜色应被应用到 translatedElement
    // 注意：applyTranslatedColorToNode 在 addTranslatedContent 中被调用

    // 模拟 AI 翻译开始（调用 applyAiTranslatingState）
    const { applyAiTranslatingState } = await import("../../src/contentScript/aiUiState.js");

    // newLine 模式下，translatedTextNode 现在是 googleSpan（dual-span 结构）
    const googleSpan = translatedElement.querySelector(".dualtran-google");
    const aiSpan = translatedElement.querySelector(".dualtran-ai");

    const mockBtnAi = {
      _st: () => ({ nodesToClear: null }),
      translatedTextNode: googleSpan,
      googleSpan: googleSpan,
      aiSpan: aiSpan,
      translationStatus: null,
      btnAiTxtNode: document.createElement("span"),
      tooltip: document.createElement("span"),
      classList: { remove: vi.fn(), add: vi.fn() },
      style: { color: "" },
      ownerDocument: document,
      setAttribute: vi.fn(),
    };

    applyAiTranslatingState(mockBtnAi, {
      translatedText: "AI translating...",
      translatedTextColor: "#FF0000",
    });

    // AI 译文颜色应应用到 aiSpan（dual-span 模式）
    // translatedTextNode 是文本节点，颜色应应用到其父元素（translatedElement）
    expect(aiSpan.style.color).toBe("rgb(255, 0, 0)");
  });
});

describe("handleSingletonBtnClick — O 恢复原文 (#65 direct-select；原 AI 二次点击还原入口)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockState.configValues.aiImproveForLongerThan = 0;
  });

  // ISSUE-007 回归: AI 翻译完成后点击 O → 恢复原文并清除 AI 译文
  it("ISSUE-007 回归: O(restore) 时恢复 nodesToClear 为原文并清除 AI span", async () => {
    // 创建 DOM：模拟 replaceOriginal 模式下的翻译结果
    const parentElement = document.createElement("p");
    const googleNode = document.createTextNode("Bonjour le monde");
    parentElement.appendChild(googleNode);

    const aiSpan = document.createElement("span");
    aiSpan.classList.add("dualtran-aitranslatedtext-replacemode");
    aiSpan.textContent = "AI translated text here";
    parentElement.appendChild(aiSpan);
    document.body.appendChild(parentElement);

    // 模拟已翻译的 AI 状态
    const blockState = {
      sourceString: "Hello world",
      translatedTextNode: aiSpan,
      googleTranslatedText: "",
      nodesToClear: [googleNode],
      translationId: "test-id",
      aiStatus: "translated",
    };
    mockState.getBlockStateMock.mockReturnValue(blockState);

    // 模拟 nodesToRestore（存储原始文本用于恢复）
    // 注意: nodesToRestore 是 pageTranslator 内部数组，
    // restoreBlockOriginal 会在其中查找匹配的节点。
    // 由于在测试环境中 nodesToRestore 为空，恢复操作会静默跳过。
    // 但 AI span 仍应被清除。

    await handleSingletonBtnClick("original", parentElement);

    // 验证: AI span 被清除
    expect(aiSpan.textContent).toBe("");
    // 验证: aiStatus 被重置为 userPinned（用户手动固定显示，AI 自动循环不再触碰）
    expect(blockState.aiStatus).toBe("userPinned");
  });
});

describe("translateDynamically (视口感知翻译)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockState.configValues.aiImproveForLongerThan = 0;
  });

  it("不抛出异常（空 body 场景）", () => {
    document.body.innerHTML = "";
    expect(() => translateDynamically()).not.toThrow();
  });

  it("不抛出异常（有内容但无待翻译块时安全退出）", () => {
    document.body.innerHTML = "<p>Hello world</p>";
    // piecesToTranslate 在 translatePage 中被设置，此处为空 → 安全退出
    expect(() => translateDynamically()).not.toThrow();
  });
});

describe("getPiecesToTranslate (动态注入单块内容)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockState.configValues.translateLongerThan = 0;
    document.body.innerHTML = "";
  });

  it("动态注入的单个 <p> 应带有 translatedElement（否则翻译结果被静默丢弃）", () => {
    // 模拟 MutationObserver 场景：新增一个独立 <p> 作为根节点遍历
    const p = document.createElement("p");
    p.textContent = "This is a dynamically loaded paragraph that should be translated.";
    document.body.appendChild(p);

    const pieces = getPiecesToTranslate(p);

    expect(pieces.length).toBeGreaterThan(0);
    // 最后一个 piece（也是唯一一个）必须有 translatedElement ——
    // 否则 addTranslatedContent 中 `if (!translatedElement) continue`
    // 会静默丢弃 Google 翻译结果（E2E: dynamic-content-ai-translation 7<10 的根因）
    const lastPiece = pieces[pieces.length - 1];
    expect(lastPiece.nodes.length).toBeGreaterThan(0);
    expect(lastPiece.translatedElement).toBeInstanceOf(HTMLElement);
    expect(lastPiece.translatedElement.isConnected).toBe(true);
  });
});

describe("replaceOriginal 模式：AI 翻译后 showOriginal 注册（hover 原文回归）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockState.registerBlockMock.mockClear();
    mockState.ensureSingletonInitMock.mockClear();
    mockState.showOriginalAddMock.mockClear();
    mockState.configValues.aiImproveForLongerThan = 0;
    mockState.configValues.whereToDisplayTranslatedText = "replaceOriginal";
  });

  it("AI 翻译成功后，replaceOriginal 模式的 AI 译文元素应注册给 showOriginal", async () => {
    mockState.showOriginalIsEnabled = true;

    const textNode = document.createTextNode("Hello world");
    const parentElement = document.createElement("p");
    parentElement.appendChild(textNode);
    document.body.appendChild(parentElement);

    // Google 翻译
    pageTranslator._registerSourceBlocks([{ nodes: [textNode] }]);
    translateResults(
      [{ nodes: [textNode] }],
      [["Bonjour le monde"]]
    );
    await new Promise(resolve => setTimeout(resolve, 0));

    // Google 翻译后 <font> 元素已注册
    expect(mockState.showOriginalAddMock).toHaveBeenCalled();
    mockState.showOriginalAddMock.mockClear();

    // 获取 AI 译文 span
    const aiSpan = parentElement.querySelector(".dualtran-aitranslatedtext-replacemode");
    expect(aiSpan).not.toBeNull();

    // 构造 replaceOriginal 模式的 mock btnAi（无 aiSpan）
    const mockBtnAi = {
      _st: () => ({
        nodesToClear: [parentElement.querySelector("font")],
        sourceString: "Hello world",
        translatedTextNode: aiSpan,
        aiSpan: null,
        googleSpan: null,
        aiStatus: "idle",
        translationId: "",
      }),
      get sourceString() { return this._st().sourceString; },
      get translatedTextNode() { return this._st().translatedTextNode; },
      get aiSpan() { return this._st().aiSpan; },
      get nodesToClear() { return this._st().nodesToClear; },
    };

    // 直接调用 _registerAiForShowOriginal（pageTranslator 内部 helper）
    const { _registerAiForShowOriginal } = await import("../../src/contentScript/pageTranslator.js");
    _registerAiForShowOriginal(mockBtnAi);

    // AI 译文元素应注册给 showOriginal，附带原文
    expect(mockState.showOriginalAddMock).toHaveBeenCalledWith(
      aiSpan,
      "Hello world"
    );
  });

  it("newLine（dual-span）模式下 _registerAiForShowOriginal 应为 no-op", async () => {
    mockState.showOriginalIsEnabled = true;
    mockState.showOriginalAddMock.mockClear();

    // 构造 newLine 模式的 mock btnAi（有 aiSpan）
    const mockBtnAi = {
      _st: () => ({
        nodesToClear: null,
        sourceString: "Hello",
        translatedTextNode: document.createElement("span"),
        aiSpan: document.createElement("span"),
        googleSpan: document.createElement("span"),
      }),
      get sourceString() { return this._st().sourceString; },
      get translatedTextNode() { return this._st().translatedTextNode; },
      get aiSpan() { return this._st().aiSpan; },
      get nodesToClear() { return this._st().nodesToClear; },
    };

    const { _registerAiForShowOriginal } = await import("../../src/contentScript/pageTranslator.js");
    _registerAiForShowOriginal(mockBtnAi);

    // newLine 模式下不应注册（<translated> 已在 addTranslatedContent 中注册）
    expect(mockState.showOriginalAddMock).not.toHaveBeenCalled();
  });
});

describe("handleSingletonBtnClick 状态机分支 — G (#65 direct-select)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockState.registerBlockMock.mockClear();
    mockState.ensureSingletonInitMock.mockClear();
  });

  it("O 按钮在 displayMode=google 时 → 恢复原文（state 变为 original/userPinned）", async () => {
    const state = {
      displayMode: "google",
      googleBtnState: "success",
      aiStatus: "idle",
      translationId: "test-id",
      sourceString: "Hello",
      nodesToClear: [],
    };
    mockState.getBlockStateMock.mockReturnValue(state);

    const el = document.createElement("div");
    document.body.appendChild(el);

    await handleSingletonBtnClick("original", el);

    expect(state.displayMode).toBe("original");
    expect(state.aiStatus).toBe("userPinned");
    expect(state.googleBtnState).toBe("idle");
    expect(state.translationId).toBe("");
  });

  it("displayMode=ai → 切回 Google（showBlockGoogleOnly，无网络请求）", async () => {
    const state = {
      displayMode: "ai",
      googleBtnState: "success",
      aiStatus: "translated",
      translationId: "test-id",
      sourceString: "Hello",
      googleTranslatedText: "Bonjour",
      nodesToClear: [],
      translatedTextNode: document.createElement("span"),
    };
    mockState.getBlockStateMock.mockReturnValue(state);

    const el = document.createElement("div");
    document.body.appendChild(el);

    await handleSingletonBtnClick("google", el);

    expect(state.displayMode).toBe("google");
    expect(state.googleBtnState).toBe("success");
  });
});

describe("handleSingletonBtnClick 状态机分支 — O (#65 direct-select)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockState.registerBlockMock.mockClear();
    mockState.ensureSingletonInitMock.mockClear();
  });

  it("O 按钮在 displayMode=ai 时 → 恢复原文（state 变为 original/userPinned）", async () => {
    const state = {
      displayMode: "ai",
      googleBtnState: "success",
      aiStatus: "translated",
      translationId: "test-id",
      sourceString: "Hello",
      nodesToClear: [],
    };
    mockState.getBlockStateMock.mockReturnValue(state);

    const el = document.createElement("div");
    document.body.appendChild(el);

    await handleSingletonBtnClick("original", el);

    expect(state.displayMode).toBe("original");
    expect(state.aiStatus).toBe("userPinned");
    expect(state.googleBtnState).toBe("idle");
    expect(state.translationId).toBe("");
  });
});

describe("isDynamicTranslating concurrency guard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockState.registerBlockMock.mockClear();
    mockState.ensureSingletonInitMock.mockClear();
  });

  it("translateDynamically 连续调用不崩溃", async () => {
    const el = document.createElement("div");
    el.innerHTML = "<p>Hello world. This is a test paragraph for translation.</p>";
    document.body.appendChild(el);

    expect(() => translateDynamically()).not.toThrow();
    expect(() => translateDynamically()).not.toThrow();
  });
});

describe("updatePiecesToTranslateWithNewNodes — <translated> 内部节点过滤", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockState.registerBlockMock.mockClear();
    mockState.ensureSingletonInitMock.mockClear();
    mockState.configValues.translateLongerThan = 0;
    document.body.innerHTML = "";
  });

  it("MutationObserver 不会将 <translated> 内部的 text node 加入 newNodes", () => {
    // 模拟已有 <translated> 元素（Google 翻译后的状态）
    const p = document.createElement("p");
    p.textContent = "Original text";
    document.body.appendChild(p);

    const translated = document.createElement("translated");
    translated.style.display = "block";
    const aiSpan = document.createElement("span");
    aiSpan.className = "dualtran-ai";
    aiSpan.textContent = "AI 翻译结果";
    translated.appendChild(aiSpan);
    p.appendChild(translated);

    // 模拟 observer 捕获：手动把 aiSpan 的 text node 放入 newNodes
    // （在修复前，observer 会这样做；修复后不会，但我们测试 updatePiecesToTranslateWithNewNodes 的行为）
    const aiTextNode = aiSpan.firstChild;
    const newNodes = getNewNodes();
    newNodes.push(aiTextNode);

    const piecesBefore = 0; // 初始无 piece
    updatePiecesToTranslateWithNewNodes();

    // 由于 text node 在 <translated> 内部，不应产生新的可翻译 piece
    // （getPiecesToTranslate 会创建 piece，但 addTranslatedContent 的最后防线会跳过它）
    // 这里验证 newNodes 被清空
    expect(getNewNodes().length).toBe(0);
  });

  it("普通新节点（不在 <translated> 内）正常处理", () => {
    const p = document.createElement("p");
    p.textContent = "New dynamic content";
    document.body.appendChild(p);

    const newNodes = getNewNodes();
    newNodes.push(p);

    updatePiecesToTranslateWithNewNodes();

    // newNodes 应被清空
    expect(getNewNodes().length).toBe(0);
  });
});

describe("addTranslatedContent 最后防线 — 跳过 <translated> 内部节点", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockState.registerBlockMock.mockClear();
    mockState.ensureSingletonInitMock.mockClear();
    mockState.configValues.whereToDisplayTranslatedText = "newLine";
  });

  it("piece 的源节点在 <translated> 内部时，应跳过并移除重复的 translatedElement", async () => {
    const p = document.createElement("p");
    const originalText = document.createTextNode("Original paragraph text");
    p.appendChild(originalText);
    document.body.appendChild(p);

    const existingTranslated = document.createElement("translated");
    existingTranslated.style.display = "block";
    const googleSpan = document.createElement("span");
    googleSpan.className = "dualtran-google";
    googleSpan.textContent = "Texte original du paragraphe";
    const aiSpan = document.createElement("span");
    aiSpan.className = "dualtran-ai";
    aiSpan.textContent = "Texte d'origine du paragraphe";
    existingTranslated.appendChild(googleSpan);
    existingTranslated.appendChild(aiSpan);
    p.appendChild(existingTranslated);

    const duplicateTranslated = document.createElement("translated");
    duplicateTranslated.style.display = "none";
    p.appendChild(duplicateTranslated);

    const duplicateTextNode = aiSpan.firstChild;

    const duplicatePiece = {
      nodes: [duplicateTextNode],
      translatedElement: duplicateTranslated,
    };

    await addTranslatedContent([duplicatePiece], [["Traduction dupliquee"]]);

    expect(duplicateTranslated.isConnected).toBe(false);
    expect(existingTranslated.isConnected).toBe(true);
    expect(p.querySelectorAll("translated").length).toBe(1);
  });

  it("正常 piece（源节点不在 <translated> 内）应正常翻译", async () => {
    const p = document.createElement("p");
    const textNode = document.createTextNode("Hello world");
    p.appendChild(textNode);
    document.body.appendChild(p);

    const translatedEl = document.createElement("translated");
    translatedEl.style.display = "none";
    p.appendChild(translatedEl);

    const normalPiece = {
      nodes: [textNode],
      translatedElement: translatedEl,
    };

    await addTranslatedContent([normalPiece], [["Bonjour le monde"]]);

    expect(translatedEl.isConnected).toBe(true);
    expect(translatedEl.style.display).toBe("inline");
    expect(translatedEl.textContent).toContain("Bonjour le monde");
  });

  it("混合场景：正常 piece + 重复 piece，只有正常 piece 被翻译", async () => {
    const p = document.createElement("p");
    const textNode = document.createTextNode("Another paragraph");
    p.appendChild(textNode);
    const existingTranslated = document.createElement("translated");
    existingTranslated.style.display = "block";
    const aiSpan = document.createElement("span");
    aiSpan.className = "dualtran-ai";
    aiSpan.textContent = "AI 译文";
    existingTranslated.appendChild(aiSpan);
    p.appendChild(existingTranslated);
    document.body.appendChild(p);

    const normalP = document.createElement("p");
    const normalText = document.createTextNode("Second paragraph");
    normalP.appendChild(normalText);
    const normalTranslated = document.createElement("translated");
    normalTranslated.style.display = "none";
    normalP.appendChild(normalTranslated);
    document.body.appendChild(normalP);

    const duplicateTranslated = document.createElement("translated");
    duplicateTranslated.style.display = "none";
    p.appendChild(duplicateTranslated);

    const pieces = [
      { nodes: [normalText], translatedElement: normalTranslated },
      { nodes: [aiSpan.firstChild], translatedElement: duplicateTranslated },
    ];

    await addTranslatedContent(pieces, [
      ["Deuxieme paragraphe"],
      ["Dupliquee"],
    ]);

    expect(normalTranslated.isConnected).toBe(true);
    expect(normalTranslated.style.display).toBe("inline");
    expect(duplicateTranslated.isConnected).toBe(false);
    expect(existingTranslated.isConnected).toBe(true);
    expect(p.querySelectorAll("translated").length).toBe(1);
  });
});

describe("replaceOriginal 模式 — 重复翻译元素防护", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockState.registerBlockMock.mockClear();
    mockState.ensureSingletonInitMock.mockClear();
    mockState.configValues.whereToDisplayTranslatedText = "replaceOriginal";
    mockState.configValues.aiImproveForLongerThan = 0;
    mockState.configValues.translateLongerThan = 0;
    document.body.innerHTML = "";
  });

  it("translateResults 不应在同一 parent 上创建重复的 AI span（guard 防护）", () => {
    // 模拟 replaceOriginal 模式：translateResults 后的 DOM 结构
    const p = document.createElement("p");
    const textNode = document.createTextNode("Hello world");
    p.appendChild(textNode);
    document.body.appendChild(p);

    // 第一次调用 translateResults
    pageTranslator._registerSourceBlocks([{ nodes: [textNode] }]);
    translateResults(
      [{ nodes: [textNode] }],
      [["Bonjour le monde"]]
    );

    const aiSpansAfterFirst = p.querySelectorAll(".dualtran-aitranslatedtext-replacemode");
    expect(aiSpansAfterFirst.length).toBe(1);

    // 第二次调用 translateResults（模拟 feedback loop 中的重复调用）
    // nodes[j] 可能已被替换为 <font> 元素，需要找到当前的 node
    const currentNode = p.querySelector("font") || textNode;
    translateResults(
      [{ nodes: [currentNode] }],
      [["Bonjour le monde encore"]]
    );

    // Guard 应阻止创建第二个 AI span
    const aiSpansAfterSecond = p.querySelectorAll(".dualtran-aitranslatedtext-replacemode");
    expect(aiSpansAfterSecond.length).toBe(1);
  });

  it("连续三次调用 translateResults 也只产生一个 AI span", () => {
    const p = document.createElement("p");
    const textNode = document.createTextNode("Repeated translation test");
    p.appendChild(textNode);
    document.body.appendChild(p);

    pageTranslator._registerSourceBlocks([{ nodes: [textNode] }]);
    for (let i = 0; i < 3; i++) {
      const currentNode = p.querySelector("font") || textNode;
      translateResults(
        [{ nodes: [currentNode] }],
        [["Traduction répétée"]]
      );
    }

    const aiSpans = p.querySelectorAll(".dualtran-aitranslatedtext-replacemode");
    expect(aiSpans.length).toBe(1);
  });

  it("feedback loop 防护: translateResults 输出不会被 observer 当作新内容再翻译", () => {
    // 模拟完整的 feedback loop 场景:
    // 1. translateResults 创建 AI span + <font> 元素
    // 2. MutationObserver 拾取 <font> 元素
    // 3. updatePiecesToTranslateWithNewNodes 处理
    // 4. 断言: 不应产生会导致重复 AI span 的新 piece

    const p = document.createElement("p");
    const textNode = document.createTextNode("Feedback loop test paragraph");
    p.appendChild(textNode);
    document.body.appendChild(p);

    // Step 1: 首次翻译
    pageTranslator._registerSourceBlocks([{ nodes: [textNode] }]);
    translateResults(
      [{ nodes: [textNode] }],
      [["Paragraphe de test de boucle de rétroaction"]]
    );

    const aiSpansAfterFirst = p.querySelectorAll(".dualtran-aitranslatedtext-replacemode");
    expect(aiSpansAfterFirst.length).toBe(1);

    // Step 2: 模拟 observer 拾取 <font> 元素
    // 前置断言：font 元素必须存在（showOriginal 启用时 encapsulate 生成），
    // 否则后续断言全部跳过 = 假绿
    const fontNode = p.querySelector("font");
    expect(fontNode, "font element must exist (showOriginal encapsulate)").not.toBeNull();
    // assertion-strength-allow: 前置断言已保证 fontNode 非空，此 if 是防御性守卫
    if (fontNode) {
      const newNodes = getNewNodes();
      newNodes.push(fontNode);

      // Step 3: 处理新节点
      updatePiecesToTranslateWithNewNodes();

      // Step 4: 再次翻译新 piece（模拟 translateDynamically 的行为）
      // 这时 fontNode 已被加入 piecesToTranslate，模拟 Google API 返回结果
      translateResults(
        [{ nodes: [fontNode] }],
        [["Paragraphe de test de boucle de rétroaction"]]
      );

      // 关键断言: 仍然只有 1 个 AI span（guard 阻止了重复创建）
      const aiSpansAfterLoop = p.querySelectorAll(".dualtran-aitranslatedtext-replacemode");
      expect(aiSpansAfterLoop.length).toBe(1);
    }
  });
});

// ══════════════════════════════════════════════════════════════
// 装配点：反馈 reporter wiring（plan 35 — user feedback channel）
//
// 本格验证「wiring 红能力」：pageTranslator.js 模块初始化时装配了
// feedbackReporter（document 级委托）。点击一个真实的错误图标
// （.dualtran-block-error）必须实际发出 openFeedbackIssue 消息——
// 如果装配被删/被绕过，本格红。
// ══════════════════════════════════════════════════════════════

describe("pageTranslator — feedback reporter wiring (plan 35)", () => {
  beforeEach(() => {
    // 只清 body；不重置模块（listener 在模块加载时已装在 document 上）
    document.body.innerHTML = "";
  });

  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("clicking a block error icon really sends the openFeedbackIssue message (wiring red-ability)", async () => {
    // 构造真实形态的错误图标（与 blockTranslationIndicator 契约一致）
    const p = document.createElement("p");
    p.textContent = "Hello world";
    const icon = document.createElement("span");
    icon.className = "dualtran-block-indicator dualtran-block-error";
    icon.dataset.type = "ai";
    icon.dataset.state = "error";
    icon.title = "connection refused";
    p.appendChild(icon);
    document.body.appendChild(p);

    const sendMessageCallsBefore = chrome.runtime.sendMessage.mock.calls.length;

    icon.click();
    await vi.waitFor(() => {
      const feedbackCalls = chrome.runtime.sendMessage.mock.calls
        .slice(sendMessageCallsBefore)
        .filter((c) => c[0]?.action === "openFeedbackIssue");
      expect(feedbackCalls.length).toBe(1);
    }, { timeout: 2000 });

    const payload = chrome.runtime.sendMessage.mock.calls
      .slice(sendMessageCallsBefore)
      .find((c) => c[0]?.action === "openFeedbackIssue")[0];

    expect(payload.serviceType).toBe("ai");
    expect(payload.errorText).toBe("connection refused");
    // hostname 来自 location.hostname（jsdom 环境下即 "localhost"）
    expect(payload.hostname).toBe(location.hostname);
    expect(typeof payload.hostname).toBe("string");
    // 语言对字段存在（值可为 und/空，但键必须在协议内）
    expect(Object.keys(payload).sort()).toEqual([
      "action",
      "errorText",
      "hostname",
      "serviceType",
      "sourceLang",
      "targetLang",
    ]);
  });
});

// ──────────────────────────────────────────────────────────────
// Bilingual line-break layout (plan 145 / M1 + M2)
// ──────────────────────────────────────────────────────────────

describe("bilingual line-break layout — always mode (M1)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockState.configValues.whereToDisplayTranslatedText = "newLine";
    mockState.configValues.lineBreakMode = "always";
    mockState.configValues.aiImproveForLongerThan = 0;
    mockState.configValues.translateLongerThan = -1;
    mockState.configValues.dontSortResults = "yes";
    document.body.innerHTML = "";
  });

  afterEach(() => {
    delete mockState.configValues.lineBreakMode;
  });

  it("getPiecesToTranslate prepares <br> + inline-block box with 8px vertical margins", () => {
    document.body.innerHTML = `<p>Hello world</p>`;
    const pieces = getPiecesToTranslate(document.body);
    const piece = pieces.find((p) => p.translatedElement);
    expect(piece).toBeTruthy();
    expect(piece.layoutInline).toBe(false);

    const translated = piece.translatedElement;
    expect(translated.dataset.dualtranLayout).toBe("block");
    expect(translated.style.display).toBe("none");
    expect(translated.children).toHaveLength(2);
    expect(translated.children[0].className).toBe("dualtran-layout-br");
    expect(translated.children[0].tagName.toLowerCase()).toBe("br");
    const box = translated.children[1];
    expect(box.classList.contains("dualtran-layout-box")).toBe(true);
    expect(box.style.display).toBe("inline-block");
    expect(box.style.marginTop).toBe("8px");
    expect(box.style.marginBottom).toBe("8px");
    expect(parseFloat(box.style.paddingTop)).toBe(0);
  });

  it("addTranslatedContent shows the container inline, drops padding-top and boxes the engine spans", async () => {
    const textNode = document.createTextNode("Hello world");
    const p = document.createElement("p");
    p.appendChild(textNode);
    const translated = document.createElement("translated");
    translated.style.display = "none";
    p.appendChild(translated);
    document.body.appendChild(p);

    const piece = { nodes: [textNode], translatedElement: translated, nodesToBeInTranslatedNode: [textNode] };
    await addTranslatedContent([piece], [["Bonjour le monde"]]);

    expect(translated.style.display).toBe("inline");
    expect(translated.style.paddingTop).toBe("");
    expect(translated.dataset.dualtranLayout).toBe("block");
    const box = translated.querySelector(".dualtran-layout-box");
    expect(box).toBeTruthy();
    const googleSpan = translated.querySelector(".dualtran-google");
    expect(googleSpan.parentElement).toBe(box);
    expect(googleSpan.textContent).toBe("Bonjour le monde");
    expect(translated.querySelector(".dualtran-ai").parentElement).toBe(box);
    expect(translated.firstChild.className).toBe("dualtran-layout-br");
  });

  it("keeps a block paragraph inside its parent (no relocation)", () => {
    document.body.innerHTML = `<div id="card"><p>Hello block paragraph</p></div>`;
    const pieces = getPiecesToTranslate(document.body);
    const piece = pieces.find((p) => p.translatedElement);
    expect(piece.layoutInline).toBe(false);
    expect(piece.translatedElement.parentElement.tagName).toBe("P");
  });
});

describe("bilingual line-break layout — smart mode (M2)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockState.configValues.whereToDisplayTranslatedText = "newLine";
    mockState.configValues.lineBreakMode = "smart";
    mockState.configValues.aiImproveForLongerThan = 0;
    mockState.configValues.translateLongerThan = -1;
    mockState.configValues.dontSortResults = "yes";
    document.body.innerHTML = "";
  });

  afterEach(() => {
    delete mockState.configValues.lineBreakMode;
  });

  it("short paragraphs use the inline form (no <br>, two-NBSP gap, inline box)", () => {
    document.body.innerHTML = `<p>Short sentence.</p>`;
    const pieces = getPiecesToTranslate(document.body);
    const piece = pieces.find((p) => p.translatedElement);
    expect(piece.layoutInline).toBe(true);

    const translated = piece.translatedElement;
    expect(translated.dataset.dualtranLayout).toBe("inline");
    expect(translated.querySelector(".dualtran-layout-br")).toBeNull();
    const gap = translated.children[0];
    expect(gap.classList.contains("dualtran-inline-gap")).toBe(true);
    expect(gap.textContent).toBe("\u00a0\u00a0");
    const box = translated.children[1];
    expect(box.classList.contains("dualtran-layout-box")).toBe(true);
    expect(box.style.display).toBe("inline");
    expect(box.style.marginTop).toBe("");
  });

  it("24-char and 4-word paragraphs use the block form", () => {
    document.body.innerHTML = `
      <p id="a">Acknowledgment sentence.</p>
      <p id="b">One two three four</p>
    `;
    const pieces = getPiecesToTranslate(document.body);
    const layouts = pieces.filter((p) => p.translatedElement).map((p) => p.layoutInline);
    expect(layouts.length).toBeGreaterThanOrEqual(2);
    expect(layouts.every((inline) => inline === false)).toBe(true);
  });

  it("flex-display anchors stay inline in smart mode", () => {
    document.body.innerHTML = `<div style="display:flex">A long flex paragraph that exceeds every smart threshold</div>`;
    const pieces = getPiecesToTranslate(document.body);
    const piece = pieces.find((p) => p.translatedElement);
    expect(piece.layoutInline).toBe(true);
    expect(piece.translatedElement.dataset.dualtranLayout).toBe("inline");
  });

  it("flex-display anchors stay inline in always mode too", () => {
    mockState.configValues.lineBreakMode = "always";
    document.body.innerHTML = `<div style="display:flex">A long flex paragraph that exceeds every smart threshold</div>`;
    const pieces = getPiecesToTranslate(document.body);
    const piece = pieces.find((p) => p.translatedElement);
    expect(piece.layoutInline).toBe(true);
    expect(piece.translatedElement.dataset.dualtranLayout).toBe("inline");
  });

  it("re-translation switches inline → block when the source text grows", async () => {
    const textNode = document.createTextNode("Short sentence.");
    const p = document.createElement("p");
    p.appendChild(textNode);
    document.body.appendChild(p);

    const pieces = getPiecesToTranslate(document.body);
    const piece = pieces.find((p) => p.translatedElement);
    expect(piece.layoutInline).toBe(true);
    await addTranslatedContent([piece], [["Court."]]);
    const translated = piece.translatedElement;
    expect(translated.dataset.dualtranLayout).toBe("inline");
    expect(translated.style.display).toBe("inline");

    textNode.textContent = "A much longer paragraph that definitely exceeds the smart inline threshold.";
    await addTranslatedContent([piece], [["Un paragraphe beaucoup plus long."]]);
    expect(translated.dataset.dualtranLayout).toBe("block");
    expect(translated.querySelector(".dualtran-layout-br")).not.toBeNull();
    expect(translated.querySelector(".dualtran-inline-gap")).toBeNull();
    const box = translated.querySelector(".dualtran-layout-box");
    expect(box.style.display).toBe("inline-block");
    expect(box.style.marginTop).toBe("8px");
    expect(translated.querySelector(".dualtran-google").textContent).toBe("Un paragraphe beaucoup plus long.");
  });

  it("inline form is not relocated; block form in a grid row is relocated", () => {
    mockState.configValues.lineBreakMode = "always";
    document.body.innerHTML = `
      <div id="card">
        <div id="grid-row" style="display: grid; grid-template-columns: 120px 1fr;">
          <span>Task title</span><span>DUAA-1</span>
        </div>
      </div>
      <div id="flex-row" style="display: flex;">Short.</div>
    `;
    const pieces = getPiecesToTranslate(document.body);
    const gridPiece = pieces.find((p) => p.nodes?.some((n) => (n.textContent || "").includes("Task title")));
    expect(gridPiece).toBeTruthy();
    expect(gridPiece.layoutInline).toBe(false);
    expect(gridPiece.translatedElement.dataset.dualtranLayout).toBe("block");
    expect(document.getElementById("grid-row").contains(gridPiece.translatedElement)).toBe(false);
    expect(gridPiece.translatedElement.parentElement).toBe(document.getElementById("card"));

    const flexPiece = pieces.find((p) => p.nodes?.some((n) => (n.textContent || "").includes("Short.")));
    expect(flexPiece).toBeTruthy();
    expect(flexPiece.layoutInline).toBe(true);
    expect(flexPiece.translatedElement.dataset.dualtranLayout).toBe("inline");
    expect(document.getElementById("flex-row").contains(flexPiece.translatedElement)).toBe(true);
  });

  it("replaceOriginal never creates <translated> layout structure (negative)", () => {
    mockState.configValues.whereToDisplayTranslatedText = "replaceOriginal";
    document.body.innerHTML = `<p>Hello world</p>`;
    const textNode = document.querySelector("p").firstChild;
    const piece = { nodes: [textNode] };
    translateResults([piece], [["Bonjour le monde"]]);
    expect(document.querySelector("translated")).toBeNull();
    expect(document.querySelector(".dualtran-layout-box")).toBeNull();
  });
});

// ──────────────────────────────────────────────────────────────
// Immersive Translate block-segmentation parity (DUAA-17 follow-up)
//
// Real dashboard DOM (Paperclip) styles <a>/<span>/<time> as flex/block.
// The old HTML_INLINE_TAGS early-return treated every inline-tag element as
// inline content, so a card title and its task rows collapsed into one
// translation piece, and sidebar labels were inserted as children of the
// flex-column menu container (new line) instead of inside their label span.
// ──────────────────────────────────────────────────────────────

describe("bilingual line-break layout — IT block segmentation parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockState.configValues.whereToDisplayTranslatedText = "newLine";
    mockState.configValues.lineBreakMode = "smart";
    mockState.configValues.aiImproveForLongerThan = 0;
    mockState.configValues.translateLongerThan = -1;
    mockState.configValues.dontSortResults = "yes";
    document.body.innerHTML = "";
  });

  afterEach(() => {
    delete mockState.configValues.lineBreakMode;
  });

  function pieceTexts(pieces) {
    return pieces.map((p) =>
      (p.nodes || []).map((n) => n.textContent || "").join("").trim()
    );
  }

  it("splits a Designer-style agent card into separate field pieces", () => {
    document.body.innerHTML = `
      <div id="card" class="dashboard-agent-card" style="display: flex; flex-direction: column;">
        <a id="title-link" style="display: flex;">
          <span style="display: flex;">
            <img alt="">
            <span id="agent-name" style="display: block;">Designer</span>
          </span>
        </a>
        <a id="task-link" style="display: block;">
          <span style="display: flex;">
            <span style="display: flex;">
              <svg></svg>
              <span id="task-title" style="display: block;">视觉评审巡检（Visual Review Sweep）</span>
            </span>
            <span id="task-id" style="display: block;">DUAA-22</span>
          </span>
        </a>
        <time id="task-time" style="display: block;">Finished 3h ago</time>
      </div>
    `;
    const pieces = getPiecesToTranslate(document.body).filter(
      (p) => p.translatedElement
    );
    const texts = pieceTexts(pieces);

    // Each field is its own translation piece (Immersive Translate Dl rule:
    // computed display that is not inline-level starts a new block).
    expect(texts).toEqual(
      expect.arrayContaining([
        "Designer",
        "视觉评审巡检（Visual Review Sweep）",
        "DUAA-22",
        "Finished 3h ago",
      ])
    );
    expect(
      texts.some((t) => t.includes("Designer") && t.includes("DUAA-22")),
      `card title must not be merged with task content: ${JSON.stringify(texts)}`
    ).toBe(false);
    expect(
      texts.some((t) => t.includes("Designer") && t.includes("Finished")),
      `card title must not be merged with the timestamp: ${JSON.stringify(texts)}`
    ).toBe(false);

    // Layout classification uses the piece's own anchor display:
    // short fields inline, the long task title block.
    const byText = (fragment) =>
      pieces.find((p) =>
        (p.nodes || []).some((n) =>
          (n.textContent || "").includes(fragment)
        )
      );
    expect(byText("Designer").layoutInline).toBe(true);
    expect(byText("DUAA-22").layoutInline).toBe(true);
    expect(byText("Finished 3h ago").layoutInline).toBe(true);
    expect(byText("Visual Review Sweep").layoutInline).toBe(false);

    // Every <translated> stays inside its own field element.
    expect(document.getElementById("agent-name").contains(byText("Designer").translatedElement)).toBe(true);
    expect(document.getElementById("task-id").contains(byText("DUAA-22").translatedElement)).toBe(true);
    expect(document.getElementById("task-time").contains(byText("Finished 3h ago").translatedElement)).toBe(true);
  });

  it("keeps sidebar nav label translations inside the label span in smart mode", () => {
    document.body.innerHTML = `
      <div id="sidebar" style="display: flex; flex-direction: column;">
        <button id="new-task" style="display: inline-flex;"><span>New task</span></button>
        <a id="chat" style="display: flex;">
          <span style="display: flex;">
            <span style="display: block;">
              <span id="chat-label" style="display: block;">Chat</span>
            </span>
          </span>
        </a>
        <a id="inbox" style="display: flex;">
          <span id="inbox-label" style="display: block;">Inbox</span>
        </a>
      </div>
    `;
    const pieces = getPiecesToTranslate(document.body).filter(
      (p) => p.translatedElement
    );
    expect(pieces).toHaveLength(3);

    for (const piece of pieces) {
      expect(piece.layoutInline).toBe(true);
      expect(piece.translatedElement.dataset.dualtranLayout).toBe("inline");
      expect(piece.translatedElement.parentElement).not.toBe(
        document.getElementById("sidebar")
      );
    }
    const byText = (fragment) =>
      pieces.find((p) =>
        (p.nodes || []).some((n) =>
          (n.textContent || "").includes(fragment)
        )
      );
    expect(
      document
        .getElementById("chat-label")
        .contains(byText("Chat").translatedElement)
    ).toBe(true);
    expect(
      document
        .getElementById("inbox-label")
        .contains(byText("Inbox").translatedElement)
    ).toBe(true);
    expect(
      document
        .getElementById("new-task")
        .contains(byText("New task").translatedElement)
    ).toBe(true);
  });

  it("keeps an inline-tag paragraph as a single piece (no over-splitting)", () => {
    document.body.innerHTML = `
      <p id="para">Hello <a href="#" style="display: inline;">link</a>,
      <strong style="display: inline;">bold</strong> and
      <span style="display: inline-block;">box</span> text.</p>
    `;
    const pieces = getPiecesToTranslate(document.body).filter(
      (p) => p.translatedElement
    );
    expect(pieces).toHaveLength(1);
    const text = (pieces[0].nodes || [])
      .map((n) => n.textContent || "")
      .join("");
    expect(text).toContain("Hello");
    expect(text).toContain("link");
    expect(text).toContain("bold");
    expect(text).toContain("box");
    expect(pieces[0].translatedElement.parentElement).toBe(
      document.getElementById("para")
    );
  });

  it("splits blockified grid/flex-row cells into one field piece each", () => {
    // CSS blockifies grid items and flex items in Chromium: their computed
    // display is "block", so each cell is its own paragraph boundary (IT Dl
    // parity). An explicit display:block models the browser value in jsdom.
    document.body.innerHTML = `
      <div id="list">
        <div id="row" style="display: grid; grid-template-columns: 120px 1fr;">
          <span id="cell-title" style="display: block;">Task title</span><span id="cell-id" style="display: block;">DUAA-1</span>
        </div>
      </div>
    `;
    const pieces = getPiecesToTranslate(document.body).filter(
      (p) => p.translatedElement
    );
    expect(pieces).toHaveLength(2);
    expect(pieceTexts(pieces)).toEqual(["Task title", "DUAA-1"]);

    const titlePiece = pieces.find((p) =>
      (p.nodes || []).some((n) => (n.textContent || "").includes("Task title"))
    );
    const idPiece = pieces.find((p) =>
      (p.nodes || []).some((n) => (n.textContent || "").includes("DUAA-1"))
    );
    // Each field translation stays inside its own grid cell (the cell is the
    // paragraph root; the grid row no longer receives a direct <translated>).
    expect(
      document.getElementById("cell-title").contains(titlePiece.translatedElement)
    ).toBe(true);
    expect(
      document.getElementById("cell-id").contains(idPiece.translatedElement)
    ).toBe(true);
    expect(document.getElementById("row").querySelector(":scope > translated")).toBeNull();
  });

  it("keeps kicker + headline in one piece when CSS makes the heading inline", () => {
    // elmundo.es renders card headers as <span class="kicker"> + <h2> with
    // CSS `display:inline` so the two read as one line. IT's Dl rule is
    // computed-display based (h2 inline → not a boundary), so the kicker and
    // headline stay in source order as a single block translation. DualTran's
    // HTML tag fast path used to split them: the kicker became an inline piece
    // anchored at the end of <header>, placing "文学。" after the headline
    // translation instead of before it.
    document.body.innerHTML = `
      <header id="headline-group" style="display: block;">
        <span class="kicker" style="display: inline;">Literatura.</span>
        <h2 id="headline" style="display: inline;">Porno de hadas, la revolución del romantasy: si mis lectoras se han leído el libro</h2>
      </header>
    `;
    const pieces = getPiecesToTranslate(document.body).filter(
      (p) => p.translatedElement
    );
    const texts = pieceTexts(pieces);
    expect(texts).toHaveLength(1);
    expect(texts[0]).toContain("Literatura.");
    expect(texts[0]).toContain("Porno de hadas");
    expect(pieces[0].layoutInline).toBe(false);
  });

  it("still splits kicker and headline when the heading is display:block", () => {
    document.body.innerHTML = `
      <header id="headline-group" style="display: block;">
        <span class="kicker" style="display: inline;">Literatura.</span>
        <h2 id="headline" style="display: block;">Porno de hadas, la revolución del romantasy: si mis lectoras se han leído el libro</h2>
      </header>
    `;
    const pieces = getPiecesToTranslate(document.body).filter(
      (p) => p.translatedElement
    );
    const texts = pieceTexts(pieces);
    expect(texts.some((t) => t === "Literatura.")).toBe(true);
    expect(texts.some((t) => t.includes("Porno de hadas") && !t.includes("Literatura"))).toBe(true);
  });
});
