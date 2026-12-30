/**
 * replaceOriginal + AI: a "piece" that spans several sibling atomic-inline
 * anchors (GitHub pagination: Previous / 1 / 2 / 3 / 4 / Next) used to be
 * translated as ONE block ("Previous1234Next"). The AI result is a single
 * string, so replaceOriginal cleared every link's text and wrote the merged
 * string after the Next chevron — the pagination visually collapsed
 * ("‹  ... ›上一页1234下一页").
 *
 * The fix (plan 179):
 *   F1 — replaceOriginal pieces are split into one piece per sibling atomic
 *        inline anchor (safe-split guards: text-only nodes, atomic <a>
 *        parents, anchor text == node text, distinct anchors, shared parent).
 *   F2 — the replaceOriginal AI span is inserted at the source text position
 *        (before the first cleared node's top-level ancestor inside the anchor)
 *        instead of appendChild, so "Next ›" keeps the chevron on the right.
 *
 * This suite drives the REAL pageTranslator + REAL singletonBtnGroup registry
 * (only transports/config are mocked), like the Google-failure independence
 * suite. RED on master: pieces = 1 ("Previous1234Next"), 5 anchors emptied.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { JSDOM } from "jsdom";
import { applyAiSuccessState } from "../../src/contentScript/aiUiState.js";
import { getAllProxies, getBlockState } from "../../src/contentScript/singletonBtnGroup.js";

const { configValues, translateWithAIMock, sendMessageMock } = vi.hoisted(() => ({
  configValues: {
    aiImproveForLongerThan: 0,
    translatedColor: "#1d4ed8",
    aiTranslatedColor: "#7c3aed",
    whereToDisplayTranslatedText: "replaceOriginal",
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
  translateWithAIMock: vi.fn(),
  sendMessageMock: vi.fn(),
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
// mock-fidelity-allow: AI transport is not the target of this suite; the real block registry + pageTranslator are under test
vi.mock("../../src/contentScript/fetchSSE.js", () => ({
  translateWithAI: (...args) => translateWithAIMock(...args),
}));
// mock-fidelity-allow: this suite verifies block splitting + replaceOriginal span placement, not stream parsing
vi.mock("../../src/contentScript/aiStreamMessage.js", () => ({
  parseOpenAiStyleStreamMessage: vi.fn(() => ({ kind: "done" })),
  parseTaggedPageTranslationProgress: vi.fn(() => null),
  notifyAiStreamParseError: vi.fn(),
}));
vi.mock("toastify-js", () => ({ default: () => ({ showToast: vi.fn() }) }));
vi.mock("gpt-tokenizer", () => ({ encode: (t) => Array.from(t || "") }));
vi.mock("../../src/lib/ai/providerRegistry.js", () => ({
  createProviderRegistry: () => ({
    getProvider: (id) => ({ id, name: id }),
    listProviders: () => [],
  }),
  BUILT_IN_PROVIDERS: [],
}));

function installDom() {
  const dom = new JSDOM("<!DOCTYPE html><html><head></head><body></body></html>", {
    url: "https://github.com/obra/superpowers/pulls",
    pretendToBeVisual: true,
  });
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.location = dom.window.location;
  globalThis.top = dom.window;
  globalThis.self = dom.window;
  globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  globalThis.Node = dom.window.Node;
  globalThis.Element = dom.window.Element;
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
          callback(payload?.action === "getTabHostName" ? "github.com" : undefined);
        }
      }),
      onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
    },
    tabs: { query: vi.fn(() => Promise.resolve([{ url: "https://github.com/obra/superpowers/pulls" }])) },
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
    expect(pageTranslator._getPiecesToTranslate).toBeTypeOf("function");
    expect(pageTranslator._registerSourceBlocks).toBeTypeOf("function");
  }, { timeout: 5000 });
});

afterAll(() => {
  try { pageTranslator?.stopAiAutoTranslate?.(); } catch (_) {}
});

beforeEach(() => {
  translateWithAIMock.mockClear();
  sendMessageMock.mockClear();
  sendMessageMock.mockImplementation((payload, callback) => {
    if (typeof callback === "function") {
      callback(payload?.action === "getTabHostName" ? "github.com" : undefined);
    }
  });
  configValues.whereToDisplayTranslatedText = "replaceOriginal";
  document.body.innerHTML = "";
});

const SVG_NS = "http://www.w3.org/2000/svg";

/**
 * GitHub PR list pagination markup (2026-12 live DOM):
 *   nav > div(inline-block) > a(inline-flex) x 6
 *   a[rel=prev]: <svg chevron-left/>Previous
 *   pages:       1 2 3 4 (2 has aria-current=page)
 *   a[rel=next]: Next<svg chevron-right/>
 */
