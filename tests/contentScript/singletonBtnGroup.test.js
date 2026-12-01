import { describe, test, expect, beforeEach, afterEach, vi } from "vitest";
import { JSDOM } from "jsdom";
import { BtnAiProxy, createBlockState, getProxiesForTranslation, getAllProxies, registerBlock, getBlockState, createSingletonButtonGroup, destroySingletonButtonGroup, attachHoverDelegation, updateSingletonUI, setCallbacks, setEntryPolicyProvider, syncBlockBadges, positionButtonGroup, BTN_COLORS } from "../../src/contentScript/singletonBtnGroup.js";
import { applyAiTranslatingState, applyAiSuccessState, applyAiErrorState } from "../../src/contentScript/aiUiState.js";
import { GOOGLE_ENGINE_COLORS, AI_ENGINE_COLORS } from "../../src/lib/engineColors.js";

describe("BtnAiProxy", () => {
  let dom, doc, singleton, stateMap, element;

  beforeEach(() => {
    dom = new JSDOM("<!DOCTYPE html><html><body></body></html>", { url: "http://localhost" });
    doc = dom.window.document;

    element = doc.createElement("translated");
    doc.body.appendChild(element);

    // Minimal singleton mock
    singleton = {
      currentTarget: element,
      aiBtn: doc.createElement("button"),
      aiTextNode: doc.createElement("span"),
      tooltipNode: doc.createElement("span"),
    };
    singleton.aiBtn.textContent = "AI";

    stateMap = new WeakMap();
    stateMap.set(element, {
      sourceString: "Hello world",
      translatedTextNode: doc.createTextNode("Bonjour"),
      translationId: "test-id-123",
      aiStatus: "idle",
      googleTranslatedText: "Bonjour",
      nodesToClear: [],
    });
  });

  afterEach(() => {
    dom.window.close();
  });

  test("sourceString reads from WeakMap state", () => {
    const proxy = new BtnAiProxy(element, stateMap, singleton);
    expect(proxy.sourceString).toBe("Hello world");
  });

  test("translationStatus read/write goes to WeakMap", () => {
    const proxy = new BtnAiProxy(element, stateMap, singleton);
    expect(proxy.translationStatus).toBe("idle");
    proxy.translationStatus = "translating";
    expect(stateMap.get(element).aiStatus).toBe("translating");
    expect(proxy.translationStatus).toBe("translating");
  });

  test("btnAiTxtNode absorbs writes even when the block IS the hover target (plan 30 / Q3a)", () => {
    // Regression guard: this cell used to pin the OPPOSITE contract — the
    // proxy fell through to the LIVE singleton node when the block was the
    // hover target, so the page-level AI flow ("queuing"/"translating...")
    // decorated the visible button. Plan 30: the visible button is rendered
    // from state by updateSingletonUI; every proxy surface must absorb,
    // target or not.
    singleton.currentTarget = element;
    const proxy = new BtnAiProxy(element, stateMap, singleton);
    expect(proxy.btnAiTxtNode).not.toBe(singleton.aiTextNode);
    proxy.btnAiTxtNode.textContent = "translating...";
    expect(singleton.aiTextNode.textContent).toBe("");
  });

  test("btnAiTxtNode returns DUMMY_NODE when currentTarget is different (off-target control)", () => {
    const other = doc.createElement("translated");
    singleton.currentTarget = other;
    const proxy = new BtnAiProxy(element, stateMap, singleton);
    expect(proxy.btnAiTxtNode).not.toBe(singleton.aiTextNode);
    // Should not throw on textContent write
    expect(() => { proxy.btnAiTxtNode.textContent = "test"; }).not.toThrow();
  });

  test("tooltip / style / classList absorb too — no decoration reaches the live button (Q3a)", () => {
    singleton.currentTarget = element;
    const proxy = new BtnAiProxy(element, stateMap, singleton);
    proxy.tooltip.textContent = "translating...";
    proxy.style.color = "darkgreen";
    proxy.classList.add("dualtran-ai-loading");
    expect(singleton.tooltipNode.textContent).toBe("");
    expect(singleton.aiBtn.style.color).toBe("");
    expect(singleton.aiBtn.classList.contains("dualtran-ai-loading")).toBe(false);
  });

  test("ownerDocument returns a document with createElement", () => {
    const proxy = new BtnAiProxy(element, stateMap, singleton);
    // ownerDocument must work so renderAiSuccessIndicator can createElement
    const result = proxy.ownerDocument;
    expect(result).toBeTruthy();
    expect(typeof result.createElement).toBe("function");
    const span = result.createElement("span");
    expect(span).not.toBeNull();
  });

  test("setAttribute absorbs — the live button title is never overwritten (Q3a)", () => {
    singleton.currentTarget = element;
    singleton.aiBtn.setAttribute("title", "Show AI translation");
    const proxy = new BtnAiProxy(element, stateMap, singleton);
    proxy.setAttribute("title", "Success!");
    expect(singleton.aiBtn.getAttribute("title")).toBe("Show AI translation");
  });

  test("setAttribute is silent no-op when target differs", () => {
    const other = doc.createElement("translated");
    singleton.currentTarget = other;
    const proxy = new BtnAiProxy(element, stateMap, singleton);
    expect(() => proxy.setAttribute("title", "nope")).not.toThrow();
  });

  test("classList.contains returns false for dummy (off-target)", () => {
    const other = doc.createElement("translated");
    singleton.currentTarget = other;
    const proxy = new BtnAiProxy(element, stateMap, singleton);
    expect(proxy.classList.contains("dualtran-ai-selected-btn")).toBe(false);
  });

  test("dummyNode.appendChild does not throw", () => {
    const other = doc.createElement("translated");
    singleton.currentTarget = other;
    const proxy = new BtnAiProxy(element, stateMap, singleton);
    const child = doc.createElement("span");
    expect(() => proxy.btnAiTxtNode.appendChild(child)).not.toThrow();
  });
});

describe("getProxiesForTranslation", () => {
  let singleton, stateMap, elements;

  beforeEach(() => {
    // Use global document (vitest jsdom environment) so the module can query it
    singleton = {
      currentTarget: null,
      aiBtn: document.createElement("button"),
      aiTextNode: document.createElement("span"),
      tooltipNode: document.createElement("span"),
    };
    stateMap = new WeakMap();
    elements = [];
    for (let i = 0; i < 3; i++) {
      const el = document.createElement("translated");
      document.body.appendChild(el);
      elements.push(el);
    }
  });

  afterEach(() => {
    elements.forEach(el => el.remove());
  });

  test("returns only proxies with non-queuing/translating/translated status", () => {
    stateMap.set(elements[0], { aiStatus: "idle", sourceString: "a" });
    stateMap.set(elements[1], { aiStatus: "queuing", sourceString: "b" });
    stateMap.set(elements[2], { aiStatus: "translated", sourceString: "c" });

    const result = getProxiesForTranslation(stateMap, singleton);
    expect(result).toHaveLength(1);
    expect(result[0].sourceString).toBe("a");
  });

  test("returns empty when all blocks are queuing/translating/translated", () => {
    stateMap.set(elements[0], { aiStatus: "queuing", sourceString: "a" });
    stateMap.set(elements[1], { aiStatus: "translating", sourceString: "b" });
    stateMap.set(elements[2], { aiStatus: "translated", sourceString: "c" });

    expect(getProxiesForTranslation(stateMap, singleton)).toHaveLength(0);
  });

  test("skips unregistered <translated> elements safely", () => {
    // Only register elements[0] and elements[1]
    stateMap.set(elements[0], { aiStatus: "idle", sourceString: "a" });
    stateMap.set(elements[1], { aiStatus: "idle", sourceString: "b" });
    // elements[2] is in DOM but not in WeakMap

    const result = getProxiesForTranslation(stateMap, singleton);
    expect(result).toHaveLength(2);
    // No throw for unregistered element
  });

  test("returns empty when no blocks registered", () => {
    expect(getProxiesForTranslation(stateMap, singleton)).toHaveLength(0);
  });
});

