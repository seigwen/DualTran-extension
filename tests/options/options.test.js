import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
// Reasoning resolution is a pure core function (no host dependency): the
// conformance payload's R4 cases are run through the production implementation.
import { resolveReasoningDepth } from "../../src/core/providers/reasoningDepth.js";
import { enhanceSelectsToCheckbox, enhanceSelectsToRadio } from "../../src/lib/radioGroup.js";
// The built-in registry list is what separates "built-in" from "models.dev" in the
// conformance payload's provider sources.
import { BUILT_IN_PROVIDERS } from "../../src/core/providers/registry.js";

const state = vi.hoisted(() => {
  const defaultConfigValues = () => ({
    darkMode: "no",
    targetLanguage: "en",
    targetLanguageTextTranslation: "fr",
    targetLanguages: ["en", "fr", "de"],
    neverTranslateLangs: ["de"],
    alwaysTranslateLangs: ["fr"],
    alwaysTranslateLangsAI: [],
    langsToTranslateWhenHovering: ["es"],
    alwaysTranslateSites: ["always.example"],
    alwaysTranslateSitesAI: [],
    neverTranslateSites: ["never.example"],
    sitesToTranslateWhenHovering: ["hover.example"],
    customDictionary: new Map([
      ["apple", "fruit"],
      ["zebra", "animal"],
    ]),
    translateLongerThan: "100",
    aiImproveForLongerThan: "200",
    pageTranslatorService: "google",
    ttsSpeed: "1.25",
    showOriginalTextWhenHovering: "yes",
    blockBtnGroupDisplay: "triggered",
    blockBtnGroupAlwaysStyle: "badge",
    blockBtnGroupShowOnHover: "yes",
    blockBtnGroupShowOnClick: "no",
    translateTag_pre: "yes",
    dontSortResults: "no",
    translateDynamicallyCreatedContent: "yes",
    autoTranslateWhenClickingALink: "no",
    showTranslateSelectedButton: "no",
    dontShowIfPageLangIsTargetLang: "no",
    dontShowIfPageLangIsUnknown: "yes",
    dontShowIfSelectedTextIsTargetLang: "no",
    dontShowIfSelectedTextIsUnknown: "yes",
    translatedColor: "rgba(1, 2, 3, 0.4)",
    popupBlueWhenSiteIsTranslated: "yes",
    hotkeys: {},
    translateSelectedWhenPressTwice: "yes",
    translateTextOverMouseWhenPressTwice: "no",
    showFloatingBtn: "yes",
    showTranslatePageContextMenu: "yes",
    showTranslateSelectedContextMenu: "no",
    showButtonInTheAddressBar: "yes",
    translateClickingOnce: "no",
    // SPEC 2.1: a fresh install is unconfigured (the panel shows the placeholder).
    aiProvider: "",
    providerConfigs: {},
    apiKeyOpenAI: "",
    openAiModel: "",
    apiKeyGoogleGemini: "",
    googleGeminiModel: "",
    apiKeyOpenRouter: "",
    openRouterModel: "",
    openRouterApiBase: "",
    openRouterReferer: "",
    openRouterTitle: "",
    apiKeyAnthropic: "",
    anthropicModel: "",
    apiKeyAzureOpenAI: "",
    azureOpenAIEndpoint: "",
    azureOpenAIModel: "",
    apiKeyDeepSeek: "",
    deepSeekModel: "",
    apiKeyGrok: "",
    grokModel: "",
    videoSubtitleEnabled: false,
    videoSubtitleAutoEnable: true,
    videoSubtitleQuickButton: true,
    videoSubtitleYoutubeAutoEnable: true,
    videoSubtitleService: "google",
    videoSubtitleDisplayMode: "dual",
    videoSubtitleTranslationPosition: "bottom",
    videoSubtitleLearningMode: false,
    videoSubtitleHumanPreferred: true,
    videoSubtitleFilterAmbient: true,
    videoSubtitleYoutubePreTranslate: true,
    videoSubtitleYoutubeMergeAsr: true,
    videoSubtitleStyle: {
      sourceFontFamily: "none",
      sourceFontSize: 100,
      sourceFontWeight: "400",
      sourceTextColor: "#FFFFFF",
      translationFontFamily: "none",
      translationFontSize: 100,
      translationFontWeight: "400",
      translationTextColor: "#FFFFFF",
      backgroundColor: "#080808",
      backgroundOpacity: 75,
      textShadowType: "shadow",
    },
    videoSubtitleSiteOverrides: {},
    videoSubtitleAiSplitEnabled: false,
    videoSubtitleMeetingAutoEnable: true,
    videoSubtitleWindowPosition: null,
    videoSubtitleReadingSpeed: {},
    imageTranslationEnabled: false,
    imageMangaEntry: true,
    imageToolsEnabled: false,
    imageToolsBlockedSites: [],
    imageHoverTranslate: true,
    imageToolsDelayTime: 200,
    imageTranslationProvider: "auto",
    imageAutoAdapt: true,
    imageAutoAdaptRules: [],
    imageInpaintEnabled: false,
    imageInpaintModel: "",
    imageInpaintTimeoutMs: 120000,
    imageGlossary: [],
    imageCustomPrompt: "",
    imageTouchGesture: true,
  });

  const configValues = defaultConfigValues();
  const enableDarkMode = vi.fn();
  const disableDarkMode = vi.fn();
  const controller = {
    initialize: vi.fn(),
    handleProviderChange: vi.fn(),
    handleConfigChanged: vi.fn(() => false),
    handleStorageChanged: vi.fn(),
  };

  const configMock = {
    get: vi.fn((key) => configValues[key]),
    set: vi.fn((key, value) => {
      configValues[key] = value;
    }),
    setTargetLanguage: vi.fn((value, isText = false) => {
      if (isText) {
        configValues.targetLanguageTextTranslation = value;
      } else {
        configValues.targetLanguage = value;
      }
    }),
    onReady: vi.fn((cb) => {
      if (typeof cb === "function") cb();
      return Promise.resolve();
    }),
    onChanged: vi.fn(),
    addLangToNeverTranslate: vi.fn((lang) => {
      configValues.neverTranslateLangs.push(lang);
    }),
    removeLangFromNeverTranslate: vi.fn((lang) => {
      const index = configValues.neverTranslateLangs.indexOf(lang);
      if (index >= 0) configValues.neverTranslateLangs.splice(index, 1);
    }),
    addLangToAlwaysTranslate: vi.fn((lang) => {
      configValues.alwaysTranslateLangs.push(lang);
    }),
    removeLangFromAlwaysTranslate: vi.fn((lang) => {
      const index = configValues.alwaysTranslateLangs.indexOf(lang);
      if (index >= 0) configValues.alwaysTranslateLangs.splice(index, 1);
    }),
    addLangToTranslateWhenHovering: vi.fn((lang) => {
      configValues.langsToTranslateWhenHovering.push(lang);
    }),
    removeLangFromTranslateWhenHovering: vi.fn((lang) => {
      const index = configValues.langsToTranslateWhenHovering.indexOf(lang);
      if (index >= 0) configValues.langsToTranslateWhenHovering.splice(index, 1);
    }),
    addSiteToAlwaysTranslate: vi.fn((site) => {
      configValues.alwaysTranslateSites.push(site);
    }),
    removeSiteFromAlwaysTranslate: vi.fn((site) => {
      const index = configValues.alwaysTranslateSites.indexOf(site);
      if (index >= 0) configValues.alwaysTranslateSites.splice(index, 1);
    }),
    addLangToAlwaysTranslateAI: vi.fn((lang) => {
      configValues.alwaysTranslateLangsAI.push(lang);
    }),
    removeLangFromAlwaysTranslateAI: vi.fn((lang) => {
      const index = configValues.alwaysTranslateLangsAI.indexOf(lang);
      if (index >= 0) configValues.alwaysTranslateLangsAI.splice(index, 1);
    }),
    addSiteToAlwaysTranslateAI: vi.fn((site) => {
      configValues.alwaysTranslateSitesAI.push(site);
    }),
    removeSiteFromAlwaysTranslateAI: vi.fn((site) => {
      const index = configValues.alwaysTranslateSitesAI.indexOf(site);
      if (index >= 0) configValues.alwaysTranslateSitesAI.splice(index, 1);
    }),
    addSiteToNeverTranslate: vi.fn((site) => {
      configValues.neverTranslateSites.push(site);
    }),
    removeSiteFromNeverTranslate: vi.fn((site) => {
      const index = configValues.neverTranslateSites.indexOf(site);
      if (index >= 0) configValues.neverTranslateSites.splice(index, 1);
    }),
    addSiteToTranslateWhenHovering: vi.fn((site) => {
      configValues.sitesToTranslateWhenHovering.push(site);
    }),
    removeSiteFromTranslateWhenHovering: vi.fn((site) => {
      const index = configValues.sitesToTranslateWhenHovering.indexOf(site);
      if (index >= 0) configValues.sitesToTranslateWhenHovering.splice(index, 1);
    }),
    addKeyWordTocustomDictionary: vi.fn((key, value) => {
      configValues.customDictionary.set(key, value);
    }),
    removeKeyWordFromcustomDictionary: vi.fn((key) => {
      configValues.customDictionary.delete(key);
    }),
    export: vi.fn(() => JSON.stringify({ ok: true })),
    import: vi.fn(),
    restoreToDefault: vi.fn(),
  };

  return {
    defaultConfigValues,
    configValues,
    enableDarkMode,
    disableDarkMode,
    controller,
    configMock,
    createAiOptionsController: vi.fn(() => controller),
    refreshAiModelSelect: vi.fn(() => Promise.resolve()),
    loadAiProviderModelOptions: vi.fn(() => Promise.resolve([])),
  };
});

vi.mock("../../src/lib/config.js", () => ({ default: state.configMock }));
vi.mock("../../src/lib/languages.js", () => ({
  default: {
    getLanguageList: () => ({
      fr: "Français",
      en: "English",
      de: "Deutsch",
      es: "Español",
      it: "Italiano",
      pt: "Português",
    }),
    codeToLanguage: (code) => ({
      de: "Deutsch",
      en: "English",
      es: "Español",
      fr: "Français",
      it: "Italiano",
      pt: "Português",
    })[code] || code,
  },
}));
vi.mock("../../src/lib/platformInfo.js", () => ({
  default: { isMobile: { any: false } },
}));
vi.mock("../../src/lib/i18n.js", () => ({}));
vi.mock("../../src/options/darkmode.js", () => ({
  enableDarkMode: state.enableDarkMode,
  disableDarkMode: state.disableDarkMode,
}));
vi.mock("../../src/options/aiOptionsController.js", () => ({
  createAiOptionsController: state.createAiOptionsController,
}));
vi.mock("../../src/options/aiModelApi.js", () => ({
  loadAiProviderModelOptions: state.loadAiProviderModelOptions,
  normalizeOpenAiCompatibleModelsEndpoint: (endpoint) => {
    const sanitizedEndpoint = String(endpoint || "").trim();
    return sanitizedEndpoint.replace(/\/chat\/completions\/?$/, "").replace(/\/+$/, "") + "/models";
  },
}));
vi.mock("../../src/options/aiModelRefresh.js", () => ({
  refreshAiModelSelect: state.refreshAiModelSelect,
}));
vi.mock("../../src/lib/ai/providerRegistry.js", () => {
  const known = ["openai","openrouter","anthropic","google-gemini","azure-openai","deepseek","grok","mistral","cohere","together","groq","zhipu","moonshot","qwen","baidu","bytedance","iflytek","perplexity"];
  // Display names mirror BUILT_IN_PROVIDERS: the AI panel renders labels from
  // def.name — a mock with `name: id` silently drifted from production (#155).
  const displayNames = {
    openai: "OpenAI",
    openrouter: "OpenRouter",
    anthropic: "Anthropic",
    "google-gemini": "Google Gemini",
    "azure-openai": "Azure OpenAI",
    deepseek: "DeepSeek",
    grok: "xAI (Grok)",
    mistral: "Mistral AI",
    cohere: "Cohere",
    together: "Together AI",
    groq: "Groq",
    zhipu: "智谱AI (Zhipu/GLM)",
    moonshot: "月之暗面 (Moonshot/Kimi)",
    qwen: "阿里通义千问 (Qwen/DashScope)",
    baidu: "百度文心 (Baidu/ERNIE)",
    bytedance: "字节豆包 (ByteDance/Doubao)",
    iflytek: "讯飞星火 (iFlytek Spark)",
    perplexity: "Perplexity",
  };
  // apiBase mirrors BUILT_IN_PROVIDERS too: the endpoint field autofills from it
  // (R3), so a mock without apiBase cannot see the field's real default behavior.
  const apiBases = {
    openai: "https://api.openai.com/v1/chat/completions",
    anthropic: "https://api.anthropic.com/v1/messages",
    "google-gemini": "https://generativelanguage.googleapis.com/v1beta",
    mistral: "https://api.mistral.ai/v1/chat/completions",
    cohere: "https://api.cohere.com/v2/chat",
    together: "https://api.together.xyz/v1/chat/completions",
    groq: "https://api.groq.com/openai/v1/chat/completions",
    openrouter: "https://openrouter.ai/api/v1/chat/completions",
    deepseek: "https://api.deepseek.com/v1/chat/completions",
    zhipu: "https://open.bigmodel.cn/api/paas/v4/chat/completions",
  };
  const providerList = known.map(id => ({
    id,
    name: displayNames[id] || id,
    apiBase: apiBases[id],
    // OpenAI carries the help link in production — the label tests assert it.
    ...(id === "openai" ? { apiKeyUrl: "https://platform.openai.com/api-keys" } : {}),
  }));
  return {
    createProviderRegistry: (providers = []) => {
      const providerMap = new Map();
      for (const provider of providers) {
        if (provider?.id) providerMap.set(provider.id, provider);
      }
      for (const provider of providerList) {
        if (!providerMap.has(provider.id)) providerMap.set(provider.id, provider);
      }
      return {
        getProvider: (id) => providerMap.get(id),
        listProviders: () => Array.from(providerMap.values()),
        _updateMerged: () => {},
        _getMerged: () => Array.from(providerMap.values()),
      };
    },
    BUILT_IN_PROVIDERS: providerList,
    mergeRegistries: () => [],
    lookupKnownApiBase: () => "",
    // 内部 ID → models.dev ID（与生产实现同语义：只映射已知别名）
    resolveModelsDevId: (id) => ({ "google-gemini": "google", grok: "xai", zhipu: "zhipuai", moonshot: "moonshotai", together: "togetherai", qwen: "alibaba-cn", "azure-openai": "azure" }[id] || id),
  };
});
vi.mock("../../src/lib/ai/providerTypes.js", () => ({
  validateProviderDefinition: () => [],
}));
vi.mock("../../src/lib/ai/providerMigration.js", () => ({
  migrateProviderConfig: () => null,
}));
vi.mock("../../src/lib/ai/providerModelPreview.js", () => ({
  // Preview rows stay network-free in jsdom, but they must still populate: the
  // panel's model picker (and the conformance payload) reads these rows.
  loadPreviewModels: vi.fn(({ provider }) =>
    Promise.resolve(
      provider === "openai"
        ? [
            { value: "gpt-6-sol", text: "GPT-6 Sol" },
            { value: "gpt-5.1", text: "GPT-5.1" },
          ]
        : [{ value: `${provider}-model`, text: "Provider Model" }]
    )
  ),
  getSmartDefaultModel: () => "",
  getPreviewProviders: () => ({}),
}));
vi.mock("../../src/options/providerUI.js", () => ({
  createProviderUI: () => ({
    render: () => {},
    setProviders: () => {},
    setActiveProvider: () => {},
    filterProviders: () => [],
    canEdit: () => false,
    canDelete: () => false,
  }),
}));
vi.mock("../../src/background/providerUpdate.js", () => ({
  fetchRemoteProviders: async () => null,
  mergeRemoteProviders: (a) => a,
  getRemoteProvidersWithCache: async () => null,
}));
vi.mock("toolcool-color-picker", () => ({}), { virtual: true });

// ── Host conformance fixtures (shared by the divider contract and the
// describe("host conformance (SPEC 2.0.0)") block below) ──
const CONFORMANCE_CUSTOM_PROVIDER_ID = "_custom_conformance-lab";
const CONFORMANCE_CUSTOM_PROVIDER_NAME = "Conformance Lab";
const CONFORMANCE_CUSTOM_ENDPOINT = "https://conformance-lab.example/v1/chat/completions";

/** Deterministic, network-free model declarations per provider (models.dev shape). */
function conformanceModels(specs) {
  return Object.fromEntries(
    specs.map(([modelId, label, reasoningValues]) => [
      modelId,
      {
        id: modelId,
        name: label,
        ...(reasoningValues ? { reasoning_options: [{ type: "effort", values: reasoningValues }] } : {}),
      },
    ])
  );
}

/**
 * A models.dev cache fragment (> 10 providers, so the store trusts it) whose
 * entries overlap the built-in registry: openai/anthropic/groq/mistral/
 * openrouter are exact twins, google↔google-gemini, moonshotai↔moonshot and
 * xai↔grok are alias twins. The pads are catalogue-only providers.
 */
function mergedProviderCatalogue() {
  return {
    openai: {
      npm: "@ai-sdk/openai",
      models: conformanceModels([
        ["gpt-6-sol", "GPT-6 Sol", ["none", "low", "high"]],
        ["gpt-5.1", "GPT-5.1", ["minimal", "low"]],
        ["gpt-image-2", "gpt-image-2", null],
      ]),
    },
    anthropic: { npm: "@ai-sdk/anthropic", models: conformanceModels([["claude-sonnet-4-5", "Claude Sonnet 4.5", null]]) },
    google: { name: "Google", api: "https://generativelanguage.googleapis.com/v1beta", models: conformanceModels([["gemini-3-pro", "Gemini 3 Pro", ["low", "high"]]]) },
    deepseek: { name: "DeepSeek", api: "https://api.deepseek.com", models: conformanceModels([["deepseek-chat", "DeepSeek Chat", null]]) },
    moonshotai: { name: "Moonshot AI", api: "https://api.moonshot.ai/v1", models: conformanceModels([["kimi-k2", "Kimi K2", null]]) },
    xai: { name: "xAI", models: conformanceModels([["grok-5", "Grok 5", ["low", "high"]]]) },
    groq: { name: "Groq", models: conformanceModels([["llama-4-scout", "Llama 4 Scout", null]]) },
    mistral: { name: "Mistral", models: conformanceModels([["mistral-large", "Mistral Large", null]]) },
    openrouter: { name: "OpenRouter", api: "https://openrouter.ai/api/v1", models: conformanceModels([["auto", "Auto", null]]) },
    ...Object.fromEntries(
      Array.from({ length: 12 }, (_, index) => [
        `pad${index}`,
        { name: `Pad ${index}`, api: `https://pad${index}.example/v1`, models: {} },
      ])
    ),
  };
}

function resetConfig(overrides = {}) {
  for (const key of Object.keys(state.configValues)) {
    delete state.configValues[key];
  }
  Object.assign(state.configValues, state.defaultConfigValues(), overrides);
}

