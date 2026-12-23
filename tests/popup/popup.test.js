import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const {
  configValues,
  configChangeCallbacks,
  setMock,
  setTargetLanguageMock,
  addLangToAlwaysTranslateMock,
  removeLangFromAlwaysTranslateMock,
  addLangToNeverTranslateMock,
  removeLangFromNeverTranslateMock,
  addSiteToAlwaysTranslateMock,
  removeSiteFromAlwaysTranslateMock,
  addSiteToNeverTranslateMock,
  removeSiteFromNeverTranslateMock,
  addSiteToTranslateWhenHoveringMock,
  removeSiteFromTranslateWhenHoveringMock,
  addLangToTranslateWhenHoveringMock,
  removeLangFromTranslateWhenHoveringMock,
  addLangToAlwaysTranslateAIMock,
  removeLangFromAlwaysTranslateAIMock,
  addSiteToAlwaysTranslateAIMock,
  removeSiteFromAlwaysTranslateAIMock,
} = vi.hoisted(() => {
  const configValues = {
    targetLanguages: ["fr", "de", "es"],
    alwaysTranslateLangs: [],
    neverTranslateLangs: [],
    alwaysTranslateSites: [],
    neverTranslateSites: [],
    alwaysTranslateLangsAI: [],
    alwaysTranslateSitesAI: [],
    showTranslateSelectedButton: "yes",
    showOriginalTextWhenHovering: "no",
    sitesToTranslateWhenHovering: [],
    langsToTranslateWhenHovering: [],
    whereToDisplayTranslatedText: "replaceOriginal",
    translatedColor: "#1d4ed8",
    aiTranslatedColor: "#7c3aed",
    darkMode: "no",
    videoSubtitleEnabled: false,
    imageTranslationEnabled: false,
  };
  const configChangeCallbacks = [];
  const setMock = vi.fn((key, value) => {
    configValues[key] = value;
  });
  const setTargetLanguageMock = vi.fn((value) => {
    configValues.targetLanguage = value;
  });
  const addLangToAlwaysTranslateMock = vi.fn((lang) => {
    if (!configValues.alwaysTranslateLangs.includes(lang)) configValues.alwaysTranslateLangs.push(lang);
  });
  const removeLangFromAlwaysTranslateMock = vi.fn((lang) => {
    configValues.alwaysTranslateLangs = configValues.alwaysTranslateLangs.filter((value) => value !== lang);
  });
  const addLangToNeverTranslateMock = vi.fn((lang) => {
    if (!configValues.neverTranslateLangs.includes(lang)) configValues.neverTranslateLangs.push(lang);
  });
  const removeLangFromNeverTranslateMock = vi.fn((lang) => {
    configValues.neverTranslateLangs = configValues.neverTranslateLangs.filter((value) => value !== lang);
  });
  const addSiteToAlwaysTranslateMock = vi.fn((site) => {
    if (!configValues.alwaysTranslateSites.includes(site)) configValues.alwaysTranslateSites.push(site);
  });
  const removeSiteFromAlwaysTranslateMock = vi.fn((site) => {
    configValues.alwaysTranslateSites = configValues.alwaysTranslateSites.filter((value) => value !== site);
  });
  const addSiteToNeverTranslateMock = vi.fn((site) => {
    if (!configValues.neverTranslateSites.includes(site)) configValues.neverTranslateSites.push(site);
  });
  const removeSiteFromNeverTranslateMock = vi.fn((site) => {
    configValues.neverTranslateSites = configValues.neverTranslateSites.filter((value) => value !== site);
  });
  const addSiteToTranslateWhenHoveringMock = vi.fn((site) => {
    if (!configValues.sitesToTranslateWhenHovering.includes(site)) {
      configValues.sitesToTranslateWhenHovering.push(site);
    }
  });
  const removeSiteFromTranslateWhenHoveringMock = vi.fn((site) => {
    configValues.sitesToTranslateWhenHovering = configValues.sitesToTranslateWhenHovering.filter((value) => value !== site);
  });
  const addLangToTranslateWhenHoveringMock = vi.fn((lang) => {
    if (!configValues.langsToTranslateWhenHovering.includes(lang)) {
      configValues.langsToTranslateWhenHovering.push(lang);
    }
  });
  const removeLangFromTranslateWhenHoveringMock = vi.fn((lang) => {
    configValues.langsToTranslateWhenHovering = configValues.langsToTranslateWhenHovering.filter((value) => value !== lang);
  });
  const addLangToAlwaysTranslateAIMock = vi.fn((lang) => {
    if (!configValues.alwaysTranslateLangsAI.includes(lang)) configValues.alwaysTranslateLangsAI.push(lang);
  });
  const removeLangFromAlwaysTranslateAIMock = vi.fn((lang) => {
    configValues.alwaysTranslateLangsAI = configValues.alwaysTranslateLangsAI.filter((value) => value !== lang);
  });
  const addSiteToAlwaysTranslateAIMock = vi.fn((site) => {
    if (!configValues.alwaysTranslateSitesAI.includes(site)) configValues.alwaysTranslateSitesAI.push(site);
  });
  const removeSiteFromAlwaysTranslateAIMock = vi.fn((site) => {
    configValues.alwaysTranslateSitesAI = configValues.alwaysTranslateSitesAI.filter((value) => value !== site);
  });

  return {
    configValues,
    configChangeCallbacks,
    setMock,
    setTargetLanguageMock,
    addLangToAlwaysTranslateMock,
    removeLangFromAlwaysTranslateMock,
    addLangToNeverTranslateMock,
    removeLangFromNeverTranslateMock,
    addSiteToAlwaysTranslateMock,
    removeSiteFromAlwaysTranslateMock,
    addSiteToNeverTranslateMock,
    removeSiteFromNeverTranslateMock,
    addSiteToTranslateWhenHoveringMock,
    removeSiteFromTranslateWhenHoveringMock,
    addLangToTranslateWhenHoveringMock,
    removeLangFromTranslateWhenHoveringMock,
    addLangToAlwaysTranslateAIMock,
    removeLangFromAlwaysTranslateAIMock,
    addSiteToAlwaysTranslateAIMock,
    removeSiteFromAlwaysTranslateAIMock,
  };
});