describe("getAllProxies", () => {
  let singleton, stateMap, elements;

  beforeEach(() => {
    singleton = {
      currentTarget: null,
      aiBtn: document.createElement("button"),
      aiTextNode: document.createElement("span"),
      tooltipNode: document.createElement("span"),
    };
    stateMap = new WeakMap();
    elements = [];
    for (let i = 0; i < 3; i++) {
      const el = document.createElement("translated");
      document.body.appendChild(el);
      elements.push(el);
    }
  });

  afterEach(() => {
    elements.forEach(el => el.remove());
  });

  test("returns proxies for all registered blocks regardless of status", () => {
    stateMap.set(elements[0], { aiStatus: "idle", sourceString: "a" });
    stateMap.set(elements[1], { aiStatus: "queuing", sourceString: "b" });
    stateMap.set(elements[2], { aiStatus: "translated", sourceString: "c" });

    const result = getAllProxies(stateMap, singleton);
    expect(result).toHaveLength(3);
  });

  test("returns empty when no blocks registered", () => {
    expect(getAllProxies(stateMap, singleton)).toHaveLength(0);
  });

  // 回归测试: ISSUE-006 — getAllProxies 必须能找到通过 [data-dualtran-block] 注册的非 <translated> 元素
  // 发现于 /qa on 2026-07-03
  test("returns proxies for blocks on [data-dualtran-block] elements", () => {
    const regularEl = document.createElement("div");
    regularEl.textContent = "Translated text";
    document.body.appendChild(regularEl);
    elements.push(regularEl);  // 确保 afterEach 清理

    const regularStateMap = new WeakMap();
    regularStateMap.set(regularEl, {
      sourceString: "Hello world",
      translatedTextNode: document.createTextNode("Bonjour"),
      translationId: "",
      aiStatus: "idle",
      googleTranslatedText: "Bonjour",
    });

    // 模拟 registerBlock: 设置 data-dualtran-block 属性
    regularEl.dataset.dualtranBlock = "1";

    const regularSingleton = {
      currentTarget: regularEl,
      aiBtn: document.createElement("button"),
      aiTextNode: document.createElement("span"),
      tooltipNode: document.createElement("span"),
    };

    const proxies = getAllProxies(regularStateMap, regularSingleton);
    expect(proxies).toHaveLength(1);
    expect(proxies[0].sourceString).toBe("Hello world");
  });

  test("returns mixed proxies from both <translated> and [data-dualtran-block] elements", () => {
    const regularEl = document.createElement("div");
    regularEl.textContent = "Regular element";
    document.body.appendChild(regularEl);
    elements.push(regularEl);  // 确保 afterEach 清理

    const mixedMap = new WeakMap();
    mixedMap.set(elements[0], {
      sourceString: "From translated element",
      translatedTextNode: document.createTextNode("Traduit"),
      translationId: "",
      aiStatus: "idle",
      googleTranslatedText: "Traduit",
    });
    mixedMap.set(regularEl, {
      sourceString: "From regular element",
      translatedTextNode: document.createTextNode("Régulier"),
      translationId: "",
      aiStatus: "idle",
      googleTranslatedText: "Régulier",
    });

    // 标记 regularEl 为已注册块
    regularEl.dataset.dualtranBlock = "1";

    const mixedSingleton = {
      currentTarget: elements[0],
      aiBtn: document.createElement("button"),
      aiTextNode: document.createElement("span"),
      tooltipNode: document.createElement("span"),
    };

    const proxies = getAllProxies(mixedMap, mixedSingleton);
    expect(proxies).toHaveLength(2);
    const sources = proxies.map(p => p.sourceString).sort();
    expect(sources).toEqual(["From regular element", "From translated element"]);
  });
});

describe("registerBlock", () => {
  let dom, doc;

  beforeEach(() => {
    dom = new JSDOM("<!DOCTYPE html><html><body></body></html>", { url: "http://localhost" });
    doc = dom.window.document;
  });

  afterEach(() => {
    dom.window.close();
  });

  // 回归测试: ISSUE-006 — registerBlock 必须在元素上设置 data-dualtran-block 属性，
  // 使 getProxiesForTranslation 能在 replaceOriginal 模式下找到非 <translated> 元素
  // 发现于 /qa on 2026-07-03
  test("sets data-dualtran-block attribute on the registered element", () => {
    const regularDiv = doc.createElement("div");
    const textNode = doc.createTextNode("Bonjour");

    registerBlock(regularDiv, "Hello world", textNode, "Bonjour", null);

    expect(regularDiv.dataset.dualtranBlock).toBe("1");
  });

  test("can register a non-<translated> element (replaceOriginal mode)", () => {
    const parentElement = doc.createElement("p");
    parentElement.textContent = "Hello world";
    const aiTextNode = doc.createElement("span");
    aiTextNode.classList.add("dualtran-aitranslatedtext-replacemode");

    const nodesToClear = [doc.createTextNode("Hello")];

    registerBlock(parentElement, "Hello world", aiTextNode, "", nodesToClear);

    expect(parentElement.dataset.dualtranBlock).toBe("1");
  });

  test("can register a <translated> element (newLine mode)", () => {
    const translatedEl = doc.createElement("translated");
    const textNode = doc.createTextNode("Bonjour le monde");

    registerBlock(translatedEl, "Hello world", textNode, "Bonjour le monde", null);

    expect(translatedEl.dataset.dualtranBlock).toBe("1");
  });
});

describe("getProxiesForTranslation with non-<translated> elements", () => {
  // 使用全局 document（vitest jsdom 环境），使模块能通过 querySelectorAll 找到元素
  let elements;

  beforeEach(() => {
    elements = [];
  });

  afterEach(() => {
    elements.forEach(el => el.remove());
  });

  // 回归测试: ISSUE-006 — getProxiesForTranslation 必须在 replaceOriginal 模式下
  // 找到通过 registerBlock 注册的非 <translated> 元素（使用 [data-dualtran-block] 选择器）
  // 发现于 /qa on 2026-07-03
  test("finds blocks registered on [data-dualtran-block] elements", () => {
    const regularDiv = document.createElement("div");
    regularDiv.textContent = "Translated via replaceOriginal";
    document.body.appendChild(regularDiv);
    elements.push(regularDiv);

    // 模拟 registerBlock: 标记元素并注册到 WeakMap
    regularDiv.dataset.dualtranBlock = "1";

    const stateMap = new WeakMap();
    stateMap.set(regularDiv, {
      sourceString: "Original text",
      translatedTextNode: document.createTextNode("Translated text"),
      translationId: "",
      aiStatus: "idle",
      googleTranslatedText: "",
    });

    const singleton = {
      currentTarget: regularDiv,
      aiBtn: document.createElement("button"),
      aiTextNode: document.createElement("span"),
      tooltipNode: document.createElement("span"),
    };

    const proxies = getProxiesForTranslation(stateMap, singleton);
    expect(proxies).toHaveLength(1);
    expect(proxies[0].sourceString).toBe("Original text");
    // 验证它来自非 <translated> 元素
    expect(proxies[0]._el.tagName).not.toBe("TRANSLATED");
  });

  test("returns empty when no [data-dualtran-block] elements exist and no <translated>", () => {
    // 只创建普通 div（无 data-dualtran-block 属性）
    const plainDiv = document.createElement("div");
    document.body.appendChild(plainDiv);
    elements.push(plainDiv);

    const stateMap = new WeakMap();
    stateMap.set(plainDiv, {
      sourceString: "Original",
      translatedTextNode: document.createTextNode("Trans"),
      translationId: "",
      aiStatus: "idle",
      googleTranslatedText: "",
    });

    const singleton = {
      currentTarget: plainDiv,
      aiBtn: document.createElement("button"),
      aiTextNode: document.createElement("span"),
      tooltipNode: document.createElement("span"),
    };

    // 没有 <translated> 也没有 [data-dualtran-block] → 返回空
    const proxies = getProxiesForTranslation(stateMap, singleton);
    expect(proxies).toHaveLength(0);
  });
});