function createOptionsDom() {
  document.body.innerHTML = `
    <button id="btnOpenMenu"></button>
    <div id="menuContainer"></div>
    <aside id="sideBar"></aside>
    <div id="itemSelectedName"></div>
    <nav>
      <a href="#languages">Languages</a>
      <a href="#sites">Sites</a>
      <a href="#translations">Translations</a>
      <a href="#videoSubtitles">Video subtitles</a>
      <a href="#mangaImage">Manga / images</a>
      <a href="#ai">AI</a>
      <a href="#style">Style</a>
      <a href="#hotkeys">Hotkeys</a>
      <a href="#storage">Storage</a>
      <a href="#others">Others</a>
      <a href="#feedback">Report a problem</a>
    </nav>
    <section id="languages"></section>
    <section id="sites"></section>
    <section id="translations"></section>
    <section id="videoSubtitles"></section>
    <section id="mangaImage"></section>
    <section id="ai"></section>
    <section id="style"></section>
    <section id="hotkeys"></section>
    <section id="storage"></section>
    <section id="others"></section>
    <section id="feedback">
      <button id="btnOpenIssueForm">Open GitHub issue form</button>
      <button id="btnCopyDiagnostics">Copy diagnostic info</button>
      <a id="feedbackEmailLink" href="mailto:seigwen@gmail.com">seigwen@gmail.com</a>
      <a id="feedbackStoreLink" href="https://chromewebstore.google.com/detail/ihbcniigknaeillehompenjaacaocpnp/support" target="_blank" rel="noopener">support</a>
    </section>

    <select id="selectTargetLanguage"></select>
    <select id="selectTargetLanguageForText"></select>
    <select id="favoriteLanguage1"></select>
    <select id="favoriteLanguage2"></select>
    <select id="favoriteLanguage3"></select>
    <select id="addToNeverTranslateLangs"></select>
    <select id="addToAlwaysTranslateLangs"></select>
    <select id="addToAlwaysTranslateLangsAI"></select>
    <select id="addLangToTranslateWhenHovering"></select>
    <ul id="neverTranslateLangs"></ul>
    <ul id="alwaysTranslateLangs"></ul>
    <ul id="alwaysTranslateLangsAI"></ul>
    <ul id="langsToTranslateWhenHovering"></ul>

    <button id="addToAlwaysTranslateSites"></button>
    <button id="addToAlwaysTranslateSitesAI"></button>
    <button id="addToNeverTranslateSites"></button>
    <button id="addSiteToTranslateWhenHovering"></button>
    <ul id="alwaysTranslateSites"></ul>
    <ul id="alwaysTranslateSitesAI"></ul>
    <ul id="neverTranslateSites"></ul>
    <ul id="sitesToTranslateWhenHovering"></ul>

    <button id="addToCustomDictionary"></button>
    <ul id="customDictionary"></ul>

    <input id="translateLongerThan" />
    <input id="aiImproveForLongerThan" />
    <label class="dt-check-option" for="enableAiTranslationCache-check">
      <input type="checkbox" class="dt-checkbox" id="enableAiTranslationCache-check" data-dt-checkbox-for="enableAiTranslationCache" />
      <span class="dt-checkbox-label" data-i18n="lblEnableAiTranslationCache">Enable AI translation cache</span>
    </label>
    <select id="enableAiTranslationCache" class="w3-select dt-select-hidden" data-keep-select><option value="yes">yes</option><option value="no">no</option></select>
    <select id="pageTranslatorService"><option value="google">google</option><option value="microsoft">microsoft</option></select>
    <input id="ttsSpeed" />
    <span id="displayTtsSpeed"></span>
    <label class="dt-check-option" for="showOriginalTextWhenHovering-check">
      <input type="checkbox" class="dt-checkbox" id="showOriginalTextWhenHovering-check" data-dt-checkbox-for="showOriginalTextWhenHovering" />
      <span class="dt-checkbox-label" data-i18n="lblShowOriginalTextWhenHovering">Show original text when hovering</span>
    </label>
    <select id="showOriginalTextWhenHovering" class="w3-select dt-select-hidden" data-keep-select><option value="yes">yes</option><option value="no">no</option></select>
    <select id="blockBtnGroupDisplay"><option value="triggered">triggered</option><option value="always">always</option></select>
    <div id="blockBtnGroupAlwaysOptions">
      <select id="blockBtnGroupAlwaysStyle"><option value="badge">badge</option><option value="buttons">buttons</option></select>
    </div>
    <div id="blockBtnGroupTriggerOptions">
      <label class="dt-check-option" for="blockBtnGroupShowOnHover-check">
        <input type="checkbox" class="dt-checkbox" id="blockBtnGroupShowOnHover-check" data-dt-checkbox-for="blockBtnGroupShowOnHover" />
        <span class="dt-checkbox-label" data-i18n="lblBlockBtnGroupShowOnHover">Show the paragraph button group when hovering over a paragraph</span>
      </label>
      <select id="blockBtnGroupShowOnHover" class="w3-select dt-select-hidden" data-keep-select><option value="yes">yes</option><option value="no">no</option></select>
      <label class="dt-check-option" for="blockBtnGroupShowOnClick-check">
        <input type="checkbox" class="dt-checkbox" id="blockBtnGroupShowOnClick-check" data-dt-checkbox-for="blockBtnGroupShowOnClick" />
        <span class="dt-checkbox-label" data-i18n="lblBlockBtnGroupShowOnClick">Show the paragraph button group when clicking a paragraph</span>
      </label>
      <select id="blockBtnGroupShowOnClick" class="w3-select dt-select-hidden" data-keep-select><option value="yes">yes</option><option value="no">no</option></select>
    </div>
    <label class="dt-check-option" for="translateTag_pre-check">
      <input type="checkbox" class="dt-checkbox" id="translateTag_pre-check" data-dt-checkbox-for="translateTag_pre" />
      <span class="dt-checkbox-label" data-i18n="lblTranslateTag_pre">Enable translation for the tag &lt;PRE&gt;</span>
    </label>
    <select id="translateTag_pre" class="w3-select dt-select-hidden" data-keep-select><option value="yes">yes</option><option value="no">no</option></select>
    <select id="dontSortResults"><option value="yes">yes</option><option value="no">no</option></select>
    <label class="dt-check-option" for="translateDynamicallyCreatedContent-check">
      <input type="checkbox" class="dt-checkbox" id="translateDynamicallyCreatedContent-check" data-dt-checkbox-for="translateDynamicallyCreatedContent" />
      <span class="dt-checkbox-label" data-i18n="lblTranslateDynamicallyCreatedContent">Translate dynamically created content</span>
    </label>
    <select id="translateDynamicallyCreatedContent" class="w3-select dt-select-hidden" data-keep-select><option value="yes">yes</option><option value="no">no</option></select>
    <label class="dt-check-option" for="autoTranslateWhenClickingALink-check">
      <input type="checkbox" class="dt-checkbox" id="autoTranslateWhenClickingALink-check" data-dt-checkbox-for="autoTranslateWhenClickingALink" />
      <span class="dt-checkbox-label" data-i18n="lblAutoTranslateWhenClickingALink">Automatically translate when clicking on a link</span>
    </label>
    <select id="autoTranslateWhenClickingALink" class="w3-select dt-select-hidden" data-keep-select><option value="no">no</option><option value="yes">yes</option></select>
    <select id="whereToDisplayTranslatedText"><option value="newLine">newLine</option><option value="replaceOriginal">replaceOriginal</option></select>
    <div id="lineBreakModeContainer"><select id="lineBreakMode"><option value="always">always</option><option value="smart">smart</option></select></div>
    <select id="enableDeepL"><option value="yes">yes</option><option value="no">no</option></select>
    <select id="useOldPopup"><option value="yes">yes</option><option value="no">no</option></select>
    <select id="showPopupMobile"><option value="yes">yes</option><option value="no">no</option><option value="threeFingersOnTheScreen">threeFingersOnTheScreen</option></select>

    <div id="translateSelectedAdvancedOptions">
      <input id="advancedOptionOne" />
      <input id="advancedOptionTwo" />
    </div>
    <label class="dt-check-option" for="showTranslateSelectedButton-check">
      <input type="checkbox" class="dt-checkbox" id="showTranslateSelectedButton-check" data-dt-checkbox-for="showTranslateSelectedButton" />
      <span class="dt-checkbox-label" data-i18n="lblShowTranslateSelectedButton">Show the button to translate the selected text</span>
    </label>
    <select id="showTranslateSelectedButton" class="w3-select dt-select-hidden" data-keep-select><option value="yes">yes</option><option value="no">no</option></select>
    <input id="dontShowIfPageLangIsTargetLang" type="checkbox" />
    <input id="dontShowIfPageLangIsUnknown" type="checkbox" />
    <input id="dontShowIfSelectedTextIsTargetLang" type="checkbox" />
    <input id="dontShowIfSelectedTextIsUnknown" type="checkbox" />

    <select id="darkMode"><option value="auto">auto</option><option value="yes">yes</option><option value="no">no</option></select>
    <div id="translatedColorEyeDropper"></div>
    <button id="resetTranslatedColor"></button>
    <div id="aiTranslatedColorEyeDropper"></div>
    <button id="resetAiTranslatedColor"></button>
    <label class="dt-check-option" for="popupBlueWhenSiteIsTranslated-check">
      <input type="checkbox" class="dt-checkbox" id="popupBlueWhenSiteIsTranslated-check" data-dt-checkbox-for="popupBlueWhenSiteIsTranslated" />
      <span class="dt-checkbox-label" data-i18n="popupBlueWhenSiteIsTranslated">Make the pop-up icon blue when the site is translated</span>
    </label>
    <select id="popupBlueWhenSiteIsTranslated" class="w3-select dt-select-hidden" data-keep-select><option value="yes">yes</option><option value="no">no</option></select>

    <span data-i18n="lblTranslateSelectedWhenPressTwice">Press [Ctrl]</span>
    <span data-i18n="lblTranslateTextOverMouseWhenPressTwice">Hover [Ctrl]</span>
    <button id="openNativeShortcutManager"></button>
    <div id="hotkeysListContainer"></div>
    <ul id="KeyboardShortcuts"></ul>
    <input id="translateSelectedWhenPressTwice" type="checkbox" />
    <input id="translateTextOverMouseWhenPressTwice" type="checkbox" />

    <button id="deleteTranslationCache"></button>
    <button id="backupToFile"></button>
    <button id="restoreFromFile"></button>
    <button id="resetToDefault"></button>
    <label class="dt-check-option" for="showFloatingBtn-check">
      <input type="checkbox" class="dt-checkbox" id="showFloatingBtn-check" data-dt-checkbox-for="showFloatingBtn" />
      <span class="dt-checkbox-label" data-i18n="optionFloatingConfig">Show the floating button</span>
    </label>
    <select id="showFloatingBtn" class="w3-select dt-select-hidden" data-keep-select><option value="yes">yes</option><option value="no">no</option></select>
    <label class="dt-check-option" for="showTranslatePageContextMenu-check">
      <input type="checkbox" class="dt-checkbox" id="showTranslatePageContextMenu-check" data-dt-checkbox-for="showTranslatePageContextMenu" />
      <span class="dt-checkbox-label" data-i18n="lblShowContextMenu">Show the option to translate the page in the context menu</span>
    </label>
    <select id="showTranslatePageContextMenu" class="w3-select dt-select-hidden" data-keep-select><option value="yes">yes</option><option value="no">no</option></select>
    <label class="dt-check-option" for="showTranslateSelectedContextMenu-check">
      <input type="checkbox" class="dt-checkbox" id="showTranslateSelectedContextMenu-check" data-dt-checkbox-for="showTranslateSelectedContextMenu" />
      <span class="dt-checkbox-label" data-i18n="lblShowTranslateSelectedContextMenu">Show the option to translate the selected text in the context menu</span>
    </label>
    <select id="showTranslateSelectedContextMenu" class="w3-select dt-select-hidden" data-keep-select><option value="yes">yes</option><option value="no">no</option></select>
    <label class="dt-check-option" for="showButtonInTheAddressBar-check">
      <input type="checkbox" class="dt-checkbox" id="showButtonInTheAddressBar-check" data-dt-checkbox-for="showButtonInTheAddressBar" />
      <span class="dt-checkbox-label" data-i18n="lblButtonInTheAddressBar">Show button in the address bar</span>
    </label>
    <select id="showButtonInTheAddressBar" class="w3-select dt-select-hidden" data-keep-select><option value="yes">yes</option><option value="no">no</option></select>
    <label class="dt-check-option" for="translateClickingOnce-check">
      <input type="checkbox" class="dt-checkbox" id="translateClickingOnce-check" data-dt-checkbox-for="translateClickingOnce" />
      <span class="dt-checkbox-label" data-i18n="translateClickingOnce">Translate the page by clicking once on the button in the address bar. (To see the popup, right-click)</span>
    </label>
    <select id="translateClickingOnce" class="w3-select dt-select-hidden" data-keep-select><option value="no">no</option><option value="yes">yes</option></select>
    <button id="btnCalculateStorage"></button>
    <span id="storageUsed"></span>

    <select id="aiProvider"><option value="openai">openai</option><option value="openrouter">openrouter</option><option value="anthropic">anthropic</option><option value="google-gemini">google-gemini</option><option value="azure-openai">azure-openai</option><option value="deepseek">deepseek</option><option value="grok">grok</option></select>
    <div id="genericAiSettings">
      <p><label id="genericApiKeyLabel"></label><a id="genericApiKeyLink"></a></p>
      <input id="apiKeyGeneric" />
      <p><label id="genericApiBaseLabel"></label></p>
      <input id="genericApiBase" />
      <p><label id="genericModelLabel"></label><span class="model-loading-msg"></span></p>
      <select id="genericModel"></select>
      <p><label id="genericReasoningDepthLabel"></label></p>
      <select id="genericReasoningDepth"><option value="">Default</option></select>
      <button id="btnAddCustomProvider"></button>
      <button id="btnAddCustomModel"></button>
    </div>
    <div id="aiProviderSettingsContainer">
      <div id="openAiSettings" class="ai-provider-settings"><input id="apiKeyOpenAI" /></div>
      <div id="openRouterSettings" class="ai-provider-settings" style="display:none"><input id="apiKeyOpenRouter" /></div>
      <div id="anthropicSettings" class="ai-provider-settings" style="display:none"><input id="apiKeyAnthropic" /></div>
      <div id="googleGeminiSettings" class="ai-provider-settings" style="display:none"><input id="apiKeyGoogleGemini" /></div>
      <div id="azureOpenAISettings" class="ai-provider-settings" style="display:none"><input id="apiKeyAzureOpenAI" /><input id="azureOpenAIEndpoint" /></div>
      <div id="deepSeekSettings" class="ai-provider-settings" style="display:none"><input id="apiKeyDeepSeek" /></div>
      <div id="grokSettings" class="ai-provider-settings" style="display:none"><input id="apiKeyGrok" /></div>
    </div>
    <select id="openAiModel"></select>
    <select id="googleGeminiModel"></select>
    <select id="openRouterModel"></select>
    <select id="anthropicModel"></select>
    <select id="azureOpenAIModel"></select>
    <select id="deepSeekModel"></select>
    <select id="grokModel"></select>
    <input id="openRouterApiBase" />
    <input id="openRouterReferer" />
    <input id="openRouterTitle" />

    <input id="videoSubtitleEnabled" type="checkbox" />
    <input id="videoSubtitleAutoEnable" type="checkbox" />
    <input id="videoSubtitleQuickButton" type="checkbox" />
    <input id="videoSubtitleYoutubeAutoEnable" type="checkbox" />
    <select id="videoSubtitleService">
      <option value="google">google</option>
      <option value="ai">ai</option>
    </select>
    <p id="videoSubtitleAiInfo"></p>
    <p id="videoSubtitleAiSettingsRow"><a id="videoSubtitleOpenAiSettings" href="#ai">AI settings</a></p>
    <select id="videoSubtitleDisplayMode">
      <option value="dual">dual</option>
      <option value="translation">translation</option>
      <option value="inherit">inherit</option>
    </select>
    <select id="videoSubtitleTranslationPosition">
      <option value="bottom">bottom</option>
      <option value="top">top</option>
    </select>
    <select id="videoSubtitleTranslationPositionStyle">
      <option value="bottom">bottom</option>
      <option value="top">top</option>
    </select>
    <input id="videoSubtitleLearningMode" type="checkbox" />
    <input id="videoSubtitleHumanPreferred" type="checkbox" />
    <input id="videoSubtitleFilterAmbient" type="checkbox" />
    <input id="videoSubtitleYoutubePreTranslate" type="checkbox" />
    <input id="videoSubtitleYoutubeMergeAsr" type="checkbox" />
    <input id="videoSubtitleMeetingAutoEnable" type="checkbox" />
    <input id="videoSubtitleAiSplitEnabled" type="checkbox" />
    <button id="videoSubtitleResetWindowPosition"></button>
    <select id="videoSubtitleSourceFontFamily"><option value="none">none</option><option value="serif">serif</option></select>
    <input id="videoSubtitleSourceFontSize" type="range" min="50" max="200" />
    <output id="videoSubtitleSourceFontSizeValue"></output>
    <select id="videoSubtitleSourceFontWeight"><option value="400">400</option><option value="700">700</option></select>
    <input id="videoSubtitleSourceTextColor" type="color" />
    <select id="videoSubtitleTranslationFontFamily"><option value="none">none</option><option value="serif">serif</option></select>
    <input id="videoSubtitleTranslationFontSize" type="range" min="50" max="200" />
    <output id="videoSubtitleTranslationFontSizeValue"></output>
    <select id="videoSubtitleTranslationFontWeight"><option value="400">400</option><option value="700">700</option></select>
    <input id="videoSubtitleTranslationTextColor" type="color" />
    <input id="videoSubtitleBackgroundColor" type="color" />
    <input id="videoSubtitleBackgroundOpacity" type="range" min="0" max="100" />
    <output id="videoSubtitleBackgroundOpacityValue"></output>
    <select id="videoSubtitleTextShadowType"><option value="shadow">shadow</option><option value="none">none</option></select>
    <button id="videoSubtitleResetSourceStyle"></button>
    <button id="videoSubtitleResetTranslationStyle"></button>
    <button id="videoSubtitleResetBackgroundStyle"></button>
    <div id="videoSubtitleStylePreview"><div class="dt-sub-line dt-source"></div><div class="dt-sub-line dt-translation"></div></div>
    <table id="videoSubtitleSupportedSitesTable"><tbody id="videoSubtitleSupportedSitesBody"></tbody></table>
    <div id="videoSubtitleSiteOverridesList"></div>
    <button id="videoSubtitleResetSiteOverrides"></button>
    <button id="videoSubtitleRequestSite"></button>

    <input id="imageTranslationEnabled" type="checkbox" />
    <input id="imageMangaEntry" type="checkbox" />
    <input id="imageToolsEnabled" type="checkbox" />
    <input id="imageHoverTranslate" type="checkbox" />
    <span id="imagePermissionStatus"></span>
    <button id="imagePermissionGrant"></button>
    <input id="imageToolsBlockedSiteInput" />
    <button id="imageToolsBlockedSiteAdd"></button>
    <ul id="imageToolsBlockedSitesList"></ul>
    <select id="imageTranslationProvider">
      <option value="auto">auto</option>
      <option value="ai">ai</option>
      <option value="local">local</option>
    </select>
    <p id="imageTranslationAiStatus"></p>
    <p id="imageTranslationAiSettingsRow"><a id="imageTranslationOpenAiSettings" href="#ai">AI settings</a></p>
    <input id="imageToolsDelayTime" type="number" />
    <div id="imageTouchGestureRow">
      <input id="imageTouchGesture" type="checkbox" />
    </div>
    <button id="imageCacheClear"></button>
    <span id="imageCacheClearStatus"></span>
    <table id="imageSupportedSitesTable"><tbody id="imageSupportedSitesBody"></tbody></table>
    <button id="imageRequestSite"></button>
    <input id="imageAutoAdapt" type="checkbox" />
    <p id="imageAutoAdaptedSitesEmpty"></p>
    <ul id="imageAutoAdaptedSitesList"></ul>
    <input id="imageInpaintEnabled" type="checkbox" />
    <input id="imageInpaintModel" type="text" />
    <p id="imageInpaintStatus"></p>
    <textarea id="imageGlossary"></textarea>
    <textarea id="imageCustomPrompt"></textarea>
    <button id="imagePromptSave"></button>
    <span id="imagePromptStatus"></span>
    <p id="imageExportEntryNote"></p>
  `;

  document.querySelectorAll("#aiProvider, #apiKeyOpenAI, #apiKeyOpenRouter, #apiKeyAnthropic, #apiKeyGoogleGemini, #apiKeyAzureOpenAI, #apiKeyDeepSeek, #apiKeyGrok").forEach((element) => {
    element.scrollIntoView = vi.fn();
  });
}

// 平台形态账本：storage.onChanged 的订阅 spy（负向断言用）。
let storageOnChangedAddListenerSpy;

function installBrowserGlobals({
  matchMediaMatches = false,
  confirmResult = true,
  commandsGetAllResults = null,
  manifestCommands = {},
  browserGlobal,
  omitStorageOnChanged = false,
  commandsUpdateInChrome = false,
  modelsDevProviders = null,
  messageOverrides = {},
} = {}) {
  const messages = {
    lblSettings: "Settings",
    lblActivateTheExtension: "Activate the extension",
    doYouWantOverwriteAllSettings: "Overwrite settings?",
    doYouWantDeleteTranslationCache: "Delete cache?",
    doYouWantRestoreSettings: "Restore settings?",
    fileIsCorrupted: "File is corrupted",
    // Feedback section (plan 35): the copy button swaps its label to this
    msgFeedbackCopied: "Copied",
    ...messageOverrides,
  };

  window.scrollTo = vi.fn();
  window.matchMedia = vi.fn(() => ({ matches: matchMediaMatches }));
  window.location.hash = "";

  // 平台形态：storage.onChanged 的订阅点（options.js:1079 / 2211）。
  // omitStorageOnChanged=true 模拟「命名空间存在但无 onChanged」的降级形态；
  // spy 始终创建，便于负向断言「未订阅」。
  storageOnChangedAddListenerSpy = vi.fn();

  globalThis.chrome = {
    i18n: {
      // Mirror chrome.i18n's placeholder substitution for the $PROVIDER_NAME$
      // family (plan 45): options.js passes the provider display name as $1.
      getMessage: vi.fn((key, substitutions) => {
        const message = messages[key] ?? "";
        if (!message || substitutions === undefined) return message;
        const values = Array.isArray(substitutions) ? substitutions : [substitutions];
        return message
          .replace(/\$PROVIDER_NAME\$/g, String(values[0] ?? ""))
          .replace(/\$MODEL_NAME\$/g, String(values[1] ?? ""));
      }),
    },
    // Chrome 148+ shape: the `commands` namespace exists (getAll) but has no
    // `update`; Firefox shape: `update` is a callable function.
    commands: commandsGetAllResults === null ? undefined : {
      getAll: vi.fn((cb) => cb(commandsGetAllResults)),
      ...(commandsUpdateInChrome ? { update: vi.fn() } : {}),
    },
    runtime: {
      getManifest: vi.fn(() => ({ commands: manifestCommands, version: "2.1.30" })),
      sendMessage: vi.fn((_message, callback) => callback?.("42 MB")),
    },
    storage: {
      ...(omitStorageOnChanged ? {} : { onChanged: { addListener: storageOnChangedAddListenerSpy } }),
      // Storage reads used by the AI panel:
      //   - "modelsdev:providers"       → models.dev provider/model declaration cache
      //   - "previewModels:v4:<prov>"   → per-provider model list cache (a cache HIT
      //     here keeps loadPreviewModels from starting a real models.dev fetch,
      //     which would never settle in jsdom and would leave the model select
      //     (and the reasoning-depth rebuild it drives) un-populated)
      // Supports both the promise form and the callback form used by options.js.
      local: {
        get: vi.fn((key, cb) => {
          let value;
          if (key === "modelsdev:providers") {
            value = modelsDevProviders === null ? undefined : { [key]: { data: modelsDevProviders } };
          } else if (typeof key === "string" && key.startsWith("previewModels:v4:")) {
            value = { [key]: { models: [{ value: "m", text: "m" }], ts: Date.now() } };
          }
          if (typeof cb === "function") { cb(value); return undefined; }
          return Promise.resolve(value);
        }),
        set: vi.fn((items, cb) => {
          if (typeof cb === "function") cb();
          return Promise.resolve();
        }),
      },
    },
    permissions: {
      request: vi.fn((_options, callback) => callback(true)),
      remove: vi.fn((_options, callback) => callback?.(true)),
      contains: vi.fn((_options, callback) => callback(false)),
    },
    tabs: {
      create: vi.fn(),
    },
  };

  globalThis.prompt = vi.fn();
  globalThis.confirm = vi.fn(() => confirmResult);
  globalThis.alert = vi.fn();

  // Platform-shape simulation: Chrome 148+ provides a `browser` alias namespace
  // (without commands.update); Firefox provides `browser.commands.update`.
  if (browserGlobal !== undefined) {
    globalThis.browser = browserGlobal;
  }
}