function buildGithubPagination() {
  const nav = document.createElement("nav");
  nav.setAttribute("aria-label", "Pagination");
  const steps = document.createElement("div");
  steps.style.display = "inline-block";
  nav.appendChild(steps);

  function makeChevron() {
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("class", "octicon");
    return svg;
  }
  function makeAnchor(text, { rel, current, chevron } = {}) {
    const a = document.createElement("a");
    a.style.display = "inline-flex";
    a.setAttribute("href", "?page=1");
    if (rel) a.setAttribute("rel", rel);
    if (current) a.setAttribute("aria-current", "page");
    if (chevron === "left") a.appendChild(makeChevron());
    a.appendChild(document.createTextNode(text));
    if (chevron === "right") a.appendChild(makeChevron());
    steps.appendChild(a);
    return a;
  }
  const anchors = [
    makeAnchor("Previous", { rel: "prev", chevron: "left" }),
    makeAnchor("1"),
    makeAnchor("2", { current: true }),
    makeAnchor("3"),
    makeAnchor("4"),
    makeAnchor("Next", { rel: "next", chevron: "right" }),
  ];
  document.body.appendChild(nav);
  return { nav, steps, anchors };
}

function paginationPieces(pieces) {
  return pieces.filter((p) =>
    (p.nodes || []).some((n) => n.parentElement?.closest?.('nav[aria-label="Pagination"]'))
  );
}

const AI_TRANSLATIONS = {
  Previous: "上一页",
  "1": "1",
  "2": "2",
  "3": "3",
  "4": "4",
  Next: "下一页",
};