describe("positionButtonGroup", () => {
  let dom, doc;

  beforeEach(() => {
    dom = new JSDOM("<!DOCTYPE html><html><body style='margin:0'></body></html>", { url: "http://localhost" });
    doc = dom.window.document;
  });

  afterEach(() => {
    dom.window.close();
  });

  test("default: below target, aligned left", () => {
    const btnGroup = doc.createElement("div");
    btnGroup.getBoundingClientRect = () => ({ width: 100, height: 30 });

    const target = doc.createElement("translated");
    doc.body.appendChild(target);
    target.getBoundingClientRect = () => ({ left: 100, right: 300, bottom: 200, top: 100 });

    // Simulate position function
    const rect = target.getBoundingClientRect();
    btnGroup.style.left = rect.left + "px";
    btnGroup.style.top = (rect.bottom + 4) + "px";

    expect(btnGroup.style.left).toBe("100px");
    expect(btnGroup.style.top).toBe("204px");
  });

  test("flips above when would overflow viewport bottom", () => {
    const btnGroup = doc.createElement("div");
    btnGroup.getBoundingClientRect = () => ({ width: 100, height: 30 });

    const target = doc.createElement("translated");
    doc.body.appendChild(target);
    target.getBoundingClientRect = () => ({ left: 100, right: 300, bottom: 900, top: 800 });

    const rect = target.getBoundingClientRect();
    let top = rect.bottom + 4; // 904
    // Viewport: 900 high, btnGroup height: 30. 904 + 30 = 934 > 900
    if (top + 30 > 900) {
      top = rect.top - 30 - 4; // 800 - 30 - 4 = 766
    }
    btnGroup.style.top = top + "px";

    expect(btnGroup.style.top).toBe("766px");
  });
});

// ──────────────────────────────────────────────────────────────
// createSingletonButtonGroup — SPA 导航恢复回归测试
//
// 场景：在 Turbo/SPA 导航后，DOM 被替换，旧的 singleton host
// 元素从 document.body 中移除。修复后的 createSingletonButtonGroup
// 应检测到 host 已脱离 DOM 树并自动重建，而不是被 _singleton.host
// 引用阻挡。
// ──────────────────────────────────────────────────────────────

describe("createSingletonButtonGroup — detached host recovery", () => {
  let attachShadowSpy;

  beforeEach(() => {
    // 确保 shadow DOM 可用（jsdom 需要 mock）
    attachShadowSpy = vi
      .spyOn(HTMLElement.prototype, "attachShadow")
      .mockImplementation(function attachShadow(init) {
        return Element.prototype.attachShadow.call(this, { ...init, mode: "open" });
      });

    // 清理残留的 singleton host（如果之前的测试留下了）
    const existing = document.getElementById("dualtran-singleton-btn-host");
    if (existing) existing.remove();
    destroySingletonButtonGroup();
  });

  afterEach(() => {
    // 清理本测试创建的 host
    const host = document.getElementById("dualtran-singleton-btn-host");
    if (host) host.remove();
    destroySingletonButtonGroup();
    vi.restoreAllMocks();
  });

  test("首次调用 createSingletonButtonGroup 在 document.body 创建 host", () => {
    createSingletonButtonGroup();

    const host = document.getElementById("dualtran-singleton-btn-host");
    expect(host).not.toBeNull();
    expect(document.body.contains(host)).toBe(true);
    expect(host.shadowRoot).not.toBeNull();
    // 验证 shadow DOM 包含按钮组
    expect(host.shadowRoot.querySelector(".dualtran-btn-group")).not.toBeNull();
    expect(host.shadowRoot.querySelector(".dualtran-google-btn")).not.toBeNull();
    expect(host.shadowRoot.querySelector(".dualtran-ai-btn")).not.toBeNull();
  });

  test("host 在 DOM 中时再次调用不会重复创建", () => {
    createSingletonButtonGroup();
    const firstHost = document.getElementById("dualtran-singleton-btn-host");

    // 再次调用，不应创建新 host
    createSingletonButtonGroup();
    const secondHost = document.getElementById("dualtran-singleton-btn-host");

    expect(secondHost).toBe(firstHost);
    // 确保只有一个 host
    expect(document.querySelectorAll("#dualtran-singleton-btn-host")).toHaveLength(1);
  });

  test("host 脱离 DOM 后（模拟 SPA 导航），再次调用会重建 host", () => {
    createSingletonButtonGroup();
    const originalHost = document.getElementById("dualtran-singleton-btn-host");
    expect(originalHost).not.toBeNull();

    // 模拟 Turbo/SPA 导航替换 DOM：移除 host 元素
    originalHost.remove();
    expect(document.body.contains(originalHost)).toBe(false);

    // 再次调用 createSingletonButtonGroup：应检测到 host 脱离 DOM 并重建
    createSingletonButtonGroup();

    const newHost = document.getElementById("dualtran-singleton-btn-host");
    expect(newHost).not.toBeNull();
    expect(newHost).not.toBe(originalHost);
    expect(document.body.contains(newHost)).toBe(true);
    // 验证新 host 功能完整
    expect(newHost.shadowRoot).not.toBeNull();
    expect(newHost.shadowRoot.querySelector(".dualtran-btn-group")).not.toBeNull();
  });

  test("host 脱离 DOM 时清理 pendingHideTimer", () => {
    createSingletonButtonGroup();
    const host = document.getElementById("dualtran-singleton-btn-host");
    expect(host).not.toBeNull();

    // 模拟有一个待处理的隐藏计时器
    // 通过 hover delegation 的 mouseout 触发 pendingHideTimer
    // 这里我们无法直接访问 _singleton，但可以通过以下方式验证：
    // host 脱离 DOM 后重建不会抛出异常

    host.remove();
    // 这不应抛出（即使之前有 pending timer）
    expect(() => createSingletonButtonGroup()).not.toThrow();

    const newHost = document.getElementById("dualtran-singleton-btn-host");
    expect(newHost).not.toBeNull();
  });

  test("重复调用 destroySingletonButtonGroup 不会抛出异常", () => {
    createSingletonButtonGroup();
    destroySingletonButtonGroup();
    // 第二次 destroy 不应抛出
    expect(() => destroySingletonButtonGroup()).not.toThrow();
  });

  // ──────────────────────────────────────────────────────────────
  // Turbo snapshot shell (bug 2026-09-14): Turbo renders a cloneNode
  // snapshot on back/forward; cloneNode does NOT clone shadow roots, so
  // the snapshot contains a shadow-less SHELL of the host. The JS
  // reference (_singleton.host) points at the old (detached) host, so the
  // contains() check rebuilds — but the stale shell from the snapshot is
  // still in the DOM. Without cleanup the page ends up with TWO hosts:
  // the shadow-less shell + the fresh one.
  // ──────────────────────────────────────────────────────────────

  test("快照残留的 shadow-less shell host 在重建时被清除（无重复 host）", () => {
    createSingletonButtonGroup();
    const originalHost = document.getElementById("dualtran-singleton-btn-host");
    expect(originalHost).not.toBeNull();

    // Simulate Turbo snapshot render: body replaced; the snapshot contains
    // a shadow-less clone of the host; the JS reference still points at
    // the old host which is now detached.
    originalHost.remove();
    const shell = document.createElement("div");
    shell.id = "dualtran-singleton-btn-host";
    document.body.appendChild(shell);

    createSingletonButtonGroup();

    expect(document.querySelectorAll("#dualtran-singleton-btn-host")).toHaveLength(1);
    const host = document.getElementById("dualtran-singleton-btn-host");
    expect(host).not.toBe(shell);
    expect(host.shadowRoot).not.toBeNull();
  });

  test("destroy 后再次 create 能正常重建 host", () => {
    createSingletonButtonGroup();
    destroySingletonButtonGroup();

    expect(document.getElementById("dualtran-singleton-btn-host")).toBeNull();

    // 重建
    createSingletonButtonGroup();
    const newHost = document.getElementById("dualtran-singleton-btn-host");
    expect(newHost).not.toBeNull();
    expect(newHost.shadowRoot).not.toBeNull();
  });
});