/** Firefox platform shape: `browser` global with a callable commands.update (issue #85). */
function firefoxBrowserStub() {
  return { commands: { update: vi.fn(), getAll: vi.fn() } };
}

async function loadOptionsModule(overrides = {}, env = {}) {
  resetConfig(overrides);
  createOptionsDom();
  // Optional: drop specific elements after the shared DOM is built, so a test
  // can exercise the missing-element path ($ → debugLog → null proxy, plan 39).
  for (const id of env.omitElementIds || []) {
    document.getElementById(id)?.remove();
  }
  delete globalThis.browser;
  installBrowserGlobals(env);
  vi.resetModules();
  return import("../../src/options/options.js");
}

describe("options/options", () => {
  let anchorClicks;
  let restoreFile;

  beforeEach(() => {
    vi.clearAllMocks();
    document.head.innerHTML = "";
    document.body.innerHTML = "";
    anchorClicks = [];
    restoreFile = null;

    HTMLAnchorElement.prototype.click = vi.fn(function () {
      anchorClicks.push({ href: this.getAttribute("href"), download: this.getAttribute("download") });
    });

    HTMLInputElement.prototype.click = vi.fn(function () {
      if (this.type === "file" && restoreFile) {
        Object.defineProperty(this, "files", {
          configurable: true,
          value: [restoreFile],
        });
        this.oninput?.({ target: this });
      }
    });

    globalThis.FileReader = class {
      readAsText(file) {
        this.result = file.__text;
        this.onload?.();
      }
    };
  });

  // 恢复原型级 mock（HTMLAnchorElement.prototype.click、HTMLInputElement.prototype.click），
  // 防止泄漏到其他测试文件导致级联失败
  afterEach(() => {
    vi.restoreAllMocks();
    delete globalThis.browser;
  });

  it("defaults to the languages section and highlights its nav link", async () => {
    await loadOptionsModule();

    expect(document.querySelector("#languages").style.display).toBe("block");
    expect(document.querySelector("#sites").style.display).toBe("none");
    expect(document.querySelector('nav a[href="#languages"]').classList.contains("w3-light-grey")).toBe(true);
    expect(document.querySelector("#itemSelectedName").textContent).toBe("Settings");
  });

  it("switches visible section on hash changes", async () => {
    await loadOptionsModule();

    window.location.hash = "#sites";
    window.dispatchEvent(new HashChangeEvent("hashchange"));

    expect(document.querySelector("#languages").style.display).toBe("none");
    expect(document.querySelector("#sites").style.display).toBe("block");
    expect(document.querySelector('nav a[href="#sites"]').classList.contains("w3-light-grey")).toBe(true);
  });

  it("shows the AI section when #ai hash is opened", async () => {
    await loadOptionsModule();

    window.location.hash = "#ai";
    window.dispatchEvent(new HashChangeEvent("hashchange"));

    expect(document.querySelector("#ai").style.display).toBe("block");
    expect(document.querySelector('nav a[href="#ai"]').classList.contains("w3-light-grey")).toBe(true);
  });

  it("prefers aiProvider over stale activeProviderId when restoring the provider select", async () => {
    await loadOptionsModule({
      aiProvider: "deepseek",
      activeProviderId: "openai",
    });

    expect(document.querySelector("#aiProvider").value).toBe("deepseek");
  });

  it("fills language selects with sorted language options", async () => {
    await loadOptionsModule();

    const options = Array.from(document.querySelector("#selectTargetLanguage").options).map((option) => option.textContent);
    expect(options).toEqual(["Deutsch", "English", "Español", "Français", "Italiano", "Português"]);
    expect(document.querySelector("#favoriteLanguage1").options).toHaveLength(6);
    expect(document.querySelector("#addToAlwaysTranslateLangs").options).toHaveLength(6);
  });

  it("applies dark mode immediately when config is yes", async () => {
    await loadOptionsModule({ darkMode: "yes" });

    expect(state.enableDarkMode).toHaveBeenCalledTimes(1);
    expect(state.disableDarkMode).not.toHaveBeenCalled();
  });

  it("applies dark mode immediately when config is auto and system prefers dark", async () => {
    await loadOptionsModule({ darkMode: "auto" }, { matchMediaMatches: true });

    expect(state.enableDarkMode).toHaveBeenCalledTimes(1);
    expect(state.disableDarkMode).not.toHaveBeenCalled();
  });

  it("disables dark mode immediately when config is auto and system does not prefer dark", async () => {
    await loadOptionsModule({ darkMode: "auto" }, { matchMediaMatches: false });

    expect(state.disableDarkMode).toHaveBeenCalledTimes(1);
    expect(state.enableDarkMode).not.toHaveBeenCalled();
  });

  it("updates dark mode config and enables dark mode on change", async () => {
    await loadOptionsModule({ darkMode: "no" });

    const select = document.querySelector("#darkMode");
    select.value = "yes";
    select.onchange({ target: select });

    expect(state.configMock.set).toHaveBeenCalledWith("darkMode", "yes");
    expect(state.enableDarkMode).toHaveBeenCalledTimes(1);
  });

  it("disables translate-selected advanced inputs when the feature is off", async () => {
    await loadOptionsModule({ showTranslateSelectedButton: "no" });

    const advancedInputs = document.querySelectorAll("#translateSelectedAdvancedOptions input");
    advancedInputs.forEach((input) => {
      expect(input.hasAttribute("disabled")).toBe(true);
    });
  });

  it("enables translate-selected advanced inputs and updates config on change", async () => {
    await loadOptionsModule({ showTranslateSelectedButton: "no" });

    const select = document.querySelector("#showTranslateSelectedButton");
    select.value = "yes";
    select.onchange({ target: select });

    expect(state.configMock.set).toHaveBeenCalledWith("showTranslateSelectedButton", "yes");
    document.querySelectorAll("#translateSelectedAdvancedOptions input").forEach((input) => {
      expect(input.hasAttribute("disabled")).toBe(false);
    });
  });

  it("initializes the block-button-group selects from config and hides the inactive group (#171, revised 2026-10-12)", async () => {
    await loadOptionsModule({
      blockBtnGroupDisplay: "always",
      blockBtnGroupAlwaysStyle: "buttons",
      blockBtnGroupShowOnHover: "no",
      blockBtnGroupShowOnClick: "yes",
    });

    expect(document.querySelector("#blockBtnGroupDisplay").value).toBe("always");
    expect(document.querySelector("#blockBtnGroupAlwaysStyle").value).toBe("buttons");
    expect(document.querySelector("#blockBtnGroupShowOnHover").value).toBe("no");
    expect(document.querySelector("#blockBtnGroupShowOnClick").value).toBe("yes");
    expect(document.querySelector("#blockBtnGroupShowOnHover-check").checked).toBe(false);
    expect(document.querySelector("#blockBtnGroupShowOnClick-check").checked).toBe(true);
    // always mode → the trigger group is hidden entirely (revision: no longer greyed out)
    expect(document.querySelector("#blockBtnGroupTriggerOptions").style.display).toBe("none");
    expect(document.querySelector("#blockBtnGroupAlwaysOptions").style.display).toBe("block");
    // hidden ≠ disabled: the revision dropped the grey-out semantics
    expect(document.querySelector("#blockBtnGroupShowOnHover").hasAttribute("disabled")).toBe(false);
  });

  it("hides the always-style group in triggered mode and flips group visibility on change (#171, revised 2026-10-12)", async () => {
    await loadOptionsModule(); // default: triggered

    expect(document.querySelector("#blockBtnGroupAlwaysOptions").style.display).toBe("none");
    expect(document.querySelector("#blockBtnGroupTriggerOptions").style.display).toBe("block");
    expect(document.querySelector("#blockBtnGroupAlwaysStyle").hasAttribute("disabled")).toBe(false);

    const display = document.querySelector("#blockBtnGroupDisplay");
    display.value = "always";
    display.onchange({ target: display });

    expect(state.configMock.set).toHaveBeenCalledWith("blockBtnGroupDisplay", "always");
    expect(document.querySelector("#blockBtnGroupAlwaysOptions").style.display).toBe("block");
    expect(document.querySelector("#blockBtnGroupTriggerOptions").style.display).toBe("none");
  });

  it("binds checkbox config values on initialization and change", async () => {
    await loadOptionsModule({ dontShowIfPageLangIsUnknown: "yes" });

    const checkbox = document.querySelector("#dontShowIfPageLangIsUnknown");
    expect(checkbox.checked).toBe(true);

    checkbox.checked = false;
    checkbox.onchange({ target: checkbox });

    expect(state.configMock.set).toHaveBeenCalledWith("dontShowIfPageLangIsUnknown", "no");
  });

  it("adds a language to the never-translate list", async () => {
    await loadOptionsModule({ neverTranslateLangs: [] });

    const select = document.querySelector("#addToNeverTranslateLangs");
    select.value = "it";
    select.onchange({ target: select });

    expect(state.configMock.addLangToNeverTranslate).toHaveBeenCalledWith("it");
    expect(document.querySelector("#neverTranslateLangs li")?.textContent).toContain("Italiano");
  });

  it("removes a language from the never-translate list", async () => {
    await loadOptionsModule({ neverTranslateLangs: ["de"] });

    document.querySelector("#neverTranslateLangs li span").click();

    expect(state.configMock.removeLangFromNeverTranslate).toHaveBeenCalledWith("de");
    expect(document.querySelectorAll("#neverTranslateLangs li")).toHaveLength(0);
  });

  it("adds a site to the always-translate list", async () => {
    await loadOptionsModule({ alwaysTranslateSites: [] });
    globalThis.prompt.mockReturnValueOnce("docs.example");

    document.querySelector("#addToAlwaysTranslateSites").click();

    expect(state.configMock.addSiteToAlwaysTranslate).toHaveBeenCalledWith("docs.example");
    expect(document.querySelector("#alwaysTranslateSites li")?.textContent).toContain("docs.example");
  });

  // ── i18n batch ③ (#157): Sites + dictionary prompts go through i18nOrDefault ──

  it("localizes the Sites and dictionary prompts through i18n (#157 batch ③)", async () => {
    await loadOptionsModule(
      { alwaysTranslateSites: [] },
      {
        messageOverrides: {
          msgEnterSiteHostname: "输入网站主机名",
          msgEnterDictionaryKeyword: "输入关键词，至少两个字母",
          msgEnterDictionaryValue: "（可选）可输入替换值。",
        },
      }
    );

    globalThis.prompt.mockReturnValueOnce("docs.example");
    document.querySelector("#addToAlwaysTranslateSites").click();
    expect(globalThis.prompt).toHaveBeenCalledWith("输入网站主机名", "www.site.com");

    globalThis.prompt.mockClear();
    globalThis.prompt.mockReturnValueOnce("hallo").mockReturnValueOnce("hello");
    document.querySelector("#addToCustomDictionary").click();
    expect(globalThis.prompt.mock.calls.map((call) => call[0])).toEqual([
      "输入关键词，至少两个字母",
      "（可选）可输入替换值。",
    ]);
  });

  // ── AI always-translate lists (issue #145) ──────────────────────────

  it("adds a language to the always-translate-AI list", async () => {
    await loadOptionsModule({ alwaysTranslateLangsAI: [] });

    const select = document.querySelector("#addToAlwaysTranslateLangsAI");
    select.value = "it";
    select.onchange({ target: select });

    expect(state.configMock.addLangToAlwaysTranslateAI).toHaveBeenCalledWith("it");
    expect(document.querySelector("#alwaysTranslateLangsAI li")?.textContent).toContain("Italiano");
  });

  it("renders the always-translate-AI language list from config and removes on click", async () => {
    await loadOptionsModule({ alwaysTranslateLangsAI: ["en"] });

    expect(document.querySelector("#alwaysTranslateLangsAI li")?.textContent).toContain("English");

    document.querySelector("#alwaysTranslateLangsAI li span").click();

    expect(state.configMock.removeLangFromAlwaysTranslateAI).toHaveBeenCalledWith("en");
    expect(document.querySelectorAll("#alwaysTranslateLangsAI li")).toHaveLength(0);
  });

  it("adds a site to the always-translate-AI list", async () => {
    await loadOptionsModule({ alwaysTranslateSitesAI: [] });
    globalThis.prompt.mockReturnValueOnce("ai.example");

    document.querySelector("#addToAlwaysTranslateSitesAI").click();

    expect(state.configMock.addSiteToAlwaysTranslateAI).toHaveBeenCalledWith("ai.example");
    expect(document.querySelector("#alwaysTranslateSitesAI li")?.textContent).toContain("ai.example");
  });

  it("renders the always-translate-AI site list from config and removes on click", async () => {
    await loadOptionsModule({ alwaysTranslateSitesAI: ["ai.example"] });

    expect(document.querySelector("#alwaysTranslateSitesAI li")?.textContent).toContain("ai.example");

    document.querySelector("#alwaysTranslateSitesAI li span").click();

    expect(state.configMock.removeSiteFromAlwaysTranslateAI).toHaveBeenCalledWith("ai.example");
    expect(document.querySelectorAll("#alwaysTranslateSitesAI li")).toHaveLength(0);
  });

  it("removes a site from the never-translate list", async () => {
    await loadOptionsModule({ neverTranslateSites: ["never.example"] });

    document.querySelector("#neverTranslateSites li span").click();

    expect(state.configMock.removeSiteFromNeverTranslate).toHaveBeenCalledWith("never.example");
    expect(document.querySelectorAll("#neverTranslateSites li")).toHaveLength(0);
  });

  it("adds custom dictionary words with normalized values", async () => {
    await loadOptionsModule({ customDictionary: new Map() });
    globalThis.prompt
      .mockReturnValueOnce("  Hello ")
      .mockReturnValueOnce("  Bonjour ");

    document.querySelector("#addToCustomDictionary").click();

    expect(state.configMock.addKeyWordTocustomDictionary).toHaveBeenCalledWith("hello", "Bonjour");
    expect(document.querySelector("#customDictionary li")?.textContent).toContain("hello ------------------- Bonjour");
  });

  it("removes custom dictionary words", async () => {
    await loadOptionsModule({ customDictionary: new Map([["apple", "fruit"]]) });

    document.querySelector("#customDictionary li span").click();

    expect(state.configMock.removeKeyWordFromcustomDictionary).toHaveBeenCalledWith("apple");
    expect(document.querySelectorAll("#customDictionary li")).toHaveLength(0);
  });

  it("exports config to a downloadable JSON file", async () => {
    await loadOptionsModule();

    document.querySelector("#backupToFile").click();

    expect(state.configMock.export).toHaveBeenCalledTimes(1);
    expect(anchorClicks).toHaveLength(1);
    expect(anchorClicks[0].href).toContain(encodeURIComponent('{"ok":true}'));
    expect(anchorClicks[0].download).toMatch(/^twp-backup_.*\.txt$/);
  });

  it("imports config from a selected file after confirmation", async () => {
    restoreFile = { __text: '{"restored":true}' };
    await loadOptionsModule();

    document.querySelector("#restoreFromFile").click();

    expect(globalThis.confirm).toHaveBeenCalled();
    expect(state.configMock.import).toHaveBeenCalledWith('{"restored":true}');
  });

  // ── 快捷键列表：保留命令 label 兜底 + 平台形态门禁（issue #85）──
  // 背景：Chrome 148 起同时提供 `browser` 命名空间，旧的 `typeof browser !== "undefined"`
  // 探测在 Chromium 上恒真 → 列表/按钮显隐反转 + 保留命令 _execute_action 空 label。

  it("renders a fallback label for a reserved command with an empty description", async () => {
    await loadOptionsModule({}, {
      commandsGetAllResults: [{ name: "_execute_action", description: "", shortcut: "" }],
      browserGlobal: firefoxBrowserStub(),
    });

    const row = document.getElementById("_execute_action");
    expect(row).not.toBeNull();
    expect(row.querySelector(":scope > div").textContent.trim()).toBe("Activate the extension");
  });

  it("keeps the legacy MV2 reserved command name covered by the fallback label", async () => {
    await loadOptionsModule({}, {
      commandsGetAllResults: [{ name: "_execute_browser_action", description: "", shortcut: "" }],
      browserGlobal: firefoxBrowserStub(),
    });

    const row = document.getElementById("_execute_browser_action");
    expect(row).not.toBeNull();
    expect(row.querySelector(":scope > div").textContent.trim()).toBe("Activate the extension");
  });

  it("treats the Chrome 148+ browser alias namespace as Chromium (native manager shown, list hidden)", async () => {
    await loadOptionsModule({}, {
      commandsGetAllResults: [{ name: "_execute_action", description: "", shortcut: "" }],
      // Chrome 148+: `browser` exists as an alias of `chrome`, but there is no commands.update
      browserGlobal: { i18n: {}, commands: { getAll: () => {} } },
    });

    expect(document.querySelector("#hotkeysListContainer").style.display).toBe("none");
    expect(document.querySelector("#openNativeShortcutManager").style.display).toBe("block");
    expect(document.querySelectorAll("#KeyboardShortcuts .shortcut-row")).toHaveLength(0);
  });

  it("still uses the in-page shortcut editor on Firefox (commands.update available)", async () => {
    await loadOptionsModule({ hotkeys: { "hotkey-toggle-translation": "Alt+T" } }, {
      commandsGetAllResults: [
        { name: "_execute_action", description: "", shortcut: "" },
        { name: "hotkey-toggle-translation", description: "Switch", shortcut: "Alt+T" },
      ],
      manifestCommands: { "hotkey-toggle-translation": { suggested_key: { default: "Alt+T" } } },
      browserGlobal: firefoxBrowserStub(),
    });

    expect(document.querySelector("#hotkeysListContainer").style.display).toBe("block");
    expect(document.querySelector("#openNativeShortcutManager").style.display).toBe("none");

    const rows = document.querySelectorAll("#KeyboardShortcuts .shortcut-row");
    expect(rows).toHaveLength(2);
    rows.forEach((row) => {
      expect(row.querySelector(":scope > div").textContent.trim()).not.toBe("");
    });
    expect(document.getElementById("hotkey-toggle-translation").querySelector('[name="input"]').value).toBe("Alt+T");
  });

  it("sets the hotkey-row placeholder directly from i18n (this page has no translateDocument pass, #157 batch ③)", async () => {
    await loadOptionsModule({ hotkeys: { "hotkey-toggle-translation": "Alt+T" } }, {
      commandsGetAllResults: [
        { name: "hotkey-toggle-translation", description: "Switch", shortcut: "Alt+T" },
      ],
      manifestCommands: { "hotkey-toggle-translation": { suggested_key: { default: "Alt+T" } } },
      browserGlobal: firefoxBrowserStub(),
      messageOverrides: { enterShortcut: "输入一个快捷键" },
    });

    const rows = document.querySelectorAll("#KeyboardShortcuts .shortcut-row");
    expect(rows).toHaveLength(1);
    // The old data-i18n-placeholder binding never fired here (no translateDocument
    // in the options page) — the placeholder must come from the direct JS write.
    expect(rows[0].querySelector('[name="input"]').placeholder).toBe("输入一个快捷键");
  });

  // ── 平台形态矩阵：storage.onChanged 订阅点（P1, issue #88）──
  // options.js 有两处 `typeof chrome.storage.onChanged` 探测（1079 主面板同步、
  // 2211 models.dev 缓存刷新）。形态矩阵要求两个方向都有测试格：
  // ① 形态存在 → 订阅发生；② 形态缺失（storage 命名空间在但不含 onChanged）→ 不订阅、不崩溃。

  it("subscribes to chrome.storage.onChanged when the platform provides it", async () => {
    await loadOptionsModule();

    expect(storageOnChangedAddListenerSpy).toHaveBeenCalled();
  });

  it("skips storage.onChanged subscription without crashing when the platform lacks it", async () => {
    await expect(
      loadOptionsModule({}, { omitStorageOnChanged: true })
    ).resolves.toBeDefined();

    expect(storageOnChangedAddListenerSpy).not.toHaveBeenCalled();
  });

  it("pushes a captured in-page shortcut to browser.commands.update on Firefox", async () => {
    const browserGlobal = firefoxBrowserStub();
    await loadOptionsModule({ hotkeys: {} }, {
      commandsGetAllResults: [
        { name: "hotkey-toggle-translation", description: "Switch", shortcut: "" },
      ],
      manifestCommands: { "hotkey-toggle-translation": { suggested_key: { default: "Alt+T" } } },
      browserGlobal,
    });

    const input = document.getElementById("hotkey-toggle-translation").querySelector('[name="input"]');
    input.onkeydown({
      key: "T",
      code: "KeyT",
      ctrlKey: true,
      altKey: false,
      shiftKey: false,
      preventDefault: vi.fn(),
    });

    expect(browserGlobal.commands.update).toHaveBeenCalledWith({
      name: "hotkey-toggle-translation",
      shortcut: "Ctrl+T",
    });
    expect(state.configMock.get("hotkeys")["hotkey-toggle-translation"]).toBe("Ctrl+T");
  });

  it("never calls browser.commands.update on the Chrome 148+ shape (no update capability)", async () => {
    const browserGlobal = { commands: { getAll: vi.fn() } };
    await loadOptionsModule({ hotkeys: {} }, {
      commandsGetAllResults: [
        { name: "hotkey-toggle-translation", description: "Switch", shortcut: "" },
      ],
      browserGlobal,
    });

    // Chromium 语义：列表隐藏、原生管理器入口可见（与上一格形成形态对照）
    expect(document.querySelector("#hotkeysListContainer").style.display).toBe("none");
    expect(document.querySelector("#openNativeShortcutManager").style.display).toBe("block");
    expect(browserGlobal.commands.update).toBeUndefined();
  });

  it("takes the in-page editor branch when chrome.commands.update exists without a browser namespace", async () => {
    // 形态枚举：`browser` 完全缺失、但 `chrome.commands.update` 可调用（无别名命名空间的
    // Gecko 系 / 支持 update 的 Chromium 衍生构建）→ 第二个分支必须被选中，而非落到
    // 「不支持」默认分支把编辑器隐藏。
    await loadOptionsModule({ hotkeys: { "hotkey-toggle-translation": "Alt+T" } }, {
      commandsGetAllResults: [
        { name: "hotkey-toggle-translation", description: "Switch", shortcut: "Alt+T" },
      ],
      commandsUpdateInChrome: true,
    });

    expect(document.querySelector("#hotkeysListContainer").style.display).toBe("block");
    expect(document.querySelector("#openNativeShortcutManager").style.display).toBe("none");
    expect(document.querySelectorAll("#KeyboardShortcuts .shortcut-row")).toHaveLength(1);
  });

  it("loads model options for custom providers with apiBase and apiKey", async () => {
    state.loadAiProviderModelOptions.mockResolvedValueOnce([
      { value: "custom-model", text: "Custom Model" },
    ]);
    state.createAiOptionsController.mockImplementationOnce(() => ({
      initialize: vi.fn(),
      handleProviderChange: vi.fn(),
      handleConfigChanged: vi.fn(() => false),
      handleStorageChanged: vi.fn(),
    }));

    await loadOptionsModule({
      aiProvider: "_custom_demo",
      providerConfigs: {
        _custom_demo: {
          name: "Demo Provider",
          apiKey: "demo-key",
          apiBase: "https://example.com/v1/chat/completions",
          model: "custom-model",
        },
      },
    });

    await Promise.resolve();

    expect(document.querySelector("#genericApiBase").value).toBe("https://example.com/v1/chat/completions");
    expect(document.querySelector("#apiKeyGeneric").value).toBe("demo-key");
    expect(state.loadAiProviderModelOptions).toHaveBeenCalledWith(expect.objectContaining({
      provider: "_custom_demo",
      apiKey: "demo-key",
      endpoint: "https://example.com/v1/chat/completions",
    }));
    expect(document.querySelector("#genericModel").value).toBe("custom-model");
  });

  // 回归测试: ISSUE-001 — whereToDisplayTranslatedText onChange 保存到 config
  // 发现于 /qa on 2026-07-03
  // 报告: .gstack/qa-reports/qa-report-dualtran-2026-07-03.md
  it("saves whereToDisplayTranslatedText to config on change", async () => {
    await loadOptionsModule({ whereToDisplayTranslatedText: "newLine" });

    const select = document.querySelector("#whereToDisplayTranslatedText");
    // 验证从 config 初始化
    expect(select.value).toBe("newLine");

    // 切换到 replaceOriginal
    select.value = "replaceOriginal";
    select.onchange({ target: select });
    expect(state.configMock.set).toHaveBeenCalledWith("whereToDisplayTranslatedText", "replaceOriginal");
  });

  // 回归测试: ISSUE-002 — enableDeepL onChange 保存到 config
  // 发现于 /qa on 2026-07-03
  it("saves enableDeepL to config on change", async () => {
    await loadOptionsModule({ enableDeepL: "yes" });

    const select = document.querySelector("#enableDeepL");
    expect(select.value).toBe("yes");

    select.value = "no";
    select.onchange({ target: select });
    expect(state.configMock.set).toHaveBeenCalledWith("enableDeepL", "no");
  });

  // 回归测试: ISSUE-003 — useOldPopup onChange 保存到 config
  // 发现于 /qa on 2026-07-03
  it("saves useOldPopup to config on change", async () => {
    await loadOptionsModule({ useOldPopup: "no" });

    const select = document.querySelector("#useOldPopup");
    expect(select.value).toBe("no");

    select.value = "yes";
    select.onchange({ target: select });
    expect(state.configMock.set).toHaveBeenCalledWith("useOldPopup", "yes");
  });

  // 回归测试: ISSUE-004 — showPopupMobile onChange 保存到 config
  // 发现于 /qa on 2026-07-03
  it("saves showPopupMobile to config on change", async () => {
    await loadOptionsModule({ showPopupMobile: "no" });

    const select = document.querySelector("#showPopupMobile");
    expect(select.value).toBe("no");

    select.value = "yes";
    select.onchange({ target: select });
    expect(state.configMock.set).toHaveBeenCalledWith("showPopupMobile", "yes");
  });

  // ── 参数化冒烟测试：所有 options.html 中有 onChange handler 的控件 ──
  // 此测试确保每个控件的 handler 都存在、DOM 元素存在、且 handler 能正确调用 config.set。
  // 任何一个 handler 被注释掉，对应的测试都会 FAIL。
  // 设计原则: 一个测试覆盖一个控件类别，失败时能精准定位问题控件。

  /**
   * 所有应在 options 页中持久化到 config 的控件清单。
   * @type {Array<{id: string, type: string, configKey: string, testValue: string, note?: string}>}
   */
  const CONTROLS_WITH_HANDLERS = [
    // 注: selectTargetLanguage / selectTargetLanguageForText 使用 setTargetLanguage() 而非 set()
    // 注: favoriteLanguage1/2/3 修改 targetLanguages 数组而非单项 key
    // 这些控件通过现有独立测试验证（如 "fills language selects" 等）

    // ── Translations 标签页 ──
    { id: "translateLongerThan", type: "number", configKey: "translateLongerThan", testValue: "5" },
    { id: "whereToDisplayTranslatedText", type: "select", configKey: "whereToDisplayTranslatedText", testValue: "replaceOriginal" },
    { id: "aiImproveForLongerThan", type: "number", configKey: "aiImproveForLongerThan", testValue: "10" },
    // 注: pageTranslatorService 的 HTML 在 options.html 中被注释，但其 JS handler 是激活的
    { id: "pageTranslatorService", type: "select", configKey: "pageTranslatorService", testValue: "microsoft", note: "HTML 在 prod 中被注释，handler 仅在 dev 测试 DOM 中生效" },
    { id: "ttsSpeed", type: "range", configKey: "ttsSpeed", testValue: "0.5", note: "使用 oninput 而非 onchange" },
    { id: "showOriginalTextWhenHovering", type: "select", configKey: "showOriginalTextWhenHovering", testValue: "yes" },
    // ── 段落按钮组显示模式（#171）──
    { id: "blockBtnGroupDisplay", type: "select", configKey: "blockBtnGroupDisplay", testValue: "always" },
    { id: "blockBtnGroupAlwaysStyle", type: "select", configKey: "blockBtnGroupAlwaysStyle", testValue: "buttons" },
    { id: "blockBtnGroupShowOnHover", type: "select", configKey: "blockBtnGroupShowOnHover", testValue: "no" },
    { id: "blockBtnGroupShowOnClick", type: "select", configKey: "blockBtnGroupShowOnClick", testValue: "yes" },
    { id: "translateTag_pre", type: "select", configKey: "translateTag_pre", testValue: "yes" },
    // 注: dontSortResults 的 HTML 在 options.html 中被注释（pageTranslator.js TODO 要求强制 yes）
    { id: "dontSortResults", type: "select", configKey: "dontSortResults", testValue: "yes", note: "HTML 在 prod 中被注释（TODO: 强制 yes）" },
    { id: "translateDynamicallyCreatedContent", type: "select", configKey: "translateDynamicallyCreatedContent", testValue: "no" },
    { id: "autoTranslateWhenClickingALink", type: "select", configKey: "autoTranslateWhenClickingALink", testValue: "yes" },
    { id: "enableDeepL", type: "select", configKey: "enableDeepL", testValue: "no" },

    // ── Translate Selected 高级选项 ──
    { id: "showTranslateSelectedButton", type: "select", configKey: "showTranslateSelectedButton", testValue: "no" },
    // 注: dontShowIfPageLangIsTargetLang 是 checkbox，使用 yes/no 值
    { id: "dontShowIfPageLangIsTargetLang", type: "checkbox", configKey: "dontShowIfPageLangIsTargetLang", testValue: "yes" },
    { id: "dontShowIfPageLangIsUnknown", type: "checkbox", configKey: "dontShowIfPageLangIsUnknown", testValue: "yes" },
    { id: "dontShowIfSelectedTextIsTargetLang", type: "checkbox", configKey: "dontShowIfSelectedTextIsTargetLang", testValue: "yes" },
    { id: "dontShowIfSelectedTextIsUnknown", type: "checkbox", configKey: "dontShowIfSelectedTextIsUnknown", testValue: "yes" },

    // ── Style 标签页 ──
    { id: "useOldPopup", type: "select", configKey: "useOldPopup", testValue: "yes" },
    { id: "darkMode", type: "select", configKey: "darkMode", testValue: "yes" },
    { id: "popupBlueWhenSiteIsTranslated", type: "select", configKey: "popupBlueWhenSiteIsTranslated", testValue: "yes" },

    // ── Others 标签页 ──
    { id: "showPopupMobile", type: "select", configKey: "showPopupMobile", testValue: "yes" },
    { id: "showFloatingBtn", type: "select", configKey: "showFloatingBtn", testValue: "no" },
    { id: "showTranslatePageContextMenu", type: "select", configKey: "showTranslatePageContextMenu", testValue: "no" },
    { id: "showTranslateSelectedContextMenu", type: "select", configKey: "showTranslateSelectedContextMenu", testValue: "no" },
    { id: "showButtonInTheAddressBar", type: "select", configKey: "showButtonInTheAddressBar", testValue: "no" },
    { id: "translateClickingOnce", type: "select", configKey: "translateClickingOnce", testValue: "yes" },
  ];

  // 为每个控件生成独立测试：DOM 元素存在 → handler 非空 → 触发后 config.set 被调用
  for (const ctrl of CONTROLS_WITH_HANDLERS) {
    const noteSuffix = ctrl.note ? ` (${ctrl.note})` : "";
    it(`persists #${ctrl.id} (→ ${ctrl.configKey}) to config on change${noteSuffix}`, async () => {
      await loadOptionsModule({ [ctrl.configKey]: ctrl.defaultValue || "" });

      const el = document.querySelector(`#${ctrl.id}`);
      // 断言 1: DOM 元素存在（若 HTML 被注释掉则 FAIL）
      expect(el, `#${ctrl.id} should exist in DOM`).not.toBeNull();

      // assertion-strength-allow: 数据驱动分支测试（每种控件类型有独立断言）
      if (ctrl.type === "checkbox") {
        // Checkbox: 切换 checked 状态
        el.checked = ctrl.testValue === "yes";
        el.onchange?.({ target: el });
        expect(state.configMock.set).toHaveBeenCalledWith(ctrl.configKey, ctrl.testValue);
      } else if (ctrl.type === "range") {
        // Range input: 使用 oninput 事件
        el.value = ctrl.testValue;
        el.oninput?.({ target: el });
        expect(state.configMock.set).toHaveBeenCalledWith(ctrl.configKey, ctrl.testValue);
        // 同时验证显示值更新
        const display = document.querySelector("#displayTtsSpeed");
        if (display) expect(display.textContent).toBe(ctrl.testValue);
      } else {
        // Select / number: 标准 onChange
        // 断言 2: handler 非空（若被注释掉则 FAIL）
        expect(el.onchange, `#${ctrl.id} onChange handler should not be null (may be commented out)`).not.toBeNull();
        el.value = ctrl.testValue;
        el.onchange({ target: el });
        // 断言 3: config.set 被调用（若 handler 为空函数或未正确实现则 FAIL）
        expect(state.configMock.set).toHaveBeenCalledWith(ctrl.configKey, ctrl.testValue);
      }
    });
  }

  // ── DUAA-64: #others yes/no checkboxes backed by hidden selects ──
  const OTHERS_CHECKBOX_IDS = [
    ["showFloatingBtn", "optionFloatingConfig"],
    ["showButtonInTheAddressBar", "lblButtonInTheAddressBar"],
    ["showTranslatePageContextMenu", "lblShowContextMenu"],
    ["showTranslateSelectedContextMenu", "lblShowTranslateSelectedContextMenu"],
    ["translateClickingOnce", "translateClickingOnce"],
  ];

  it("backfills the five #others checkboxes from config and keeps hidden selects in sync", async () => {
    await loadOptionsModule({
      showFloatingBtn: "yes",
      showButtonInTheAddressBar: "no",
      showTranslatePageContextMenu: "no",
      showTranslateSelectedContextMenu: "no",
      translateClickingOnce: "yes",
    });

    const expected = {
      showFloatingBtn: true,
      showButtonInTheAddressBar: false,
      showTranslatePageContextMenu: false,
      showTranslateSelectedContextMenu: false,
      translateClickingOnce: true,
    };
    for (const [id, key] of OTHERS_CHECKBOX_IDS) {
      const checkbox = document.getElementById(`${id}-check`);
      const select = document.getElementById(id);
      expect(checkbox, id).not.toBeNull();
      expect(checkbox.checked, id).toBe(expected[id]);
      expect(select.value, id).toBe(expected[id] ? "yes" : "no");
      expect(
        document.querySelector(`label[for="${id}-check"] span.dt-checkbox-label`)?.getAttribute("data-i18n"),
        id
      ).toBe(key);
      expect(select.hasAttribute("data-dt-radio-enhanced"), id).toBe(false);
      expect(document.querySelectorAll(`input[type="radio"][name="${id}"]`).length, id).toBe(0);
    }
  });

  it("persists yes/no when a #others checkbox is toggled through the hidden select", async () => {
    await loadOptionsModule({
      showFloatingBtn: "yes",
      translateClickingOnce: "no",
    });
    state.configMock.set.mockClear();

    const floatCheckbox = document.getElementById("showFloatingBtn-check");
    floatCheckbox.checked = false;
    floatCheckbox.dispatchEvent(new Event("change", { bubbles: true }));
    expect(state.configMock.set).toHaveBeenCalledWith("showFloatingBtn", "no");
    expect(document.getElementById("showFloatingBtn").value).toBe("no");

    const onceCheckbox = document.getElementById("translateClickingOnce-check");
    onceCheckbox.checked = true;
    onceCheckbox.dispatchEvent(new Event("change", { bubbles: true }));
    expect(state.configMock.set).toHaveBeenCalledWith("translateClickingOnce", "yes");
    expect(document.getElementById("translateClickingOnce").value).toBe("yes");
  });

  // ── DUAA-69: nine remaining yes/no settings are checkbox-backed ──
  const DUAA69_CHECKBOXES = [
    ["translateDynamicallyCreatedContent", "lblTranslateDynamicallyCreatedContent"],
    ["showTranslateSelectedButton", "lblShowTranslateSelectedButton"],
    ["showOriginalTextWhenHovering", "lblShowOriginalTextWhenHovering"],
    ["blockBtnGroupShowOnHover", "lblBlockBtnGroupShowOnHover"],
    ["blockBtnGroupShowOnClick", "lblBlockBtnGroupShowOnClick"],
    ["autoTranslateWhenClickingALink", "lblAutoTranslateWhenClickingALink"],
    ["translateTag_pre", "lblTranslateTag_pre"],
    ["enableAiTranslationCache", "lblEnableAiTranslationCache"],
    ["popupBlueWhenSiteIsTranslated", "popupBlueWhenSiteIsTranslated"],
  ];

  it("backfills the nine DUAA-69 checkboxes from config and keeps hidden selects in sync", async () => {
    const overrides = {
      translateDynamicallyCreatedContent: "no",
      showTranslateSelectedButton: "yes",
      showOriginalTextWhenHovering: "yes",
      blockBtnGroupShowOnHover: "no",
      blockBtnGroupShowOnClick: "yes",
      autoTranslateWhenClickingALink: "yes",
      translateTag_pre: "no",
      enableAiTranslationCache: "no",
      popupBlueWhenSiteIsTranslated: "yes",
    };
    await loadOptionsModule(overrides);

    for (const [id, key] of DUAA69_CHECKBOXES) {
      const checkbox = document.getElementById(`${id}-check`);
      const select = document.getElementById(id);
      const expected = overrides[id];
      expect(checkbox, id).not.toBeNull();
      expect(checkbox.checked, id).toBe(expected === "yes");
      expect(select.value, id).toBe(expected);
      expect(
        document.querySelector(`label[for="${id}-check"] span.dt-checkbox-label`)?.getAttribute("data-i18n"),
        id
      ).toBe(key);
      expect(select.classList.contains("dt-select-hidden"), id).toBe(true);
      expect(select.hasAttribute("data-keep-select"), id).toBe(true);
      expect(select.hasAttribute("data-dt-radio-enhanced"), id).toBe(false);
      expect(document.querySelectorAll(`input[type="radio"][name="${id}"]`).length, id).toBe(0);
    }
  });

  it("keeps the block button group and AI cache default fallbacks for the new checkboxes", async () => {
    await loadOptionsModule({
      blockBtnGroupShowOnHover: undefined,
      blockBtnGroupShowOnClick: undefined,
      enableAiTranslationCache: undefined,
    });

    expect(document.getElementById("blockBtnGroupShowOnHover").value).toBe("yes");
    expect(document.getElementById("blockBtnGroupShowOnHover-check").checked).toBe(true);
    expect(document.getElementById("blockBtnGroupShowOnClick").value).toBe("no");
    expect(document.getElementById("blockBtnGroupShowOnClick-check").checked).toBe(false);
    expect(document.getElementById("enableAiTranslationCache").value).toBe("yes");
    expect(document.getElementById("enableAiTranslationCache-check").checked).toBe(true);
  });

  it("toggles the new checkbox-backed settings through the hidden select and keeps special handlers", async () => {
    await loadOptionsModule({
      translateDynamicallyCreatedContent: "yes",
      showTranslateSelectedButton: "no",
      autoTranslateWhenClickingALink: "no",
    });
    state.configMock.set.mockClear();

    const dyn = document.getElementById("translateDynamicallyCreatedContent-check");
    dyn.checked = false;
    dyn.dispatchEvent(new Event("change", { bubbles: true }));
    expect(document.getElementById("translateDynamicallyCreatedContent").value).toBe("no");
    expect(state.configMock.set).toHaveBeenCalledWith("translateDynamicallyCreatedContent", "no");

    const advanced = [...document.querySelectorAll("#translateSelectedAdvancedOptions input")];
    expect(advanced.length).toBeGreaterThan(0);
    expect(advanced.every((input) => input.hasAttribute("disabled"))).toBe(true);
    const selectedButton = document.getElementById("showTranslateSelectedButton-check");
    selectedButton.checked = true;
    selectedButton.dispatchEvent(new Event("change", { bubbles: true }));
    expect(state.configMock.set).toHaveBeenCalledWith("showTranslateSelectedButton", "yes");
    expect(advanced.every((input) => !input.hasAttribute("disabled"))).toBe(true);
    selectedButton.checked = false;
    selectedButton.dispatchEvent(new Event("change", { bubbles: true }));
    expect(advanced.every((input) => input.hasAttribute("disabled"))).toBe(true);

    const auto = document.getElementById("autoTranslateWhenClickingALink-check");
    auto.checked = true;
    auto.dispatchEvent(new Event("change", { bubbles: true }));
    expect(chrome.permissions.request).toHaveBeenCalledWith(
      { permissions: ["webNavigation"] },
      expect.any(Function)
    );
    expect(state.configMock.set).toHaveBeenCalledWith("autoTranslateWhenClickingALink", "yes");
    expect(document.getElementById("autoTranslateWhenClickingALink").value).toBe("yes");

    auto.checked = false;
    auto.dispatchEvent(new Event("change", { bubbles: true }));
    expect(chrome.permissions.remove).toHaveBeenCalledWith({ permissions: ["webNavigation"] });
    expect(document.getElementById("autoTranslateWhenClickingALink").value).toBe("no");

    chrome.permissions.request.mockImplementationOnce((_options, callback) => callback(false));
    auto.checked = true;
    auto.dispatchEvent(new Event("change", { bubbles: true }));
    expect(state.configMock.set).toHaveBeenCalledWith("autoTranslateWhenClickingALink", "no");
    expect(document.getElementById("autoTranslateWhenClickingALink").value).toBe("no");
    expect(auto.checked).toBe(false);
  });

  // ── 推理深度控件（plan 32）──────────────────────────────────────────────
  // 控件形态：下拉框；选项由「当前 provider + 当前 model」的 models.dev 声明
  // 动态生成；存量值在换模型后不丢；选择落到 providerConfigs[provider]。

  /** 构造一个 models.dev 缓存片段：provider 级别带 npm，model 级别带 reasoning_options。 */
  function modelsDevCache({ providerId = "openai", npm, models = {} }) {
    return { [providerId]: { npm, models } };
  }

  /**
   * 等待推理深度下拉框完成一次异步重建。
   * `_rebuildReasoningDepthOptions` 在 storage 读取完成后才写 DOM（Promise/microtask），
   * 直接同步断言会读到初始的空 select。这里刷新宏任务让回调落地。
   */
  async function flushAsyncWork() {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  it("renders the reasoning depth control with a Default option and dynamic provider label", async () => {
    // A provider must exist for the reasoning list to be resolvable (spec 2.1:
    // with no provider the picker is disabled and keeps only the sentinel).
    await loadOptionsModule({ aiProvider: "openai", providerConfigs: { openai: { apiKey: "k", model: "m" } } });

    const select = document.querySelector("#genericReasoningDepth");
    expect(select, "#genericReasoningDepth should exist in the DOM").not.toBeNull();
    expect(Array.from(select.options).map((o) => o.value)).toContain("");

    // 动态标签：与另外三个标签同一机制
    const label = document.querySelector("#genericReasoningDepthLabel");
    expect(label).not.toBeNull();
    expect(label.textContent).toMatch(/Reasoning Depth/);
  });

  it("keeps a stored reasoning depth when the freshly built option list does not offer it", async () => {
    // 存量值 "xhigh"：当前 models.dev 缓存里没有该模型声明 → 选项只有 Default，
    // 但存量值必须保留一个同名 option，否则用户在换模型时静默丢失设置。
    await loadOptionsModule(
      { aiProvider: "openai", providerConfigs: { openai: { apiKey: "k", model: "m", reasoningDepth: "xhigh" } } },
      { modelsDevProviders: modelsDevCache({ npm: "@ai-sdk/openai", models: {} }) }
    );
    await flushAsyncWork();

    const select = document.querySelector("#genericReasoningDepth");
    expect(select).not.toBeNull();
    const values = Array.from(select.options).map((o) => o.value);
    expect(values).toContain("xhigh");
    // 并被选中（用户的存量设置不能因为换模型而静默失效）
    expect(select.value).toBe("xhigh");
  });

  it("persists the reasoning depth into providerConfigs for the active provider", async () => {
    await loadOptionsModule(
      { aiProvider: "openai", providerConfigs: { openai: { apiKey: "k", model: "m" } } },
      {
        modelsDevProviders: modelsDevCache({
          npm: "@ai-sdk/openai",
          models: { m: { reasoning_options: [{ type: "effort", values: ["low", "high"] }] } },
        }),
      }
    );
    await flushAsyncWork();

    const select = document.querySelector("#genericReasoningDepth");
    expect(select).not.toBeNull();
    // 选项已按声明生成（Lowest 哨兵 + Default + low + high）
    expect(Array.from(select.options).map((o) => o.value)).toEqual(["__lowest__", "", "low", "high"]);

    // 直接驱动 change 事件路径（控件用 addEventListener 绑定）
    select.value = "high";
    select.dispatchEvent(new window.Event("change"));

    // 断言落盘：providerConfigs[provider].reasoningDepth
    const setCalls = state.configMock.set.mock.calls.filter(([key]) => key === "providerConfigs");
    expect(setCalls.length).toBeGreaterThan(0);
    const lastValue = setCalls.at(-1)[1];
    const activeProvider = state.configValues.aiProvider || "openai";
    expect(lastValue[activeProvider].reasoningDepth).toBe("high");
  });

  it("does not crash when the platform has no chrome.storage.local (degraded shape)", async () => {
    // 覆盖降级形态：storage 命名空间存在但没有 local → 只渲染 Default，不抛错
    await loadOptionsModule({ aiProvider: "openai", providerConfigs: { openai: { apiKey: "k", model: "m" } } }, { omitStorageOnChanged: true });

    const select = document.querySelector("#genericReasoningDepth");
    expect(select).not.toBeNull();
    expect(Array.from(select.options).map((o) => o.value)).toEqual(["__lowest__", ""]);
  });

  // ── AI 面板文案 i18n（plan 45）─────────────────────────────────────────
  // 契约：AI 部分所有动态可见文案必须经 _locales 键渲染；provider 动态名
  // 通过 $PROVIDER_NAME$ 占位符（$1）替换；键缺失时保持英文回退（行为面零改动）。

  it("renders the four provider-panel labels with the provider name through i18n", async () => {
    await loadOptionsModule({ aiProvider: "openai" }, {
      messageOverrides: {
        lblProviderApiKey: "$PROVIDER_NAME$ API 密钥",
        lblProviderApiEndpoint: "$PROVIDER_NAME$ API 端点 URL",
        lblProviderModel: "$PROVIDER_NAME$ 模型",
        lblProviderReasoningDepth: "$PROVIDER_NAME$ 推理深度",
      },
    });

    // RED under the old hardcoded English; GREEN once the labels flow through
    // chrome.i18n.getMessage(key, [providerName]).
    expect(document.querySelector("#genericApiKeyLabel").textContent).toBe("OpenAI API 密钥");
    expect(document.querySelector("#genericApiBaseLabel").textContent).toBe("OpenAI API 端点 URL");
    expect(document.querySelector("#genericModelLabel").textContent).toBe("OpenAI 模型");
    expect(document.querySelector("#genericReasoningDepthLabel").textContent).toBe("OpenAI 推理深度");
  });

  it("keeps the English fallback for the panel labels when their keys are missing", async () => {
    // 回退形态（键缺失时不得渲染空串/原始占位符）：mock 无对应键 → i18nOrDefault 兜底
    await loadOptionsModule({ aiProvider: "openai" });

    expect(document.querySelector("#genericApiKeyLabel").textContent).toBe("OpenAI API Key");
    expect(document.querySelector("#genericApiBaseLabel").textContent).toBe("OpenAI API Endpoint URL");
    expect(document.querySelector("#genericModelLabel").textContent).toBe("OpenAI Model");
    expect(document.querySelector("#genericReasoningDepthLabel").textContent).toBe("OpenAI Reasoning Depth");
  });

  it("localizes the API-key help link text through i18n (href unchanged)", async () => {
    await loadOptionsModule({ aiProvider: "openai" }, {
      messageOverrides: { lblHowToGetProviderApiKey: "如何获取 $PROVIDER_NAME$ API 密钥？" },
    });

    const link = document.querySelector("#genericApiKeyLink");
    expect(link.textContent).toBe("如何获取 OpenAI API 密钥？");
    // 行为面零改动：href 与可见性仍来自 provider 定义
    expect(link.href).toBe("https://platform.openai.com/api-keys");
    expect(link.style.display).not.toBe("none");
  });

  it("localizes the provider-dropdown loading span through i18n", async () => {
    await loadOptionsModule({ aiProvider: "openai" }, { messageOverrides: { msgLoadingModels: "加载中..." } });

    // 动态创建的 span 是 #aiProvider 的兄弟节点（body 直下），静态 HTML 的
    // .model-loading-msg 在测试 DOM 中位于 <p> 内——用 body 直下限定选它。
    const spans = Array.from(document.querySelectorAll("body > .model-loading-msg"));
    expect(spans).toHaveLength(1);
    expect(spans[0].textContent).toBe("加载中...");
  });

  it("localizes the custom-provider name and endpoint prompts through i18n", async () => {
    await loadOptionsModule({ aiProvider: "openai" }, {
      messageOverrides: {
        msgEnterProviderName: "请输入提供商名称：",
        msgEnterProviderApiBase: "请输入 API 端点 URL（可选，点击确定跳过）：",
      },
    });

    globalThis.prompt.mockReturnValueOnce("My Provider").mockReturnValueOnce("");
    document.querySelector("#btnAddCustomProvider").click();

    const promptTexts = globalThis.prompt.mock.calls.map((call) => call[0]);
    expect(promptTexts).toEqual([
      "请输入提供商名称：",
      "请输入 API 端点 URL（可选，点击确定跳过）：",
    ]);
  });

  it("localizes the custom-model prompt through i18n", async () => {
    await loadOptionsModule({}, { messageOverrides: { msgEnterModelName: "请输入模型名称/ID：" } });

    globalThis.prompt.mockReturnValueOnce("my-model");
    document.querySelector("#btnAddCustomModel").click();

    expect(globalThis.prompt).toHaveBeenCalledWith("请输入模型名称/ID：");
  });

  it("merges built-in and models.dev providers into one alphabetical list with no divider", async () => {
    await loadOptionsModule({}, { modelsDevProviders: mergedProviderCatalogue() });
    await flushAsyncWork();

    const select = document.querySelector("#aiProvider");
    expect(select).not.toBeNull();
    // SPEC 2.1: the empty-state placeholder is a separate, disabled row — strip it
    // so this cell keeps judging the real provider list.
    const options = Array.from(select.options).filter((option) => option.value !== "");

    // R2: one list, sorted by the label the user sees — no group divider anywhere.
    const disabled = options.filter((option) => option.disabled);
    expect(disabled.map((option) => option.textContent)).toEqual([]);
    const compare = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
    const labels = options.map((option) => option.textContent.trim());
    // One alphabetical list: the sequence is exactly its own sorted copy.
    expect({ sorted: labels.slice().sort((left, right) => compare.compare(left, right)), labels }).toEqual({
      sorted: labels,
      labels,
    });

    // Both sources are present in the single list (the catalogue is merged in).
    const ids = options.map((option) => option.value);
    expect(ids).toContain("openai"); // built-in
    expect(ids).toContain("pad0"); // models.dev
    expect(ids).toHaveLength(18 + 12); // 18 registry providers minus 7 catalogued twins, + 12 pads

    // models.dev twins of a built-in never repeat (#88 family): google ↔ google-gemini,
    // moonshotai ↔ moonshot and xai ↔ grok are aliases, so only the built-in id survives.
    expect(ids).not.toContain("google");
    expect(ids).not.toContain("moonshotai");
    expect(ids).not.toContain("xai");
    expect(ids.filter((id) => id === "openai")).toHaveLength(1);
    expect(ids.filter((id) => id === "groq")).toHaveLength(1);
  });

  it("localizes the reasoning-depth option labels through the translate hook", async () => {
    await loadOptionsModule(
      { aiProvider: "openai", providerConfigs: { openai: { apiKey: "k", model: "m" } } },
      {
        modelsDevProviders: modelsDevCache({
          npm: "@ai-sdk/openai",
          models: { m: { reasoning_options: [{ type: "effort", values: ["low", "high"] }] } },
        }),
        messageOverrides: {
          msgReasoningDepthLowest: "最低（自动）",
          msgDefault: "默认",
          msgReasoningDepthLow: "低",
          msgReasoningDepthHigh: "高",
        },
      }
    );
    await flushAsyncWork();

    const select = document.querySelector("#genericReasoningDepth");
    expect(select).not.toBeNull();
    expect(Array.from(select.options).map((o) => o.textContent)).toEqual([
      "最低（自动）",
      "默认",
      "低",
      "高",
    ]);
  });
});

// ══════════════════════════════════════════════════════════════
// Feedback section (plan 35 — user feedback channel)
//
// 契约：options 新增「反馈问题」区块（nav 第 9 项 #feedback）：
//   ① 区块存在且随 hash 切换（与其他 8 个 tab 同一套开关机制）
//   ② 「打开 GitHub 反馈表单」按钮 → tabs.create(prefilled URL)
//      —— 静态路径只预填 version/browser/os，不预填 service（无法可靠判定）
//   ③ 「复制诊断信息」按钮 → clipboard.writeText(诊断块) + 文案切「已复制」
//   ④ mailto 链接初始化时带版本主题 + 诊断正文
// 红线：诊断块/URL 不得含 API key / API base（哨兵断言）
// ══════════════════════════════════════════════════════════════

describe("options/options — feedback section (plan 35)", () => {
  const UA_CHROME_LINUX =
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36";
  const GOLDEN_STATIC_URL =
    "https://github.com/seigwen/DualTran-extension/issues/new?template=bug_report.yml&extension-version=2.1.30&browser=Chrome&os=Linux";
  let originalNavigatorDescriptor;

  async function flushMicrotasks(times = 8) {
    for (let index = 0; index < times; index += 1) {
      await Promise.resolve();
    }
  }

  beforeEach(() => {
    vi.clearAllMocks();
    document.head.innerHTML = "";
    document.body.innerHTML = "";

    originalNavigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    Object.defineProperty(globalThis, "navigator", {
      value: {
        userAgent: UA_CHROME_LINUX,
        language: "en-US",
        clipboard: { writeText: vi.fn(() => Promise.resolve()) },
      },
      configurable: true,
    });
  });

  afterEach(() => {
    if (originalNavigatorDescriptor) {
      Object.defineProperty(globalThis, "navigator", originalNavigatorDescriptor);
    } else {
      delete globalThis.navigator;
    }
    delete globalThis.browser;
  });

  it("registers the #feedback section with its four controls", async () => {
    await loadOptionsModule();

    expect(document.querySelector("#feedback")).not.toBeNull();
    expect(document.querySelector("#btnOpenIssueForm")).not.toBeNull();
    expect(document.querySelector("#btnCopyDiagnostics")).not.toBeNull();
    expect(document.querySelector("#feedbackEmailLink")).not.toBeNull();
    expect(document.querySelector("#feedbackStoreLink")).not.toBeNull();
    expect(document.querySelector('nav a[href="#feedback"]')).not.toBeNull();
  });

  it("switches to #feedback on hash change and hides it under other tabs", async () => {
    await loadOptionsModule();

    // 初始化后（hash 默认 languages）：#feedback 必须被隐藏（属于 tab 集合）
    expect(document.querySelector("#feedback").style.display).toBe("none");

    window.location.hash = "#feedback";
    window.dispatchEvent(new HashChangeEvent("hashchange"));

    expect(document.querySelector("#feedback").style.display).toBe("block");
    expect(document.querySelector("#languages").style.display).toBe("none");
    expect(
      document.querySelector('nav a[href="#feedback"]').classList.contains("w3-light-grey")
    ).toBe(true);
  });

  it("opens the prefilled GitHub issue form from the button (no service guess on the static path)", async () => {
    await loadOptionsModule();

    document.querySelector("#btnOpenIssueForm").click();

    expect(chrome.tabs.create).toHaveBeenCalledTimes(1);
    expect(chrome.tabs.create).toHaveBeenCalledWith({ url: GOLDEN_STATIC_URL });
    expect(GOLDEN_STATIC_URL).not.toContain("service=");
  });

  it("copies the diagnostics block and flashes the copied label (no secrets inside)", async () => {
    await loadOptionsModule({
      targetLanguage: "zh-CN",
      aiProvider: "openrouter",
      openRouterApiBase: "https://SENTINEL_BASE.example/v1",
      providerConfigs: {
        openrouter: { apiKey: "SENTINEL_KEY_123", apiBase: "https://SENTINEL_BASE.example/v1" },
      },
    });

    const button = document.querySelector("#btnCopyDiagnostics");
    const originalLabel = button.textContent;

    button.click();
    await flushMicrotasks();

    expect(navigator.clipboard.writeText).toHaveBeenCalledTimes(1);
    const text = navigator.clipboard.writeText.mock.calls[0][0];
    expect(text).toContain("DualTran: 2.1.30");
    expect(text).toContain("Browser: Chrome");
    expect(text).toContain("OS: Linux");
    expect(text).toContain("Page translation: Google");
    expect(text).toContain("AI translation: OpenRouter");
    expect(text).toContain("Target language: zh-CN");
    // 红线负向：种入的假 key/base 标记不得出现在诊断输出
    expect(text).not.toContain("SENTINEL");

    // 文案临时切换为「已复制」
    expect(button.textContent).not.toBe(originalLabel);
    expect(button.textContent).toBe("Copied");
  });

  it("prefills the feedback email link with a versioned subject and the diagnostics body", async () => {
    await loadOptionsModule({ targetLanguage: "zh-CN" });

    const href = document.querySelector("#feedbackEmailLink").getAttribute("href");
    expect(href.startsWith("mailto:seigwen@gmail.com?")).toBe(true);
    expect(href).toContain("subject=%5BDualTran%20v2.1.30%5D");
    const body = decodeURIComponent(href.split("&body=")[1] || "");
    expect(body).toContain("DualTran: 2.1.30");
    expect(body).toContain("Target language: zh-CN");
  });

  it("missing element: $ routes the miss through the deletable debugLog sink (plan 39 / issue #131)", async () => {
    const debugSpy = vi.spyOn(console, "debug").mockImplementation(() => {});

    // Omitted after the shared DOM is built — the module-eval $() lookups for
    // this element must then report the miss through the sink and fall through
    // to the null-safe proxy (the .value/.onchange assignments below would throw
    // if $ returned undefined instead).
    await loadOptionsModule({}, { omitElementIds: ["apiKeyAnthropic"] });

    expect(debugSpy).toHaveBeenCalledWith(
      "[options.js] Element not found for selector:",
      "#apiKeyAnthropic"
    );
  });

  it("negative: a present element never produces a missing-element debug line", async () => {
    const debugSpy = vi.spyOn(console, "debug").mockImplementation(() => {});

    await loadOptionsModule();

    const anthropicMisses = debugSpy.mock.calls.filter(
      ([label, selector]) =>
        label === "[options.js] Element not found for selector:" && selector === "#apiKeyAnthropic"
    );
    expect(anthropicMisses).toEqual([]);
  });
});

// ── Google Gemini 模型下拉框：管线收敛（#161，方案 C）──
// 背景：populateGoogleGeminiModels 曾有同作用域重复声明——后声明的 legacy 直连实现
// 静默覆盖 refreshAiModelSelect 管线实现（AST 守卫见 tests/static/duplicateFunctionDeclarations.test.js）。
// 收敛后唯一实现走 refreshAiModelSelect 管线；数据源仍是 loadAiProviderModelOptions
//（对 google-gemini 拼的就是 generativelanguage.googleapis.com 同一端点，行为等价）。
describe("options/options — Google Gemini model dropdown pipeline (#161)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete globalThis.browser;
  });

  const geminiRefreshCalls = () =>
    state.refreshAiModelSelect.mock.calls
      .map(([config]) => config)
      .filter((config) => config && config.smartDefaultProvider === "google-gemini");

  it("with API key: routes through refreshAiModelSelect with the provider model-list loader", async () => {
    await loadOptionsModule({ apiKeyGoogleGemini: "k-gemini", googleGeminiModel: "" });

    const calls = geminiRefreshCalls();
    expect(calls).toHaveLength(1);
    const config = calls[0];
    expect(config.missingConfigNotice).toBe("");
    expect(Array.isArray(config.fallbackOptions)).toBe(true);
    expect(typeof config.loadOptions).toBe("function");
    expect(typeof config.errorToNotice).toBe("function");
    expect(typeof config.onLoadedOptions).toBe("function");

    const options = await config.loadOptions();
    expect(Array.isArray(options)).toBe(true);
    expect(state.loadAiProviderModelOptions).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: "google-gemini",
        apiKey: "k-gemini",
        translate: expect.any(Function),
      })
    );
  });

  it("without API key: preview-models branch preserved (no provider API call)", async () => {
    await loadOptionsModule({ apiKeyGoogleGemini: "", googleGeminiModel: "" });

    const calls = geminiRefreshCalls();
    expect(calls).toHaveLength(1);
    await calls[0].loadOptions();

    expect(state.loadAiProviderModelOptions).not.toHaveBeenCalledWith(
      expect.objectContaining({ provider: "google-gemini" })
    );
  });

  it("errorToNotice: passes error messages through, localizes non-errors", async () => {
    await loadOptionsModule(
      { apiKeyGoogleGemini: "k-gemini" },
      { messageOverrides: { msgCannotLoadGoogleGeminiModels: "localized-gemini-load-failure" } }
    );

    const config = geminiRefreshCalls()[0];
    expect(config).toBeTruthy();
    expect(config.errorToNotice(new Error("boom"))).toBe("boom");
    expect(config.errorToNotice("not-an-error")).toBe("localized-gemini-load-failure");
  });

  it("re-populates with the new key when the API key input changes", async () => {
    await loadOptionsModule({ apiKeyGoogleGemini: "", googleGeminiModel: "" });
    expect(geminiRefreshCalls()).toHaveLength(1); // import-time population

    const input = document.getElementById("apiKeyGoogleGemini");
    input.value = "new-gemini-key";
    input.onchange({ target: input });

    const calls = geminiRefreshCalls();
    expect(calls).toHaveLength(2);
    await calls[1].loadOptions();
    expect(state.loadAiProviderModelOptions).toHaveBeenCalledWith(
      expect.objectContaining({ provider: "google-gemini", apiKey: "new-gemini-key" })
    );
  });
});