describe("replaceOriginal + AI: atomic inline anchor pieces (GitHub pagination)", () => {
  it("T1: splits the pagination piece into one piece per anchor (RED: master merges into 'Previous1234Next')", () => {
    buildGithubPagination();

    const pieces = pageTranslator._getPiecesToTranslate(document.body);
    const pagination = paginationPieces(pieces);

    expect(pagination).toHaveLength(6);
    expect(pagination.map((p) => p.nodes.map((n) => n.textContent.trim()).join(""))).toEqual([
      "Previous",
      "1",
      "2",
      "3",
      "4",
      "Next",
    ]);
  });

  it("T2: every pagination anchor gets its own block registration + replacemode span", () => {
    const { anchors } = buildGithubPagination();
    const pieces = pageTranslator._getPiecesToTranslate(document.body);
    pageTranslator._registerSourceBlocks(pieces);

    for (const a of anchors) {
      const st = getBlockState(a);
      expect(st, `anchor "${a.textContent.trim()}" must own a block`).not.toBeNull();
      expect(st.sourceString.trim()).toBe(a.textContent.trim());
      expect(
        a.querySelectorAll(":scope > .dualtran-aitranslatedtext-replacemode").length,
        `anchor "${a.textContent.trim()}" must own exactly one AI span`
      ).toBe(1);
    }
  });

  it("T3: AI arrival keeps each label in its own anchor and preserves chevron/text order", () => {
    const { anchors } = buildGithubPagination();
    const pieces = pageTranslator._getPiecesToTranslate(document.body);
    pageTranslator._registerSourceBlocks(pieces);

    const proxies = getAllProxies();
    expect(proxies).toHaveLength(6);
    for (const proxy of proxies) {
      const src = proxy.sourceString.trim();
      applyAiSuccessState(proxy, { translatedText: AI_TRANSLATIONS[src] });
    }

    expect(anchors.map((a) => a.textContent.trim())).toEqual([
      "上一页",
      "1",
      "2",
      "3",
      "4",
      "下一页",
    ]);
    // Current-page anchor keeps its state and text (blue box survives).
    expect(anchors[2].getAttribute("aria-current")).toBe("page");

    // Next: span must come BEFORE the chevron-right svg ("下一页 ›").
    const nextSpan = anchors[5].querySelector(".dualtran-aitranslatedtext-replacemode");
    expect(nextSpan).not.toBeNull();
    expect(nextSpan.textContent).toBe("下一页");
    const nextSvg = anchors[5].querySelector("svg");
    expect(
      nextSpan.compareDocumentPosition(nextSvg) & Node.DOCUMENT_POSITION_FOLLOWING,
      "Next chevron must follow its label"
    ).toBeTruthy();

    // Previous: chevron-left svg stays BEFORE the label ("‹ 上一页").
    const prevSpan = anchors[0].querySelector(".dualtran-aitranslatedtext-replacemode");
    expect(prevSpan.textContent).toBe("上一页");
    const prevSvg = anchors[0].querySelector("svg");
    expect(
      prevSvg.compareDocumentPosition(prevSpan) & Node.DOCUMENT_POSITION_FOLLOWING,
      "Previous label must follow its chevron"
    ).toBeTruthy();
  });

  it("T4: does not split inline formatting, plain inline anchors, or anchors surrounded by text", () => {
    document.body.innerHTML = [
      '<p id="p1">Hello <b>world</b></p>',
      '<p id="p2">Click <a href="#" style="display:inline">here</a> now</p>',
      '<p id="p3">Click <a href="#" style="display:inline-flex">here</a> now</p>',
    ].join("");

    const pieces = pageTranslator._getPiecesToTranslate(document.body);
    const pieceFor = (id) =>
      pieces.find((p) => (p.nodes || []).some((n) => n.parentElement?.closest?.(`#${id}`)));

    expect(pieceFor("p1").nodes).toHaveLength(2);
    expect(pieceFor("p2").nodes).toHaveLength(3);
    expect(pieceFor("p3").nodes).toHaveLength(3);
    // Only one piece per paragraph (no split produced).
    expect(pieces).toHaveLength(3);
  });

  it("T5: Google path writes each anchor's translation back in place and marks each block success", async () => {
    const { anchors } = buildGithubPagination();
    const pieces = pageTranslator._getPiecesToTranslate(document.body);
    pageTranslator._registerSourceBlocks(pieces);

    const results = pieces.map((p) => p.nodes.map((n) => `G:${n.textContent.trim()}`));
    pageTranslator._translateResults(pieces, results);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(anchors.map((a) => a.textContent.trim())).toEqual([
      "G:Previous",
      "G:1",
      "G:2",
      "G:3",
      "G:4",
      "G:Next",
    ]);
    for (const a of anchors) {
      expect(getBlockState(a)?.googleBtnState).toBe("success");
    }
  });

  it("T6: healed AI span (ghost-span path) is placed at the source text position, before the Next chevron", () => {
    const { anchors } = buildGithubPagination();
    const pieces = pageTranslator._getPiecesToTranslate(document.body);
    pageTranslator._registerSourceBlocks(pieces);

    const nextAnchor = anchors[5];
    const st = getBlockState(nextAnchor);
    const proxy = getAllProxies().find((p) => p.sourceString.trim() === "Next");
    applyAiSuccessState(proxy, { translatedText: "下一页" });

    // Simulate the detached-span (ghost) condition that forces re-creation.
    st.translatedTextNode.remove();
    applyAiSuccessState(proxy, { translatedText: "下一页" });

    const span = nextAnchor.querySelector(".dualtran-aitranslatedtext-replacemode");
    expect(span).not.toBeNull();
    expect(span.textContent).toBe("下一页");
    const svg = nextAnchor.querySelector("svg");
    expect(
      span.compareDocumentPosition(svg) & Node.DOCUMENT_POSITION_FOLLOWING,
      "healed span must precede the Next chevron"
    ).toBeTruthy();
  });
});