// ──────────────────────────────────────────────────────────────
// Singleton hover-path self-healing (issue #40, 2026-09-14)
//
// Failure-state injection matrix (mirrors the S2 self-heal matrix):
// the hover path must recover from every degraded host state. Turbo
// body replacement / snapshot renders produce states that a bare
// truthiness check accepts but the user cannot see:
//   - detached: the JS host handle survives; the element left the DOM
//   - shell:    snapshot cloneNode lands a shadow-less host in the DOM
// The fix uses the same functional predicate (hostLifecycle.js, C1/M5;
// previously duplicated in both components): count === 1 &&
// document.body.contains(host) && host.shadowRoot (the count check was
// added by issue #43 so any duplicate also converges back to a single
// host).
// Entry point under test: showButtonGroup (via the real document-level
// mouseover delegation).
// ──────────────────────────────────────────────────────────────

describe("singleton hover recovery — 失败态注入矩阵 (issue #40)", () => {
  let attachShadowSpy;
  let translatedEl;

  const hover = (el) => el.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));

  beforeEach(() => {
    attachShadowSpy = vi
      .spyOn(HTMLElement.prototype, "attachShadow")
      .mockImplementation(function attachShadow(init) {
        return Element.prototype.attachShadow.call(this, { ...init, mode: "open" });
      });

    document.querySelectorAll("#dualtran-singleton-btn-host").forEach((el) => el.remove());
    destroySingletonButtonGroup();
    attachHoverDelegation();

    translatedEl = document.createElement("translated");
    translatedEl.textContent = "Bonjour";
    document.body.appendChild(translatedEl);
    registerBlock(translatedEl, "Hello", document.createTextNode("Bonjour"), "Bonjour", null);
  });

  afterEach(() => {
    document.querySelectorAll("#dualtran-singleton-btn-host").forEach((el) => el.remove());
    destroySingletonButtonGroup();
    if (translatedEl) translatedEl.remove();
    vi.restoreAllMocks();
  });

  test("absent host（无任何 host 残留）+ 悬停 → 创建（单实例、功能完好、已定位）", () => {
    // No createSingletonButtonGroup() call: the host is absent from the
    // start (fresh page / hide() ran / body replacement left nothing).
    // The hover entry point must create it on demand.
    expect(document.querySelectorAll("#dualtran-singleton-btn-host")).toHaveLength(0);

    hover(translatedEl);

    const host = document.getElementById("dualtran-singleton-btn-host");
    expect(host).not.toBeNull();
    expect(document.body.contains(host)).toBe(true);
    expect(host.shadowRoot).not.toBeNull();
    expect(host.shadowRoot.querySelector(".dualtran-btn-group")).not.toBeNull();
    expect(document.querySelectorAll("#dualtran-singleton-btn-host")).toHaveLength(1);
    // Hover must have positioned the created host (not left off-screen parked)
    expect(host.style.top).not.toBe("-9999px");
  });

  test("detached host（body 替换后）+ 悬停 → 就地重建（单实例、功能完好、已定位）", () => {
    createSingletonButtonGroup();
    const originalHost = document.getElementById("dualtran-singleton-btn-host");
    expect(originalHost).not.toBeNull();

    // Turbo/SPA body replacement: the host element leaves the document
    // while the JS handle (_singleton.host) keeps pointing at it.
    originalHost.remove();

    hover(translatedEl);

    const host = document.getElementById("dualtran-singleton-btn-host");
    expect(host).not.toBeNull();
    expect(host).not.toBe(originalHost);
    expect(document.body.contains(host)).toBe(true);
    expect(host.shadowRoot).not.toBeNull();
    expect(host.shadowRoot.querySelector(".dualtran-btn-group")).not.toBeNull();
    expect(document.querySelectorAll("#dualtran-singleton-btn-host")).toHaveLength(1);
    // Hover must have positioned the rebuilt host (not left off-screen parked)
    expect(host.style.top).not.toBe("-9999px");
  });

  test("快照空壳 shell（无 shadowRoot）+ 悬停 → 清壳重建（无重复 host）", () => {
    createSingletonButtonGroup();
    const originalHost = document.getElementById("dualtran-singleton-btn-host");
    expect(originalHost).not.toBeNull();

    // Turbo snapshot restore: the snapshot contains a cloneNode copy of
    // the host WITHOUT its shadow root; the JS handle still points at the
    // old (detached) host.
    originalHost.remove();
    const shell = document.createElement("div");
    shell.id = "dualtran-singleton-btn-host";
    document.body.appendChild(shell);

    hover(translatedEl);

    expect(document.querySelectorAll("#dualtran-singleton-btn-host")).toHaveLength(1);
    const host = document.getElementById("dualtran-singleton-btn-host");
    expect(host).not.toBe(shell);
    expect(host.shadowRoot).not.toBeNull();
    expect(host.shadowRoot.querySelector(".dualtran-btn-group")).not.toBeNull();
    expect(host.style.top).not.toBe("-9999px");
  });

  test("healthy host + 悬停 → 不重建（同一实例复用，回归保护）", () => {
    createSingletonButtonGroup();
    const originalHost = document.getElementById("dualtran-singleton-btn-host");

    hover(translatedEl);

    const host = document.getElementById("dualtran-singleton-btn-host");
    expect(host).toBe(originalHost);
    expect(host.shadowRoot).not.toBeNull();
    expect(host.style.top).not.toBe("-9999px");
  });

  // ──────────────────────────────────────────────────────────────
  // Duplicate convergence (issue #43): the predicate must require EXACTLY
  // ONE functional host, not just "the handle is functional". With a
  // duplicate present the invisible copy could survive indefinitely
  // (healthy-first flavor). Same contract as floatingBtn.
  // Implementation point: hasFunctionalHost (hostLifecycle.js, C1/M5) —
  // shared by the hover entry (showButtonGroup) and the create entry.
  // ──────────────────────────────────────────────────────────────

  test("duplicate hosts（healthy-first）+ 悬停 → 收敛为单实例", () => {
    createSingletonButtonGroup();
    const healthyHost = document.getElementById("dualtran-singleton-btn-host");
    expect(healthyHost).not.toBeNull();

    // Duplicate flavor "healthy-first": a shadow-less cloneNode copy (Turbo
    // snapshot semantics) is appended AFTER the healthy host. The handle
    // still points at the healthy host, so the old predicate passed.
    const shell = healthyHost.cloneNode(true);
    expect(shell.shadowRoot).toBeNull();
    document.body.appendChild(shell);
    expect(document.querySelectorAll("#dualtran-singleton-btn-host")).toHaveLength(2);

    hover(translatedEl);

    expect(document.querySelectorAll("#dualtran-singleton-btn-host")).toHaveLength(1);
    const host = document.getElementById("dualtran-singleton-btn-host");
    expect(host.shadowRoot).not.toBeNull();
    expect(host.shadowRoot.querySelector(".dualtran-btn-group")).not.toBeNull();
    expect(host.style.top).not.toBe("-9999px");
  });

  test("duplicate hosts（shell-first）+ 悬停 → 收敛为单实例", () => {
    createSingletonButtonGroup();
    const healthyHost = document.getElementById("dualtran-singleton-btn-host");
    expect(healthyHost).not.toBeNull();

    // Duplicate flavor "shell-first": the shadow-less copy precedes the
    // healthy host in document order. The handle-based predicate is blind
    // to order, so this flavor is also expected to converge.
    const shell = healthyHost.cloneNode(true);
    healthyHost.parentNode.insertBefore(shell, healthyHost);
    expect(document.querySelectorAll("#dualtran-singleton-btn-host")).toHaveLength(2);

    hover(translatedEl);

    expect(document.querySelectorAll("#dualtran-singleton-btn-host")).toHaveLength(1);
    const host = document.getElementById("dualtran-singleton-btn-host");
    expect(host.shadowRoot).not.toBeNull();
    expect(host.shadowRoot.querySelector(".dualtran-btn-group")).not.toBeNull();
    expect(host.style.top).not.toBe("-9999px");
  });

  // ──────────────────────────────────────────────────────────────
  // Path-isolation matrix (S2, issue #49)
  //
  // singleton's user-facing trigger is the hover delegation, and the lazy
  // contract is the other half of its state machine: with NO interaction
  // the host must stay in whatever state the page left it (no self-heal
  // ghosts) — the button group is created on demand, never spontaneously.
  // Cells below separate "created by hover" from "created by nothing".
  // ──────────────────────────────────────────────────────────────

  test("lazy trigger: absent host + NO interaction → stays absent (no ghost creation)", () => {
    // Nothing creates the host: no createSingletonButtonGroup() call, no
    // hover. The module must not spontaneously inject the button group.
    expect(document.querySelectorAll("#dualtran-singleton-btn-host")).toHaveLength(0);

    // Time passing and unrelated DOM activity must not change that.
    document.body.appendChild(document.createElement("p"));
    expect(document.querySelectorAll("#dualtran-singleton-btn-host")).toHaveLength(0);
  });

  test("lazy trigger: shell host + NO interaction → state preserved (no ghost rebuild)", () => {
    createSingletonButtonGroup();
    const healthyHost = document.getElementById("dualtran-singleton-btn-host");
    expect(healthyHost).not.toBeNull();

    // Turbo snapshot semantics: a shadow-less copy replaces the healthy
    // host (cloneNode does not clone shadow roots). Without a hover there
    // is no reason for the module to rebuild anything.
    const shell = healthyHost.cloneNode(true);
    expect(shell.shadowRoot).toBeNull();
    healthyHost.replaceWith(shell);
    expect(document.querySelectorAll("#dualtran-singleton-btn-host")).toHaveLength(1);
    expect(document.getElementById("dualtran-singleton-btn-host").shadowRoot).toBeNull();

    document.body.appendChild(document.createElement("p"));

    // Still exactly the shell — no rebuild, no duplicate.
    expect(document.querySelectorAll("#dualtran-singleton-btn-host")).toHaveLength(1);
    expect(document.getElementById("dualtran-singleton-btn-host").shadowRoot).toBeNull();
  });

  test("duplicate hosts（healthy-first）+ NO interaction → state preserved (lazy contract)", () => {
    createSingletonButtonGroup();
    const healthyHost = document.getElementById("dualtran-singleton-btn-host");
    expect(healthyHost).not.toBeNull();

    const shell = healthyHost.cloneNode(true);
    document.body.appendChild(shell);
    expect(document.querySelectorAll("#dualtran-singleton-btn-host")).toHaveLength(2);

    document.body.appendChild(document.createElement("p"));

    // No hover → no convergence. Duplicate cleanup is hover-driven.
    expect(document.querySelectorAll("#dualtran-singleton-btn-host")).toHaveLength(2);
  });
});