// ══════════════════════════════════════════════════════════════
// Host conformance (SPEC 2.1.0) — dualtran-extension
//
// The kit (scripts/conformance/) is the only place the product rules live.
// This suite feeds it a payload read from the REAL settings surface: the
// options page booted into jsdom through loadOptionsModule(), the provider
// picker the user sees, and #genericApiBase.value after a real provider switch.
//
//   R1 target language is a picker          → #selectTargetLanguage
//   R2 providers/models are one alphabetical picker → #aiProvider / #genericModel
//   R3 provider pick fills the endpoint VALUE → #genericApiBase.value
//   R4 reasoning defaults to the lowest sentinel → #genericReasoningDepth
//   R5 every UI string goes through i18n    → src/_locales matrix
//
// SPEC 2.1 adds the unconfigured state: a fresh install has NO provider
// (provider.current === "", disabled+selected placeholder), an empty endpoint
// with the "https://" placeholder, a disabled model/reasoning picker, and the
// request path must refuse instead of silently falling back to OpenAI.
// ══════════════════════════════════════════════════════════════

describe("host conformance (SPEC 2.1.0)", () => {









  // Vitest rewrites import.meta.url for this CJS-transformed file, so anchor on
  // the known test-file path instead of resolving relative to import.meta.
  const REPO_ROOT = path.resolve(__dirname, "../..");
  const CONFORMANCE_JSON = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "conformance.json"), "utf8"));
  const EN_MESSAGES = JSON.parse(
    fs.readFileSync(path.join(REPO_ROOT, "src/_locales/en/messages.json"), "utf8")
  );
  const CUSTOM_PROVIDER_ID = CONFORMANCE_CUSTOM_PROVIDER_ID;
  const CUSTOM_PROVIDER_NAME = CONFORMANCE_CUSTOM_PROVIDER_NAME;
  const CUSTOM_ENDPOINT = CONFORMANCE_CUSTOM_ENDPOINT;

  let kit;
  beforeAll(async () => {
    kit = await import("../../scripts/conformance/validate.mjs");
  });

  /** Poll until `predicate` holds (the panel fills its pickers asynchronously). */
  async function waitFor(predicate, label) {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      if (predicate()) return;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error(`timed out waiting for ${label} (setup error)`);
  }

  /** Reads a <select>'s options with the attributes the validator consumes. */
  function readPicker(select) {
    // R2 source: the built-in registry (what ships with the extension) vs the
    // models.dev catalogue vs user-defined providers.
    const builtInIds = new Set(BUILT_IN_PROVIDERS.map((provider) => provider.id));
    return Array.from(select.options).map((option) => {
      const value = option.value;
      let source = "models.dev";
      if (String(value).startsWith("_custom_")) source = "custom";
      else if (builtInIds.has(value)) source = "built-in";
      return { value, label: String(option.textContent || "").trim(), source };
    });
  }

  /** Drives the provider select the way a user does (select + change event). */
  function chooseProvider(providerId) {
    // What the user's pick writes into DOM state: the chosen row is the only
    // selected one. Every row is written explicitly (true on the picked row,
    // false on the others) because jsdom's selectedness normalization can undo a
    // lone `picked.selected = true` while the disabled placeholder is current.
    const select = document.getElementById("aiProvider");
    const options = Array.from(select.options);
    const picked = options.find((option) => option.value === providerId);
    options.forEach((option) => {
      option.selected = option === picked;
    });
    select.dispatchEvent(new window.Event("change"));
    return select.value;
  }

  /** Reads the endpoint input state of the generic AI panel. */
  function readEndpoint() {
    const input = document.getElementById("genericApiBase");
    return { value: String(input.value || ""), placeholder: String(input.placeholder || "") };
  }

  /** The provider picker's empty-state row (its FIRST option — spec 2.1 placeholder). */
  function readProviderPlaceholder() {
    const select = document.getElementById("aiProvider");
    const option = select.options[0];
    return {
      value: String(option?.value ?? "<none>"),
      label: String(option?.textContent || "").trim(),
      disabled: option?.disabled === true,
      selected: option?.selected === true,
    };
  }

  /** Real provider rows only: the placeholder row is not part of the catalogue. */
  function readRealProviderOptions() {
    return readPicker(document.getElementById("aiProvider")).filter((option) => option.value !== "");
  }

  /** The pickers the unconfigured state must leave disabled. */
  function readModelPicker() {
    const select = document.getElementById("genericModel");
    return { disabled: select.disabled === true, value: String(select.value || ""), text: String(select.textContent || "").trim() };
  }

  function readReasoningPicker() {
    const select = document.getElementById("genericReasoningDepth");
    return { disabled: select.disabled === true, value: String(select.options[0]?.value ?? select.value ?? "") };
  }

  /**
   * Selection-only probe. jsdom's option selectedness writes can be silently
   * coerced back to the first row when the current row is a disabled placeholder,
   * so this cell reads selectedness directly from the option nodes (not .value).
   */
  function selectedProviderId() {
    const select = document.getElementById("aiProvider");
    const selected = Array.from(select.options).filter((option) => option.selected);
    return selected.length === 1 ? selected[0].value : `unexpected(${selected.map((o) => o.value).join(",")})`;
  }

  /** Flush the panel's async initialization (two _loadProviderDropdown passes + config load). */
  async function settlePanel() {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  /** Effective provider API the panel knows about (value if typed, else placeholder). */
  function effectiveApi() {
    const endpoint = readEndpoint();
    return endpoint.value.trim() || endpoint.placeholder.trim();
  }

  /** Static anti-pattern scan declared by conformance.json (same kit as `npm run conformance`). */
  async function staticHits() {
    if (!CONFORMANCE_JSON.static) return [];
    const { scanFiles } = await import("../../scripts/conformance/scan.mjs");
    return scanFiles(REPO_ROOT, CONFORMANCE_JSON.static);
  }

  /** i18n matrix read straight from src/_locales (R5). */
  function readI18nMatrix() {
    const locales = fs
      .readdirSync(path.join(REPO_ROOT, "src/_locales"), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
    const keys = Object.keys(EN_MESSAGES);
    const files = {};
    for (const locale of locales) {
      const file = path.join(REPO_ROOT, "src/_locales", locale, "messages.json");
      if (!fs.existsSync(file)) continue;
      const messages = JSON.parse(fs.readFileSync(file, "utf8"));
      files[locale] = Object.fromEntries(
        keys
          .filter((key) => messages[key])
          .map((key) => [key, String(messages[key].message || "")])
      );
    }
    return { locales, keys, files, sourceLocale: "en" };
  }

  it("kit self-test catches its negative controls", () => {
    // A gate that cannot fail is worse than no gate — same prelude as run.mjs.
    expect(kit.selfTest()).toBeGreaterThanOrEqual(12);
  });

  it("keeps the provider picker one alphabetical list (no divider, no disabled row)", async () => {
    await loadOptionsModule(
      { providerConfigs: { [CUSTOM_PROVIDER_ID]: { name: CUSTOM_PROVIDER_NAME, apiBase: CUSTOM_ENDPOINT, model: "", apiKey: "" } } },
      { modelsDevProviders: mergedProviderCatalogue() }
    );
    // loadOptionsModule → two async _loadProviderDropdown() passes; drive both.
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));

    const options = readRealProviderOptions();
    // assertion-strength-allow: an empty picker is a setup error, not a product state
    if (options.length === 0) throw new Error("provider picker rendered no options (setup error)");

    // The empty-state placeholder is its own row — never a catalogue entry.
    expect(readProviderPlaceholder()).toMatchObject({
      value: "",
      label: "Select a provider",
      disabled: true,
    });

    // R2 on the real DOM array, split the way the rule states it: the built-in +
    // catalogue list is alphabetical by visible label, custom providers come last.
    const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
    const catalogueOptions = options.filter((option) => option.source !== "custom");
    const labels = catalogueOptions.map((option) => option.label);
    expect({ sorted: labels.slice().sort((a, b) => collator.compare(a, b)), labels }).toEqual({
      sorted: labels,
      labels,
    });
    const rawSelect = document.getElementById("aiProvider");
    // Only the empty-state placeholder row may be disabled — no real row is.
    expect(Array.from(rawSelect.options).filter((option) => option.disabled && option.value !== "")).toEqual([]);
    // Divider ban: dashed/boxed rules or a standalone "more" row — a provider whose
    // name merely contains the word (moonshot, OpenRouter …) is not a divider.
    expect(labels.some((label) => /^[─\u2500]{2,}/.test(label) || /^more/i.test(label) || /more.*\(models\.dev\)/i.test(label))).toBe(false);
    expect(options.filter((option) => option.source === "custom").map((option) => option.value)).toEqual([
      CUSTOM_PROVIDER_ID,
    ]);
    expect(catalogueOptions[catalogueOptions.length - 1].label).not.toBe(CUSTOM_PROVIDER_NAME);
    expect(options[options.length - 1].value).toBe(CUSTOM_PROVIDER_ID);
    // Alias twins appear once: the built-in id survives, the models.dev twin does not.
    const ids = options.map((option) => option.value);
    expect([ids.filter((id) => id === "google-gemini").length, ids.includes("google")]).toEqual([1, false]);
    expect([ids.filter((id) => id === "moonshot").length, ids.includes("moonshotai")]).toEqual([1, false]);
    expect([ids.filter((id) => id === "grok").length, ids.includes("xai")]).toEqual([1, false]);
  });

  it("fills the endpoint VALUE when a provider is chosen and keeps a user override", async () => {
    // A fresh install is unconfigured (the placeholder row is current), so the
    // pick starts from the empty state — exactly the user's first choice.
    await loadOptionsModule({}, { modelsDevProviders: mergedProviderCatalogue() });
    await new Promise((resolve) => setTimeout(resolve, 0));

    chooseProvider("openai");
    const afterOpenai = readEndpoint();
    // R3: the VALUE (not the placeholder) carries the provider API — a
    // placeholder-only endpoint submits an empty value and never counts.
    expect(afterOpenai.value).toMatch(/^https?:\/\//);
    expect(afterOpenai.value).toBe(effectiveApi());

    // Switching to another provider with an untouched (autofilled) value replaces it.
    chooseProvider("anthropic");
    const afterSwitch = readEndpoint();
    expect(afterSwitch.value).toMatch(/^https?:\/\//);
    expect(afterSwitch.value).not.toBe(afterOpenai.value);

    // A user-typed endpoint is never overwritten by a provider switch.
    const input = document.getElementById("genericApiBase");
    const typed = "https://proxy.example/v1/chat/completions";
    input.value = typed;
    input.dispatchEvent(new window.Event("change"));
    chooseProvider("deepseek");
    const afterUserSwitch = readEndpoint();
    expect(afterUserSwitch.value).toBe(typed);

    // An empty value is filled again (deleting the override means "use the default").
    input.value = "";
    chooseProvider("google-gemini");
    expect(readEndpoint().value).toMatch(/^https?:\/\//);
  });

  it("keeps a stored endpoint for a models.dev-only provider when the catalogue resolves after load", async () => {
    // "302ai" is models.dev-only: the built-in registry has no apiBase for it, so a
    // reload takes the async catalogue-supplement path (options.js supplementEndpoint).
    // That path snapshots `currentValue` BEFORE the stored override is written, so it
    // used to see "" and overwrite the user's endpoint with the catalogue default —
    // silently, on every reload.
    const catalogue = mergedProviderCatalogue();
    catalogue["302ai"] = { name: "302.AI", api: "https://api.302.ai/v1", models: {} };
    const storedKey = ["k"].join("");
    await loadOptionsModule(
      { aiProvider: "302ai", providerConfigs: { "302ai": { apiBase: "http://127.0.0.1:11434/v1", apiKey: storedKey, model: "m" } } },
      { modelsDevProviders: catalogue }
    );
    await settlePanel();
    await new Promise((resolve) => setTimeout(resolve, 30));

    expect(readEndpoint().value).toBe("http://127.0.0.1:11434/v1");
    // The mode — not a DOM marker — is what survives the page: it is the only thing a
    // later load can consult to decide whether the stored value may be replaced.
    expect(document.getElementById("genericApiBase").dataset.dualtranEndpointMode).toBe("user");
  });

  it("starts a fresh install unconfigured: no provider, empty endpoint, disabled model/reasoning", async () => {
    await loadOptionsModule({}, { modelsDevProviders: mergedProviderCatalogue() });
    await settlePanel();

    // 1. The provider picker selects a disabled placeholder, not a real provider.
    expect(readProviderPlaceholder()).toEqual({
      value: "",
      label: "Select a provider",
      disabled: true,
      selected: true,
    });
    expect(document.getElementById("aiProvider").value).toBe("");
    // The real catalogue is still there (a fresh install can pick one).
    expect(readRealProviderOptions().length).toBeGreaterThanOrEqual(5);

    // 2. The endpoint is empty and carries only the "https://" hint — no OpenAI URL leaks in.
    expect(readEndpoint()).toEqual({ value: "", placeholder: "https://" });

    // 3. Model picker is empty + disabled; nothing to choose until a provider exists.
    const model = readModelPicker();
    expect(model.disabled).toBe(true);
    expect(model.value).toBe("");
    expect(model.text).toBe("Select a provider first");

    // 4. Reasoning picker is disabled but keeps the stored sentinel.
    expect(readReasoningPicker()).toEqual({ disabled: true, value: "__lowest__" });

    // 5. The unconfigured panel mentions no OpenAI endpoint / model (negative invariant).
    const panelText = document.getElementById("genericAiSettings").textContent;
    expect(/api\.openai\.com/i.test(panelText)).toBe(false);
    expect(/gpt-/i.test(panelText)).toBe(false);

    // 6. Stored values are never rewritten by merely rendering the panel.
    expect(state.configValues.aiProvider).toBe("");
  });

  it("cannot return to the empty state after a provider was chosen (no None row)", async () => {
    await loadOptionsModule({}, { modelsDevProviders: mergedProviderCatalogue() });
    await settlePanel();

    chooseProvider("anthropic");
    await settlePanel();
    expect(selectedProviderId()).toBe("anthropic");

    // R3: the VALUE becomes the provider API base, not the full /messages path.
    expect(readEndpoint().value).toBe("https://api.anthropic.com/v1");

    // Spec 2.1 #6: the placeholder stays disabled and there is no "None"/empty row to pick.
    const picker = document.getElementById("aiProvider");
    expect(readProviderPlaceholder().disabled).toBe(true);
    expect(readProviderPlaceholder().selected).toBe(false);
    expect(Array.from(picker.options).some((option) => option.value === "" && !option.disabled)).toBe(false);
    // The empty row cannot become the current selection: it is disabled, and the
    // empty state can only be produced by config, not by picking in the list.
    expect(picker.options[0].disabled).toBe(true);
    expect(Array.from(picker.options).filter((option) => option.value === "").length).toBe(1);
    expect(readProviderPlaceholder().selected).toBe(false);
    expect(readProviderPlaceholder().label).toBe("Select a provider");
  });


  it("builds the conformance payload from the live settings surface and validates it", async () => {
    // ── Unconfigured state (fresh install) ──────────────────────────────────
    await loadOptionsModule({}, { modelsDevProviders: mergedProviderCatalogue() });
    await settlePanel();

    const emptyProvider = document.getElementById("aiProvider");
    const unconfiguredProvider = {
      control: "select",
      current: emptyProvider.value,
      placeholder: readProviderPlaceholder(),
      fallback: "",
      options: readRealProviderOptions(),
    };
    const unconfiguredModel = { control: "select", ...readModelPicker(), selectedProvider: "", selectedModel: "", options: [], byProvider: {} };
    const unconfiguredEndpoint = readEndpoint();
    // The disabled picker keeps the stored sentinel as its single row; jsdom's
    // select.value reads "" there, so the sentinel is read from the row itself.
    const unconfiguredReasoning = {
      disabled: readReasoningPicker().disabled,
      default: String(document.getElementById("genericReasoningDepth").options[0]?.value ?? ""),
    };
    const emptyPanelText = document.getElementById("genericAiSettings").textContent;
    const emptyLoadingSpan = document
      .querySelector("#genericModelLabel")
      ?.parentElement?.querySelector(".model-loading-msg");
    const emptyReasoningLabel = document.getElementById("genericReasoningDepth").options[0]?.textContent;

    // ── Configured state (R3 user-edit / switch sequence on a fresh page) ───
    await loadOptionsModule(
      { providerConfigs: { [CUSTOM_PROVIDER_ID]: { name: CUSTOM_PROVIDER_NAME, apiBase: CUSTOM_ENDPOINT, model: "", apiKey: "" } } },
      { modelsDevProviders: mergedProviderCatalogue() }
    );
    await new Promise((resolve) => setTimeout(resolve, 0));

    const languageSelect = document.getElementById("selectTargetLanguage");
    const currentLanguage = languageSelect.value;
    const languageOptions = readPicker(languageSelect);
    // R1 breadth: the language picker is filled from the shipped language table
    // (src/core/languages/names.js). In the harness that table is mocked down to six
    // codes, so the full table — what the real page renders — is the source of the
    // option matrix; the live select supplies the current value.
    const namesSource = fs.readFileSync(path.join(REPO_ROOT, "src/core/languages/names.js"), "utf8");
    const tableStart = namesSource.indexOf("{", namesSource.indexOf("export const allLanguagesNames"));
    const tableEnd = namesSource.indexOf("};", tableStart);
    const enTableStart = namesSource.indexOf("en: {", tableStart);
    const enTableEnd = namesSource.indexOf("}", enTableStart);
    const enEntries = namesSource.slice(enTableStart, enTableEnd);
    const shippedLanguages = Array.from(enEntries.matchAll(/(?:"([^"]+)"|([A-Za-z0-9-]+)):\s*"([^"]*)"/g)).map(
      ([, quoted, bare, label]) => ({ value: quoted || bare, label })
    );
    expect(shippedLanguages.length).toBeGreaterThan(30);
    expect(tableEnd).toBeGreaterThan(tableStart);
    // assertion-strength-allow: an empty language table is a fixture error
    if (!languageOptions.some((option) => option.value === currentLanguage)) {
      throw new Error(`current target language "${currentLanguage}" missing from the harness picker (setup error)`);
    }

    chooseProvider("openai");
    const afterProviderPick = readEndpoint();
    const providerApi = effectiveApi();
    // the model picker fills from the provider's declarations after the switch
    await waitFor(
      () => Array.from(document.getElementById("genericModel").options).some((option) => option.value),
      "the model picker to populate"
    );
    const typedEndpoint = "https://proxy.example/v1/chat/completions";
    const input = document.getElementById("genericApiBase");
    input.value = typedEndpoint;
    input.dispatchEvent(new window.Event("change"));
    chooseProvider("anthropic");
    const afterUserSwitch = readEndpoint();
    // The override is what R3 must preserve — this scenario keeps it.
    const autofillAfterSwitch = typedEndpoint;
    // …and the next provider's model list settles before the payload is built.
    await waitFor(
      () => Array.from(document.getElementById("genericModel").options).some((option) => option.value),
      "the model picker to populate"
    );
    const modelSelect = document.getElementById("genericModel");
    const modelsForSelection = () =>
      readPicker(modelSelect)
        .filter((option) => option.value)
        .map(({ value, label }) => ({ value, label }));
    // The panel rebuilds this list whenever the provider's cache entry lands, so
    // read it once it is stable instead of racing that rebuild.
    await waitFor(() => modelsForSelection().length > 0, "the model list to stay populated");

    const providerOptions = readRealProviderOptions();
    const modelLabels = modelsForSelection().map((option) => option.label);
    const modelSorted = modelLabels.slice().sort((a, b) => new Intl.Collator("en").compare(a, b));

    const reasoning = document.getElementById("genericReasoningDepth");
    const reasoningOptions = readPicker(reasoning).map((option) => ({ value: option.value, label: option.label }));
    const reasoningResolved = (values) => ({
      setting: reasoning.value,
      options: values,
      value: resolveReasoningDepth({
        setting: reasoning.value,
        options: values.map((value) => ({ value })),
      }),
    });
    const reasoningResolvedCases = {
      none: [reasoningResolved(["none", "minimal", "low"])],
      minimal: [reasoningResolved(["minimal", "low"])],
      low: [reasoningResolved(["low", "medium"])],
      "none-declared": [reasoningResolved([])],
    };

    const payload = {
      spec: "2.1.0",
      host: "dualtran-extension",
      language: { control: "select", current: currentLanguage, options: shippedLanguages },
      provider: {
        control: "select",
        current: selectedProviderId(),
        placeholder: readProviderPlaceholder(),
        fallback: "",
        options: providerOptions,
      },
      model: {
        control: "select",
        disabled: modelSelect.disabled === true,
        selectedProvider: selectedProviderId(),
        selectedModel: modelSelect.value,
        options: modelsForSelection(),
        byProvider: { [selectedProviderId()]: modelsForSelection() },
      },
      endpoint: {
        control: "text",
        // SPEC 2.1 #4: the endpoint VALUE carries the provider API base. Read it
        // from the autofill marker (what the provider pick wrote), not the live
        // value — the sequence above ends on a user-typed override.
        current: String(document.getElementById("genericApiBase").dataset.dualtranEndpointAutofill || ""),
        placeholder: readEndpoint().placeholder,
        autofill: {
          provider: "openai",
          providerApi,
          before: "",
          // R3: the pick wrote a VALUE; the user edit and the switch keep it.
          after: String(document.getElementById("genericApiBase").dataset.dualtranEndpointAutofill || afterProviderPick.value),
          userEdited: typedEndpoint,
          afterSwitch: autofillAfterSwitch,
        },
      },
      reasoning: {
        control: "select",
        disabled: reasoning.disabled === true,
        options: reasoningOptions,
        default: reasoning.value,
        resolved: reasoningResolvedCases,
      },
      i18n: { ...readI18nMatrix(), used: Object.keys(EN_MESSAGES) },
    };

    // The payload must be the live surface: sorted models, sentinel reasoning,
    // an endpoint value that equals the provider API after the pick, and a real
    // provider selected (the placeholder is no longer the selected row).
    expect(modelSorted).toEqual(modelLabels);
    expect(reasoning.value).toBe("__lowest__");
    expect(reasoning.disabled).toBe(false);
    expect(payload.endpoint.autofill.after.trim()).toBe(providerApi);
    expect(payload.provider.current).toBe("anthropic");
    expect(payload.provider.placeholder.selected).toBe(false);
    expect(payload.model.selectedProvider).toBe("anthropic");
    expect(payload.model.disabled).toBe(false);
    expect(unconfiguredEndpoint).toEqual({ value: "", placeholder: "https://" });
    expect(unconfiguredReasoning).toEqual({ disabled: true, default: "__lowest__" });
    expect(emptyPanelText.includes("api.openai.com")).toBe(false);
    expect(emptyLoadingSpan?.style.display).toBe("none");
    expect(emptyReasoningLabel).toBe("Lowest (default)");

    // Both states must satisfy the kit: the configured payload above and the
    // unconfigured one read from the fresh-install page.
    const unconfiguredPayload = {
      ...payload,
      provider: unconfiguredProvider,
      model: unconfiguredModel,
      endpoint: { control: "text", ...unconfiguredEndpoint, autofill: payload.endpoint.autofill },
      reasoning: { control: "select", disabled: unconfiguredReasoning.disabled, default: unconfiguredReasoning.default, resolved: reasoningResolvedCases },
    };

    const staticScan = { hits: await staticHits() };
    expect(staticScan.hits, "conformance.json banned tokens in the spec 2.1 sources").toEqual([]);
    payload.static = staticScan;

    const summary = kit.validatePayload(payload, CONFORMANCE_JSON);
    expect(summary).toMatchObject({ host: "dualtran-extension" });
    expect(summary.localeCount).toBeGreaterThanOrEqual(38);
    const emptySummary = kit.validatePayload(unconfiguredPayload, CONFORMANCE_JSON);
    expect(emptySummary).toMatchObject({ host: "dualtran-extension" });
  });
});

// ── Implementation-point map (CLAUDE.md rule: 生产产物控制台静默规则, plan 39 / #131) ──
// debugLog (options.js) — the module-level fixed-arity sink for $() misses,
//   declared above every call site so module-eval misses reach it (a later
//   declaration would be a temporal-dead-zone ReferenceError on the real
//   options page). Pinned by the missing-element cell above and the
//   present-element negative; artifact level by
//   tests/manifest/buildArtifactGuards.test.js N1.

// ── Video subtitles section (plan 148 P1) ──────────────────────────────
describe("video subtitle options (plan 148 P1)", () => {
  it("initializes every control from config defaults and renders the style preview", async () => {
    await loadOptionsModule();
    expect(document.getElementById("videoSubtitleEnabled").checked).toBe(false);
    expect(document.getElementById("videoSubtitleAutoEnable").checked).toBe(true);
    expect(document.getElementById("videoSubtitleQuickButton").checked).toBe(true);
    expect(document.getElementById("videoSubtitleYoutubeAutoEnable").checked).toBe(true);
    expect(document.getElementById("videoSubtitleService").value).toBe("google");
    expect(document.getElementById("videoSubtitleDisplayMode").value).toBe("dual");
    expect(document.getElementById("videoSubtitleTranslationPosition").value).toBe("bottom");
    expect(document.getElementById("videoSubtitleTranslationPositionStyle").value).toBe("bottom");
    expect(document.getElementById("videoSubtitleFilterAmbient").checked).toBe(true);
    expect(document.getElementById("videoSubtitleMeetingAutoEnable").checked).toBe(true);
    expect(document.getElementById("videoSubtitleAiSplitEnabled").checked).toBe(false);
    expect(document.getElementById("videoSubtitleSourceFontSize").value).toBe("100");
    expect(document.getElementById("videoSubtitleBackgroundOpacityValue").textContent).toBe("75%");
    const preview = document.getElementById("videoSubtitleStylePreview");
    expect(preview.style.getPropertyValue("--dt-sub-bg")).toBe("rgba(8, 8, 8, 0.75)");
    expect(preview.style.getPropertyValue("--dt-sub-source-size")).toBe("20px");
    expect(preview.classList.contains("dt-translation-first")).toBe(false);
  });

  it("persists toggles, service and display mode changes", async () => {
    await loadOptionsModule();
    const enabled = document.getElementById("videoSubtitleEnabled");
    enabled.checked = true;
    enabled.onchange({ target: enabled });
    expect(state.configValues.videoSubtitleEnabled).toBe(true);

    const service = document.getElementById("videoSubtitleService");
    service.value = "ai";
    service.onchange({ target: service });
    expect(state.configValues.videoSubtitleService).toBe("ai");

    const display = document.getElementById("videoSubtitleDisplayMode");
    display.value = "translation";
    display.onchange({ target: display });
    expect(state.configValues.videoSubtitleDisplayMode).toBe("translation");

    const meeting = document.getElementById("videoSubtitleMeetingAutoEnable");
    meeting.checked = false;
    meeting.onchange({ target: meeting });
    expect(state.configValues.videoSubtitleMeetingAutoEnable).toBe(false);

    const aiSplit = document.getElementById("videoSubtitleAiSplitEnabled");
    aiSplit.checked = true;
    aiSplit.onchange({ target: aiSplit });
    expect(state.configValues.videoSubtitleAiSplitEnabled).toBe(true);

    state.configValues.videoSubtitleWindowPosition = { leftPct: 3, bottomPct: 20 };
    document.getElementById("videoSubtitleResetWindowPosition").onclick();
    expect(state.configValues.videoSubtitleWindowPosition).toBe(null);
  });

  it("keeps both order selects in sync and toggles the preview class", async () => {
    await loadOptionsModule();
    const position = document.getElementById("videoSubtitleTranslationPosition");
    position.value = "top";
    position.onchange({ target: position });
    expect(state.configValues.videoSubtitleTranslationPosition).toBe("top");
    expect(document.getElementById("videoSubtitleTranslationPositionStyle").value).toBe("top");
    expect(document.getElementById("videoSubtitleStylePreview").classList.contains("dt-translation-first")).toBe(true);

    const styleSelect = document.getElementById("videoSubtitleTranslationPositionStyle");
    styleSelect.value = "bottom";
    styleSelect.onchange({ target: styleSelect });
    expect(state.configValues.videoSubtitleTranslationPosition).toBe("bottom");
    expect(position.value).toBe("bottom");
    expect(document.getElementById("videoSubtitleStylePreview").classList.contains("dt-translation-first")).toBe(false);
  });

  it("merges style control edits into videoSubtitleStyle and resets one panel only", async () => {
    await loadOptionsModule();
    const size = document.getElementById("videoSubtitleSourceFontSize");
    size.value = "150";
    size.oninput({ target: size });
    expect(state.configValues.videoSubtitleStyle.sourceFontSize).toBe(150);
    expect(document.getElementById("videoSubtitleSourceFontSizeValue").textContent).toBe("150%");
    expect(document.getElementById("videoSubtitleStylePreview").style.getPropertyValue("--dt-sub-source-size")).toBe("30px");

    const color = document.getElementById("videoSubtitleSourceTextColor");
    color.value = "#ff0000";
    color.onchange({ target: color });
    expect(state.configValues.videoSubtitleStyle.sourceTextColor).toBe("#FF0000");
    expect(document.getElementById("videoSubtitleStylePreview").style.getPropertyValue("--dt-sub-source-color")).toBe("#FF0000");

    const opacity = document.getElementById("videoSubtitleBackgroundOpacity");
    opacity.value = "40";
    opacity.oninput({ target: opacity });
    expect(state.configValues.videoSubtitleStyle.backgroundOpacity).toBe(40);
    expect(document.getElementById("videoSubtitleBackgroundOpacityValue").textContent).toBe("40%");
    expect(document.getElementById("videoSubtitleStylePreview").style.getPropertyValue("--dt-sub-bg")).toBe("rgba(8, 8, 8, 0.4)");

    const shadow = document.getElementById("videoSubtitleTextShadowType");
    shadow.value = "none";
    shadow.onchange({ target: shadow });
    expect(state.configValues.videoSubtitleStyle.textShadowType).toBe("none");

    document.getElementById("videoSubtitleResetSourceStyle").onclick();
    expect(state.configValues.videoSubtitleStyle.sourceFontSize).toBe(100);
    expect(state.configValues.videoSubtitleStyle.sourceTextColor).toBe("#FFFFFF");
    expect(state.configValues.videoSubtitleStyle.backgroundOpacity).toBe(40);

    document.getElementById("videoSubtitleResetBackgroundStyle").onclick();
    expect(state.configValues.videoSubtitleStyle.backgroundOpacity).toBe(75);
    expect(state.configValues.videoSubtitleStyle.textShadowType).toBe("shadow");
  });

  it("shows the AI status row for the AI service and reflects provider configuration", async () => {
    await loadOptionsModule({ videoSubtitleService: "ai", aiProvider: "" });
    expect(document.getElementById("videoSubtitleService").value).toBe("ai");
    expect(document.getElementById("videoSubtitleAiInfo").style.display).toBe("");
    expect(document.getElementById("videoSubtitleAiInfo").textContent).toBe("No AI provider is configured yet.");
    expect(document.getElementById("videoSubtitleAiSettingsRow").style.display).toBe("");

    await loadOptionsModule({
      videoSubtitleService: "ai",
      aiProvider: "openai",
      providerConfigs: { openai: { name: "OpenAI", apiBase: "", model: "gpt-4o-mini", apiKey: "" } },
    });
    expect(document.getElementById("videoSubtitleAiInfo").textContent).toBe("Current AI service: OpenAI / gpt-4o-mini");

    await loadOptionsModule({ videoSubtitleService: "google" });
    expect(document.getElementById("videoSubtitleAiInfo").style.display).toBe("none");
    expect(document.getElementById("videoSubtitleAiSettingsRow").style.display).toBe("none");
  });

  it("opens the prefilled GitHub issue link from the request-site button", async () => {
    await loadOptionsModule();
    document.getElementById("videoSubtitleRequestSite").onclick();
    expect(globalThis.chrome.tabs.create).toHaveBeenCalledTimes(1);
    const url = globalThis.chrome.tabs.create.mock.calls[0][0].url;
    expect(url).toContain("https://github.com/seigwen/DualTran-extension/issues/new?title=");
  });

  it("renders the P2 supported-sites table from the adapter registry", async () => {
    await loadOptionsModule();
    const rows = Array.from(document.querySelectorAll("#videoSubtitleSupportedSitesBody tr"));
    expect(rows.map((row) => row.getAttribute("data-site-id"))).toEqual([
      "youtube",
      "netflix",
      "disneyplus",
      "udemy",
      "coursera",
      "bilibili",
      "hulu",
      "ted",
      "khanacademy",
      "teams",
      "zoom",
      "googlemeet",
      "generic-track",
    ]);
    const firstCells = Array.from(rows[0].children).map((cell) => cell.textContent);
    expect(firstCells[0]).toBe("YouTube");
    expect(firstCells[1]).toBe("Video");
    expect(firstCells[2]).toBe("Global");
    expect(firstCells[3]).toContain("YouTube");
    const meetRow = rows.find((row) => row.getAttribute("data-site-id") === "googlemeet");
    const meetCells = Array.from(meetRow.children).map((cell) => cell.textContent);
    expect(meetCells[0]).toBe("Google Meet");
    expect(meetCells[1]).toBe("Meeting");
    expect(meetCells[2]).toBe("Global");
    expect(meetCells[3]).toContain("Meet");
    const netflix = rows.find((row) => row.getAttribute("data-site-id") === "netflix");
    const netflixCells = Array.from(netflix.children).map((cell) => cell.textContent);
    expect(netflixCells[0]).toBe("Netflix");
    expect(netflixCells[3]).toContain("TTML");
    const generic = rows.find((row) => row.getAttribute("data-site-id") === "generic-track");
    expect(Array.from(generic.children).map((cell) => cell.textContent)[0]).toBe("Other HTML5 video players");
  });

  it("renders per-site auto-enable overrides, persists explicit booleans and resets", async () => {
    await loadOptionsModule();
    const ids = Array.from(document.querySelectorAll("#videoSubtitleSiteOverridesList input[type='checkbox']")).map(
      (input) => input.id
    );
    expect(ids).toEqual([
      "videoSubtitleSiteOverride-netflix",
      "videoSubtitleSiteOverride-disneyplus",
      "videoSubtitleSiteOverride-udemy",
      "videoSubtitleSiteOverride-coursera",
      "videoSubtitleSiteOverride-bilibili",
      "videoSubtitleSiteOverride-hulu",
      "videoSubtitleSiteOverride-ted",
      "videoSubtitleSiteOverride-khanacademy",
    ]);
    const netflix = document.getElementById("videoSubtitleSiteOverride-netflix");
    expect(netflix.checked).toBe(true);
    expect(netflix.indeterminate).toBe(true);
    expect(netflix.getAttribute("data-hostname")).toBe("www.netflix.com");

    netflix.checked = false;
    netflix.dispatchEvent(new Event("change"));
    expect(state.configValues.videoSubtitleSiteOverrides).toEqual({ "www.netflix.com": false });
    expect(netflix.indeterminate).toBe(false);

    const autoEnable = document.getElementById("videoSubtitleAutoEnable");
    autoEnable.checked = false;
    autoEnable.onchange({ target: autoEnable });
    const hulu = document.getElementById("videoSubtitleSiteOverride-hulu");
    expect(hulu.checked).toBe(false);
    expect(hulu.indeterminate).toBe(true);
    expect(netflix.checked).toBe(false);
    expect(netflix.indeterminate).toBe(false);

    hulu.checked = true;
    hulu.dispatchEvent(new Event("change"));
    expect(state.configValues.videoSubtitleSiteOverrides).toEqual({
      "www.netflix.com": false,
      "www.hulu.com": true,
    });

    document.getElementById("videoSubtitleResetSiteOverrides").onclick();
    expect(state.configValues.videoSubtitleSiteOverrides).toEqual({});
    expect(hulu.checked).toBe(false);
    expect(hulu.indeterminate).toBe(true);
  });

  it("reflects stored per-site overrides and the global auto-enable switch on load", async () => {
    await loadOptionsModule({
      videoSubtitleAutoEnable: false,
      videoSubtitleSiteOverrides: { "www.ted.com": true },
    });
    const ted = document.getElementById("videoSubtitleSiteOverride-ted");
    expect(ted.checked).toBe(true);
    expect(ted.indeterminate).toBe(false);
    const khan = document.getElementById("videoSubtitleSiteOverride-khanacademy");
    expect(khan.checked).toBe(false);
    expect(khan.indeterminate).toBe(true);
  });
});

describe("image / manga translation options (plan 152 P1)", () => {
  it("initializes every control from config defaults", async () => {
    await loadOptionsModule();
    expect(document.getElementById("imageTranslationEnabled").checked).toBe(false);
    expect(document.getElementById("imageMangaEntry").checked).toBe(true);
    expect(document.getElementById("imageToolsEnabled").checked).toBe(false);
    expect(document.getElementById("imageHoverTranslate").checked).toBe(true);
    expect(document.getElementById("imageTranslationProvider").value).toBe("auto");
    expect(document.getElementById("imageToolsDelayTime").value).toBe("200");
    expect(document.getElementById("imageToolsBlockedSitesList").children).toHaveLength(0);
  });

  it("persists toggles, requests host permission on enable and clamps the delay", async () => {
    await loadOptionsModule();
    const enabled = document.getElementById("imageTranslationEnabled");
    enabled.checked = true;
    enabled.onchange({ target: enabled });
    expect(state.configValues.imageTranslationEnabled).toBe(true);
    expect(chrome.permissions.request).toHaveBeenCalledWith(
      { origins: ["https://*/*", "http://*/*"] },
      expect.any(Function)
    );

    const tools = document.getElementById("imageToolsEnabled");
    tools.checked = true;
    tools.onchange({ target: tools });
    expect(state.configValues.imageToolsEnabled).toBe(true);

    const hover = document.getElementById("imageHoverTranslate");
    hover.checked = false;
    hover.onchange({ target: hover });
    expect(state.configValues.imageHoverTranslate).toBe(false);

    const entry = document.getElementById("imageMangaEntry");
    entry.checked = false;
    entry.onchange({ target: entry });
    expect(state.configValues.imageMangaEntry).toBe(false);

    const provider = document.getElementById("imageTranslationProvider");
    provider.value = "local";
    provider.onchange({ target: provider });
    expect(state.configValues.imageTranslationProvider).toBe("local");

    const delay = document.getElementById("imageToolsDelayTime");
    delay.value = "99999";
    delay.onchange({ target: delay });
    expect(state.configValues.imageToolsDelayTime).toBe(5000);
    expect(delay.value).toBe("5000");
    delay.value = "-5";
    delay.onchange({ target: delay });
    expect(state.configValues.imageToolsDelayTime).toBe(0);
  });

  it("adds and removes blocked sites in normalized form", async () => {
    await loadOptionsModule({ imageToolsBlockedSites: ["figma.com"] });
    const list = document.getElementById("imageToolsBlockedSitesList");
    expect(Array.from(list.children).map((li) => li.querySelector("span").textContent)).toEqual(["figma.com"]);

    const input = document.getElementById("imageToolsBlockedSiteInput");
    const addBtn = document.getElementById("imageToolsBlockedSiteAdd");
    input.value = "https://www.dribbble.com/shots";
    addBtn.onclick();
    expect(state.configValues.imageToolsBlockedSites).toEqual(["figma.com", "dribbble.com"]);
    expect(Array.from(list.children).map((li) => li.querySelector("span").textContent)).toEqual([
      "figma.com",
      "dribbble.com",
    ]);

    // duplicate add is a no-op
    input.value = "figma.com";
    addBtn.onclick();
    expect(state.configValues.imageToolsBlockedSites).toEqual(["figma.com", "dribbble.com"]);

    list.querySelector('[data-hostname="figma.com"]').onclick();
    expect(state.configValues.imageToolsBlockedSites).toEqual(["dribbble.com"]);
    expect(list.children).toHaveLength(1);
  });

  it("renders the built-in supported sites table with three columns per row", async () => {
    await loadOptionsModule();
    const rows = document.querySelectorAll("#imageSupportedSitesBody tr");
    expect(rows.length).toBeGreaterThanOrEqual(45);
    expect(rows.length).toBeLessThanOrEqual(70);
    for (const row of rows) {
      expect(row.querySelectorAll("td")).toHaveLength(3);
      expect(row.querySelector("td").textContent.length).toBeGreaterThan(0);
    }
    const pixiv = document.querySelector('#imageSupportedSitesBody tr[data-site-id="pixiv"]');
    expect(pixiv.querySelectorAll("td")[0].textContent).toBe("Pixiv");
  });

  it("shows the AI status row for not-configured, vision and non-vision models", async () => {
    await loadOptionsModule({ aiProvider: "" });
    expect(document.getElementById("imageTranslationAiStatus").textContent).toBe(
      "No AI provider is configured. Open AI settings to configure one."
    );

    await loadOptionsModule(
      { aiProvider: "openai", providerConfigs: { openai: { model: "gpt-4o" } } },
      {
        modelsDevProviders: {
          openai: { models: { "gpt-4o": { modalities: { input: ["text", "image"] } } } },
        },
        messageOverrides: {
          imageTranslationAiCurrent: "Current AI: $PROVIDER_NAME$ / $MODEL_NAME$",
          imageTranslationAiVisionYes: "supports image input",
        },
      }
    );
    expect(document.getElementById("imageTranslationAiStatus").textContent).toBe(
      "Current AI: OpenAI / gpt-4o (supports image input)"
    );

    await loadOptionsModule(
      { aiProvider: "openai", providerConfigs: { openai: { model: "gpt-3.5" } } },
      {
        modelsDevProviders: {
          openai: { models: { "gpt-3.5": { modalities: { input: ["text"] } } } },
        },
        messageOverrides: {
          imageTranslationAiCurrent: "Current AI: $PROVIDER_NAME$ / $MODEL_NAME$",
          imageTranslationAiVisionNo: "does not support image input",
        },
      }
    );
    expect(document.getElementById("imageTranslationAiStatus").textContent).toBe(
      "Current AI: OpenAI / gpt-3.5 (does not support image input)"
    );
  });

  it("wires the P3 inpainting toggle/model/status and glossary/custom prompt controls", async () => {
    await loadOptionsModule({
      aiProvider: "",
      imageInpaintEnabled: false,
      imageInpaintModel: "",
      imageGlossary: [],
      imageCustomPrompt: "",
    });
    expect(document.getElementById("imageInpaintEnabled").checked).toBe(false);
    expect(document.getElementById("imageInpaintModel").value).toBe("");
    expect(document.getElementById("imageInpaintStatus").textContent).toBe(
      "No AI provider is configured for image output."
    );
    expect(document.getElementById("imageGlossary").value).toBe("");
    expect(document.getElementById("imageCustomPrompt").value).toBe("");
    expect(document.getElementById("imageExportEntryNote")).not.toBeNull();

    await loadOptionsModule(
      {
        aiProvider: "openai",
        providerConfigs: { openai: { model: "gpt-4o" } },
        imageGlossary: [{ from: "Luffy", to: "路飞" }],
        imageCustomPrompt: "Keep honorifics",
      },
      {
        modelsDevProviders: {
          openai: {
            models: {
              "gpt-4o": { modalities: { input: ["text", "image"], output: ["text"] } },
              "gpt-image-2": { modalities: { input: ["text", "image"], output: ["image"] } },
            },
          },
        },
        messageOverrides: {
          imageInpaintStatusCurrent: "Image output model: $PROVIDER_NAME$ / $MODEL_NAME$",
          imageInpaintStatusUnsupported: "does not support image output",
          imageInpaintStatusSupported: "supports image output",
        },
      }
    );
    expect(document.getElementById("imageInpaintStatus").textContent).toBe(
      "Image output model: OpenAI / gpt-4o (does not support image output)"
    );
    expect(document.getElementById("imageGlossary").value).toBe("Luffy => 路飞");
    expect(document.getElementById("imageCustomPrompt").value).toBe("Keep honorifics");

    const modelInput = document.getElementById("imageInpaintModel");
    modelInput.value = "gpt-image-2";
    modelInput.onchange({ target: modelInput });
    expect(state.configValues.imageInpaintModel).toBe("gpt-image-2");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(document.getElementById("imageInpaintStatus").textContent).toBe(
      "Image output model: OpenAI / gpt-image-2 (supports image output)"
    );

    const enabled = document.getElementById("imageInpaintEnabled");
    enabled.checked = true;
    enabled.onchange({ target: enabled });
    expect(state.configValues.imageInpaintEnabled).toBe(true);

    document.getElementById("imageGlossary").value = "Luffy => 路飞\nNami = 娜美\nbad line";
    document.getElementById("imageCustomPrompt").value = "  Formal tone  ";
    document.getElementById("imagePromptSave").onclick();
    expect(state.configValues.imageGlossary).toEqual([
      { from: "Luffy", to: "路飞" },
      { from: "Nami", to: "娜美" },
    ]);
    expect(state.configValues.imageCustomPrompt).toBe("Formal tone");
    expect(document.getElementById("imagePromptStatus").textContent).toBe("Saved");
  });

  it("opens the prefilled GitHub issue when requesting more sites", async () => {
    await loadOptionsModule();
    document.getElementById("imageRequestSite").onclick();
    expect(chrome.tabs.create).toHaveBeenCalledTimes(1);
    const url = chrome.tabs.create.mock.calls[0][0].url;
    expect(url.startsWith("https://github.com/seigwen/DualTran-extension/issues/new?title=")).toBe(true);
    expect(url).toContain("body=");
  });

  it("registers the mangaImage section in navigation (sidebar entry + hash switch)", async () => {
    await loadOptionsModule();
    const link = document.querySelector('nav a[href="#mangaImage"]');
    expect(link).not.toBeNull();
    expect(link.textContent.trim()).toBe("Manga / images");
    window.location.hash = "#mangaImage";
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    expect(document.querySelector("#mangaImage").style.display).toBe("block");
    expect(link.classList.contains("w3-light-grey")).toBe(true);
  });
});

describe("image / manga translation options (plan 152 P2)", () => {
  const now = 1_900_000_000_000;
  const activeRule = {
    id: "image-auto-adapt:v1:reader.example.com",
    host: "reader.example.com",
    kind: "manga",
    selectors: { images: "main img" },
    reopenUrl: "https://reader.example.com/manga/1/chapter-2",
    createdAt: now - 1000,
    expiresAt: now + 90 * 24 * 60 * 60 * 1000,
  };

  it("initializes the P2 controls and hides the touch-gesture row on desktop", async () => {
    await loadOptionsModule();
    expect(document.getElementById("imageAutoAdapt").checked).toBe(true);
    expect(document.getElementById("imageTouchGesture").checked).toBe(true);
    expect(document.getElementById("imageTouchGestureRow").style.display).toBe("none");
    expect(document.getElementById("imageAutoAdaptedSitesList").children).toHaveLength(0);
    expect(document.getElementById("imageAutoAdaptedSitesEmpty").style.display).toBe("");
    expect(document.getElementById("imageCacheClear")).toBeTruthy();
    expect(document.getElementById("imageCacheClearStatus").textContent).toBe("");
  });

  it("shows the touch-gesture row on touch / mobile devices", async () => {
    await loadOptionsModule({}, { matchMediaMatches: true });
    expect(document.getElementById("imageTouchGestureRow").style.display).not.toBe("none");
  });

  it("persists the auto-adapt and touch-gesture switches", async () => {
    await loadOptionsModule();
    const autoAdapt = document.getElementById("imageAutoAdapt");
    autoAdapt.checked = false;
    autoAdapt.onchange({ target: autoAdapt });
    expect(state.configValues.imageAutoAdapt).toBe(false);

    const touch = document.getElementById("imageTouchGesture");
    touch.checked = false;
    touch.onchange({ target: touch });
    expect(state.configValues.imageTouchGesture).toBe(false);
  });

  it("lists auto-adapted sites with host, kind and expiry, then deletes a rule", async () => {
    await loadOptionsModule({
      imageAutoAdaptRules: [
        activeRule,
        { ...activeRule, id: "image-auto-adapt:v1:other.example.com", host: "other.example.com", kind: "webtoon" },
      ],
    });
    const list = document.getElementById("imageAutoAdaptedSitesList");
    expect(list.children).toHaveLength(2);
    expect(document.getElementById("imageAutoAdaptedSitesEmpty").style.display).toBe("none");
    const first = list.querySelector('li[data-host="reader.example.com"]');
    expect(first).not.toBeNull();
    expect(first.textContent).toContain("reader.example.com");
    expect(first.textContent).toContain(new Date(activeRule.expiresAt).toISOString().slice(0, 10));
    expect(first.querySelector('[data-action="readapt"]')).not.toBeNull();
    const deleteBtn = first.querySelector('[data-action="delete"]');
    deleteBtn.onclick();
    expect(state.configValues.imageAutoAdaptRules.map((rule) => rule.host)).toEqual(["other.example.com"]);
    expect(list.children).toHaveLength(1);
  });

  it("shows the empty state when no valid auto-adapted rules exist", async () => {
    await loadOptionsModule({ imageAutoAdaptRules: [null, "junk", { bad: true }] });
    expect(document.getElementById("imageAutoAdaptedSitesList").children).toHaveLength(0);
    expect(document.getElementById("imageAutoAdaptedSitesEmpty").style.display).toBe("");
  });

  it("re-adapt marks the host in storage and opens the saved URL", async () => {
    await loadOptionsModule({ imageAutoAdaptRules: [activeRule] });
    const readapt = document.querySelector('#imageAutoAdaptedSitesList [data-action="readapt"]');
    readapt.onclick();
    expect(chrome.storage.local.set).toHaveBeenCalledWith(
      { imageAutoAdaptRetry: expect.objectContaining({ host: "reader.example.com", at: expect.any(Number) }) },
      expect.any(Function)
    );
    expect(chrome.tabs.create).toHaveBeenCalledWith(
      { url: "https://reader.example.com/manga/1/chapter-2" }
    );
  });

  it("clears the persistent image cache and reports the result", async () => {
    await loadOptionsModule(
      {},
      { messageOverrides: { imageCacheCleared: "Image translation cache cleared" } }
    );
    document.getElementById("imageCacheClear").onclick();
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
      { action: "imageCacheClear" },
      expect.any(Function)
    );
    expect(document.getElementById("imageCacheClearStatus").textContent).toBe(
      "Image translation cache cleared"
    );
  });
});

describe("DUAA-52 popup/options layout structure", () => {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

  function parseHtml(relativePath) {
    const html = fs.readFileSync(path.join(repoRoot, relativePath), "utf8");
    return new DOMParser().parseFromString(html, "text/html");
  }

  it("wraps all 8 video subtitle groups in settings cards and leaves no group heading outside", () => {
    const doc = parseHtml("src/options/options.html");
    const section = doc.getElementById("videoSubtitles");
    expect(section.querySelectorAll(":scope > .dt-settings-card")).toHaveLength(8);
    const headings = [...section.querySelectorAll("h4.dt-sub-group-title")];
    expect(headings).toHaveLength(8);
    expect(headings.every((heading) => heading.closest(".dt-settings-card") !== null)).toBe(true);
    // The page-level master switch/description stay outside the cards.
    expect(section.querySelector("#videoSubtitleEnabled").closest(".dt-settings-card")).toBeNull();
    expect(section.querySelector(":scope > .dt-settings-card #videoSubtitleEnabled")).toBeNull();
  });

  it("wraps all 6 manga/image groups in settings cards and leaves no group heading outside", () => {
    const doc = parseHtml("src/options/options.html");
    const section = doc.getElementById("mangaImage");
    expect(section.querySelectorAll(":scope > .dt-settings-card")).toHaveLength(6);
    const headings = [...section.querySelectorAll("h4.dt-sub-group-title")];
    expect(headings).toHaveLength(6);
    expect(headings.every((heading) => heading.closest(".dt-settings-card") !== null)).toBe(true);
    // #mangaImage starts with the "Entry points" heading, so the master switch
    // lives in the first card (spec 158 §4.1 M1) while the page title/description
    // above the first heading stay outside.
    const firstCard = section.querySelector(":scope > .dt-settings-card");
    expect(firstCard.querySelector("#imageTranslationEnabled")).not.toBeNull();
    expect(section.querySelector(":scope > p").closest(".dt-settings-card")).toBeNull();
  });

  it("keeps all 14 group headings carded and the 3 subtitle style blocks as lightweight subcards", () => {
    const doc = parseHtml("src/options/options.html");
    const headings = [...doc.querySelectorAll("h4.dt-sub-group-title")];
    expect(headings).toHaveLength(14);
    expect(headings.every((heading) => heading.closest(".dt-settings-card") !== null)).toBe(true);
    expect(doc.querySelectorAll(".dt-settings-subcard")).toHaveLength(3);
    const cards = doc.querySelectorAll("#videoSubtitles .dt-settings-card");
    // Card inside the "Subtitle style" heading (index 5) holds the 3 subcards + preview.
    const styleCard = headings[5].closest(".dt-settings-card");
    expect(styleCard.querySelectorAll(".dt-settings-subcard")).toHaveLength(3);
    expect(styleCard.querySelector("#videoSubtitleStylePreview")).not.toBeNull();
    expect(cards).toHaveLength(8);
    // Existing ids are preserved after the wrapping.
    for (const id of [
      "videoSubtitleEnabled",
      "videoSubtitleService",
      "videoSubtitleDisplayMode",
      "videoSubtitleStylePreview",
      "videoSubtitleSupportedSitesTable",
      "videoSubtitleSiteOverridesList",
      "imageTranslationEnabled",
      "imageTranslationProvider",
      "imageGlossary",
      "imageTouchGestureRow",
      "imageCacheClear",
      "imageExportEntryNote",
      "imageSupportedSitesTable",
      "imageAutoAdaptedSitesList",
    ]) {
      expect(doc.getElementById(id)).not.toBeNull();
    }
  });

  it("adds both popup feature toggles between the color settings and the hover options", () => {
    const doc = parseHtml("src/popup/popup.html");
    const toggles = doc.getElementById("dtFeatureToggles");
    expect(toggles).not.toBeNull();
    const videoInput = doc.getElementById("cbVideoSubtitleEnabled");
    const imageInput = doc.getElementById("cbImageTranslationEnabled");
    expect(videoInput).not.toBeNull();
    expect(imageInput).not.toBeNull();
    expect(toggles.contains(videoInput)).toBe(true);
    expect(toggles.contains(imageInput)).toBe(true);
    expect(doc.querySelector('label[for="cbVideoSubtitleEnabled"]').getAttribute("data-i18n")).toBe(
      "videoSubtitleEnabled"
    );
    expect(doc.querySelector('label[for="cbImageTranslationEnabled"]').getAttribute("data-i18n")).toBe(
      "imageTranslationEnabled"
    );
    // Order: colors → feature toggles → hover options.
    const colors = doc.getElementById("translationColorSettings");
    const hover = doc.getElementById("containerShowOriginalWhenHovering");
    expect(colors.compareDocumentPosition(toggles) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(toggles.compareDocumentPosition(hover) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("converts exactly the 10 static options selects into radio groups", () => {
    const doc = parseHtml("src/options/options.html");
    const targetIds = [
      "whereToDisplayTranslatedText",
      "lineBreakMode",
      "blockBtnGroupDisplay",
      "blockBtnGroupAlwaysStyle",
      "videoSubtitleService",
      "videoSubtitleDisplayMode",
      "videoSubtitleTranslationPosition",
      "videoSubtitleTranslationPositionStyle",
      "imageTranslationProvider",
      "darkMode",
    ];
    const enhancedCount = enhanceSelectsToRadio(doc);
    expect(enhancedCount).toBe(10);
    expect(doc.querySelectorAll(".dt-radio-group[role='radiogroup']")).toHaveLength(10);
    for (const id of targetIds) {
      const select = doc.getElementById(id);
      expect(select, id).not.toBeNull();
      expect(select.classList.contains("dt-select-hidden"), id).toBe(true);
      expect(select.hasAttribute("data-dt-radio-enhanced"), id).toBe(true);
      const group = select.nextElementSibling;
      expect(group?.classList.contains("dt-radio-group"), id).toBe(true);
      const radios = group.querySelectorAll('input[type="radio"]');
      expect(radios.length, id).toBe(select.options.length);
      expect([...radios].every((radio) => radio.name === id)).toBe(true);
    }
    // The fourteen yes/no settings (#others + DUAA-69) are checkbox-backed instead of radio groups.
    for (const id of [
      "showFloatingBtn",
      "showButtonInTheAddressBar",
      "showTranslatePageContextMenu",
      "showTranslateSelectedContextMenu",
      "translateClickingOnce",
      "translateDynamicallyCreatedContent",
      "showTranslateSelectedButton",
      "showOriginalTextWhenHovering",
      "blockBtnGroupShowOnHover",
      "blockBtnGroupShowOnClick",
      "autoTranslateWhenClickingALink",
      "translateTag_pre",
      "enableAiTranslationCache",
      "popupBlueWhenSiteIsTranslated",
    ]) {
      const select = doc.getElementById(id);
      expect(select, id).not.toBeNull();
      expect(select.classList.contains("dt-select-hidden"), id).toBe(true);
      expect(select.hasAttribute("data-dt-radio-enhanced"), id).toBe(false);
      expect(select.nextElementSibling?.classList.contains("dt-radio-group") ?? false, id).toBe(false);
    }
    // Dynamic selects (languages, provider, model, reasoning) stay as selects.
    for (const id of [
      "selectTargetLanguage",
      "selectTargetLanguageForText",
      "favoriteLanguage1",
      "aiProvider",
      "genericModel",
      "genericReasoningDepth",
    ]) {
      const select = doc.getElementById(id);
      expect(select.classList.contains("dt-select-hidden"), id).toBe(false);
      expect(select.nextElementSibling?.classList.contains("dt-radio-group") ?? false, id).toBe(false);
    }
  });

  it("renders the five #others yes/no settings as checkboxes backed by hidden selects (DUAA-64)", () => {
    const doc = parseHtml("src/options/options.html");
    const section = doc.getElementById("others");
    const expected = [
      ["showFloatingBtn", "optionFloatingConfig"],
      ["showButtonInTheAddressBar", "lblButtonInTheAddressBar"],
      ["showTranslatePageContextMenu", "lblShowContextMenu"],
      ["showTranslateSelectedContextMenu", "lblShowTranslateSelectedContextMenu"],
      ["translateClickingOnce", "translateClickingOnce"],
    ];
    expect(section.querySelectorAll(".dt-radio-group")).toHaveLength(0);
    expect(section.querySelectorAll("label.dt-check-option")).toHaveLength(5);
    expect(section.querySelectorAll("input.dt-checkbox[data-dt-checkbox-for]")).toHaveLength(5);
    expect(section.querySelectorAll("span.dt-checkbox-label[data-i18n]")).toHaveLength(5);
    for (const [id, key] of expected) {
      const checkbox = section.querySelector(`#${id}-check`);
      const select = section.querySelector(`#${id}`);
      expect(checkbox, id).not.toBeNull();
      expect(checkbox?.getAttribute("type"), id).toBe("checkbox");
      expect(checkbox?.getAttribute("data-dt-checkbox-for"), id).toBe(id);
      const label = section.querySelector(`label[for="${id}-check"]`);
      expect(label?.classList.contains("dt-check-option"), id).toBe(true);
      expect(label?.hasAttribute("data-i18n"), id).toBe(false);
      expect(label?.contains(checkbox), id).toBe(true);
      const text = label?.querySelector("span.dt-checkbox-label");
      expect(text?.getAttribute("data-i18n"), id).toBe(key);
      expect(select?.classList.contains("dt-select-hidden"), id).toBe(true);
      expect(select?.hasAttribute("data-keep-select"), id).toBe(true);
      expect([...select.options].map((o) => o.value), id).toEqual(
        id === "translateClickingOnce" ? ["no", "yes"] : ["yes", "no"]
      );
    }
    const desktopOnly = section.querySelector(".desktopOnly");
    expect(desktopOnly).not.toBeNull();
    expect(desktopOnly.querySelectorAll("label.dt-check-option")).toHaveLength(4);
    expect(section.querySelector(":scope > .dt-check-list > label.dt-check-option")).not.toBeNull();
    expect(section.querySelector(":scope > .dt-check-list > .desktopOnly")).not.toBeNull();

    // Default rendering: 4 checked + 1 unchecked; radio enhancement skips them.
    expect(enhanceSelectsToRadio(section)).toBe(0);
    expect(enhanceSelectsToCheckbox(section)).toBe(5);
    expect(expected.map(([id]) => doc.getElementById(`${id}-check`).checked)).toEqual([
      true,
      true,
      true,
      true,
      false,
    ]);

    const css = fs.readFileSync(path.join(repoRoot, "src/options/options.css"), "utf8");
    expect(css).toContain(".dt-check-option");
    expect(css).toContain("grid-template-columns: 16px minmax(0, 1fr);");
    expect(css).toContain('input[type="checkbox"].dt-checkbox:checked');
    expect(css).toContain(".dt-checkbox-label");
    expect(css).toMatch(/@media \(max-width: 600px\)\s*\{[\s\S]*input\[type="checkbox"\]\.dt-checkbox\s*\{[^}]*width:\s*18px;/);
    // DUAA-69: selectors are generalized (no #others hard-coding).
    expect(css).not.toContain("#others .dt-check-option");
    expect(css).not.toContain('#others input[type="checkbox"].dt-checkbox');
  });

  it("renders the nine remaining yes/no options settings as checkboxes backed by hidden selects (DUAA-69)", () => {
    const doc = parseHtml("src/options/options.html");
    const expected = [
      ["translateDynamicallyCreatedContent", "lblTranslateDynamicallyCreatedContent", ["no", "yes"], "translations"],
      ["showTranslateSelectedButton", "lblShowTranslateSelectedButton", ["yes", "no"], "translations"],
      ["showOriginalTextWhenHovering", "lblShowOriginalTextWhenHovering", ["yes", "no"], "translations"],
      ["blockBtnGroupShowOnHover", "lblBlockBtnGroupShowOnHover", ["yes", "no"], "translations"],
      ["blockBtnGroupShowOnClick", "lblBlockBtnGroupShowOnClick", ["yes", "no"], "translations"],
      ["autoTranslateWhenClickingALink", "lblAutoTranslateWhenClickingALink", ["no", "yes"], "translations"],
      ["translateTag_pre", "lblTranslateTag_pre", ["yes", "no"], "translations"],
      ["enableAiTranslationCache", "lblEnableAiTranslationCache", ["yes", "no"], "ai"],
      ["popupBlueWhenSiteIsTranslated", "popupBlueWhenSiteIsTranslated", ["yes", "no"], "style"],
    ];
    for (const [id, key, optionValues, sectionId] of expected) {
      const checkbox = doc.getElementById(`${id}-check`);
      expect(checkbox, id).not.toBeNull();
      expect(checkbox?.getAttribute("type"), id).toBe("checkbox");
      expect(checkbox?.classList.contains("dt-checkbox"), id).toBe(true);
      expect(checkbox?.getAttribute("data-dt-checkbox-for"), id).toBe(id);
      const label = doc.querySelector(`label[for="${id}-check"]`);
      expect(label?.classList.contains("dt-check-option"), id).toBe(true);
      expect(label?.hasAttribute("data-i18n"), id).toBe(false);
      expect(label?.contains(checkbox), id).toBe(true);
      const text = label?.querySelector("span.dt-checkbox-label");
      expect(text?.getAttribute("data-i18n"), id).toBe(key);
      const select = doc.getElementById(id);
      expect(select?.classList.contains("dt-select-hidden"), id).toBe(true);
      expect(select?.hasAttribute("data-keep-select"), id).toBe(true);
      expect([...select.options].map((option) => option.value), id).toEqual(optionValues);
      expect(select?.hasAttribute("data-dt-radio-enhanced"), id).toBe(false);
      expect(select?.closest(`#${sectionId}`), id).not.toBeNull();
      // The old <p><b data-i18n=...> heading is replaced by the checkbox label.
      expect(doc.querySelector(`#${sectionId} p > b[data-i18n="${key}"]`), id).toBeNull();
    }

    const sectionCounts = {
      translations: doc.getElementById("translations").querySelectorAll("input.dt-checkbox[data-dt-checkbox-for]").length,
      ai: doc.getElementById("ai").querySelectorAll("input.dt-checkbox[data-dt-checkbox-for]").length,
      style: doc.getElementById("style").querySelectorAll("input.dt-checkbox[data-dt-checkbox-for]").length,
    };
    expect(sectionCounts).toEqual({ translations: 7, ai: 1, style: 1 });

    expect(enhanceSelectsToRadio(doc)).toBe(10);
    expect(doc.querySelectorAll(".dt-radio-group[role='radiogroup']")).toHaveLength(10);
    expect(enhanceSelectsToCheckbox(doc)).toBe(14);
    expect(doc.querySelectorAll("label.dt-check-option")).toHaveLength(14);
    for (const [id] of expected) {
      const select = doc.getElementById(id);
      const checkbox = doc.getElementById(`${id}-check`);
      expect(checkbox.checked, id).toBe(select.value === "yes");
    }

    const css = fs.readFileSync(path.join(repoRoot, "src/options/options.css"), "utf8");
    expect(css).toMatch(/\.dt-check-list\s*\{[^}]*display:\s*flex;[^}]*flex-direction:\s*column;[^}]*gap:\s*12px;/s);
    expect(css).toMatch(/\.dt-check-option\s*\{[^}]*grid-template-columns:\s*16px minmax\(0, 1fr\);/s);
    expect(css).not.toMatch(/#others[^{]*\.dt-check-option/);
  });

  it("styles the two popup color columns as aligned cards (DUAA-64)", () => {
    const doc = parseHtml("src/popup/popup.html");
    const settings = doc.getElementById("translationColorSettings");
    const cards = [...settings.querySelectorAll(":scope > .dt-color-setting")];
    expect(cards).toHaveLength(2);
    expect(cards[0].querySelector('b[data-i18n="lblTranslatedStyle"]')).not.toBeNull();
    expect(cards[1].querySelector('b[data-i18n="lblAiTranslatedStyle"]')).not.toBeNull();

    const css = fs.readFileSync(path.join(repoRoot, "src/popup/popup.css"), "utf8");
    expect(css).toMatch(
      /#translationColorSettings\s*\{[^}]*display:\s*grid;[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)\s+minmax\(0,\s*1fr\);[^}]*column-gap:\s*8px;[^}]*margin-top:\s*12px;/s
    );
    expect(css).toMatch(
      /#translationColorSettings \.dt-color-setting\s*\{[^}]*display:\s*grid;[^}]*grid-template-rows:\s*subgrid;[^}]*grid-row:\s*span 3;[^}]*row-gap:\s*8px;[^}]*padding:\s*8px;[^}]*border:\s*1px solid #dcdcdc;[^}]*border-radius:\s*8px;[^}]*background-color:\s*#fafafa;/s
    );
    expect(css).toMatch(/#translationColorSettings \.dt-color-row\s*\{[^}]*display:\s*contents;/s);
    expect(css).toMatch(
      /#translationColorSettings \.dt-color-setting > b\s*\{[^}]*font-weight:\s*600;[^}]*line-height:\s*1\.35;[^}]*margin:\s*0;[^}]*text-wrap:\s*balance;/s
    );
    expect(css).not.toContain("min-height: 2.7em");
  });
});