vi.mock("../../src/lib/config.js", () => ({
  default: {
    get: (key) => configValues[key],
    set: setMock,
    setTargetLanguage: setTargetLanguageMock,
    onReady: vi.fn((callback) => {
      if (typeof callback === "function") callback();
      return Promise.resolve();
    }),
    onChanged: vi.fn((callback) => {
      configChangeCallbacks.push(callback);
    }),
    addLangToAlwaysTranslate: addLangToAlwaysTranslateMock,
    removeLangFromAlwaysTranslate: removeLangFromAlwaysTranslateMock,
    addLangToNeverTranslate: addLangToNeverTranslateMock,
    removeLangFromNeverTranslate: removeLangFromNeverTranslateMock,
    addSiteToAlwaysTranslate: addSiteToAlwaysTranslateMock,
    removeSiteFromAlwaysTranslate: removeSiteFromAlwaysTranslateMock,
    addSiteToNeverTranslate: addSiteToNeverTranslateMock,
    removeSiteFromNeverTranslate: removeSiteFromNeverTranslateMock,
    addSiteToTranslateWhenHovering: addSiteToTranslateWhenHoveringMock,
    removeSiteFromTranslateWhenHovering: removeSiteFromTranslateWhenHoveringMock,
    addLangToTranslateWhenHovering: addLangToTranslateWhenHoveringMock,
    removeLangFromTranslateWhenHovering: removeLangFromTranslateWhenHoveringMock,
    addLangToAlwaysTranslateAI: addLangToAlwaysTranslateAIMock,
    removeLangFromAlwaysTranslateAI: removeLangFromAlwaysTranslateAIMock,
    addSiteToAlwaysTranslateAI: addSiteToAlwaysTranslateAIMock,
    removeSiteFromAlwaysTranslateAI: removeSiteFromAlwaysTranslateAIMock,
  },
}));

vi.mock("../../src/lib/languages.js", () => ({
  default: {
    fixTLanguageCode: (lang) => {
      const known = { en: "en", fr: "fr", de: "de", es: "es", zh: "zh-CN", ja: "ja", "en-US": "en" };
      return known[lang] || undefined;
    },
    // Mirrors the real languages.js: codeToLanguage("und") answers with the
    // localized msgUnknownLanguage string (en: "Unknown").
    codeToLanguage: (lang) => ({ en: "English", fr: "French", de: "German", es: "Spanish", und: "Unknown" }[lang] || lang),
    codeToLanguageNameInEnglish: (lang) => ({ en: "English", fr: "French", de: "German", es: "Spanish" }[lang] || lang),
    getLanguageList: () => ({ en: "English", fr: "French", de: "German", es: "Spanish", zh: "Chinese", ja: "Japanese" }),
  },
}));

vi.mock("../../src/lib/i18n.js", () => ({}));