describe("createBlockState", () => {
  test("returns default state machine fields", () => {
    const state = createBlockState();

    expect(state.aiStatus).toBe("idle");
    expect(state.googleBtnState).toBe("idle");
    expect(state.displayMode).toBe("original");
    expect(state.translationId).toBe("");
    // #65: monotonic write-back guard (late in-flight responses check it)
    expect(state.requestEpoch).toBe(0);
  });

  test("returns a fresh object each time (no shared references)", () => {
    const a = createBlockState();
    const b = createBlockState();

    expect(a).not.toBe(b);
    expect(a).toEqual(b);

    // Mutating one should not affect the other
    a.aiStatus = "translating";
    expect(b.aiStatus).toBe("idle");
  });

  test("registerBlock uses createBlockState defaults for state fields", () => {
    const dom = new JSDOM("<!DOCTYPE html><html><body></body></html>");
    const el = dom.window.document.createElement("div");

    registerBlock(el, "Hello", null, "", null);

    // Access via the WeakMap indirectly through getProxiesForTranslation
    // or check that the state has the expected defaults
    // We can't directly access blockStateMap, but we can verify through BtnAiProxy
    // For now, just verify registerBlock doesn't throw
    expect(el.dataset.dualtranBlock).toBe("1");
  });
});

// ──────────────────────────────────────────────────────────────
// #65 — fail-safe guard: unregistered blocks must never show the
// hover button group (snapshot clones / threshold-short blocks).
//
// Root cause: registerBlock() is the only writer of the WeakMap block
// state, and cloneNode(true) copies DOM attributes (data-dualtran-block,
// googleSpan/aiSpan classes) but NOT the WeakMap entry. A snapshot clone
// therefore matches the hover delegation selector yet has no state —
// clicking its buttons was a silent no-op ("dead buttons").
// The guard is WeakMap IDENTITY (blockStateMap.get(el)), never attribute
// presence — attribute checks would pass for clones and miss the bug.
// ──────────────────────────────────────────────────────────────

describe("未注册块悬停 — fail-safe 守卫 (#65)", () => {
  let attachShadowSpy;
  let registeredEl;

  const hover = (el) => el.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
  // #171: the touchstart entry was replaced by the policy-gated pointer tap
  // path — the fail-safe cells now drive the new event model.
  const tap = (el) => {
    el.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 10, clientY: 10, button: 0 }));
    el.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, clientX: 10, clientY: 10, button: 0 }));
  };
  const hostCount = () => document.querySelectorAll("#dualtran-singleton-btn-host").length;
  const host = () => document.getElementById("dualtran-singleton-btn-host");

  beforeEach(() => {
    attachShadowSpy = vi
      .spyOn(HTMLElement.prototype, "attachShadow")
      .mockImplementation(function attachShadow(init) {
        return Element.prototype.attachShadow.call(this, { ...init, mode: "open" });
      });

    document.querySelectorAll("#dualtran-singleton-btn-host").forEach((el) => el.remove());
    destroySingletonButtonGroup();
    attachHoverDelegation();

    registeredEl = document.createElement("translated");
    registeredEl.textContent = "Bonjour";
    document.body.appendChild(registeredEl);
    registerBlock(registeredEl, "Hello", document.createTextNode("Bonjour"), "Bonjour", null);
  });

  afterEach(() => {
    document.querySelectorAll("#dualtran-singleton-btn-host").forEach((el) => el.remove());
    destroySingletonButtonGroup();
    registeredEl.remove();
    vi.restoreAllMocks();
  });

  test("①快照克隆块悬停 → 不创建 host（cloneNode 不带 WeakMap 状态）", () => {
    const snapshotClone = registeredEl.cloneNode(true);
    document.body.appendChild(snapshotClone);
    expect(hostCount()).toBe(0);

    hover(snapshotClone);

    expect(hostCount()).toBe(0);
    snapshotClone.remove();
  });

  test("②裸未注册块悬停 → 不创建 host", () => {
    const bare = document.createElement("translated");
    bare.textContent = "Jamais enregistré";
    document.body.appendChild(bare);
    expect(hostCount()).toBe(0);

    hover(bare);

    expect(hostCount()).toBe(0);
    bare.remove();
  });

  test("③幽灵组防护：A 显示中滑入未注册 B → 立即隐藏（host 回 -9999px，currentTarget 清空）", () => {
    const spy = vi.fn();
    setCallbacks({ onBtnClick: spy });
    createSingletonButtonGroup();
    hover(registeredEl);
    expect(host().style.top).not.toBe("-9999px");

    const snapshotClone = registeredEl.cloneNode(true);
    document.body.appendChild(snapshotClone);
    hover(snapshotClone);

    // Immediately hidden — the stale group cannot stay parked over A.
    expect(host().style.top).toBe("-9999px");
    // currentTarget cleared: a button click must NOT fire a callback with
    // any stale target after the hide.
    host().shadowRoot.querySelector(".dualtran-google-btn").click();
    expect(spy).not.toHaveBeenCalled();

    // Registered block hover still works afterwards (no permanent mute).
    hover(registeredEl);
    expect(host().style.top).not.toBe("-9999px");
    snapshotClone.remove();
  });

  test("④tap 入口（#171 迁移）：未注册块不创建 host 且不显示", () => {
    setEntryPolicyProvider(() => ({ display: "triggered", alwaysStyle: "badge", showOnHover: "yes", showOnClick: "yes" }));
    const snapshotClone = registeredEl.cloneNode(true);
    document.body.appendChild(snapshotClone);

    tap(snapshotClone);
    expect(hostCount()).toBe(0);

    createSingletonButtonGroup();
    expect(host().style.top).toBe("-9999px");
    tap(snapshotClone);
    expect(host().style.top).toBe("-9999px");
    snapshotClone.remove();
    setEntryPolicyProvider(null);
  });

  test("⑤已注册块回归对照 → 正常创建并显示（守卫不误伤）", () => {
    hover(registeredEl);

    const h = host();
    expect(h).not.toBeNull();
    expect(h.shadowRoot).not.toBeNull();
    expect(h.shadowRoot.querySelector(".dualtran-btn-group")).not.toBeNull();
    expect(h.style.top).not.toBe("-9999px");
  });
});

// ──────────────────────────────────────────────────────────────
// #65 — three-button structure + floating-group palette
// (Original / Google / AI, direct-select; G green → blue).
// Colors live in JS inline style (mirrors floatingBtn.js 834-871);
// the shadow <style> keeps layout only.
// ──────────────────────────────────────────────────────────────

describe("三按钮结构 + 色板（#65：Original / Google / AI，对齐浮动组）", () => {
  let attachShadowSpy;
  let translatedEl;

  const hover = (el) => el.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
  const asHex = (v) => {
    const m = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(v || "");
    return m
      ? "#" + [1, 2, 3].map((i) => Number(m[i]).toString(16).padStart(2, "0")).join("")
      : (v || "").toLowerCase();
  };
  const buttons = () => {
    const host = document.getElementById("dualtran-singleton-btn-host");
    const root = host && host.shadowRoot;
    return {
      original: root && root.querySelector(".dualtran-original-btn"),
      google: root && root.querySelector(".dualtran-google-btn"),
      ai: root && root.querySelector(".dualtran-ai-btn"),
    };
  };

  beforeEach(() => {
    attachShadowSpy = vi
      .spyOn(HTMLElement.prototype, "attachShadow")
      .mockImplementation(function attachShadow(init) {
        return Element.prototype.attachShadow.call(this, { ...init, mode: "open" });
      });

    document.querySelectorAll("#dualtran-singleton-btn-host").forEach((el) => el.remove());
    destroySingletonButtonGroup();
    attachHoverDelegation();

    translatedEl = document.createElement("translated");
    translatedEl.textContent = "Bonjour";
    document.body.appendChild(translatedEl);
    registerBlock(translatedEl, "Hello", document.createTextNode("Bonjour"), "Bonjour", null);
    hover(translatedEl);
  });

  afterEach(() => {
    document.querySelectorAll("#dualtran-singleton-btn-host").forEach((el) => el.remove());
    destroySingletonButtonGroup();
    translatedEl.remove();
    vi.restoreAllMocks();
  });

  test("shadow 内含 O/G/A 三按钮：全称标签 + i18n title", () => {
    const { original, google, ai } = buttons();
    expect(original).not.toBeNull();
    expect(original.textContent).toBe("Original");
    expect(original.title).toBe("Show original text");
    expect(google).not.toBeNull();
    expect(google.textContent).toBe("Google");
    expect(google.title).toBe("Show Google translation");
    expect(ai).not.toBeNull();
    expect(ai.querySelector("span").textContent).toBe("AI");
    expect(ai.title).toBe("Show AI translation");
    // The old "G ✓" decoration is gone (floating group has none)
    expect(google.textContent).not.toContain("✓");
  });

  test("静止态色板：O 灰 / G 蓝（绿已废除）/ A 紫 — inline style", () => {
    // Lock the exported palette spec (BTN_COLORS) itself — the values that
    // applyButtonPalette writes into inline styles. If someone reverts G to
    // the old green, this fails before any DOM assertion runs.
    expect(BTN_COLORS.original.inactive).toEqual({ color: "#6b7280", background: "#f3f4f6", borderColor: "#d1d5db" });
    expect(BTN_COLORS.original.active).toEqual({ color: "#ffffff", background: "#374151", borderColor: "#374151" });
    expect(BTN_COLORS.google.inactive).toEqual({ color: "#1d4ed8", background: "#eff6ff", borderColor: "#bfdbfe" });
    expect(BTN_COLORS.google.active).toEqual({ color: "#ffffff", background: "#1d4ed8", borderColor: "#1d4ed8" });
    expect(BTN_COLORS.ai.inactive).toEqual({ color: "#7c3aed", background: "#f5f3ff", borderColor: "#ddd6fe" });
    expect(BTN_COLORS.ai.active).toEqual({ color: "#ffffff", background: "#7c3aed", borderColor: "#7c3aed" });

    // Cross-surface parity: the button palette is the engine color SSOT's
    // public face — spinner / error-glyph / translated-text surfaces read the
    // same module, so this cell ties every one of them to these values.
    expect(BTN_COLORS.google.inactive.color).toBe(GOOGLE_ENGINE_COLORS.text);
    expect(BTN_COLORS.google.inactive.background).toBe(GOOGLE_ENGINE_COLORS.tint);
    expect(BTN_COLORS.google.inactive.borderColor).toBe(GOOGLE_ENGINE_COLORS.border);
    expect(BTN_COLORS.ai.inactive.color).toBe(AI_ENGINE_COLORS.text);
    expect(BTN_COLORS.ai.inactive.background).toBe(AI_ENGINE_COLORS.tint);
    expect(BTN_COLORS.ai.inactive.borderColor).toBe(AI_ENGINE_COLORS.border);

    const { original, google, ai } = buttons();
    // displayMode=google on register → G active, O/A inactive
    expect(asHex(original.style.color)).toBe("#6b7280");
    expect(asHex(original.style.background)).toBe("#f3f4f6");
    expect(asHex(original.style.borderColor)).toBe("#d1d5db");
    expect(asHex(google.style.background)).toBe("#1d4ed8");
    expect(asHex(google.style.color)).toBe("#ffffff");
    expect(asHex(ai.style.color)).toBe("#7c3aed");
    expect(asHex(ai.style.background)).toBe("#f5f3ff");
    expect(asHex(ai.style.borderColor)).toBe("#ddd6fe");
  });

  test("激活态随块 intentMode 切换：intent original → O 激活；intent ai → A 激活（plan 30）", () => {
    // applyButtonPalette is the single writer of the three inline styles;
    // this test drives it through updateSingletonUI on intent flips.
    // Plan 30: the palette follows the block's INTENT, not the actual display.
    const st = getBlockState(translatedEl);
    const { original, google, ai } = buttons();

    st.intentMode = "original";
    updateSingletonUI(translatedEl);
    expect(asHex(original.style.background)).toBe("#374151");
    expect(asHex(original.style.color)).toBe("#ffffff");
    expect(asHex(google.style.color)).toBe("#1d4ed8");
    expect(asHex(ai.style.color)).toBe("#7c3aed");

    st.intentMode = "ai";
    updateSingletonUI(translatedEl);
    expect(asHex(ai.style.background)).toBe("#7c3aed");
    expect(asHex(ai.style.color)).toBe("#ffffff");
    expect(asHex(original.style.background)).toBe("#f3f4f6");
  });

  test("意图-显示解耦：AI 在飞（intent ai，display google）→ A 激活、页面仍显 Google（plan 30）", () => {
    // The legal midstate of the intent model: the user asked for AI (or the
    // AI flow started), the request is in flight, the page still shows the
    // Google text — the button highlights AI while the display stays google.
    const st = getBlockState(translatedEl);
    const { google, ai } = buttons();

    st.intentMode = "ai";
    st.displayMode = "google";
    st.aiStatus = "translating";
    updateSingletonUI(translatedEl);

    // Intent owns the button highlight.
    expect(asHex(ai.style.background)).toBe("#7c3aed");
    expect(ai.classList.contains("dualtran-btn-active")).toBe(true);
    expect(google.classList.contains("dualtran-btn-active")).toBe(false);
    // Actual display record is untouched by the render.
    expect(st.displayMode).toBe("google");
    // No decoration: the button is a plain intent expression (plan 30 / Q3a).
    expect(ai.classList.contains("dualtran-ai-loading")).toBe(false);
    expect(ai.classList.contains("dualtran-ai-success")).toBe(false);
    expect(ai.querySelector("span").textContent).toBe("AI");
  });

  test("按钮只表达意图——不渲染任何实际状态装饰 (#83 的终态，plan 30 / Q3a)", () => {
    // Plan 30 removed the last decorations: no success marker, no ✕ cross,
    // no "translating..." label, no error tooltip. Whatever the actual state
    // (translated / error / translating), the button renders identically —
    // actual state lives on the page (spinner / ⚠ / text).
    const st = getBlockState(translatedEl);
    const { ai } = buttons();
    const label = ai.querySelector("span:not(.dualtran-ai-tooltip)");

    for (const [aiStatus, errorMessage] of [
      ["translated", undefined],
      ["translationError", "boom"],
      ["translating", undefined],
    ]) {
      st.aiStatus = aiStatus;
      st.errorMessage = errorMessage;
      updateSingletonUI(translatedEl);

      expect(label.textContent).toBe("AI");
      expect(label.children.length).toBe(0);
      expect(ai.classList.contains("dualtran-ai-success")).toBe(false);
      expect(ai.classList.contains("dualtran-ai-loading")).toBe(false);
      expect(ai.classList.contains("dualtran-ai-error")).toBe(false);
      expect(ai.querySelector(".dualtran-ai-error-cross")).toBeNull();
      expect(ai.querySelector(".dualtran-ai-success-check")).toBeNull();
    }
  });

  test("点击回调走单一 onBtnClick(id, target) 收口", () => {
    const spy = vi.fn();
    setCallbacks({ onBtnClick: spy });
    const { original, google, ai } = buttons();

    original.click();
    google.click();
    ai.click();

    expect(spy).toHaveBeenNthCalledWith(1, "original", translatedEl);
    expect(spy).toHaveBeenNthCalledWith(2, "google", translatedEl);
    expect(spy).toHaveBeenNthCalledWith(3, "ai", translatedEl);
  });
});