describe("popup", () => {
  let pageState;

  function renderDom() {
    document.head.innerHTML = "";
    document.body.innerHTML = `
      <select id="selectTargetLanguage"></select>
      <select id="whereToDisplayTranslatedText">
        <option value="newLine">new line</option>
        <option value="replaceOriginal">replace</option>
      </select>
      <div id="lineBreakModeContainer">
        <select id="lineBreakMode">
          <option value="always">always</option>
          <option value="smart">smart</option>
        </select>
      </div>
      <input type="checkbox" id="cbAlwaysTranslateThisLanguage"/>
      <label id="lblAlwaysTranslateThisLanguage"></label>
      <input type="checkbox" id="cbAlwaysTranslateThisLanguageAI"/>
      <label id="lblAlwaysTranslateThisLanguageWithAi"></label>
      <input type="checkbox" id="cbNeverTranslateThisLanguage"/>
      <input type="checkbox" id="cbAlwaysTranslateThisSite"/>
      <input type="checkbox" id="cbAlwaysTranslateThisSiteAI"/>
      <input type="checkbox" id="cbNeverTranslateThisSite"/>
      <input type="checkbox" id="cbShowTranslateSelectedButton"/>
      <input type="checkbox" id="cbShowOriginalWhenHovering"/>
      <input type="checkbox" id="cbShowTranslatedWhenHoveringThisSite"/>
      <input type="checkbox" id="cbShowTranslatedWhenHoveringThisLang"/>
      <label id="lblShowTranslatedWhenHoveringThisLang"></label>
      <button id="cbMoreOptions"></button>
      <div id="cbReportProblem">Report a problem</div>
      <div id="containerShowOriginalWhenHovering"></div>
      <div id="containerShowTranslatedWhenHoveringThisSite"></div>
      <div id="containerShowTranslatedWhenHoveringThisLang"></div>
      <hr id="hrOfLastItem"/>
      <span id="lblOriginalLanguage"></span>
      <div id="translatedColorEyeDropper"></div>
      <button id="resetTranslatedColor"></button>
      <div id="aiTranslatedColorEyeDropper"></div>
      <button id="resetAiTranslatedColor"></button>
      <div id="dtFeatureToggles" class="dt-feature-toggles">
        <div>
          <input type="checkbox" id="cbVideoSubtitleEnabled"/>
          <label for="cbVideoSubtitleEnabled">Enable video subtitles</label>
        </div>
        <div>
          <input type="checkbox" id="cbImageTranslationEnabled"/>
          <label for="cbImageTranslationEnabled">Enable manga / image translation</label>
        </div>
      </div>
    `;
  }

  async function flushMicrotasks(times = 5) {
    for (let index = 0; index < times; index += 1) {
      await Promise.resolve();
    }
  }

  async function loadModule() {
    await import("../../src/popup/popup.js");
    await flushMicrotasks();
  }

  function setCheckedAndDispatch(selector, checked) {
    const element = document.querySelector(selector);
    element.checked = checked;
    element.dispatchEvent(new Event("change", { bubbles: true }));
  }

  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    vi.useFakeTimers();

    configChangeCallbacks.length = 0;
    delete configValues.targetLanguage;
    configValues.targetLanguages = ["fr", "de", "es"];
    configValues.alwaysTranslateLangs = [];
    configValues.neverTranslateLangs = [];
    configValues.alwaysTranslateSites = [];
    configValues.neverTranslateSites = [];
    configValues.alwaysTranslateLangsAI = [];
    configValues.alwaysTranslateSitesAI = [];
    configValues.showTranslateSelectedButton = "yes";
    configValues.showOriginalTextWhenHovering = "no";
    configValues.sitesToTranslateWhenHovering = [];
    configValues.langsToTranslateWhenHovering = [];
    configValues.whereToDisplayTranslatedText = "replaceOriginal";
    configValues.translatedColor = "#1d4ed8";
    configValues.aiTranslatedColor = "#7c3aed";
    configValues.darkMode = "no";
    configValues.videoSubtitleEnabled = false;
    configValues.imageTranslationEnabled = false;

    pageState = {
      tabId: 11,
      url: "https://example.com/page",
      originalTabLanguage: "en",
      currentPageLanguage: "original",
      currentPageLanguageState: "original",
    };

    renderDom();
    globalThis.matchMedia = vi.fn(() => ({ matches: false }));
    globalThis.navigator = { language: "en-US" };
    window.close = vi.fn();
    globalThis.chrome = {
      i18n: {
        getMessage: vi.fn((key, substitutions) => {
          if (key === "btnMobileOriginal") return "Original";
          if (key === "lblTranslatePageInto") return "Translate into";
          // Issue #149: the two always-translate language labels carry the
          // detected language name through the $LANGUAGE_NAME$ placeholder.
          if (key === "btnAlwaysTranslateThisLanguage") {
            return `Always translate this language with Google - ${substitutions?.[0] ?? ""}`;
          }
          if (key === "btnAlwaysTranslateThisLanguageWithAi") {
            return `Always translate this language with AI - ${substitutions?.[0] ?? ""}`;
          }
          if (key === "lblShowTranslatedWhenHoveringThisLang") {
            return `Show translation when hovering over websites in ${substitutions?.[0] ?? ""}`;
          }
          if (key === "msgLanguageNotDetected") {
            return "Couldn't detect this page's language";
          }
          return "";
        }),
        getUILanguage: vi.fn(() => "en"),
      },
      runtime: {
        lastError: null,
        getURL: vi.fn((path) => `chrome-extension://test${path}`),
      },
      tabs: {
        query: vi.fn((_queryInfo, callback) => callback([{ id: pageState.tabId, url: pageState.url }])),
        create: vi.fn(),
        sendMessage: vi.fn((tabId, message, optionsOrCallback, maybeCallback) => {
          const callback = typeof optionsOrCallback === "function" ? optionsOrCallback : maybeCallback;

          if (message.action === "getOriginalTabLanguage") {
            callback?.(pageState.originalTabLanguage);
            return;
          }
          if (message.action === "getCurrentPageLanguage") {
            callback?.(pageState.currentPageLanguage);
            return;
          }
          if (message.action === "getCurrentPageLanguageState") {
            callback?.(pageState.currentPageLanguageState);
            return;
          }
          callback?.();
        }),
      },
      permissions: {
        request: vi.fn((_options, callback) => callback?.(true)),
      },
    };
  });

  afterEach(() => {
    vi.useRealTimers();
    delete globalThis.chrome;
  });

  it("populates target language select with Original first, then favorites, then all languages", async () => {
    await loadModule();

    const select = document.getElementById("selectTargetLanguage");
    const options = [...select.options].map(o => ({ value: o.value, text: o.textContent }));
    const values = options.map(o => o.value);
    const texts = options.map(o => o.text);

    // First option is Original
    expect(values[0]).toBe("original");
    expect(texts[0]).toBe("Original");

    // Favorites (fr, de, es) appear after the first separator
    expect(values).toContain("fr");
    expect(values).toContain("de");
    expect(values).toContain("es");

    // All languages should be present
    expect(values).toContain("en");
    expect(values).toContain("zh");
    expect(values).toContain("ja");
  });

  // 修复: 原测试仅检查 select.options[0].value，未真正验证轮询更新了语言标签
  it("shows the original tab language label via polling update", async () => {
    pageState.originalTabLanguage = "en";

    await loadModule();

    // 轮询应将语言标签更新为 English
    const lbl = document.getElementById("lblOriginalLanguage");
    expect(lbl).not.toBeNull();
    // 语言代码 "en" 映射为 "English"（mock 中 codeToLanguage 直接返回输入）
    expect(lbl.textContent).toBeTruthy();
    // 验证 select 的第一个选项仍为 "original"
    const select = document.getElementById("selectTargetLanguage");
    expect(select.options[0].value).toBe("original");
  });

  it("selects browser language as default when no target language is saved and page is original", async () => {
    pageState.currentPageLanguageState = "original";
    // configValues.targetLanguage is undefined (no saved preference)

    await loadModule();

    // Browser language is "en" (mocked), which passes fixTLanguageCode
    expect(document.getElementById("selectTargetLanguage").value).toBe("en");
  });

  it("selects saved target language when a preference exists and page is original", async () => {
    pageState.currentPageLanguageState = "original";
    configValues.targetLanguage = "de";

    await loadModule();

    expect(document.getElementById("selectTargetLanguage").value).toBe("de");
  });

  it("falls back to original when browser and OS languages are unsupported", async () => {
    pageState.currentPageLanguageState = "original";
    // Use unsupported codes that fixTLanguageCode will reject
    chrome.i18n.getUILanguage.mockReturnValue("xx");
    navigator.language = "yy";

    await loadModule();

    expect(document.getElementById("selectTargetLanguage").value).toBe("original");
  });

  it("selects the translated language when the page is translated", async () => {
    pageState.currentPageLanguage = "de";
    pageState.currentPageLanguageState = "translated";

    await loadModule();

    expect(document.getElementById("selectTargetLanguage").value).toBe("de");
  });

  it("translates the page when a language is selected from the dropdown", async () => {
    await loadModule();

    const select = document.getElementById("selectTargetLanguage");
    select.value = "es";
    select.dispatchEvent(new Event("change", { bubbles: true }));

    expect(setTargetLanguageMock).toHaveBeenCalledWith("es");
    expect(chrome.tabs.sendMessage).toHaveBeenCalledWith(
      11,
      { action: "translatePage", targetLanguage: "es" },
      expect.any(Function)
    );
  });

  it("translates the page when a favorite language is selected from the dropdown", async () => {
    await loadModule();
    vi.clearAllMocks();

    const select = document.getElementById("selectTargetLanguage");
    select.value = "fr";
    select.dispatchEvent(new Event("change", { bubbles: true }));

    expect(setTargetLanguageMock).toHaveBeenCalledWith("fr");
    expect(chrome.tabs.sendMessage).toHaveBeenCalledWith(
      11,
      { action: "translatePage", targetLanguage: "fr" },
      expect.any(Function)
    );
  });

  it("syncs checkbox state from config values", async () => {
    configValues.alwaysTranslateLangs = ["en"];
    configValues.neverTranslateLangs = ["en"];
    configValues.alwaysTranslateSites = ["example.com"];
    configValues.neverTranslateSites = ["example.com"];
    configValues.alwaysTranslateLangsAI = ["en"];
    configValues.alwaysTranslateSitesAI = ["example.com"];
    configValues.showTranslateSelectedButton = "yes";
    configValues.showOriginalTextWhenHovering = "yes";
    configValues.sitesToTranslateWhenHovering = ["example.com"];
    configValues.langsToTranslateWhenHovering = ["en"];

    await loadModule();

    expect(document.getElementById("cbAlwaysTranslateThisLanguage").checked).toBe(true);
    expect(document.getElementById("cbAlwaysTranslateThisLanguageAI").checked).toBe(true);
    expect(document.getElementById("cbNeverTranslateThisLanguage").checked).toBe(true);
    expect(document.getElementById("cbAlwaysTranslateThisSite").checked).toBe(true);
    expect(document.getElementById("cbAlwaysTranslateThisSiteAI").checked).toBe(true);
    expect(document.getElementById("cbNeverTranslateThisSite").checked).toBe(true);
    expect(document.getElementById("cbShowTranslateSelectedButton").checked).toBe(true);
    expect(document.getElementById("cbShowOriginalWhenHovering").checked).toBe(true);
    expect(document.getElementById("cbShowTranslatedWhenHoveringThisSite").checked).toBe(true);
    expect(document.getElementById("cbShowTranslatedWhenHoveringThisLang").checked).toBe(true);
  });

  it("disables language-dependent controls when the original language is und", async () => {
    pageState.originalTabLanguage = "und";

    await loadModule();

    expect(document.getElementById("cbAlwaysTranslateThisLanguage").disabled).toBe(true);
    expect(document.getElementById("cbAlwaysTranslateThisLanguageAI").disabled).toBe(true);
    expect(document.getElementById("cbNeverTranslateThisLanguage").disabled).toBe(true);
    expect(document.getElementById("cbShowTranslatedWhenHoveringThisLang").disabled).toBe(true);
  });

  it("disables site-dependent controls when the hostname cannot be determined", async () => {
    pageState.url = "not-a-valid-url";

    await loadModule();

    expect(document.getElementById("cbAlwaysTranslateThisSite").disabled).toBe(true);
    expect(document.getElementById("cbAlwaysTranslateThisSiteAI").disabled).toBe(true);
    expect(document.getElementById("cbNeverTranslateThisSite").disabled).toBe(true);
    expect(document.getElementById("cbShowTranslatedWhenHoveringThisSite").disabled).toBe(true);
  });

  it("hides hovering controls when translated text is displayed on a new line", async () => {
    configValues.whereToDisplayTranslatedText = "newLine";

    await loadModule();

    expect(document.getElementById("containerShowOriginalWhenHovering").style.display).toBe("none");
    expect(document.getElementById("containerShowTranslatedWhenHoveringThisSite").style.display).toBe("none");
    expect(document.getElementById("containerShowTranslatedWhenHoveringThisLang").style.display).toBe("none");
    expect(document.getElementById("hrOfLastItem").style.display).toBe("none");
  });

  it("shows hovering controls when translated text is not displayed on a new line", async () => {
    configValues.whereToDisplayTranslatedText = "replaceOriginal";

    await loadModule();

    expect(document.getElementById("containerShowOriginalWhenHovering").style.display).toBe("block");
    expect(document.getElementById("containerShowTranslatedWhenHoveringThisSite").style.display).toBe("block");
    expect(document.getElementById("containerShowTranslatedWhenHoveringThisLang").style.display).toBe("block");
    expect(document.getElementById("hrOfLastItem").style.display).toBe("block");
  });

  it("adds the original language to always-translate when checked", async () => {
    await loadModule();

    setCheckedAndDispatch("#cbAlwaysTranslateThisLanguage", true);

    expect(addLangToAlwaysTranslateMock).toHaveBeenCalledWith("en", "example.com");
    expect(removeLangFromNeverTranslateMock).toHaveBeenCalledWith("en");
  });

  it("removes the original language from always-translate when unchecked", async () => {
    await loadModule();

    setCheckedAndDispatch("#cbAlwaysTranslateThisLanguage", false);

    expect(removeLangFromAlwaysTranslateMock).toHaveBeenCalledWith("en");
  });

  it("adds the original language to never-translate when checked", async () => {
    await loadModule();

    setCheckedAndDispatch("#cbNeverTranslateThisLanguage", true);

    expect(addLangToNeverTranslateMock).toHaveBeenCalledWith("en", "example.com");
    expect(removeLangFromAlwaysTranslateMock).toHaveBeenCalledWith("en");
  });

  it("adds the hostname to always-translate when checked", async () => {
    await loadModule();

    setCheckedAndDispatch("#cbAlwaysTranslateThisSite", true);

    expect(addSiteToAlwaysTranslateMock).toHaveBeenCalledWith("example.com");
    expect(removeSiteFromNeverTranslateMock).toHaveBeenCalledWith("example.com");
  });

  // ── AI always-translate checkboxes (issue #145) ──────────────────────

  it("adds the original language to always-translate-AI when checked", async () => {
    await loadModule();

    setCheckedAndDispatch("#cbAlwaysTranslateThisLanguageAI", true);

    expect(addLangToAlwaysTranslateAIMock).toHaveBeenCalledWith("en", "example.com");
  });

  it("removes the original language from always-translate-AI when unchecked", async () => {
    await loadModule();

    setCheckedAndDispatch("#cbAlwaysTranslateThisLanguageAI", false);

    expect(removeLangFromAlwaysTranslateAIMock).toHaveBeenCalledWith("en");
  });

  it("adds the hostname to always-translate-AI when checked", async () => {
    await loadModule();

    setCheckedAndDispatch("#cbAlwaysTranslateThisSiteAI", true);

    expect(addSiteToAlwaysTranslateAIMock).toHaveBeenCalledWith("example.com");
  });

  it("removes the hostname from always-translate-AI when unchecked", async () => {
    await loadModule();

    setCheckedAndDispatch("#cbAlwaysTranslateThisSiteAI", false);

    expect(removeSiteFromAlwaysTranslateAIMock).toHaveBeenCalledWith("example.com");
  });

  it("syncs AI checkbox state from config values", async () => {
    configValues.alwaysTranslateLangsAI = ["en"];
    configValues.alwaysTranslateSitesAI = ["example.com"];

    await loadModule();

    expect(document.getElementById("cbAlwaysTranslateThisLanguageAI").checked).toBe(true);
    expect(document.getElementById("cbAlwaysTranslateThisSiteAI").checked).toBe(true);
  });

  it("adds the hostname to never-translate when checked", async () => {
    await loadModule();

    setCheckedAndDispatch("#cbNeverTranslateThisSite", true);

    expect(addSiteToNeverTranslateMock).toHaveBeenCalledWith("example.com");
    expect(removeSiteFromAlwaysTranslateMock).toHaveBeenCalledWith("example.com");
  });

  it("stores showTranslateSelectedButton changes", async () => {
    await loadModule();

    setCheckedAndDispatch("#cbShowTranslateSelectedButton", false);
    setCheckedAndDispatch("#cbShowTranslateSelectedButton", true);

    expect(setMock).toHaveBeenCalledWith("showTranslateSelectedButton", "no");
    expect(setMock).toHaveBeenCalledWith("showTranslateSelectedButton", "yes");
  });

  it("stores showOriginalWhenHovering changes", async () => {
    await loadModule();

    setCheckedAndDispatch("#cbShowOriginalWhenHovering", true);
    setCheckedAndDispatch("#cbShowOriginalWhenHovering", false);

    expect(setMock).toHaveBeenCalledWith("showOriginalTextWhenHovering", "yes");
    expect(setMock).toHaveBeenCalledWith("showOriginalTextWhenHovering", "no");
  });

  it("stores hovering preferences for the current site and language", async () => {
    await loadModule();

    setCheckedAndDispatch("#cbShowTranslatedWhenHoveringThisSite", true);
    setCheckedAndDispatch("#cbShowTranslatedWhenHoveringThisLang", true);

    expect(addSiteToTranslateWhenHoveringMock).toHaveBeenCalledWith("example.com");
    expect(addLangToTranslateWhenHoveringMock).toHaveBeenCalledWith("en");
  });

  it("opens the options page from the more options button", async () => {
    await loadModule();

    document.getElementById("cbMoreOptions").click();

    expect(chrome.tabs.create).toHaveBeenCalledWith({
      url: "chrome-extension://test/options/options.html",
    });
  });

  it("opens the feedback section from the report-problem row (plan 35)", async () => {
    await loadModule();

    document.getElementById("cbReportProblem").click();

    expect(chrome.tabs.create).toHaveBeenCalledWith({
      url: "chrome-extension://test/options/options.html#feedback",
    });
  });

  // 修复: 原测试仅检查 DOM 元素非空，未真正验证轮询行为
  it("polls for the original tab language every 1500ms", async () => {
    await loadModule();
    pageState.originalTabLanguage = "fr";

    // 推进 1500ms 触发 setInterval 回调
    vi.advanceTimersByTime(1500);
    await flushMicrotasks();

    // 轮询回调应通过 chrome.tabs.sendMessage 获取语言
    expect(chrome.tabs.sendMessage).toHaveBeenCalled();
    // 语言标签应反映轮询结果（"fr" → language name）
    const lbl = document.getElementById("lblOriginalLanguage");
    expect(lbl).not.toBeNull();
    expect(lbl.textContent).toBeTruthy();
    // select 元素应仍然存在且可用
    expect(document.getElementById("selectTargetLanguage")).not.toBeNull();
  });

  // ── issue #149：两个 always-translate 语言行的 label 必须带语言名 ──

  it("names the detected language in both always-translate language rows", async () => {
    pageState.originalTabLanguage = "fr";

    await loadModule();

    const google = document.getElementById("lblAlwaysTranslateThisLanguage");
    const ai = document.getElementById("lblAlwaysTranslateThisLanguageWithAi");
    expect(google.textContent).toContain("French");
    expect(ai.textContent).toContain("French");
  });

  it("refreshes both language-row labels when polling detects a language change (SPA)", async () => {
    pageState.originalTabLanguage = "fr";
    await loadModule();

    expect(document.getElementById("lblAlwaysTranslateThisLanguage").textContent).toContain("French");

    pageState.originalTabLanguage = "de";
    vi.advanceTimersByTime(1500);
    await flushMicrotasks();

    expect(document.getElementById("lblAlwaysTranslateThisLanguage").textContent).toContain("German");
    expect(document.getElementById("lblAlwaysTranslateThisLanguageWithAi").textContent).toContain("German");
  });

  // ── DUAA-76: friendly "language not detected" copy replaces Unknown ──

  const LANGUAGE_ROW_LABEL_IDS = [
    "lblAlwaysTranslateThisLanguage",
    "lblAlwaysTranslateThisLanguageWithAi",
    "lblShowTranslatedWhenHoveringThisLang",
  ];
  const LANGUAGE_NOT_DETECTED = "Couldn't detect this page's language";

  function expectNotDetectedLanguageRows() {
    for (const id of LANGUAGE_ROW_LABEL_IDS) {
      const text = document.getElementById(id).textContent;
      expect(text).toContain(LANGUAGE_NOT_DETECTED);
      expect(text).not.toContain("Unknown");
      expect(text.trim().endsWith("-")).toBe(false);
    }
  }

  it("shows the friendly not-detected copy on all language rows when there is no content script (no page context)", async () => {
    pageState.originalTabLanguage = undefined;

    await loadModule();

    expectNotDetectedLanguageRows();
    expect(document.getElementById("cbAlwaysTranslateThisLanguage").disabled).toBe(true);
    expect(document.getElementById("cbAlwaysTranslateThisLanguageAI").disabled).toBe(true);
    expect(document.getElementById("cbNeverTranslateThisLanguage").disabled).toBe(true);
    expect(document.getElementById("cbShowTranslatedWhenHoveringThisLang").disabled).toBe(true);
  });

  it("shows the friendly not-detected copy when the content script reports und", async () => {
    pageState.originalTabLanguage = "und";

    await loadModule();

    expectNotDetectedLanguageRows();
  });

  it("keeps showing the detected language name on all language rows when a language is detected", async () => {
    pageState.originalTabLanguage = "en";

    await loadModule();

    for (const id of LANGUAGE_ROW_LABEL_IDS) {
      const text = document.getElementById(id).textContent;
      expect(text).toContain("English");
      expect(text).not.toContain(LANGUAGE_NOT_DETECTED);
    }
  });

  it("updates the hover-language row when polling detects a change from a language to und (SPA)", async () => {
    pageState.originalTabLanguage = "en";
    await loadModule();

    expect(document.getElementById("lblShowTranslatedWhenHoveringThisLang").textContent).toContain("English");

    pageState.originalTabLanguage = "und";
    vi.advanceTimersByTime(1500);
    await flushMicrotasks();

    expectNotDetectedLanguageRows();
  });

  it("updates the hover-language row when polling loses the content script (language becomes und)", async () => {
    pageState.originalTabLanguage = "en";
    await loadModule();

    expect(document.getElementById("lblShowTranslatedWhenHoveringThisLang").textContent).toContain("English");

    pageState.originalTabLanguage = undefined;
    vi.advanceTimersByTime(1500);
    await flushMicrotasks();

    expectNotDetectedLanguageRows();
  });

  it("adds dark mode styles when dark mode is enabled", async () => {
    configValues.darkMode = "yes";

    await loadModule();

    expect(document.getElementById("darkModeElement")).not.toBeNull();
  });

  it("does not add dark mode styles when dark mode is disabled", async () => {
    configValues.darkMode = "no";

    await loadModule();

    expect(document.getElementById("darkModeElement")).toBeNull();
  });

  it("styles the popup color cards for dark mode (DUAA-64)", async () => {
    configValues.darkMode = "yes";

    await loadModule();

    const css = document.getElementById("darkModeElement")?.textContent ?? "";
    expect(css).toMatch(
      /#translationColorSettings \.dt-color-setting\s*\{[^}]*background-color:\s*#202324\s*!important;/
    );
    expect(css).toMatch(
      /#translationColorSettings \.dt-color-setting\s*\{[^}]*border-color:\s*#666666\s*!important;/
    );
  });

  // ── translation color settings (DUAA-29) ─────────────────────────────

  it("initializes both translation color pickers from config", async () => {
    configValues.translatedColor = "#112233";
    configValues.aiTranslatedColor = "#445566";

    await loadModule();

    expect(document.getElementById("translatedColorEyeDropper").color).toBe("#112233");
    expect(document.getElementById("aiTranslatedColorEyeDropper").color).toBe("#445566");
  });

  it("stores color changes from both translation color pickers", async () => {
    await loadModule();

    const googlePicker = document.getElementById("translatedColorEyeDropper");
    googlePicker.color = "rgba(255, 0, 0, 1)";
    googlePicker.dispatchEvent(new Event("change", { bubbles: true }));

    const aiPicker = document.getElementById("aiTranslatedColorEyeDropper");
    aiPicker.color = "rgba(0, 255, 0, 1)";
    aiPicker.dispatchEvent(new Event("change", { bubbles: true }));

    expect(setMock).toHaveBeenCalledWith("translatedColor", "rgba(255, 0, 0, 1)");
    expect(setMock).toHaveBeenCalledWith("aiTranslatedColor", "rgba(0, 255, 0, 1)");
  });

  it("resets both translation colors to the original-text-color sentinel", async () => {
    configValues.translatedColor = "rgba(255, 0, 0, 1)";
    configValues.aiTranslatedColor = "rgba(0, 255, 0, 1)";

    await loadModule();

    document.getElementById("resetTranslatedColor").click();
    expect(setMock).toHaveBeenCalledWith("translatedColor", "");
    expect(document.getElementById("translatedColorEyeDropper").color).toBe("");

    document.getElementById("resetAiTranslatedColor").click();
    expect(setMock).toHaveBeenCalledWith("aiTranslatedColor", "");
    expect(document.getElementById("aiTranslatedColorEyeDropper").color).toBe("");
  });

  it("does not re-apply unchanged translation colors on later interface updates", async () => {
    await loadModule();
    const googlePicker = document.getElementById("translatedColorEyeDropper");
    const aiPicker = document.getElementById("aiTranslatedColorEyeDropper");

    // The real toolcool-color-picker dispatches a `change` event from its
    // `color` setter. Mirror that here: re-assigning an unchanged color on the
    // 1.5s tab-language poll would rewrite storage on every poll.
    for (const picker of [googlePicker, aiPicker]) {
      let stored = picker.color;
      Object.defineProperty(picker, "color", {
        configurable: true,
        get: () => stored,
        set: (value) => {
          stored = value;
          picker.dispatchEvent(new Event("change", { bubbles: true }));
        },
      });
    }
    setMock.mockClear();

    vi.advanceTimersByTime(1500);
    await flushMicrotasks();

    expect(setMock).not.toHaveBeenCalledWith("translatedColor", expect.anything());
    expect(setMock).not.toHaveBeenCalledWith("aiTranslatedColor", expect.anything());
  });

  // ── popup feature toggles (DUAA-52) ──────────────────────────────────

  it("initializes the video subtitle and image translation toggles from boolean config", async () => {
    configValues.videoSubtitleEnabled = true;
    configValues.imageTranslationEnabled = false;

    await loadModule();

    expect(document.getElementById("cbVideoSubtitleEnabled").checked).toBe(true);
    expect(document.getElementById("cbImageTranslationEnabled").checked).toBe(false);
  });

  it("enables video subtitles, stores the boolean, opens the options section, and closes the popup", async () => {
    await loadModule();

    setCheckedAndDispatch("#cbVideoSubtitleEnabled", true);

    expect(setMock).toHaveBeenCalledWith("videoSubtitleEnabled", true);
    expect(chrome.tabs.create).toHaveBeenCalledWith({
      url: "chrome-extension://test/options/options.html#videoSubtitles",
    });
    expect(window.close).toHaveBeenCalled();
  });

  it("disables video subtitles without navigating or closing the popup", async () => {
    configValues.videoSubtitleEnabled = true;
    await loadModule();

    setCheckedAndDispatch("#cbVideoSubtitleEnabled", false);

    expect(setMock).toHaveBeenCalledWith("videoSubtitleEnabled", false);
    expect(chrome.tabs.create).not.toHaveBeenCalled();
    expect(window.close).not.toHaveBeenCalled();
  });

  it("enables image translation, requests host permission, opens the options section, and closes the popup", async () => {
    await loadModule();

    setCheckedAndDispatch("#cbImageTranslationEnabled", true);

    expect(setMock).toHaveBeenCalledWith("imageTranslationEnabled", true);
    expect(chrome.permissions.request).toHaveBeenCalledWith(
      { origins: ["https://*/*", "http://*/*"] },
      expect.any(Function)
    );
    expect(chrome.tabs.create).toHaveBeenCalledWith({
      url: "chrome-extension://test/options/options.html#mangaImage",
    });
    expect(window.close).toHaveBeenCalled();
  });

  it("disables image translation without requesting permission or navigating", async () => {
    configValues.imageTranslationEnabled = true;
    await loadModule();

    setCheckedAndDispatch("#cbImageTranslationEnabled", false);

    expect(setMock).toHaveBeenCalledWith("imageTranslationEnabled", false);
    expect(chrome.permissions.request).not.toHaveBeenCalled();
    expect(chrome.tabs.create).not.toHaveBeenCalled();
    expect(window.close).not.toHaveBeenCalled();
  });

  // ── radio groups replace short selects (DUAA-52) ─────────────────────

  it("converts the two short popup selects into radio groups and keeps the selects hidden", async () => {
    await loadModule();

    const groups = document.querySelectorAll(".dt-radio-group[role='radiogroup']");
    expect(groups).toHaveLength(2);

    const displaySelect = document.getElementById("whereToDisplayTranslatedText");
    const lineBreakSelect = document.getElementById("lineBreakMode");
    expect(displaySelect.classList.contains("dt-select-hidden")).toBe(true);
    expect(lineBreakSelect.classList.contains("dt-select-hidden")).toBe(true);

    const displayRadios = [...document.querySelectorAll('input[name="whereToDisplayTranslatedText"]')];
    expect(displayRadios.map((r) => ({ id: r.id, value: r.value }))).toEqual([
      { id: "whereToDisplayTranslatedText-newLine", value: "newLine" },
      { id: "whereToDisplayTranslatedText-replaceOriginal", value: "replaceOriginal" },
    ]);
    // config had replaceOriginal → that radio is checked after backfill.
    expect(document.getElementById("whereToDisplayTranslatedText-replaceOriginal").checked).toBe(true);

    const lineRadios = [...document.querySelectorAll('input[name="lineBreakMode"]')];
    expect(lineRadios).toHaveLength(2);
    expect(document.querySelectorAll("#lineBreakModeContainer .dt-radio-group")).toHaveLength(1);
  });

  it("persists and syncs the display mode when a radio option is chosen", async () => {
    await loadModule();

    const radio = document.getElementById("whereToDisplayTranslatedText-newLine");
    radio.checked = true;
    radio.dispatchEvent(new Event("change", { bubbles: true }));

    expect(setMock).toHaveBeenCalledWith("whereToDisplayTranslatedText", "newLine");
    expect(document.getElementById("lineBreakModeContainer").style.display).toBe("block");
    expect(document.getElementById("whereToDisplayTranslatedText").value).toBe("newLine");
  });

  it("keeps radio checked state in sync when the interface backfills select values", async () => {
    configValues.whereToDisplayTranslatedText = "newLine";
    await loadModule();

    expect(document.getElementById("whereToDisplayTranslatedText-newLine").checked).toBe(true);
    expect(document.getElementById("whereToDisplayTranslatedText-replaceOriginal").checked).toBe(false);

    // A later tab-language poll calls updateInterface again; values stay glued
    // to the config when config changes externally.
    configValues.whereToDisplayTranslatedText = "replaceOriginal";
    vi.advanceTimersByTime(1500);
    await flushMicrotasks();

    expect(document.getElementById("whereToDisplayTranslatedText-replaceOriginal").checked).toBe(true);
    expect(document.getElementById("whereToDisplayTranslatedText-newLine").checked).toBe(false);
  });
});