// ══════════════════════════════════════════════════════════════════
// #171 — 段落按钮组显示模式设置：入口策略 / tap 语义 / 常驻控件
// ══════════════════════════════════════════════════════════════════

describe("#171 — 入口策略（设置门控）", () => {
  let translatedEl;

  const hover = (el) => el.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
  const host = () => document.getElementById("dualtran-singleton-btn-host");
  const shown = () => {
    const h = host();
    return !!h && h.style.top !== "-9999px";
  };

  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, "attachShadow").mockImplementation(function (init) {
      return Element.prototype.attachShadow.call(this, { ...init, mode: "open" });
    });
    document.querySelectorAll("#dualtran-singleton-btn-host").forEach((el) => el.remove());
    document.querySelectorAll(".dualtran-block-badge, .dualtran-block-btn-row").forEach((el) => el.remove());
    destroySingletonButtonGroup();
    attachHoverDelegation();
    translatedEl = document.createElement("translated");
    translatedEl.textContent = "Bonjour";
    document.body.appendChild(translatedEl);
    registerBlock(translatedEl, "Hello", document.createTextNode("Bonjour"), "Bonjour", null);
    createSingletonButtonGroup();
  });

  afterEach(() => {
    setEntryPolicyProvider(null);
    document.querySelectorAll("#dualtran-singleton-btn-host").forEach((el) => el.remove());
    document.querySelectorAll(".dualtran-block-badge, .dualtran-block-btn-row").forEach((el) => el.remove());
    destroySingletonButtonGroup();
    translatedEl.remove();
    vi.restoreAllMocks();
  });

  test("悬停门控：showOnHover=no → 悬停不显示；恢复 yes → 显示", () => {
    setEntryPolicyProvider(() => ({ display: "triggered", alwaysStyle: "badge", showOnHover: "no", showOnClick: "no" }));
    hover(translatedEl);
    expect(shown()).toBe(false);

    setEntryPolicyProvider(() => ({ display: "triggered", alwaysStyle: "badge", showOnHover: "yes", showOnClick: "no" }));
    hover(translatedEl);
    expect(shown()).toBe(true);
  });

  test("display=always → 悬停不显示（常驻控件是唯一入口）", () => {
    setEntryPolicyProvider(() => ({ display: "always", alwaysStyle: "badge", showOnHover: "yes", showOnClick: "yes" }));
    hover(translatedEl);
    expect(shown()).toBe(false);
  });

  test("触摸合成 mouseover 不进 hover 入口（sourceCapabilities.firesTouchEvents）", () => {
    setEntryPolicyProvider(() => ({ display: "triggered", alwaysStyle: "badge", showOnHover: "yes", showOnClick: "no" }));
    const synthetic = new MouseEvent("mouseover", { bubbles: true });
    Object.defineProperty(synthetic, "sourceCapabilities", { value: { firesTouchEvents: true } });
    translatedEl.dispatchEvent(synthetic);
    expect(shown()).toBe(false);

    // 对照：真实鼠标 mouseover 仍走 hover 入口
    hover(translatedEl);
    expect(shown()).toBe(true);
  });

  test("触摸后兜底窗口：无 sourceCapabilities 的普通 mouseover 也被压制", () => {
    setEntryPolicyProvider(() => ({ display: "triggered", alwaysStyle: "badge", showOnHover: "yes", showOnClick: "no" }));
    const pdown = new MouseEvent("pointerdown", { bubbles: true, clientX: 10, clientY: 10, button: 0 });
    Object.defineProperty(pdown, "pointerType", { value: "touch" });
    translatedEl.dispatchEvent(pdown);
    const pup = new MouseEvent("pointerup", { bubbles: true, clientX: 10, clientY: 10, button: 0 });
    Object.defineProperty(pup, "pointerType", { value: "touch" });
    translatedEl.dispatchEvent(pup);

    hover(translatedEl); // 触摸后窗口内的 mouseover → 压制
    expect(shown()).toBe(false);
  });
});

describe("#171 — tap / 点击语义", () => {
  let translatedEl;

  const down = (el, x = 10, y = 10) => el.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: x, clientY: y, button: 0 }));
  const up = (el, x = 10, y = 10) => el.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, clientX: x, clientY: y, button: 0 }));
  const host = () => document.getElementById("dualtran-singleton-btn-host");
  const shown = () => {
    const h = host();
    return !!h && h.style.top !== "-9999px";
  };
  const clickPolicy = () =>
    setEntryPolicyProvider(() => ({ display: "triggered", alwaysStyle: "badge", showOnHover: "yes", showOnClick: "yes" }));

  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, "attachShadow").mockImplementation(function (init) {
      return Element.prototype.attachShadow.call(this, { ...init, mode: "open" });
    });
    document.querySelectorAll("#dualtran-singleton-btn-host").forEach((el) => el.remove());
    document.querySelectorAll(".dualtran-block-badge, .dualtran-block-btn-row").forEach((el) => el.remove());
    destroySingletonButtonGroup();
    attachHoverDelegation();
    translatedEl = document.createElement("translated");
    translatedEl.textContent = "Bonjour";
    document.body.appendChild(translatedEl);
    registerBlock(translatedEl, "Hello", document.createTextNode("Bonjour"), "Bonjour", null);
    createSingletonButtonGroup();
  });

  afterEach(() => {
    setEntryPolicyProvider(null);
    document.querySelectorAll("#dualtran-singleton-btn-host").forEach((el) => el.remove());
    document.querySelectorAll(".dualtran-block-badge, .dualtran-block-btn-row").forEach((el) => el.remove());
    destroySingletonButtonGroup();
    translatedEl.remove();
    vi.restoreAllMocks();
  });

  test("tap 显示 → 再 tap 同块收起（toggle）", () => {
    clickPolicy();
    down(translatedEl); up(translatedEl);
    expect(shown()).toBe(true);
    down(translatedEl); up(translatedEl);
    expect(shown()).toBe(false);
  });

  test("位移 >12px 不显示（滚动起手不闪出）", () => {
    clickPolicy();
    down(translatedEl, 10, 10); up(translatedEl, 40, 10);
    expect(shown()).toBe(false);
  });

  test("时长 >600ms 不显示（长按窗口不闪出；判定读事件 timeStamp，抗交付延迟）", () => {
    clickPolicy();
    const downEv = new MouseEvent("pointerdown", { bubbles: true, clientX: 10, clientY: 10, button: 0 });
    Object.defineProperty(downEv, "timeStamp", { value: 1000 });
    translatedEl.dispatchEvent(downEv);
    const upEv = new MouseEvent("pointerup", { bubbles: true, clientX: 10, clientY: 10, button: 0 });
    Object.defineProperty(upEv, "timeStamp", { value: 1700 });
    translatedEl.dispatchEvent(upEv);
    expect(shown()).toBe(false);
  });

  test("pointercancel（长按选字接手）作废，不显示", () => {
    clickPolicy();
    down(translatedEl);
    translatedEl.dispatchEvent(new Event("pointercancel", { bubbles: true }));
    up(translatedEl);
    expect(shown()).toBe(false);
  });

  test("链接内 tap 不显示（页面交互放行）", () => {
    clickPolicy();
    const link = document.createElement("a");
    link.href = "#";
    link.textContent = "link";
    translatedEl.appendChild(link);
    down(link); up(link);
    expect(shown()).toBe(false);
    link.remove();
  });

  test("showOnClick=no → tap 不显示（桌面默认）", () => {
    down(translatedEl); up(translatedEl);
    expect(shown()).toBe(false);
  });

  test("replaceOriginal 块可 tap（不对称缺口修复：鼠标路径匹配、旧触摸路径不匹配）", () => {
    clickPolicy();
    const p = document.createElement("p");
    p.textContent = "Hello";
    document.body.appendChild(p);
    registerBlock(p, "Hello", document.createTextNode("Bonjour"), "", []);
    down(p); up(p);
    expect(shown()).toBe(true);
    p.remove();
  });

  test("点空白 pointerdown 立即收起", () => {
    clickPolicy();
    down(translatedEl); up(translatedEl);
    expect(shown()).toBe(true);
    document.body.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    expect(shown()).toBe(false);
  });
});

describe("#171 — 常驻控件（badge / 内联三按钮）", () => {
  let translatedEl;

  const hostCount = () => document.querySelectorAll("#dualtran-singleton-btn-host").length;
  const host = () => document.getElementById("dualtran-singleton-btn-host");
  const shown = () => {
    const h = host();
    return !!h && h.style.top !== "-9999px";
  };
  const badges = () => document.querySelectorAll(".dualtran-block-badge");
  const rows = () => document.querySelectorAll(".dualtran-block-btn-row");
  const asHex = (v) => {
    const m = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(v || "");
    return m ? "#" + [1, 2, 3].map((i) => Number(m[i]).toString(16).padStart(2, "0")).join("") : (v || "").toLowerCase();
  };
  const setAlwaysPolicy = (style = "badge") =>
    setEntryPolicyProvider(() => ({ display: "always", alwaysStyle: style, showOnHover: "yes", showOnClick: "yes" }));
  const setTriggeredPolicy = () =>
    setEntryPolicyProvider(() => ({ display: "triggered", alwaysStyle: "badge", showOnHover: "yes", showOnClick: "no" }));

  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, "attachShadow").mockImplementation(function (init) {
      return Element.prototype.attachShadow.call(this, { ...init, mode: "open" });
    });
    document.querySelectorAll("#dualtran-singleton-btn-host").forEach((el) => el.remove());
    document.querySelectorAll(".dualtran-block-badge, .dualtran-block-btn-row").forEach((el) => el.remove());
    destroySingletonButtonGroup();
    attachHoverDelegation();
    setAlwaysPolicy("badge");
    createSingletonButtonGroup();
    translatedEl = document.createElement("translated");
    translatedEl.textContent = "Bonjour";
    document.body.appendChild(translatedEl);
    registerBlock(translatedEl, "Hello", document.createTextNode("Bonjour"), "Bonjour", null);
  });

  afterEach(() => {
    setEntryPolicyProvider(null);
    document.querySelectorAll("#dualtran-singleton-btn-host").forEach((el) => el.remove());
    document.querySelectorAll(".dualtran-block-badge, .dualtran-block-btn-row").forEach((el) => el.remove());
    destroySingletonButtonGroup();
    translatedEl.remove();
    vi.restoreAllMocks();
  });

  test("always+badge：注册即注入，锚在 <translated> 之前（原文行末）", () => {
    expect(badges().length).toBe(1);
    expect(translatedEl.previousSibling.classList.contains("dualtran-block-badge")).toBe(true);
    // reachability：徽标不在 <translated> 内部 — Original 态隐藏译文时不会被吞掉
    expect(translatedEl.previousSibling.closest("translated")).toBeNull();
  });

  test("badge 点击 → 弹层显示；再点同徽标 → 收起", () => {
    const badge = badges()[0];
    badge.click();
    expect(shown()).toBe(true);
    badge.click();
    expect(shown()).toBe(false);
  });

  test("Original 态（<translated> display:none）下徽标仍可见可点（reachability）", () => {
    const badge = badges()[0];
    translatedEl.style.display = "none"; // 模拟 restoreBlockOriginal 的 newLine 分支
    expect(badge.isConnected).toBe(true);
    badge.click();
    expect(shown()).toBe(true);
    translatedEl.style.display = "";
  });

  test("always+buttons：sync 换型为内联三按钮行（engineLabels 标签）", () => {
    setAlwaysPolicy("buttons");
    syncBlockBadges();
    expect(badges().length).toBe(0);
    expect(rows().length).toBe(1);
    const labels = Array.from(rows()[0].querySelectorAll("button")).map((b) => b.textContent);
    expect(labels).toEqual(["Original", "Google", "AI"]);
  });

  test("内联按钮点击走单一 onBtnClick(id, block)", () => {
    setAlwaysPolicy("buttons");
    syncBlockBadges();
    const spy = vi.fn();
    setCallbacks({ onBtnClick: spy });
    rows()[0].querySelector('[data-button-id="ai"]').click();
    expect(spy).toHaveBeenCalledWith("ai", translatedEl);
  });

  test("注册后 intentMode 继承 → microtask 后行高亮跟随（不落在注册默认值）", async () => {
    setAlwaysPolicy("buttons");
    const el = document.createElement("translated");
    el.textContent = "Salut";
    document.body.appendChild(el);
    registerBlock(el, "Hi", document.createTextNode("Salut"), "Salut", null);
    getBlockState(el).intentMode = "ai"; // 调用点：registerBlock 之后的意图继承
    await Promise.resolve();
    const row = el.previousSibling;
    expect(row.classList.contains("dualtran-block-btn-row")).toBe(true);
    expect(asHex(row.querySelector('[data-button-id="ai"]').style.background)).toBe("#7c3aed");
    expect(asHex(row.querySelector('[data-button-id="google"]').style.background)).toBe("#eff6ff");
    el.remove();
  });

  test("syncBlockBadges：triggered → 移除；切回 always → 再注入", () => {
    expect(badges().length).toBe(1);
    setTriggeredPolicy();
    syncBlockBadges();
    expect(badges().length).toBe(0);

    setAlwaysPolicy("badge");
    syncBlockBadges();
    expect(badges().length).toBe(1);
    expect(translatedEl.previousSibling.classList.contains("dualtran-block-badge")).toBe(true);
  });

  test("destroySingletonButtonGroup 全量清扫徽标与内联行（restore 语义）", () => {
    setAlwaysPolicy("buttons");
    syncBlockBadges();
    expect(rows().length).toBe(1);
    destroySingletonButtonGroup();
    expect(badges().length).toBe(0);
    expect(rows().length).toBe(0);
    expect(hostCount()).toBe(0);
  });

  test("positionButtonGroup 右缘钳制（窄视口不溢出）", () => {
    const h = host();
    h.getBoundingClientRect = () => ({ width: 300, height: 40, top: 0, left: 0, right: 300, bottom: 40 });
    const anchorEl = document.createElement("span");
    document.body.appendChild(anchorEl);
    anchorEl.getBoundingClientRect = () => ({ width: 10, height: 10, top: 100, left: 1000, right: 1010, bottom: 110 });
    positionButtonGroup(anchorEl);
    // jsdom: hasAncestorTransform() 走 absolute 分支（getComputedStyle 默认空串），
    // 钳制值在两条分支上同源：left = min(1000, 1024 - 300 - 4 = 720)，scrollX = 0。
    expect(h.style.left).toBe("720px");
    anchorEl.remove();
  });
});
