  // Helper: Shorthand utility: use $ as alias for document.querySelector (must be defined early before first use of $)
  // Returns the matched DOM element; if not found, returns a null-safe proxy to avoid TypeError on subsequent property access (e.g. .onchange = ...).
  var _rawQS = document.querySelector.bind(document);
  // Debug-only sink (plan 39, issue #131): a fixed-arity arrow so the production
  // terser pass (drop_console) can prove the body dead and remove it. A computed
  // (`console[level]`) or value-position (`log: console.log`) reference form
  // survives minification instead and could ship console output to users.
  // Declared before every $() call site: module-eval misses reach it too.
  const debugLog = (label, value) => console.debug(label, value);
  // Cached null-safe proxy object: absorbs all property reads/writes, method calls, and addEventListener operations without throwing.
  // Uses Proxy instead of a dummy DOM element because the referenced IDs involve different element types like <select>, <input>, etc.,
  // and needs to be compatible with various properties like .options, .selectedIndex, .checked, .value, .style, etc.
  var _nullProxy = new Proxy(function () {}, {
    get: function (_target, prop) {
      // Flag property: allows external code to check if (el._isMissingElement) to determine if this is a dummy proxy
      if (prop === "_isMissingElement") return true;
      // Special properties: make truthiness checks and type coercion work correctly
      if (prop === Symbol.toPrimitive || prop === "valueOf") return function () { return 0; };
      if (prop === "toString") return function () { return ""; };
      // .options should return an empty array-like to be compatible with Array.from(select.options || [])
      if (prop === "options") return [];
      // .classList returns an empty DOMTokenList proxy
      if (prop === "classList") return _nullProxy;
      // .style returns itself as proxy (allows chained assignment like .style.display = "none")
      if (prop === "style") return _nullProxy;
      // .length used for options.length etc.
      if (prop === "length") return 0;
      // Numeric properties
      if (prop === "selectedIndex") return -1;
      // Boolean properties
      if (prop === "checked" || prop === "disabled") return false;
      // String properties
      if (prop === "value" || prop === "innerHTML" || prop === "textContent" || prop === "color") return "";
      // Method-like properties return empty functions (addEventListener, appendChild, querySelector, etc.)
      if (prop === "addEventListener" || prop === "removeEventListener" ||
          prop === "appendChild" || prop === "removeChild" ||
          prop === "querySelector" || prop === "querySelectorAll" ||
          prop === "setAttribute" || prop === "removeAttribute" ||
          prop === "getAttribute" || prop === "contains" ||
          prop === "add" || prop === "remove" || prop === "toggle" ||
          prop === "splice" || prop === "forEach" || prop === "map" ||
          prop === "find" || prop === "some" || prop === "filter") {
        return function () { return _nullProxy; };
      }
      // ownerDocument — some code like renderModelOptions uses select.ownerDocument.createElement to create elements
      if (prop === "ownerDocument") return document;
      // dataset
      if (prop === "dataset") return {};
      // Other properties return undefined (no recursive proxying to avoid infinite depth)
      return undefined;
    },
    // Intercept property assignment (e.g. .onchange = fn, .value = "xxx") —
    // on a null proxy this means the target DOM element does not exist, must emit a visible warning.
    set: function (_target, prop, _value) {
      // Event handler property assignment is the most dangerous silent failure: the handler is registered but never fires
      if (typeof prop === "string" && /^on(change|input|click|keyup|keydown|blur|focus)$/.test(prop)) {
        console.warn("[options.js] Cannot assign " + prop + " handler: target element not found in DOM. The handler will never fire.");
      }
      return true;
    },
    apply: function () { return _nullProxy; },  // Return proxy itself when called as a function
  });
  /** @type {typeof document.querySelector} */
  var $ = function $(selector) {
    var el = _rawQS(selector);
    if (el) return el;
    // If element not found, emit a debug line through the module-level sink
    // (debugLog — deletable in production), then return the null-safe proxy
    debugLog("[options.js] Element not found for selector:", selector);
    return _nullProxy;
  };
  // Helper: get i18n text with a default fallback (to avoid empty strings when some locales lack a key)
  // If the passed fallback contains Chinese characters, convert it to English using a set of safe replacement rules.
  // The conversion uses localization-friendly simple mappings/rules covering common error messages and patterns like empty model lists.
  // Optional `substitutions` are forwarded to chrome.i18n.getMessage (placeholder substitution, e.g. $PROVIDER_NAME$).
  function i18nOrDefault(key, fallback, substitutions) {
    try {
      const msg = chrome.i18n.getMessage(key, substitutions);
      if (msg && msg.length) return msg;
    } catch (e) {
      // ignore
    }

    const fb = fallback || "";

    // If the fallback contains Chinese characters, attempt to convert to English (using safe rules, avoiding external translation services)
    if (/[\u4E00-\u9FFF]/.test(fb)) {
      let english = String(fb);

      // First try to match patterns like: "Unable to load <Provider> models (HTTP 123)"
      // i18n-allow-chinese:start — legacy Chinese error-message normalization shim;
      // these are regex PATTERNS that match old Chinese messages, not UI strings.
      english = english.replace(/无法加载\s*(.+?)\s*模型/g, 'Unable to load $1 models');
      // Common pattern replacements
      english = english.replace(/无法从API加载/g, 'Unable to load from API');
      english = english.replace(/模型列表为空/g, 'models list is empty');
      // General "模型" -> "models", placed last to avoid overriding the capture rules above
      english = english.replace(/模型/g, 'models');
      english = english.replace(/无法加载/g, 'Unable to load');
      // i18n-allow-chinese:end

      // If the result still contains Chinese characters (no rule matched), fall back to a generic English message for readability
      if (/[\u4E00-\u9FFF]/.test(english)) {
        // Preserve HTTP status codes or other content within parentheses
        const httpMatch = fb.match(/\(HTTP[^)]+\)/i);
        const httpPart = httpMatch ? ` ${httpMatch[0]}` : '';
        return `Unable to load models${httpPart}`;
      }

      return english;
    }

    return fb;
  }

  // Azure OpenAI model dropdown auto-fill
  async function populateAzureOpenAIModels(select, apiKey, endpoint, storedValue, fallbackOptions) {
    if (!select || select._isMissingElement) return;
    const fallback = Array.isArray(fallbackOptions) ? fallbackOptions : [];
    const sanitizedKey = (apiKey || "").trim();
    const sanitizedEndpoint = (endpoint || "").trim().replace(/\/$/, "");
    const hasConfig = sanitizedKey && sanitizedEndpoint;
    try {
      await refreshAiModelSelect({
        select,
        storedValue,
        fallbackOptions: fallback,
        smartDefaultProvider: "azure-openai",
        missingConfigNotice: "",
        loadOptions: hasConfig
          ? () => loadAiProviderModelOptions({
              provider: "azure-openai",
              apiKey: sanitizedKey,
              endpoint: sanitizedEndpoint,
              translate: i18nOrDefault,
            })
          : () => loadPreviewModels({ provider: "azure-openai" }),
        onLoadedOptions: (normalizedOptions) => {
          fallback.splice(0, fallback.length, ...normalizedOptions);
        },
      });
    } catch (error) {
      console.warn("Unable to load Azure OpenAI models from API:", error);
    }
  }
  // Azure OpenAI model dropdown auto-fill logic
  const azureOpenAIModelSelect = $("#azureOpenAIModel");
  const fallbackAzureOpenAIOptions = azureOpenAIModelSelect
    ? Array.from(azureOpenAIModelSelect.options || []).map((option) => ({
        value: option.value,
        text: option.textContent,
      }))
    : [];
  const storedAzureOpenAIModel = twpConfig.get("azureOpenAIModel") || "";
  const apiKeyAzureOpenAIInput = $("#apiKeyAzureOpenAI");
  const storedApiKeyAzureOpenAI = (twpConfig.get("apiKeyAzureOpenAI") || "").trim();
  const azureOpenAIEndpointInput = $("#azureOpenAIEndpoint");
  const storedAzureOpenAIEndpoint = (twpConfig.get("azureOpenAIEndpoint") || "").trim();
  if (apiKeyAzureOpenAIInput) {
    apiKeyAzureOpenAIInput.value = storedApiKeyAzureOpenAI;
    apiKeyAzureOpenAIInput.onchange = (e) => {
      const newKey = (e.target.value || "").trim();
      apiKeyAzureOpenAIInput.value = newKey;
      twpConfig.set("apiKeyAzureOpenAI", newKey);
      if (azureOpenAIModelSelect) {
        const selectedModel =
          azureOpenAIModelSelect.value || twpConfig.get("azureOpenAIModel") || "";
        populateAzureOpenAIModels(
          azureOpenAIModelSelect,
          newKey,
          azureOpenAIEndpointInput ? azureOpenAIEndpointInput.value : "",
          selectedModel,
          fallbackAzureOpenAIOptions
        );
      }
    };
  }
  if (azureOpenAIEndpointInput) {
    azureOpenAIEndpointInput.value = storedAzureOpenAIEndpoint;
    azureOpenAIEndpointInput.onchange = (e) => {
      const newEndpoint = (e.target.value || "").trim();
      azureOpenAIEndpointInput.value = newEndpoint;
      twpConfig.set("azureOpenAIEndpoint", newEndpoint);
      if (azureOpenAIModelSelect) {
        const selectedModel =
          azureOpenAIModelSelect.value || twpConfig.get("azureOpenAIModel") || "";
        populateAzureOpenAIModels(
          azureOpenAIModelSelect,
          apiKeyAzureOpenAIInput ? apiKeyAzureOpenAIInput.value : "",
          newEndpoint,
          selectedModel,
          fallbackAzureOpenAIOptions
        );
      }
    };
  }
  if (azureOpenAIModelSelect) {
    populateAzureOpenAIModels(
      azureOpenAIModelSelect,
      storedApiKeyAzureOpenAI,
      storedAzureOpenAIEndpoint,
      storedAzureOpenAIModel,
      fallbackAzureOpenAIOptions
    );
    azureOpenAIModelSelect.onchange = (e) => {
      twpConfig.set("azureOpenAIModel", e.target.value);
    };
  }
  // DeepSeek model dropdown auto-fill
  async function populateDeepSeekModels(select, apiKey, storedValue, fallbackOptions) {
    if (!select || select._isMissingElement) return;
    const fallback = Array.isArray(fallbackOptions) ? fallbackOptions : [];
    const sanitizedKey = (apiKey || "").trim();
    try {
      await refreshAiModelSelect({
        select,
        storedValue,
        fallbackOptions: fallback,
        smartDefaultProvider: "deepseek",
        missingConfigNotice: "",
        loadOptions: sanitizedKey
          ? () => loadAiProviderModelOptions({
              provider: "deepseek",
              apiKey: sanitizedKey,
              translate: i18nOrDefault,
            })
          : () => loadPreviewModels({ provider: "deepseek" }),
        onLoadedOptions: (normalizedOptions) => {
          fallback.splice(0, fallback.length, ...normalizedOptions);
        },
      });
    } catch (error) {
      console.warn("Unable to load DeepSeek models from API:", error);
    }
  }
  // DeepSeek model dropdown auto-fill logic
  const deepSeekModelSelect = $("#deepSeekModel");
  const fallbackDeepSeekOptions = deepSeekModelSelect
    ? Array.from(deepSeekModelSelect.options || []).map((option) => ({
        value: option.value,
        text: option.textContent,
      }))
    : [];
  const storedDeepSeekModel = twpConfig.get("deepSeekModel") || "";
  const apiKeyDeepSeekInput = $("#apiKeyDeepSeek");
  const storedApiKeyDeepSeek = (twpConfig.get("apiKeyDeepSeek") || "").trim();
  if (apiKeyDeepSeekInput) {
    apiKeyDeepSeekInput.value = storedApiKeyDeepSeek;
    apiKeyDeepSeekInput.onchange = (e) => {
      const newKey = (e.target.value || "").trim();
      apiKeyDeepSeekInput.value = newKey;
      twpConfig.set("apiKeyDeepSeek", newKey);
      if (deepSeekModelSelect) {
        const selectedModel =
          deepSeekModelSelect.value || twpConfig.get("deepSeekModel") || "";
        populateDeepSeekModels(
          deepSeekModelSelect,
          newKey,
          selectedModel,
          fallbackDeepSeekOptions
        );
      }
    };
  }
  if (deepSeekModelSelect) {
    populateDeepSeekModels(
      deepSeekModelSelect,
      storedApiKeyDeepSeek,
      storedDeepSeekModel,
      fallbackDeepSeekOptions
    );
    deepSeekModelSelect.onchange = (e) => {
      twpConfig.set("deepSeekModel", e.target.value);
    };
  }
  // Grok model dropdown auto-fill
  async function populateGrokModels(select, apiKey, storedValue, fallbackOptions) {
    if (!select || select._isMissingElement) return;
    const fallback = Array.isArray(fallbackOptions) ? fallbackOptions : [];
    const sanitizedKey = (apiKey || "").trim();
    try {
      await refreshAiModelSelect({
        select,
        storedValue,
        fallbackOptions: fallback,
        smartDefaultProvider: "grok",
        missingConfigNotice: "",
        loadOptions: sanitizedKey
          ? () => loadAiProviderModelOptions({
              provider: "grok",
              apiKey: sanitizedKey,
              translate: i18nOrDefault,
            })
          : () => loadPreviewModels({ provider: "grok" }),
        onLoadedOptions: (normalizedOptions) => {
          fallback.splice(0, fallback.length, ...normalizedOptions);
        },
      });
    } catch (error) {
      console.warn("Unable to load Grok models from API:", error);
    }
  }
  // Grok model dropdown auto-fill logic
  const grokModelSelect = $("#grokModel");
  const fallbackGrokOptions = grokModelSelect
    ? Array.from(grokModelSelect.options || []).map((option) => ({
        value: option.value,
        text: option.textContent,
      }))
    : [];
  const storedGrokModel = twpConfig.get("grokModel") || "";
  const apiKeyGrokInput = $("#apiKeyGrok");
  const storedApiKeyGrok = (twpConfig.get("apiKeyGrok") || "").trim();
  if (apiKeyGrokInput) {
    apiKeyGrokInput.value = storedApiKeyGrok;
    apiKeyGrokInput.onchange = (e) => {
      const newKey = (e.target.value || "").trim();
      apiKeyGrokInput.value = newKey;
      twpConfig.set("apiKeyGrok", newKey);
      if (grokModelSelect) {
        const selectedModel =
          grokModelSelect.value || twpConfig.get("grokModel") || "";
        populateGrokModels(
          grokModelSelect,
          newKey,
          selectedModel,
          fallbackGrokOptions
        );
      }
    };
  }
  if (grokModelSelect) {
    populateGrokModels(
      grokModelSelect,
      storedApiKeyGrok,
      storedGrokModel,
      fallbackGrokOptions
    );
    grokModelSelect.onchange = (e) => {
      twpConfig.set("grokModel", e.target.value);
    };
  }
  // Anthropic model dropdown auto-fill
  async function populateAnthropicModels(select, apiKey, storedValue, fallbackOptions) {
    if (!select || select._isMissingElement) return;
    const fallback = Array.isArray(fallbackOptions) ? fallbackOptions : [];
    const sanitizedKey = (apiKey || "").trim();
    try {
      await refreshAiModelSelect({
        select,
        storedValue,
        fallbackOptions: fallback,
        smartDefaultProvider: "anthropic",
        missingConfigNotice: "",
        loadOptions: sanitizedKey
          ? () => loadAiProviderModelOptions({
              provider: "anthropic",
              apiKey: sanitizedKey,
              translate: i18nOrDefault,
            })
          : () => loadPreviewModels({ provider: "anthropic" }),
        onLoadedOptions: (normalizedOptions) => {
          fallback.splice(0, fallback.length, ...normalizedOptions);
        },
      });
    } catch (error) {
      console.warn("Unable to load Anthropic models from API:", error);
    }
  }

  // Anthropic model dropdown auto-fill logic
  const anthropicModelSelect = $("#anthropicModel");
  const fallbackAnthropicOptions = anthropicModelSelect
    ? Array.from(anthropicModelSelect.options || []).map((option) => ({
        value: option.value,
        text: option.textContent,
      }))
    : [];
  const storedAnthropicModel = twpConfig.get("anthropicModel") || "";
  const apiKeyAnthropicInput = $("#apiKeyAnthropic");
  const storedApiKeyAnthropic = (twpConfig.get("apiKeyAnthropic") || "").trim();
  if (apiKeyAnthropicInput) {
    apiKeyAnthropicInput.value = storedApiKeyAnthropic;
    apiKeyAnthropicInput.onchange = (e) => {
      const newKey = (e.target.value || "").trim();
      apiKeyAnthropicInput.value = newKey;
      twpConfig.set("apiKeyAnthropic", newKey);
      if (anthropicModelSelect) {
        const selectedModel =
          anthropicModelSelect.value || twpConfig.get("anthropicModel") || "";
        populateAnthropicModels(
          anthropicModelSelect,
          newKey,
          selectedModel,
          fallbackAnthropicOptions
        );
      }
    };
  }
  if (anthropicModelSelect) {
    populateAnthropicModels(
      anthropicModelSelect,
      storedApiKeyAnthropic,
      storedAnthropicModel,
      fallbackAnthropicOptions
    );
    anthropicModelSelect.onchange = (e) => {
      twpConfig.set("anthropicModel", e.target.value);
    };
  }
"use strict"; // Enable strict mode to avoid potential implicit errors

import twpLang from "../lib/languages.js" // Import language utilities
import twpConfig from "../lib/config.js" // Import config storage module
import platformInfo from "../lib/platformInfo.js" // Import platform info (detect mobile, etc.)
import { buildHomeEntries, resolveView } from "./mobileLayout.js"; // Pure mobile navigation helpers (plan 120)
import "../lib/i18n.js" // Import i18n initialization script (side-effect import)
import { createAiOptionsController } from "./aiOptionsController.js";
import { enableDarkMode, disableDarkMode } from "./darkmode.js"; // Import dark mode toggle functions
import { loadAiProviderModelOptions, normalizeOpenAiCompatibleModelsEndpoint } from "./aiModelApi.js";
import { refreshAiModelSelect } from "./aiModelRefresh.js";
import { loadPreviewModels } from "../lib/ai/providerModelPreview.js";
import { createProviderRegistry, BUILT_IN_PROVIDERS, mergeRegistries, lookupKnownApiBase, resolveModelsDevId } from "../lib/ai/providerRegistry.js";
import { migrateProviderConfig } from "../lib/ai/providerMigration.js";
import { buildReasoningDepthOptions, LOWEST_REASONING } from "../lib/ai/reasoningDepth.js";
import { sortProvidersByLabel, ensureProviderPlaceholderOption, renderModelProviderRequiredState, renderReasoningDisabledState } from "./aiProviderUI.js";
import { endpointOriginPattern } from "../lib/ai/endpointPermission.js";
import { buildIssueUrl, buildMailtoUrl, formatDiagnosticsBlock, resolveProviderDisplayName } from "../lib/feedbackLink.js";
import {
  DEFAULT_VIDEO_SUBTITLE_STYLE,
  buildSubtitleCssVariables,
  normalizeVideoSubtitleStyle,
  resolveTranslationPosition,
} from "../core/videoSubtitle/style.js";
import {
  listSupportedSitesDetailed,
  VIDEO_SUBTITLE_REGION_KEYS,
  VIDEO_SUBTITLE_SITE_TYPE_KEYS,
} from "../core/videoSubtitle/sites.js";
import {
  MANGA_SITES,
  MANGA_SITE_REGION_KEYS,
  MANGA_SITE_TYPE_KEYS,
} from "../core/imageTranslation/sites.js";
import {
  addImageToolsBlockedSite,
  formatImageGlossaryText,
  normalizeImageCustomPrompt,
  normalizeImageToolsBlockedSites,
  normalizeImageToolsDelayTime,
  normalizeImageTranslationProvider,
  parseImageGlossaryText,
  removeImageToolsBlockedSite,
} from "../core/imageTranslation/options.js";
import {
  LEGACY_MODEL_KEYS,
  checkImageOutputSupport,
  checkVisionSupport,
} from "../core/imageTranslation/provider.js";
import {
  normalizeAutoAdaptRules,
  removeAutoAdaptRule,
} from "../core/imageTranslation/autoAdapt.js";
import 'toolcool-color-picker'; // Import third-party color picker component (custom element)
import { enhanceSelectsToCheckbox, enhanceSelectsToRadio } from "../lib/radioGroup.js";
import {
  parseDocumentGlossaryText,
  formatDocumentGlossaryText,
  normalizeDocumentCustomPrompt,
  normalizeDocumentGlossary,
} from "../core/document/glossary.js";
import {
  getCacheStats,
  clearAllJobs,
  listHistory,
  clearHistory,
  pruneJobs,
} from "../document/jobStore.js";

// Execute main initialization logic after config is loaded
twpConfig.onReady(function () {
  if (platformInfo.isMobile.any) { // If on any mobile device
    let style = document.createElement("style"); // Dynamically create a style element
    style.textContent = ".desktopOnly {display: none !important}"; // Hide desktop-only elements
    document.head.appendChild(style); // Inject into page
  }

  const phoneQuery = window.matchMedia("(max-width: 600px)");
  const tabletQuery = window.matchMedia("(max-width: 992px)");

  // Static 2–3 option selects become radio groups (DUAA-52). Run before the
  // language/provider selects are populated and before values are backfilled;
  // the original selects stay hidden so onchange / value code paths keep working.
  enhanceSelectsToRadio(document, {
    exclude: [
      "selectTargetLanguage",
      "selectTargetLanguageForText",
      "favoriteLanguage1",
      "favoriteLanguage2",
      "favoriteLanguage3",
      "aiProvider",
      "genericModel",
      "genericReasoningDepth",
    ],
  });
  // DUAA-64 / DUAA-69: yes/no settings are checkbox-backed; wire them before
  // the init code below backfills the hidden select values.
  enhanceSelectsToCheckbox(document);
  const SECTION_IDS = [
    "languages",
    "sites",
    "translations",
    "videoSubtitles",
    "mangaImage",
    "documentTranslation",
    "ai",
    "style",
    "hotkeys",
    "storage",
    "others",
    "feedback",
  ];
  const sectionElements = SECTION_IDS.map((id) => document.getElementById(id)).filter(Boolean);
  const homeList = document.getElementById("mobileHomeList");
  const headerTitle = document.getElementById("mobileHeaderTitle");
  const brandLabel = headerTitle ? headerTitle.textContent.trim() : "";
  const backButton = document.getElementById("btnBackToSettings");
  const settingsLabel = i18nOrDefault("lblSettings", "Settings");
  const isMobileUA = Boolean(platformInfo.isMobile && platformInfo.isMobile.any);

  let sideBarIsVisible = false; // Drawer state for tablet widths.
  let lastRenderedView = null;
  let homeScrollY = 0;
  let restoreHomeScroll = false;

  if (backButton) {
    // The back button returns to the settings home. Label it with the previous
    // screen name, matching the platform convention without adding an i18n key.
    backButton.setAttribute("aria-label", settingsLabel);
    backButton.setAttribute("title", settingsLabel);
  }

  /**
   * Sections available in the current navigation mode. On a mobile user agent
   * the desktop-only Hotkeys section is hidden by CSS, so it must not be
   * reachable from the phone home list or a deep link.
   */
  function visibleSectionIds() {
    return SECTION_IDS.filter((id) => {
      if (!isMobileUA) return true;
      const element = document.getElementById(id);
      return Boolean(element) && !element.classList.contains("desktopOnly");
    });
  }

  /** Read a section label from the sidebar (the single i18n source). */
  function sectionLabel(id) {
    const link = document.querySelector('nav a[href="#' + id + '"]');
    return link ? link.textContent.trim() : "";
  }

  /** Build the phone home list from the already-localized sidebar anchors. */
  function buildMobileHome() {
    if (!homeList) return;
    homeList.textContent = "";
    const entries = buildHomeEntries(Array.from(document.querySelectorAll("nav a")), { isMobileUA });
    for (const entry of entries) {
      const row = document.createElement("a");
      row.className = "dt-home-row";
      row.href = entry.href;
      row.dataset.sectionId = entry.id;
      row.textContent = entry.label;
      row.addEventListener("click", (event) => {
        if (!phoneQuery.matches) return;
        event.preventDefault();
        openSection(entry.id);
      });
      homeList.appendChild(row);
    }
  }

  /** Close the tablet drawer. On desktop the sidebar is CSS-driven. */
  function closeDrawer() {
    const sideBar = document.getElementById("sideBar");
    const backdrop = document.getElementById("sideBarBackdrop");
    const menuContainer = document.getElementById("menuContainer");

    if (!tabletQuery.matches) {
      if (sideBar) sideBar.style.display = "";
      if (backdrop) backdrop.classList.remove("dt-visible");
      if (menuContainer) menuContainer.classList.remove("change");
      sideBarIsVisible = false;
      return;
    }

    if (sideBar) sideBar.style.display = "none";
    if (backdrop) backdrop.classList.remove("dt-visible");
    if (menuContainer) menuContainer.classList.remove("change");
    sideBarIsVisible = false;
  }

  /** Open or close the tablet drawer (the phone never uses it). */
  function setDrawer(open) {
    if (!tabletQuery.matches || phoneQuery.matches) return;
    const sideBar = document.getElementById("sideBar");
    const backdrop = document.getElementById("sideBarBackdrop");
    const menuContainer = document.getElementById("menuContainer");
    if (sideBar) sideBar.style.display = open ? "block" : "none";
    if (backdrop) backdrop.classList.toggle("dt-visible", open);
    if (menuContainer) menuContainer.classList.toggle("change", open);
    sideBarIsVisible = open;
  }

  /** Enter a section on a phone, keeping a history entry for the back button. */
  function openSection(id, { push = true } = {}) {
    if (phoneQuery.matches) {
      homeScrollY = window.scrollY;
      if (push) {
        try {
          history.pushState({ dtView: id }, "", "#" + id);
        } catch (error) {
          debugLog("[options.js] pushState failed; falling back to hash navigation", error);
          location.hash = "#" + id;
          return;
        }
      }
    }
    renderView();
    if (phoneQuery.matches) window.scrollTo(0, 0);
  }

  /** Return from a section to the phone home list. */
  function goHome() {
    if (!phoneQuery.matches) {
      location.hash = "#languages";
      return;
    }
    restoreHomeScroll = true;
    if (history.state && history.state.dtView && history.state.dtView !== "home") {
      history.back();
      return;
    }
    try {
      history.replaceState({ dtView: "home" }, "", location.pathname + location.search);
    } catch (error) {
      debugLog("[options.js] replaceState failed; falling back to #home", error);
      location.hash = "#home";
      return;
    }
    renderView();
  }

  /** Render the single visible view and keep all navigation chrome in sync. */
  function renderView() {
    const isPhone = phoneQuery.matches;
    const view = resolveView({ hash: location.hash, isPhone, sectionIds: visibleSectionIds() });
    const isHome = view === "home";
    const viewChanged = view !== lastRenderedView;

    document.body.classList.toggle("dt-mobile-home", isPhone && isHome);
    document.body.classList.toggle("dt-mobile-section", isPhone && !isHome);

    for (const element of sectionElements) element.style.display = "none";
    if (!isHome) {
      const target = document.getElementById(view);
      if (target) target.style.display = "block";
    }

    for (const link of document.querySelectorAll("nav a")) link.classList.remove("w3-light-grey");
    if (!isHome) {
      const activeLink = document.querySelector('nav a[href="#' + view + '"]');
      if (activeLink) activeLink.classList.add("w3-light-grey");
    }

    const heading = document.getElementById("itemSelectedName");
    if (heading) {
      heading.textContent = settingsLabel;
      heading.style.display = isPhone && !isHome ? "none" : "";
    }

    if (headerTitle) {
      headerTitle.textContent = isPhone && !isHome ? sectionLabel(view) || brandLabel : brandLabel;
    }

    closeDrawer();

    if (viewChanged) {
      if (isPhone && isHome && restoreHomeScroll) {
        restoreHomeScroll = false;
        window.scrollTo(0, homeScrollY);
      } else if (!isHome) {
        window.scrollTo(0, 0);
      }
      lastRenderedView = view;
    }
  }

  buildMobileHome();

  if (phoneQuery.matches) {
    const initialView = resolveView({ hash: location.hash, isPhone: true, sectionIds: visibleSectionIds() });
    try {
      // Keep a home entry underneath a deep-linked section so Back is in-app.
      history.replaceState({ dtView: "home" }, "", location.pathname + location.search);
      if (initialView !== "home") history.pushState({ dtView: initialView }, "", "#" + initialView);
    } catch (error) {
      debugLog("[options.js] initial history seed failed", error);
      if (initialView !== "home") location.hash = "#" + initialView;
    }
  }

  renderView();

  window.addEventListener("hashchange", renderView);
  window.addEventListener("popstate", renderView);
  window.addEventListener("resize", () => {
    syncColorPickerSizes();
    renderView();
  });

  const onPhoneViewportChange = () => {
    syncColorPickerSizes();
    renderView();
  };
  if (phoneQuery.addEventListener) phoneQuery.addEventListener("change", onPhoneViewportChange);
  else if (phoneQuery.addListener) phoneQuery.addListener(onPhoneViewportChange);

  $("#btnOpenMenu").onclick = () => {
    if (phoneQuery.matches) return;
    setDrawer(!sideBarIsVisible);
  };

  const backdrop = document.getElementById("sideBarBackdrop");
  if (backdrop) backdrop.addEventListener("click", () => setDrawer(false));

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") setDrawer(false);
  });

  if (backButton) {
    backButton.addEventListener("click", (event) => {
      if (!phoneQuery.matches) return;
      event.preventDefault();
      goHome();
    });
  }

  /** Keep the color picker's shadow-DOM button at a touch size below 993px. */
  function syncColorPickerSizes() {
    const useTouchSize = tabletQuery.matches;
    for (const picker of document.querySelectorAll("toolcool-color-picker")) {
      if (!picker.shadowRoot) continue;
      const existing = picker.shadowRoot.querySelector("style[data-dt-mobile]");
      if (!useTouchSize) {
        if (existing) existing.remove();
        continue;
      }
      if (existing) continue;
      const style = document.createElement("style");
      style.setAttribute("data-dt-mobile", "1");
      style.textContent = ".button{width:100%;height:44px}";
      picker.shadowRoot.appendChild(style);
    }
  }

  syncColorPickerSizes();
  if (window.customElements && window.customElements.whenDefined) {
    window.customElements.whenDefined("toolcool-color-picker").then(syncColorPickerSizes).catch(() => {});
  }

  /**
   * Fill language list for a dropdown
   * @param { Element } select Target select element (dropdown)
   */
  function fillLanguageList(select) { // Dynamically fill language dropdown
    let langs = twpLang.getLanguageList(); // Get language mapping (code -> name)

    const langsSorted = []; // Sorted array

    for (const i in langs) { // Iterate object properties
      langsSorted.push([i, langs[i]]); // Push into array for sorting
    }

    langsSorted.sort(function (a, b) { // Sort by language name
      return a[1]?.localeCompare?.(b[1]);
    });

    langsSorted.forEach((value) => { // Generate and insert option elements
      const option = document.createElement("option");
      option.value = value[0]; // Language code
      option.textContent = value[1]; // Display name
      select.appendChild(option);
    });
  }

  fillLanguageList($("#selectTargetLanguage")); // Fill language list for web page translation target dropdown
  fillLanguageList($("#selectTargetLanguageForText")); // Fill language list for text translation target dropdown

  fillLanguageList($("#favoriteLanguage1")); // Fill language list for favorite language 1 dropdown
  fillLanguageList($("#favoriteLanguage2")); // Fill language list for favorite language 2 dropdown
  fillLanguageList($("#favoriteLanguage3")); // Fill language list for favorite language 3 dropdown

  fillLanguageList($("#addToNeverTranslateLangs")); // Fill language list for never-translate language dropdown
  fillLanguageList($("#addToAlwaysTranslateLangs")); // Fill language list for always-translate language dropdown
  fillLanguageList($("#addToAlwaysTranslateLangsAI")); // Fill language list for always-translate-AI language dropdown
  fillLanguageList($("#addLangToTranslateWhenHovering")); // Fill language list for translate-on-hover language dropdown

  function updateDarkMode() { // Apply dark mode strategy based on config
    switch (twpConfig.get("darkMode")) { // Get darkMode config value
      case "auto": // Auto mode: follow system preference
        if (matchMedia("(prefers-color-scheme: dark)").matches) { // If system prefers dark
          enableDarkMode(); // Enable
        } else {
          disableDarkMode(); // Otherwise disable
        }
        break;
      case "yes": // Force enable
        enableDarkMode();
        break;
      case "no": // Force disable
        disableDarkMode();
        break;
      default: // Other cases not handled
        break;
    }
  }
  updateDarkMode(); // Execute once on init

  // Web page translation target language config
  const targetLanguage = twpConfig.get("targetLanguage"); // Current web page translation target language
  $("#selectTargetLanguage").value = targetLanguage; // Set select initial value
  $("#selectTargetLanguage").onchange = (e) => { // Change event handler
    console.log("target language is changed to: ", e.target.value) // Log to console
    twpConfig.setTargetLanguage(e.target.value); // Update config
    // reload options page to refresh language-dependent parts of the UI
    location.reload();
  };

  // Text translation target language config
  const targetLanguageTextTranslation = twpConfig.get(
    "targetLanguageTextTranslation"
  ); // Get text translation target language
  $("#selectTargetLanguageForText").value = targetLanguageTextTranslation; // Set initial value
  $("#selectTargetLanguageForText").onchange = (e) => { // Selection change event
    twpConfig.setTargetLanguage(e.target.value, true); // Set text translation target language
    twpConfig.setTargetLanguage(targetLanguage, false); // Sync main language (preserve the previous main language)
    location.reload(); // Reload to refresh
  };

  // Priority target languages config
  const targetLanguages = twpConfig.get("targetLanguages"); // Favorite languages array [l1,l2,l3]
  $("#favoriteLanguage1").value = targetLanguages[0]; // Initialize favorite language 1
  $("#favoriteLanguage2").value = targetLanguages[1]; // Initialize favorite language 2
  $("#favoriteLanguage3").value = targetLanguages[2]; // Initialize favorite language 3

  $("#favoriteLanguage1").onchange = (e) => { // Favorite language 1 change
    targetLanguages[0] = e.target.value; // Update in-memory array
    twpConfig.set("targetLanguages", targetLanguages); // Save
    if (targetLanguages.indexOf(twpConfig.get("targetLanguage")) == -1) { // If current main language is no longer in favorites
      twpConfig.set("targetLanguage", targetLanguages[0]); // Reset to first favorite
    }
    if (
      targetLanguages.indexOf(twpConfig.get("targetLanguageTextTranslation")) ==
      -1
    ) { // If text translation target language is not in favorites
      twpConfig.set("targetLanguageTextTranslation", targetLanguages[0]); // Reset
    }
    location.reload(); // Refresh UI
  };

  $("#favoriteLanguage2").onchange = (e) => { // Favorite language 2 change logic (same as above)
    targetLanguages[1] = e.target.value;
    twpConfig.set("targetLanguages", targetLanguages);
    if (targetLanguages.indexOf(twpConfig.get("targetLanguage")) == -1) {
      twpConfig.set("targetLanguage", targetLanguages[0]);
    }
    if (
      targetLanguages.indexOf(twpConfig.get("targetLanguageTextTranslation")) ==
      -1
    ) {
      twpConfig.set("targetLanguageTextTranslation", targetLanguages[0]);
    }
    location.reload();
  };

  $("#favoriteLanguage3").onchange = (e) => { // Favorite language 3 change
    targetLanguages[2] = e.target.value;
    twpConfig.set("targetLanguages", targetLanguages);
    if (targetLanguages.indexOf(twpConfig.get("targetLanguage")) == -1) {
      twpConfig.set("targetLanguage", targetLanguages[0]);
    }
    if (
      targetLanguages.indexOf(twpConfig.get("targetLanguageTextTranslation")) ==
      -1
    ) {
      twpConfig.set("targetLanguageTextTranslation", targetLanguages[0]);
    }
    location.reload();
  };

  // Never-translate language list config
  function createNodeToNeverTranslateLangsList(langCode, langName) { // Create never-translate language list item
    const li = document.createElement("li");
    li.setAttribute("class", "w3-display-container"); // Container class
    li.value = langCode; // Store language code
    li.textContent = langName; // Display language name

    const close = document.createElement("span"); // Delete button
    close.setAttribute("class", "w3-button w3-transparent w3-display-right"); // Style classes
    close.innerHTML = "&times;"; // Multiplication sign symbol

    close.onclick = (e) => { // Click to delete
      e.preventDefault();

      twpConfig.removeLangFromNeverTranslate(langCode); // Remove from config
      li.remove(); // Remove from DOM
    };

    li.appendChild(close); // Attach button

    return li; // Return DOM node
  }

  const neverTranslateLangs = twpConfig.get("neverTranslateLangs"); // Get never-translate languages array
  neverTranslateLangs.sort((a, b) => a?.localeCompare?.(b)); // Sort
  neverTranslateLangs.forEach((langCode) => { // Render list
    const langName = twpLang.codeToLanguage(langCode); // Code to name
    const li = createNodeToNeverTranslateLangsList(langCode, langName); // Create LI element
    $("#neverTranslateLangs").appendChild(li); // Insert into DOM
  });

  $("#addToNeverTranslateLangs").onchange = (e) => { // Add never-translate language event
    const langCode = e.target.value; // Selected language code
    const langName = twpLang.codeToLanguage(langCode); // Convert to name
    const li = createNodeToNeverTranslateLangsList(langCode, langName); // Create node
    $("#neverTranslateLangs").appendChild(li); // Insert into DOM

    twpConfig.addLangToNeverTranslate(langCode); // Save to config
  };

  // Always-translate language list config
  function createNodeToAlwaysTranslateLangsList(langCode, langName) { // Create always-translate language list item
    const li = document.createElement("li");
    li.setAttribute("class", "w3-display-container");
    li.value = langCode;
    li.textContent = langName;

    const close = document.createElement("span");
    close.setAttribute("class", "w3-button w3-transparent w3-display-right");
    close.innerHTML = "&times;";

    close.onclick = (e) => { // Delete event
      e.preventDefault();

      twpConfig.removeLangFromAlwaysTranslate(langCode); // Remove from config
      li.remove();
    };

    li.appendChild(close);

    return li;
  }

  const alwaysTranslateLangs = twpConfig.get("alwaysTranslateLangs"); // Get always-translate languages array
  alwaysTranslateLangs.sort((a, b) => a?.localeCompare?.(b)); // Sort
  alwaysTranslateLangs.forEach((langCode) => { // Render
    const langName = twpLang.codeToLanguage(langCode);
    const li = createNodeToAlwaysTranslateLangsList(langCode, langName);
    $("#alwaysTranslateLangs").appendChild(li);
  });

  $("#addToAlwaysTranslateLangs").onchange = (e) => { // Add event
    const langCode = e.target.value;
    const langName = twpLang.codeToLanguage(langCode);
    const li = createNodeToAlwaysTranslateLangsList(langCode, langName);
    $("#alwaysTranslateLangs").appendChild(li);

    twpConfig.addLangToAlwaysTranslate(langCode); // Save to config
  };

  // Always-translate-AI language list config (issue #145)
  function createNodeToAlwaysTranslateLangsAIList(langCode, langName) { // Create always-translate-AI language list item
    const li = document.createElement("li");
    li.setAttribute("class", "w3-display-container");
    li.value = langCode;
    li.textContent = langName;

    const close = document.createElement("span");
    close.setAttribute("class", "w3-button w3-transparent w3-display-right");
    close.innerHTML = "&times;";

    close.onclick = (e) => { // Delete event
      e.preventDefault();

      twpConfig.removeLangFromAlwaysTranslateAI(langCode); // Remove from config
      li.remove();
    };

    li.appendChild(close);

    return li;
  }

  const alwaysTranslateLangsAI = twpConfig.get("alwaysTranslateLangsAI") || []; // Get always-translate-AI languages array
  alwaysTranslateLangsAI.slice().sort((a, b) => a?.localeCompare?.(b)).forEach((langCode) => { // Render
    const langName = twpLang.codeToLanguage(langCode);
    const li = createNodeToAlwaysTranslateLangsAIList(langCode, langName);
    $("#alwaysTranslateLangsAI").appendChild(li);
  });

  $("#addToAlwaysTranslateLangsAI").onchange = (e) => { // Add event
    const langCode = e.target.value;
    const langName = twpLang.codeToLanguage(langCode);
    const li = createNodeToAlwaysTranslateLangsAIList(langCode, langName);
    $("#alwaysTranslateLangsAI").appendChild(li);

    twpConfig.addLangToAlwaysTranslateAI(langCode); // Save to config
  };

  // Translate-on-hover language list config
  function createNodeToLangsToTranslateWhenHoveringList(langCode, langName) { // Create translate-on-hover language list item
    const li = document.createElement("li");
    li.setAttribute("class", "w3-display-container");
    li.value = langCode;
    li.textContent = langName;

    const close = document.createElement("span");
    close.setAttribute("class", "w3-button w3-transparent w3-display-right");
    close.innerHTML = "&times;";

    close.onclick = (e) => { // Delete event
      e.preventDefault();

      twpConfig.removeLangFromTranslateWhenHovering(langCode); // Remove from config
      li.remove();
    };

    li.appendChild(close);

    return li;
  }

  const langsToTranslateWhenHovering = twpConfig.get(
    "langsToTranslateWhenHovering"
  ); // Get translate-on-hover languages array
  langsToTranslateWhenHovering.sort((a, b) => a?.localeCompare?.(b)); // Sort
  langsToTranslateWhenHovering.forEach((langCode) => { // Render
    const langName = twpLang.codeToLanguage(langCode);
    const li = createNodeToLangsToTranslateWhenHoveringList(langCode, langName);
    $("#langsToTranslateWhenHovering").appendChild(li);
  });

  $("#addLangToTranslateWhenHovering").onchange = (e) => { // Add event
    const langCode = e.target.value;
    const langName = twpLang.codeToLanguage(langCode);
    const li = createNodeToLangsToTranslateWhenHoveringList(langCode, langName);
    $("#langsToTranslateWhenHovering").appendChild(li);

    twpConfig.addLangToTranslateWhenHovering(langCode); // Save to config
  };

  // Always-translate sites list config
  function createNodeToAlwaysTranslateSitesList(hostname) { // Create always-translate site list item
    const li = document.createElement("li");
    li.setAttribute("class", "w3-display-container");
    li.value = hostname; // Store hostname
    li.textContent = hostname; // Display hostname

    const close = document.createElement("span");
    close.setAttribute("class", "w3-button w3-transparent w3-display-right");
    close.innerHTML = "&times;";

    close.onclick = (e) => { // Delete site
      e.preventDefault();

      twpConfig.removeSiteFromAlwaysTranslate(hostname); // Remove from config
      li.remove();
    };

    li.appendChild(close);

    return li;
  }

  const alwaysTranslateSites = twpConfig.get("alwaysTranslateSites"); // Get always-translate sites array
  alwaysTranslateSites.sort((a, b) => a?.localeCompare?.(b)); // Alphabetical sort
  alwaysTranslateSites.forEach((hostname) => { // Render
    const li = createNodeToAlwaysTranslateSitesList(hostname);
    $("#alwaysTranslateSites").appendChild(li);
  });

  $("#addToAlwaysTranslateSites").onclick = (e) => { // Add site button
    const hostname = prompt(i18nOrDefault("msgEnterSiteHostname", "Enter the site hostname"), "www.site.com"); // i18n-exempt: data — sample hostname is the prompt's default value, locale-neutral
    if (!hostname) return; // Return on cancel

    const li = createNodeToAlwaysTranslateSitesList(hostname); // Create node
    $("#alwaysTranslateSites").appendChild(li); // Insert

    twpConfig.addSiteToAlwaysTranslate(hostname); // Save to config
  };

  // Always-translate-AI sites list config (issue #145)
  function createNodeToAlwaysTranslateSitesAIList(hostname) { // Create always-translate-AI site list item
    const li = document.createElement("li");
    li.setAttribute("class", "w3-display-container");
    li.value = hostname;
    li.textContent = hostname;

    const close = document.createElement("span");
    close.setAttribute("class", "w3-button w3-transparent w3-display-right");
    close.innerHTML = "&times;";

    close.onclick = (e) => { // Delete site
      e.preventDefault();

      twpConfig.removeSiteFromAlwaysTranslateAI(hostname); // Remove from config
      li.remove();
    };

    li.appendChild(close);

    return li;
  }

  const alwaysTranslateSitesAI = twpConfig.get("alwaysTranslateSitesAI") || []; // Get always-translate-AI sites array
  alwaysTranslateSitesAI.slice().sort((a, b) => a?.localeCompare?.(b)).forEach((hostname) => { // Render
    const li = createNodeToAlwaysTranslateSitesAIList(hostname);
    $("#alwaysTranslateSitesAI").appendChild(li);
  });

  $("#addToAlwaysTranslateSitesAI").onclick = (e) => { // Add site button
    const hostname = prompt(i18nOrDefault("msgEnterSiteHostname", "Enter the site hostname"), "www.site.com"); // i18n-exempt: data — sample hostname is the prompt's default value, locale-neutral
    if (!hostname) return; // Return on cancel

    const li = createNodeToAlwaysTranslateSitesAIList(hostname); // Create node
    $("#alwaysTranslateSitesAI").appendChild(li); // Insert

    twpConfig.addSiteToAlwaysTranslateAI(hostname); // Save to config
  };

  // Never-translate sites list config

  function createNodeToNeverTranslateSitesList(hostname) { // Create never-translate site list item
    const li = document.createElement("li");
    li.setAttribute("class", "w3-display-container");
    li.value = hostname;
    li.textContent = hostname;

    const close = document.createElement("span");
    close.setAttribute("class", "w3-button w3-transparent w3-display-right");
    close.innerHTML = "&times;";

    close.onclick = (e) => { // Delete event
      e.preventDefault();

      twpConfig.removeSiteFromNeverTranslate(hostname); // Remove from config
      li.remove();
    };

    li.appendChild(close);

    return li;
  }

  const neverTranslateSites = twpConfig.get("neverTranslateSites"); // Get never-translate sites array
  neverTranslateSites.sort((a, b) => a?.localeCompare?.(b)); // Sort
  neverTranslateSites.forEach((hostname) => { // Render
    const li = createNodeToNeverTranslateSitesList(hostname);
    $("#neverTranslateSites").appendChild(li);
  });

  $("#addToNeverTranslateSites").onclick = (e) => { // Add never-translate site
    const hostname = prompt(i18nOrDefault("msgEnterSiteHostname", "Enter the site hostname"), "www.site.com"); // i18n-exempt: data — sample hostname is the prompt's default value, locale-neutral
    if (!hostname) return;

    const li = createNodeToNeverTranslateSitesList(hostname);
    $("#neverTranslateSites").appendChild(li);

    twpConfig.addSiteToNeverTranslate(hostname); // Save to config
  };

  // Custom dictionary config
  function createcustomDictionary(keyWord, customValue) { // Create custom dictionary entry display
    const li = document.createElement("li");
    li.setAttribute("class", "w3-display-container");
    li.value = keyWord; // Store keyword
    if (customValue !== "") {
      li.textContent = keyWord + " ------------------- " + customValue; // Display mapping
    } else {
      li.textContent = keyWord; // Display keyword only
    }
    const close = document.createElement("span"); // Delete button
    close.setAttribute("class", "w3-button w3-transparent w3-display-right");
    close.innerHTML = "&times;";

    close.onclick = (e) => { // Delete entry
      e.preventDefault();
      twpConfig.removeKeyWordFromcustomDictionary(keyWord); // Remove from config
      li.remove();
    };
    li.appendChild(close);
    return li;
  }

  let customDictionary = twpConfig.get("customDictionary"); // Get custom dictionary (Map)
  customDictionary = new Map( // Rebuild sorted Map
    [...customDictionary.entries()].sort((a, b) =>
      String(a[0])?.localeCompare?.(String(b[0]))
    )
  );
  customDictionary.forEach(function (customValue, keyWord) { // Render dictionary list
    const li = createcustomDictionary(keyWord, customValue);
    $("#customDictionary").appendChild(li);
  });

  $("#addToCustomDictionary").onclick = (e) => { // Add custom entry
    let keyWord = prompt(i18nOrDefault("msgEnterDictionaryKeyword", "Enter the keyword, minimum two letters"), ""); // Enter keyword
    if (!keyWord || keyWord.length < 2) return; // Return if too short
    keyWord = keyWord.trim().toLowerCase(); // Normalize
    let customValue = prompt(
      i18nOrDefault("msgEnterDictionaryValue", "(Optional)\nYou can enter a value to replace it, or fill in nothing."),
      ""
    ); // Optional replacement value
    if (!customValue) customValue = ""; // Use empty string if empty
    customValue = customValue.trim(); // Trim whitespace
    const li = createcustomDictionary(keyWord, customValue); // Create node
    $("#customDictionary").appendChild(li); // Insert
    twpConfig.addKeyWordTocustomDictionary(keyWord, customValue); // Save to config
  };

  // Translate-on-hover sites list config

  function createNodeToSitesToTranslateWhenHoveringList(hostname) { // Create translate-on-hover site entry
    const li = document.createElement("li");
    li.setAttribute("class", "w3-display-container");
    li.value = hostname;
    li.textContent = hostname;

    const close = document.createElement("span");
    close.setAttribute("class", "w3-button w3-transparent w3-display-right");
    close.innerHTML = "&times;";

    close.onclick = (e) => { // Delete event
      e.preventDefault();

      twpConfig.removeSiteFromTranslateWhenHovering(hostname); // Remove from config
      li.remove();
    };

    li.appendChild(close);

    return li;
  }

  const sitesToTranslateWhenHovering = twpConfig.get(
    "sitesToTranslateWhenHovering"
  ); // Get translate-on-hover sites array
  sitesToTranslateWhenHovering.sort((a, b) => a?.localeCompare?.(b)); // Sort
  sitesToTranslateWhenHovering.forEach((hostname) => { // Render
    const li = createNodeToSitesToTranslateWhenHoveringList(hostname);
    $("#sitesToTranslateWhenHovering").appendChild(li);
  });

  $("#addSiteToTranslateWhenHovering").onclick = (e) => { // Add translate-on-hover site
    const hostname = prompt(i18nOrDefault("msgEnterSiteHostname", "Enter the site hostname"), "www.site.com"); // i18n-exempt: data — sample hostname is the prompt's default value, locale-neutral
    if (!hostname) return;

    const li = createNodeToSitesToTranslateWhenHoveringList(hostname);
    $("#sitesToTranslateWhenHovering").appendChild(li);

    twpConfig.addSiteToTranslateWhenHovering(hostname); // Save to config
  };

  // Translation behavior config
  $("#translateLongerThan").value = twpConfig.get("translateLongerThan"); // Initialize "translate longer than X" threshold
  $("#translateLongerThan").onchange = (e) => { // Modify threshold
    twpConfig.set("translateLongerThan", e.target.value);
  };

  const updateLineBreakModeVisibility = () => {
    const container = $("#lineBreakModeContainer");
    if (!container) return;
    container.style.display =
      twpConfig.get("whereToDisplayTranslatedText") == "newLine" ? "" : "none";
  };
  $("#whereToDisplayTranslatedText").onchange = (e) => { // Translated text display position change
    twpConfig.set("whereToDisplayTranslatedText", e.target.value);
    updateLineBreakModeVisibility();
  };
  $("#whereToDisplayTranslatedText").value = twpConfig.get("whereToDisplayTranslatedText"); // Initialize translated text display position
  updateLineBreakModeVisibility();

  $("#lineBreakMode").onchange = (e) => { // Bilingual line-break strategy change
    twpConfig.set("lineBreakMode", e.target.value);
  };
  $("#lineBreakMode").value = twpConfig.get("lineBreakMode") || "smart"; // Initialize line-break mode (default: smart)

  $("#aiImproveForLongerThan").value = twpConfig.get("aiImproveForLongerThan"); // AI improvement threshold init
  $("#aiImproveForLongerThan").onchange = (e) => { // Modify
    twpConfig.set("aiImproveForLongerThan", e.target.value);
  };

  $("#enableAiTranslationCache").onchange = (e) => { // Enable AI translation cache toggle
    twpConfig.set("enableAiTranslationCache", e.target.value);
  };
  $("#enableAiTranslationCache").value = twpConfig.get("enableAiTranslationCache") || "yes"; // Initialize value (default enabled)

  const aiProviderSelect = $("#aiProvider");
  const aiOptionsController = createAiOptionsController({
    root: document,
    aiProviderSelect,
    config: twpConfig,
    refreshCurrentProvider: (provider) => {
      switch (provider) {
        case "openai":
          if (typeof populateOpenAiModels === "function" && openAiModelSelect) {
            const key = apiKeyOpenAIInput ? apiKeyOpenAIInput.value : (twpConfig.get("apiKeyOpenAI") || "");
            const stored = twpConfig.get("openAiModel") || "";
            populateOpenAiModels(openAiModelSelect, key, stored, fallbackOpenAiOptions);
          }
          break;
        case "openrouter":
          if (typeof populateOpenRouterModels === "function" && openRouterModelSelect) {
            const stored = twpConfig.get("openRouterModel") || "";
            const fallback = openRouterModelSelect ? Array.from(openRouterModelSelect.options || []).map((o) => ({ value: o.value, text: o.textContent })) : [];
            populateOpenRouterModels(openRouterModelSelect, twpConfig.get("openRouterApiBase") || "", stored, fallback);
          }
          break;
        case "anthropic":
          if (typeof populateAnthropicModels === "function" && anthropicModelSelect) {
            const key = apiKeyAnthropicInput ? apiKeyAnthropicInput.value : (twpConfig.get("apiKeyAnthropic") || "");
            const stored = twpConfig.get("anthropicModel") || "";
            populateAnthropicModels(anthropicModelSelect, key, stored, fallbackAnthropicOptions);
          }
          break;
        case "google-gemini":
          if (typeof populateGoogleGeminiModels === "function" && googleGeminiModelSelect) {
            const key = apiKeyGoogleGeminiInput ? apiKeyGoogleGeminiInput.value : (twpConfig.get("apiKeyGoogleGemini") || "");
            const stored = twpConfig.get("googleGeminiModel") || "";
            populateGoogleGeminiModels(googleGeminiModelSelect, key, stored, fallbackGoogleGeminiOptions);
          }
          break;
        case "azure-openai":
          if (typeof populateAzureOpenAIModels === "function" && azureOpenAIModelSelect) {
            const key = apiKeyAzureOpenAIInput ? apiKeyAzureOpenAIInput.value : (twpConfig.get("apiKeyAzureOpenAI") || "");
            const endpoint = azureOpenAIEndpointInput ? azureOpenAIEndpointInput.value : (twpConfig.get("azureOpenAIEndpoint") || "");
            const stored = twpConfig.get("azureOpenAIModel") || "";
            populateAzureOpenAIModels(azureOpenAIModelSelect, key, endpoint, stored, fallbackAzureOpenAIOptions);
          }
          break;
        case "deepseek":
          if (typeof populateDeepSeekModels === "function" && deepSeekModelSelect) {
            const key = apiKeyDeepSeekInput ? apiKeyDeepSeekInput.value : (twpConfig.get("apiKeyDeepSeek") || "");
            const stored = twpConfig.get("deepSeekModel") || "";
            populateDeepSeekModels(deepSeekModelSelect, key, stored, fallbackDeepSeekOptions);
          }
          break;
        case "grok":
          if (typeof populateGrokModels === "function" && grokModelSelect) {
            const key = apiKeyGrokInput ? apiKeyGrokInput.value : (twpConfig.get("apiKeyGrok") || "");
            const stored = twpConfig.get("grokModel") || "";
            populateGrokModels(grokModelSelect, key, stored, fallbackGrokOptions);
          }
          break;
        default:
          break;
      }
    },
    refreshers: {
      openai: () => {
        if ($("#openAiModel") && typeof populateOpenAiModels === "function") {
          const select = $("#openAiModel");
          const fallback = Array.from(select.options || []).map((o) => ({ value: o.value, text: o.textContent }));
          populateOpenAiModels(select, twpConfig.get("apiKeyOpenAI") || "", twpConfig.get("openAiModel") || "", fallback);
        }
      },
      googleGemini: () => {
        if ($("#googleGeminiModel") && typeof populateGoogleGeminiModels === "function") {
          const select = $("#googleGeminiModel");
          const fallback = Array.from(select.options || []).map((o) => ({ value: o.value, text: o.textContent }));
          populateGoogleGeminiModels(select, twpConfig.get("apiKeyGoogleGemini") || "", twpConfig.get("googleGeminiModel") || "", fallback);
        }
      },
      anthropic: () => {
        if ($("#anthropicModel") && typeof populateAnthropicModels === "function") {
          const select = $("#anthropicModel");
          const fallback = Array.from(select.options || []).map((o) => ({ value: o.value, text: o.textContent }));
          populateAnthropicModels(select, twpConfig.get("apiKeyAnthropic") || "", twpConfig.get("anthropicModel") || "", fallback);
        }
      },
      azureOpenAI: () => {
        if ($("#azureOpenAIModel") && typeof populateAzureOpenAIModels === "function") {
          const select = $("#azureOpenAIModel");
          const fallback = Array.from(select.options || []).map((o) => ({ value: o.value, text: o.textContent }));
          const apiKey = $("#apiKeyAzureOpenAI") ? $("#apiKeyAzureOpenAI").value : (twpConfig.get("apiKeyAzureOpenAI") || "");
          const endpoint = $("#azureOpenAIEndpoint") ? $("#azureOpenAIEndpoint").value : (twpConfig.get("azureOpenAIEndpoint") || "");
          populateAzureOpenAIModels(select, apiKey, endpoint, twpConfig.get("azureOpenAIModel") || "", fallback);
        }
      },
      deepseek: () => {
        if ($("#deepSeekModel") && typeof populateDeepSeekModels === "function") {
          const select = $("#deepSeekModel");
          const fallback = Array.from(select.options || []).map((o) => ({ value: o.value, text: o.textContent }));
          populateDeepSeekModels(select, twpConfig.get("apiKeyDeepSeek") || "", twpConfig.get("deepSeekModel") || "", fallback);
        }
      },
      grok: () => {
        if ($("#grokModel") && typeof populateGrokModels === "function") {
          const select = $("#grokModel");
          const fallback = Array.from(select.options || []).map((o) => ({ value: o.value, text: o.textContent }));
          populateGrokModels(select, twpConfig.get("apiKeyGrok") || "", twpConfig.get("grokModel") || "", fallback);
        }
      },
      openrouter: () => {
        if ($("#openRouterModel") && typeof populateOpenRouterModels === "function") {
          const select = $("#openRouterModel");
          const fallback = Array.from(select.options || []).map((o) => ({ value: o.value, text: o.textContent }));
          populateOpenRouterModels(select, twpConfig.get("openRouterApiBase") || "", twpConfig.get("openRouterModel") || "", fallback);
        }
      },
    },
  });
  if (aiProviderSelect) {
    aiOptionsController.initialize();
    aiProviderSelect.onchange = (e) => {
      aiOptionsController.handleProviderChange(e.target.value);
    };
  }
  // Keep options page UI in sync when config is changed elsewhere (e.g. popup or background page)
  // E.g.: if aiProvider or API key is changed in another extension page, the options page should immediately switch to the corresponding settings panel or refresh model list
  if (typeof twpConfig.onChanged === "function") {
    twpConfig.onChanged((name, newValue) => {
      console.debug("twpConfig.onChanged event:", name, newValue);
      try {
        const handledByAiSync = aiOptionsController.handleConfigChanged(name, newValue);
        if (handledByAiSync) {
          return;
        }

        switch (name) {
          case "openRouterApiBase":
          case "openRouterReferer":
          case "openRouterTitle":
            break;
          default:
            // Unhandled config items ignored
            break;
        }
      } catch (err) {
        console.warn("twpConfig.onChanged handler error:", err);
      }
    });
  }

  // Additional storage change listener as a safeguard (in case twpConfig.onChanged is not called in some cases)
  if (typeof chrome !== "undefined" && chrome.storage && typeof chrome.storage.onChanged !== "undefined") {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      aiOptionsController.handleStorageChanged(changes, areaName);
    });
  }

  const openAiModelSelect = $("#openAiModel");
  const fallbackOpenAiOptions = openAiModelSelect
    ? Array.from(openAiModelSelect.options || []).map((option) => ({
        value: option.value,
        text: option.textContent,
      }))
    : [];
  const storedOpenAiModel = twpConfig.get("openAiModel") || "";
  const storedApiKeyOpenAI = (twpConfig.get("apiKeyOpenAI") || "").trim();
  if (storedApiKeyOpenAI !== (twpConfig.get("apiKeyOpenAI") || "")) {
    twpConfig.set("apiKeyOpenAI", storedApiKeyOpenAI);
  }
  const apiKeyOpenAIInput = $("#apiKeyOpenAI");
  if (apiKeyOpenAIInput) {
    apiKeyOpenAIInput.value = storedApiKeyOpenAI;
    apiKeyOpenAIInput.onchange = (e) => {
      const newKey = (e.target.value || "").trim();
      apiKeyOpenAIInput.value = newKey;
      twpConfig.set("apiKeyOpenAI", newKey);
      if (openAiModelSelect) {
        const selectedModel =
          openAiModelSelect.value || twpConfig.get("openAiModel") || "";
        populateOpenAiModels(
          openAiModelSelect,
          newKey,
          selectedModel,
          fallbackOpenAiOptions
        );
      }
    };
  }
  if (openAiModelSelect) {
    populateOpenAiModels(
      openAiModelSelect,
      storedApiKeyOpenAI,
      storedOpenAiModel,
      fallbackOpenAiOptions
    );
    openAiModelSelect.onchange = (e) => {
      twpConfig.set("openAiModel", e.target.value);
    };
  }

  // Google Gemini model dropdown auto-fill
  const googleGeminiModelSelect = $("#googleGeminiModel");
  const fallbackGoogleGeminiOptions = googleGeminiModelSelect
    ? Array.from(googleGeminiModelSelect.options || []).map((option) => ({
        value: option.value,
        text: option.textContent,
      }))
    : [];
  const storedGoogleGeminiModel = twpConfig.get("googleGeminiModel") || "";
  const apiKeyGoogleGeminiInput = $("#apiKeyGoogleGemini");
  const storedApiKeyGoogleGemini = (twpConfig.get("apiKeyGoogleGemini") || "").trim();
  if (apiKeyGoogleGeminiInput) {
    apiKeyGoogleGeminiInput.value = storedApiKeyGoogleGemini;
    apiKeyGoogleGeminiInput.onchange = (e) => {
      const newKey = (e.target.value || "").trim();
      apiKeyGoogleGeminiInput.value = newKey;
      twpConfig.set("apiKeyGoogleGemini", newKey);
      if (googleGeminiModelSelect) {
        const selectedModel =
          googleGeminiModelSelect.value || twpConfig.get("googleGeminiModel") || "";
        populateGoogleGeminiModels(
          googleGeminiModelSelect,
          newKey,
          selectedModel,
          fallbackGoogleGeminiOptions
        );
      }
    };
  }
  if (googleGeminiModelSelect) {
    populateGoogleGeminiModels(
      googleGeminiModelSelect,
      storedApiKeyGoogleGemini,
      storedGoogleGeminiModel,
      fallbackGoogleGeminiOptions
    );
    googleGeminiModelSelect.onchange = (e) => {
      twpConfig.set("googleGeminiModel", e.target.value);
    };
  }

  const apiKeyOpenRouterInput = $("#apiKeyOpenRouter");
  if (apiKeyOpenRouterInput) {
    apiKeyOpenRouterInput.value = twpConfig.get("apiKeyOpenRouter") || "";
    apiKeyOpenRouterInput.onchange = (e) => {
      twpConfig.set("apiKeyOpenRouter", e.target.value);
    };
  }

  async function populateGoogleGeminiModels(select, apiKey, storedValue, fallbackOptions) {
    if (!select || select._isMissingElement) return;
    const fallback = Array.isArray(fallbackOptions) ? fallbackOptions : [];
    const sanitizedKey = (apiKey || "").trim();
    try {
      await refreshAiModelSelect({
        select,
        storedValue,
        fallbackOptions: fallback,
        smartDefaultProvider: "google-gemini",
        missingConfigNotice: "",
        loadOptions: sanitizedKey
          ? () => loadAiProviderModelOptions({
              provider: "google-gemini",
              apiKey: sanitizedKey,
              translate: i18nOrDefault,
            })
          : () => loadPreviewModels({ provider: "google-gemini" }),
        onLoadedOptions: (normalizedOptions) => {
          fallback.splice(0, fallback.length, ...normalizedOptions);
        },
        errorToNotice: (error) =>
          error instanceof Error && error.message
            ? error.message
            : i18nOrDefault("msgCannotLoadGoogleGeminiModels", "Unable to load Google Gemini models"),
      });
    } catch (error) {
      console.warn("Unable to load Google Gemini models from API:", error);
    }
  }
  async function populateOpenAiModels(select, apiKey, storedValue, fallbackOptions) {
    if (!select || select._isMissingElement) {
      return;
    }

    const fallback = Array.isArray(fallbackOptions) ? fallbackOptions : [];

    const sanitizedKey = (apiKey || "").trim();

    try {
      await refreshAiModelSelect({
        select,
        storedValue,
        fallbackOptions: fallback,
        smartDefaultProvider: "openai",
        missingConfigNotice: "",
        loadOptions: sanitizedKey
          ? () => loadAiProviderModelOptions({
              provider: "openai",
              apiKey: sanitizedKey,
              translate: i18nOrDefault,
            })
          : () => loadPreviewModels({ provider: "openai" }),
        errorToNotice: (error) =>
          error instanceof Error && error.message
            ? error.message
            : "Unable to load OpenAI models",
        onLoadedOptions: (normalizedOptions) => {
          fallback.splice(0, fallback.length, ...normalizedOptions);
        },
      });
    } catch (error) {
      console.warn("Unable to load OpenAI models from API:", error);
    }
  }

  async function populateOpenRouterModels(select, apiBase, storedValue, fallbackOptions) {
    if (!select || select._isMissingElement) {
      return;
    }

    const fallback = Array.isArray(fallbackOptions) ? fallbackOptions : [];
    const sanitizedApiBase = (apiBase || "").trim();

    try {
      await refreshAiModelSelect({
        select,
        storedValue,
        fallbackOptions: fallback,
        loadOptions: () => loadAiProviderModelOptions({
          provider: "openrouter",
          endpoint: sanitizedApiBase,
        }),
        onLoadedOptions: (normalizedOptions) => {
          fallback.splice(0, fallback.length, ...normalizedOptions);
        },
      });
    } catch (error) {
      console.warn("Unable to load OpenRouter models from API:", error);
    }
  }

  const openRouterModelSelect = $("#openRouterModel");
  if (openRouterModelSelect) {
    const storedOpenRouterModel = twpConfig.get("openRouterModel") || "";
    const fallbackOpenRouterOptions = Array.from(
      openRouterModelSelect.options || []
    ).map((option) => ({
      value: option.value,
      text: option.textContent,
    }));

    populateOpenRouterModels(
      openRouterModelSelect,
      twpConfig.get("openRouterApiBase") || "",
      storedOpenRouterModel,
      fallbackOpenRouterOptions
    );

    openRouterModelSelect.onchange = (e) => {
      twpConfig.set("openRouterModel", e.target.value);
    };
  }

  const openRouterApiBaseInput = $("#openRouterApiBase");
  if (openRouterApiBaseInput) {
    openRouterApiBaseInput.value = twpConfig.get("openRouterApiBase") || "";
    openRouterApiBaseInput.onchange = (e) => {
      const nextValue = (e.target.value || "").trim();
      openRouterApiBaseInput.value = nextValue;
      twpConfig.set("openRouterApiBase", nextValue);
      if (openRouterModelSelect) {
        populateOpenRouterModels(
          openRouterModelSelect,
          nextValue,
          openRouterModelSelect.value || twpConfig.get("openRouterModel") || "",
          Array.from(openRouterModelSelect.options || []).map((option) => ({
            value: option.value,
            text: option.textContent,
          }))
        );
      }
    };
  }

  const openRouterRefererInput = $("#openRouterReferer");
  if (openRouterRefererInput) {
    openRouterRefererInput.value = twpConfig.get("openRouterReferer") || "";
    openRouterRefererInput.onchange = (e) => {
      twpConfig.set("openRouterReferer", e.target.value);
    };
  }

  const openRouterTitleInput = $("#openRouterTitle");
  if (openRouterTitleInput) {
    openRouterTitleInput.value = twpConfig.get("openRouterTitle") || "";
    openRouterTitleInput.onchange = (e) => {
      twpConfig.set("openRouterTitle", e.target.value);
    };
  }

  // Custom endpoint inputs for each provider
  for (const [id, configKey] of [
    ["openAiApiBase", "openAiApiBase"],
    ["anthropicApiBase", "anthropicApiBase"],
    ["googleGeminiApiBase", "googleGeminiApiBase"],
    ["deepSeekApiBase", "deepSeekApiBase"],
    ["grokApiBase", "grokApiBase"],
  ]) {
    const input = $("#" + id);
    if (input) {
      input.value = twpConfig.get(configKey) || "";
      input.onchange = (e) => {
        twpConfig.set(configKey, (e.target.value || "").trim());
      };
    }
  }

  // Set i18n placeholder for all API Key inputs uniformly
  const apiKeyPlaceholder = chrome.i18n.getMessage("lblEnterApiKey") || "Enter API key";
  for (const id of [
    "apiKeyOpenAI", "apiKeyOpenRouter", "apiKeyAnthropic", "apiKeyGoogleGemini",
    "apiKeyAzureOpenAI", "apiKeyDeepSeek", "apiKeyGrok", "apiKeyGeneric",
  ]) {
    const input = $("#" + id);
    if (input && !input.placeholder) {
      input.placeholder = apiKeyPlaceholder;
    }
  }

  // Only expose currently supported free page translation engines; fall back to google for incompatible legacy values.
  $("#pageTranslatorService").onchange = (e) => {
    twpConfig.set("pageTranslatorService", e.target.value);
  };
  const currentPageTranslatorService = twpConfig.get("pageTranslatorService");
  $("#pageTranslatorService").value = ["google", "microsoft"].includes(currentPageTranslatorService)
    ? currentPageTranslatorService
    : "google";

  // $("#textTranslatorService").onchange = (e) => {
  //   twpConfig.set("textTranslatorService", e.target.value);
  // };
  // $("#textTranslatorService").value = twpConfig.get("textTranslatorService");

  $("#ttsSpeed").oninput = (e) => { // TTS speed slider real-time update
    twpConfig.set("ttsSpeed", e.target.value);
    $("#displayTtsSpeed").textContent = e.target.value; // Display current value
  };
  $("#ttsSpeed").value = twpConfig.get("ttsSpeed"); // Initialize speech speed
  $("#displayTtsSpeed").textContent = twpConfig.get("ttsSpeed"); // Display initial speech speed

  $("#showOriginalTextWhenHovering").onchange = (e) => { // Show original text on hover toggle
    twpConfig.set("showOriginalTextWhenHovering", e.target.value);
  };
  $("#showOriginalTextWhenHovering").value = twpConfig.get(
    "showOriginalTextWhenHovering"
  ); // Initialize

  $("#translateTag_pre").onchange = (e) => { // Whether to translate <pre> tag content
    twpConfig.set("translateTag_pre", e.target.value);
  };
  $("#translateTag_pre").value = twpConfig.get("translateTag_pre"); // Initialize

  $("#enableDeepL").onchange = (e) => { // DeepL translation toggle change
    twpConfig.set("enableDeepL", e.target.value);
  };
  $("#enableDeepL").value = twpConfig.get("enableDeepL"); // Initialize DeepL toggle state

  $("#dontSortResults").onchange = (e) => { // Whether to not sort translation results
    twpConfig.set("dontSortResults", e.target.value);
  };
  $("#dontSortResults").value = twpConfig.get("dontSortResults"); // Initialize

  $("#translateDynamicallyCreatedContent").onchange = (e) => { // Whether to translate dynamically created content
    twpConfig.set("translateDynamicallyCreatedContent", e.target.value);
  };
  $("#translateDynamicallyCreatedContent").value = twpConfig.get(
    "translateDynamicallyCreatedContent"
  ); // Initialize

  $("#autoTranslateWhenClickingALink").onchange = (e) => { // Auto-translate when clicking link toggle
    if (e.target.value == "yes") { // Need to request webNavigation permission
      chrome.permissions.request(
        {
          permissions: ["webNavigation"], // Request permission
        },
        (granted) => { // Callback handler
          if (granted) {
            twpConfig.set("autoTranslateWhenClickingALink", "yes"); // Granted: update config
          } else {
            twpConfig.set("autoTranslateWhenClickingALink", "no"); // Otherwise fall back
            e.target.value = "no"; // Sync UI
          }
        }
      );
    } else { // Remove permission when disabling
      twpConfig.set("autoTranslateWhenClickingALink", "no");
      chrome.permissions.remove({
        permissions: ["webNavigation"], // Release permission
      });
    }
  };
  $("#autoTranslateWhenClickingALink").value = twpConfig.get(
    "autoTranslateWhenClickingALink"
  ); // Initialize

  // if (twpConfig.get("enableDeepL") === "yes") {
  //   $('#textTranslatorService option[value="deepl"]').removeAttribute("hidden");
  // } else {
  //   $('#textTranslatorService option[value="deepl"]').setAttribute(
  //     "hidden",
  //     ""
  //   );
  // }
  // twpConfig.onChanged((name, newvalue) => {
  //   switch (name) {
  //     case "enableDeepL":
  //       if (newvalue === "yes") {
  //         $('#textTranslatorService option[value="deepl"]').removeAttribute(
  //           "hidden"
  //         );
  //       } else {
  //         twpConfig.set("textTranslatorService", "google");
  //         $("#textTranslatorService").value = "google";
  //         $('#textTranslatorService option[value="deepl"]').setAttribute(
  //           "hidden",
  //           ""
  //         );
  //       }
  //       break;
  //   }
  // });

  /**
   * Enable/disable advanced options based on toggle
   * @param {*} value 
   */
  function enableOrDisableTranslateSelectedAdvancedOptions(value) { 
    if (value === "no") {
      document
        .querySelectorAll("#translateSelectedAdvancedOptions input")
        .forEach((input) => {
          input.setAttribute("disabled", ""); // Disable input
        });
    } else {
      document
        .querySelectorAll("#translateSelectedAdvancedOptions input")
        .forEach((input) => {
          input.removeAttribute("disabled"); // Re-enable
        });
    }
  }

  // Floating translate button toggle and its advanced options
  $("#showTranslateSelectedButton").onchange = (e) => { 
    twpConfig.set("showTranslateSelectedButton", e.target.value);
    enableOrDisableTranslateSelectedAdvancedOptions(e.target.value); // Sync advanced options state
  };
  $("#showTranslateSelectedButton").value = twpConfig.get(
    "showTranslateSelectedButton"
  ); // Initialize
  enableOrDisableTranslateSelectedAdvancedOptions(
    twpConfig.get("showTranslateSelectedButton")
  ); // Initial set of advanced options enabled state

  // ── Block button group display (#171) ─────────────────────────────
  // "triggered" (default): hover/click entry toggles; "always": the badge /
  // inline three-button row is always visible at the end of each block.
  // The inactive dependent group is hidden entirely — revised 2026-10-12 at
  // the user's request (the initial grey-out/disabled convention was dropped).
  function updateBlockBtnGroupOptionVisibility(displayValue) {
    const alwaysMode = displayValue === "always";
    $("#blockBtnGroupAlwaysOptions").style.display = alwaysMode ? "block" : "none";
    $("#blockBtnGroupTriggerOptions").style.display = alwaysMode ? "none" : "block";
  }

  $("#blockBtnGroupDisplay").onchange = (e) => {
    twpConfig.set("blockBtnGroupDisplay", e.target.value);
    updateBlockBtnGroupOptionVisibility(e.target.value);
  };
  $("#blockBtnGroupDisplay").value = twpConfig.get("blockBtnGroupDisplay") || "triggered";
  updateBlockBtnGroupOptionVisibility($("#blockBtnGroupDisplay").value);

  $("#blockBtnGroupAlwaysStyle").onchange = (e) => {
    twpConfig.set("blockBtnGroupAlwaysStyle", e.target.value);
  };
  $("#blockBtnGroupAlwaysStyle").value = twpConfig.get("blockBtnGroupAlwaysStyle") || "badge";

  $("#blockBtnGroupShowOnHover").onchange = (e) => {
    twpConfig.set("blockBtnGroupShowOnHover", e.target.value);
  };
  $("#blockBtnGroupShowOnHover").value = twpConfig.get("blockBtnGroupShowOnHover") || "yes";

  $("#blockBtnGroupShowOnClick").onchange = (e) => {
    twpConfig.set("blockBtnGroupShowOnClick", e.target.value);
  };
  $("#blockBtnGroupShowOnClick").value = twpConfig.get("blockBtnGroupShowOnClick") || "no";

  $("#dontShowIfPageLangIsTargetLang").onchange = (e) => { // Don't show button if page language is target language
    twpConfig.set(
      "dontShowIfPageLangIsTargetLang",
      e.target.checked ? "yes" : "no"
    );
  };
  $("#dontShowIfPageLangIsTargetLang").checked =
    twpConfig.get("dontShowIfPageLangIsTargetLang") === "yes" ? true : false; // Initialize checkbox state

  $("#dontShowIfPageLangIsUnknown").onchange = (e) => { // Don't show button when page language is unknown
    twpConfig.set(
      "dontShowIfPageLangIsUnknown",
      e.target.checked ? "yes" : "no"
    );
  };
  $("#dontShowIfPageLangIsUnknown").checked =
    twpConfig.get("dontShowIfPageLangIsUnknown") === "yes" ? true : false; // Initialize

  $("#dontShowIfSelectedTextIsTargetLang").onchange = (e) => { // Don't show if selected text is already in target language
    twpConfig.set(
      "dontShowIfSelectedTextIsTargetLang",
      e.target.checked ? "yes" : "no"
    );
  };
  $("#dontShowIfSelectedTextIsTargetLang").checked =
    twpConfig.get("dontShowIfSelectedTextIsTargetLang") === "yes"
      ? true
      : false; // Initialize

  $("#dontShowIfSelectedTextIsUnknown").onchange = (e) => { // Don't show if selected text language is unknown
    twpConfig.set(
      "dontShowIfSelectedTextIsUnknown",
      e.target.checked ? "yes" : "no"
    );
  };
  $("#dontShowIfSelectedTextIsUnknown").checked =
    twpConfig.get("dontShowIfSelectedTextIsUnknown") === "yes" ? true : false; // Initialize

  // Style options / theme related
  $("#useOldPopup").onchange = (e) => { // Popup style change
    twpConfig.set("useOldPopup", e.target.value);
    updateDarkMode();
  };
  $("#useOldPopup").value = twpConfig.get("useOldPopup"); // Initialize popup style

  // Dark mode options
  $("#darkMode").onchange = (e) => { 
    twpConfig.set("darkMode", e.target.value);
    updateDarkMode(); // Apply change
  };
  $("#darkMode").value = twpConfig.get("darkMode"); // Initialize

  // Translated text color picker change
  const googleTranslatedColorPicker = $("#translatedColorEyeDropper");
  const aiTranslatedColorPicker = $("#aiTranslatedColorEyeDropper");

  googleTranslatedColorPicker.addEventListener("change", (e) => {
    twpConfig.set("translatedColor", e.detail?.rgba || e.target.color || "");
  });
  googleTranslatedColorPicker.color = twpConfig.get("translatedColor");

  $("#resetTranslatedColor").addEventListener("click", () => {
    twpConfig.set("translatedColor", "");
    googleTranslatedColorPicker.color = "";
  });

  aiTranslatedColorPicker.addEventListener("change", (e) => {
    twpConfig.set("aiTranslatedColor", e.detail?.rgba || e.target.color || "");
  });
  aiTranslatedColorPicker.color = twpConfig.get("aiTranslatedColor");

  $("#resetAiTranslatedColor").addEventListener("click", () => {
    twpConfig.set("aiTranslatedColor", "");
    aiTranslatedColorPicker.color = "";
  });

  // Whether to show blue popup after whole-site translation
  $("#popupBlueWhenSiteIsTranslated").onchange = (e) => { 
    twpConfig.set("popupBlueWhenSiteIsTranslated", e.target.value);
  };
  $("#popupBlueWhenSiteIsTranslated").value = twpConfig.get(
    "popupBlueWhenSiteIsTranslated"
  ); // Initialize

  // Keyboard shortcut config
  function escapeHtml(unsafe) { // Simple HTML escape (not used in inputs above, kept for reference)
    return unsafe
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }
  $('[data-i18n="lblTranslateSelectedWhenPressTwice"]').innerHTML = $(
    '[data-i18n="lblTranslateSelectedWhenPressTwice"]'
  ).innerHTML.replace("[Ctrl]", "<kbd>Ctrl</kbd>"); // Replace [Ctrl] in hint text
  $('[data-i18n="lblTranslateTextOverMouseWhenPressTwice"]').innerHTML = $(
    '[data-i18n="lblTranslateTextOverMouseWhenPressTwice"]'
  ).innerHTML.replace("[Ctrl]", "<kbd>Ctrl</kbd>"); // Same as above

  $("#openNativeShortcutManager").onclick = (e) => { // Open browser native shortcut manager page
    chrome.tabs.create({
      url: "chrome://extensions/shortcuts",
    });
  };

  $("#translateSelectedWhenPressTwice").onclick = (e) => { // Double-press Ctrl to translate selected text toggle
    twpConfig.set(
      "translateSelectedWhenPressTwice",
      e.target.checked ? "yes" : "no"
    );
  };
  $("#translateSelectedWhenPressTwice").checked =
    twpConfig.get("translateSelectedWhenPressTwice") === "yes"; // Initialize

  $("#translateTextOverMouseWhenPressTwice").onclick = (e) => { // Double-press Ctrl to translate text under mouse toggle
    twpConfig.set(
      "translateTextOverMouseWhenPressTwice",
      e.target.checked ? "yes" : "no"
    );
  };
  $("#translateTextOverMouseWhenPressTwice").checked =
    twpConfig.get("translateTextOverMouseWhenPressTwice") === "yes"; // Initialize

  const defaultShortcuts = {}; // Store default shortcut mappings
  // Iterate commands registered in manifest, populate defaultShortcuts object
  for (const name of Object.keys(chrome.runtime.getManifest().commands || {})) { 
    const info = chrome.runtime.getManifest().commands[name]; // Single command info
    if (info.suggested_key && info.suggested_key.default) { // If has a default shortcut
      defaultShortcuts[name] = info.suggested_key.default; // Record
    } else {
      defaultShortcuts[name] = ""; // Otherwise empty string
    }
  }

  // Whether shortcuts can be edited from the extension's own page.
  // Detect the CAPABILITY (commands.update), not the mere presence of the
  // `browser` namespace: Chrome 148+ exposes `browser` as an alias of `chrome`,
  // but has no commands.update — matching on the namespace would wrongly take
  // the Firefox branch there (issue #85).
  const browserApi =
    (typeof browser !== "undefined" && typeof browser.commands?.update === "function") ? browser :
    (typeof chrome !== "undefined" && typeof chrome.commands?.update === "function") ? chrome : undefined;
  const canUpdateBrowserShortcut = browserApi !== undefined;
  console.log(`Browser supports commands.update: ${canUpdateBrowserShortcut}`);
  // For Firefox, hide native shortcut manager and show extension's own shortcut UI; for Chromium, vice versa
  if (canUpdateBrowserShortcut) { // fireFox
    console.log("Browser supports commands.update, can update browser-level shortcuts.");
    $("#openNativeShortcutManager").style.display = "none";
    $("#hotkeysListContainer").style.display = "block";
  } else { // Chromium
    console.log("Browser does not support commands.update, cannot update browser-level shortcuts.");
    $("#hotkeysListContainer").style.display = "none";
    $("#openNativeShortcutManager").style.display = "block";
  }

  /**
   * Get existing shortcut info from browser.commands and add to the page
   * @param {*} hotkeyname Shortcut command name
   * @param {*} description Description text
   */
  function addHotkey(hotkeyname, description) { // Dynamically build shortcut editing UI
    // Reserved action commands (MV3 `_execute_action`, legacy MV2
    // `_execute_browser_action` / `_execute_page_action`) come back from
    // chrome.commands.getAll() with an empty description — give them a
    // localized fallback label (issue #85).
    if (hotkeyname.startsWith("_execute_") && !description) {
      description = chrome.i18n.getMessage("lblActivateTheExtension") || "Activate the extension";
    }

    const li = document.createElement("li"); // Outer LI
    li.classList.add("shortcut-row"); // Add style class
    li.setAttribute("id", hotkeyname); // Set id
    li.innerHTML = `
        <div>${description}</div>
        <div class="shortcut-input-options">
            <div style="position: relative;">
                <input name="input" class="w3-input w3-border shortcut-input" type="text" readonly>
                <p name="error" class="shortcut-error" style="position: absolute;"></p>
            </div>
            <div class="w3-hover-light-grey shortcut-button" name="removeKey"><i class="gg-trash"></i></div>
            <div class="w3-hover-light-grey shortcut-button" name="resetKey"><i class="gg-sync"></i></div>
        </div>  
        `; // Template string inserting edit area structure
    $("#KeyboardShortcuts").appendChild(li); // Insert into shortcut list container

    const input = /** @type {HTMLInputElement} */ (li.querySelector(`[name="input"]`)); // Cast to input element

    // #157 batch ③: the options page has no translateDocument pass, so the old
    // data-i18n-placeholder binding never fired — set the placeholder directly.
    input.placeholder = i18nOrDefault("enterShortcut", "Type a shortcut");
    const error = /** @type {HTMLElement} */ (li.querySelector(`[name="error"]`)); // Error message element
    const removeKey = /** @type {HTMLElement} */ (li.querySelector(`[name="removeKey"]`)); // Remove button element
    const resetKey = /** @type {HTMLElement} */ (li.querySelector(`[name="resetKey"]`)); // Reset button element

    // Runtime guard: if any element is missing, return early to avoid null reference
    if(!input || !error || !removeKey || !resetKey){
      console.warn("Hotkey row elements missing for", hotkeyname);
      return;
    }

    input.value = twpConfig.get("hotkeys")[hotkeyname]; // Set display value for the currently stored shortcut
    if (input.value) { // If has a custom value
      resetKey.style.display = "none"; // Hide "restore default"
    } else {
      removeKey.style.display = "none"; // Otherwise hide "remove"
    }

    function setError(errorname) { // Show corresponding error message based on error type
      const text = chrome.i18n.getMessage("hotkeyError_" + errorname); // Get localized text from i18n
      switch (errorname) { // Handle by category
        case "ctrlOrAlt":
          error.textContent = text ? text : "Include Ctrl or Alt"; // Must include Ctrl or Alt
          break;
        case "letter":
          error.textContent = text ? text : "Type a letter"; // Need to type a letter/digit
          break;
        case "invalid":
          error.textContent = text ? text : "Invalid combination"; // Invalid combination
          break;
        default:
          error.textContent = ""; // Clear error
          break;
      }
    }

    /**
     * Convert key event to string form
     * @param {*} e 
     * @returns 
     */
    function getKeyString(e) {
      let result = ""; // Initial empty string
      if (e.ctrlKey) { // Ctrl modifier
        result += "Ctrl+";
      }
      if (e.altKey) { // Alt modifier
        result += "Alt+";
      }
      if (e.shiftKey) { // Shift modifier
        result += "Shift+";
      }
      if (e.code.match(/Key([A-Z])/)) { // Letter key
        result += e.code.match(/Key([A-Z])/)[1];
      } else if (e.code.match(/Digit([0-9])/)) { // Digit key
        result += e.code.match(/Digit([0-9])/)[1];
      }

      return result; // Return combination string
    }

    /**
     * Save shortcut to config and notify browser
     * @param {*} name 
     * @param {*} keystring 
     */
    function setShortcut(name, keystring) { 
      const hotkeys = twpConfig.get("hotkeys"); // Read current mappings
      hotkeys[hotkeyname] = keystring; // Update specified command shortcut
      twpConfig.set("hotkeys", hotkeys); // Write back to config
      // Only Firefox (or browsers supporting commands.update) can actually update browser-level shortcuts
      // @ts-ignore Firefox supports commands.update, Chromium does not
      if (canUpdateBrowserShortcut && browserApi?.commands && typeof browserApi.commands.update === 'function') {
        try {
          // @ts-ignore update is missing from type definitions but available in Firefox
          browserApi.commands.update({
            name: name,
            shortcut: keystring,
          });
        } catch (err) {
          console.warn("commands.update call failed:", err);
        }
      } else {
        // No commands.update under Chromium, keeping local config is sufficient
      }
    }

    /**
     * Handle keyboard keydown/keyup events
     * @param {*} e 
     * @returns 
     */
    function onkeychange(e) { 
      input.value = getKeyString(e); // Display combination in real-time

      if (e.Key == "Tab") { // Tab skip
        return;
      }
      if (e.key == "Escape") { // Esc cancels input
        input.blur();
        return;
      }
      if (e.key == "Backspace" || e.key == "Delete") { // Delete key clears the shortcut
        setShortcut(hotkeyname, getKeyString(e)); // Save as empty (because the combination is an empty string)
        input.blur(); // Blur
        return;
      }
      if (!e.ctrlKey && !e.altKey) { // Show error if Ctrl / Alt not included
        setError("ctrlOrAlt");
        return;
      }
      if (e.ctrlKey && e.altKey && e.shiftKey) { // All three modifiers pressed simultaneously is invalid
        setError("invalid");
        return;
      }
      e.preventDefault(); // Prevent default browser behavior (to avoid triggering shortcut actions)
      if (!e.code.match(/Key([A-Z])/) && !e.code.match(/Digit([0-9])/)) { // Not a letter or digit
        setError("letter");
        return;
      }

      setShortcut(hotkeyname, getKeyString(e)); // Set and save shortcut
      input.blur(); // Input complete

      setError("none"); // Clear error
    }

    input.onkeydown = (e) => onkeychange(e); // Keydown event binding
    input.onkeyup = (e) => onkeychange(e); // Keyup event binding

    input.onfocus = (e) => { // Clear displayed value on focus to prepare for new input
      input.value = "";
      setError("");
    };

    input.onblur = (e) => { // Restore to saved config value on blur
      input.value = twpConfig.get("hotkeys")[hotkeyname];
      setError("");
    };

    removeKey.onclick = (e) => { // Remove current custom shortcut
      input.value = ""; // Clear input field
      setShortcut(hotkeyname, ""); // Save as empty

      removeKey.style.display = "none"; // Hide remove button
      resetKey.style.display = "block"; // Show restore default button
    };

    resetKey.onclick = (e) => { // Restore default shortcut
      input.value = defaultShortcuts[hotkeyname]; // Show default
      setShortcut(hotkeyname, defaultShortcuts[hotkeyname]); // Save default

      removeKey.style.display = "block"; // Show remove button
      resetKey.style.display = "none"; // Hide restore button
    };

  }

  if (canUpdateBrowserShortcut && typeof chrome.commands !== "undefined") {
    chrome.commands.getAll((results) => {
      for (const result of results) {
        addHotkey(result.name, result.description);
      }
    });
  }

  // Storage/backup related
  $("#deleteTranslationCache").onclick = (e) => { // Delete translation cache button
    if (confirm(chrome.i18n.getMessage("doYouWantToDeleteTranslationCache"))) { // Confirmation prompt
      chrome.runtime.sendMessage({ // Send message to background to delete cache
        action: "deleteTranslationCache",
        reload: true,
      });
    }
  };

  $("#backupToFile").onclick = (e) => { // Backup config to file
    const configJSON = twpConfig.export(); // Export JSON text

    const element = document.createElement("a"); // Create download link
    element.setAttribute(
      "href",
      "data:text/plain;charset=utf-8," + encodeURIComponent(configJSON)
    ); // Use data URL to trigger download
    element.setAttribute(
      "download",
      "twp-backup_" +
        new Date()
          .toISOString()
          .replace(/T/, "_")
          .replace(/\..+/, "")
          .replace(/\:/g, ".") +
        ".txt"
    ); // Name includes timestamp

    element.style.display = "none"; // Hide temporary element
    document.body.appendChild(element); // Insert into document

    element.click(); // Trigger click to download

    document.body.removeChild(element); // Remove temporary element
  };
  $("#restoreFromFile").onclick = (e) => { // Restore config from file
    const element = document.createElement("input"); // File selection input
    element.setAttribute("type", "file");
    element.setAttribute("accept", "text/plain"); // Restrict to text files

    element.style.display = "none"; // Hide
    document.body.appendChild(element);

    element.oninput = (e) => { // File selection event
      const inputEl = /** @type {HTMLInputElement} */(e.target); // Cast to file input element
      const file = inputEl.files && inputEl.files[0]; // Get the first file
      if(!file){ // Return if no file
        return;
      }

      const reader = new FileReader(); // Create file reader
      reader.onload = function () { // Read complete callback
        try {
          const loaded = reader.result; // Read result (string | ArrayBuffer)
          let textContent = ""; // Unified text content
          if (typeof loaded === "string") { // Already a string
            textContent = loaded;
          } else if (loaded instanceof ArrayBuffer) { // Convert ArrayBuffer -> UTF-8 text
            try {
              textContent = new TextDecoder("utf-8").decode(loaded);
            } catch (err) {
              console.warn("TextDecoder decode failed, fallback to manual conversion", err);
              const uint8 = new Uint8Array(loaded);
              textContent = Array.from(uint8).map(c => String.fromCharCode(c)).join("");
            }
          }
          if (
            confirm(chrome.i18n.getMessage("doYouWantOverwriteAllSettings"))
          ) { // Confirm overwrite
            twpConfig.import(textContent); // Import config (ensure it's a string)
          }
        } catch (e) { // Catch error
          alert(chrome.i18n.getMessage("fileIsCorrupted")); // File corrupted message
          console.error(e); // Console output
        }
      };

      reader.readAsText(file); // Start reading selected file as text
    };

    element.click(); // Trigger file selection

    document.body.removeChild(element); // Remove temporary input
  };
  $("#resetToDefault").onclick = (e) => { // Restore to default settings
    if (confirm(chrome.i18n.getMessage("doYouWantRestoreSettings"))) { // Confirmation prompt
      twpConfig.restoreToDefault(); // Reset config
    }
  };

  $("#showPopupMobile").onchange = (e) => { // Mobile popup display mode change
    twpConfig.set("showPopupMobile", e.target.value);
  };
  $("#showPopupMobile").value = twpConfig.get("showPopupMobile"); // Initialize mobile popup settings

  $("#showFloatingBtn").onchange = (e) => { // Whether to show floating button
    twpConfig.set("showFloatingBtn", e.target.value);
  };
  $("#showFloatingBtn").value = twpConfig.get("showFloatingBtn"); // Initialize
  
  $("#showTranslatePageContextMenu").onchange = (e) => { // Page translation context menu toggle
    twpConfig.set("showTranslatePageContextMenu", e.target.value);
  };
  $("#showTranslatePageContextMenu").value = twpConfig.get(
    "showTranslatePageContextMenu"
  ); // Initialize

  $("#showTranslateSelectedContextMenu").onchange = (e) => { // Selected text translation context menu toggle
    twpConfig.set("showTranslateSelectedContextMenu", e.target.value);
  };
  $("#showTranslateSelectedContextMenu").value = twpConfig.get(
    "showTranslateSelectedContextMenu"
  ); // Initialize

  $("#showButtonInTheAddressBar").onchange = (e) => { // Address bar button display toggle
    twpConfig.set("showButtonInTheAddressBar", e.target.value);
  };
  $("#showButtonInTheAddressBar").value = twpConfig.get(
    "showButtonInTheAddressBar"
  ); // Initialize

  $("#translateClickingOnce").onchange = (e) => { // Single-click translate toggle
    twpConfig.set("translateClickingOnce", e.target.value);
  };
  $("#translateClickingOnce").value = twpConfig.get("translateClickingOnce"); // Initialize

  // ── Provider Registry Initialization ──
  migrateProviderConfig(twpConfig); // Run one-time migration

  // Populate the AI provider dropdown from the registry
  const providerRegistry = createProviderRegistry(BUILT_IN_PROVIDERS);
  // SPEC 2.1: "" = unconfigured (fresh install). The stored value is read as-is —
  // no `|| "openai"` default, and an empty value is not silently filled in here.
  const activeId = twpConfig.get("aiProvider") || "";

  const _aiProviderDropdown = document.querySelector("#aiProvider");
  if (_aiProviderDropdown) {
    const builtInProviders = providerRegistry.listProviders();

    /** Build provider definitions from models.dev data */
    function _buildDevProviderDefs(devData) {
      const defs = [];
      for (const [devId, devInfo] of Object.entries(devData)) {
        const npm = devInfo.npm || "@ai-sdk/openai-compatible";
        // Contains ${VAR} template variables → treat as no api (user must enter manually)
        const rawApi = devInfo.api || "";
        const apiBase = (rawApi && !rawApi.includes("${")) ? rawApi : lookupKnownApiBase(devId);
        defs.push({
          id: devId,
          name: devInfo.name || devId,
          apiBase,
          modelListUrl: apiBase ? (apiBase.replace(/\/chat\/completions\/?$/, "").replace(/\/+$/, "") + "/models") : null,
          auth: { type: npm.includes("anthropic") ? "api-key-header" : "bearer", header: "Authorization", prefix: "Bearer " },
          responseFormat: npm.includes("anthropic") ? "anthropic-sse" : "openai-sse",
          supportsStreaming: true,
          source: "models.dev",
          category: "dynamic",
          tags: [],
        });
      }
      return defs;
    }

    /** Provider ID → i18n message key mapping */
    const PROVIDER_I18N_MAP = {
      "openai": "aiProviderOpenAI",
      "anthropic": "aiProviderAnthropic",
      "google-gemini": "aiProviderGoogleGemini",
      "mistral": "aiProviderMistral",
      "cohere": "aiProviderCohere",
      "together": "aiProviderTogether",
      "groq": "aiProviderGroq",
      "openrouter": "aiProviderOpenRouter",
      "azure-openai": "aiProviderAzureOpenAI",
      "deepseek": "aiProviderDeepSeek",
      "zhipu": "aiProviderZhipu",
      "moonshot": "aiProviderMoonshot",
      "qwen": "aiProviderQwen",
      "baidu": "aiProviderBaidu",
      "bytedance": "aiProviderBytedance",
      "iflytek": "aiProviderIflytek",
      "perplexity": "aiProviderPerplexity",
      "grok": "aiProviderGrok",
      "deepinfra": "aiProviderDeepInfra",
      "cerebras": "aiProviderCerebras",
      "vercel": "aiProviderVercel",
    };

    /**
     * Get localized name for a provider
     * @param {string} providerId Provider ID
     * @param {string} fallbackName Original name (fallback)
     * @returns {string} Localized name
     */
    function _getProviderLocalizedName(providerId, fallbackName) {
      const i18nKey = PROVIDER_I18N_MAP[providerId];
      if (i18nKey) {
        const localized = chrome.i18n.getMessage(i18nKey);
        if (localized) return localized;
      }
      return fallbackName;
    }

    /** Render dropdown list */
    function _renderProviderDropdown(providers) {
      /** @type {Array<Object>} */
      const normalizedProviders = Array.isArray(providers) ? providers : [];
      /** @type {Object<string, any>} */
      const providerConfigs = twpConfig.get("providerConfigs") || {};
      /** @type {Set<string>} */
      const existingIds = new Set(normalizedProviders.map((provider) => provider.id));
      /** @type {Array<Object>} */
      const mergedProviders = [...normalizedProviders];
      for (const [providerId, providerConfig] of Object.entries(providerConfigs)) {
        /** @type {boolean} */
        const isCustomProvider = String(providerId || "").startsWith("_custom_");
        /** @type {string} */
        const customProviderName = String(providerConfig?.name || "").trim();
        if (!isCustomProvider || existingIds.has(providerId) || !customProviderName) continue;
        mergedProviders.push({ id: providerId, name: customProviderName });
        existingIds.add(providerId);
      }
      _aiProviderDropdown.innerHTML = "";
      // One list, like the other DualTran hosts: built-ins and models.dev entries are
      // merged and sorted by the label the user sees — no "More" divider, no disabled
      // row. models.dev twins of a built-in (google ↔ google-gemini, moonshotai ↔
      // moonshot, xai ↔ grok …) appear once, under the built-in id.
      const builtInIds = new Set(builtInProviders.map((provider) => provider.id));
      const builtInDevIds = new Set(builtInProviders.map((provider) => resolveModelsDevId(provider.id)));
      const sortByLabel = (list) =>
        sortProvidersByLabel(list, (provider) => _getProviderLocalizedName(provider.id, provider.name));
      const isCustomProviderById = (provider) => String(provider.id || "").startsWith("_custom_");
      const merged = sortByLabel(
        mergedProviders.filter(
          (provider) =>
            !isCustomProviderById(provider) &&
            !(builtInDevIds.has(provider.id) && !builtInIds.has(provider.id))
        )
      );
      // User-defined providers keep their own group at the very end.
      const customProviders = sortByLabel(mergedProviders.filter(isCustomProviderById));

      const appendOption = (provider) => {
        const opt = document.createElement("option");
        opt.value = provider.id;
        // Use i18n localized name; fall back to original name if no translation exists
        opt.textContent = _getProviderLocalizedName(provider.id, provider.name);
        if (provider.id === activeId) opt.selected = true;
        _aiProviderDropdown.appendChild(opt);
      };

      merged.forEach(appendOption);
      customProviders.forEach(appendOption);

      // SPEC 2.1 #2/#6: the empty state is a disabled, selected placeholder row —
      // not part of the catalogue, never sorted with the real providers, and never
      // re-selectable once a provider is chosen ("None" ban).
      ensureProviderPlaceholderOption(_aiProviderDropdown, {
        label: i18nOrDefault("providerPlaceholder", "Select a provider"),
        selected: !activeId,
      });
      // Appending options after the placeholder re-runs the select's own
      // selectedness sync, so the unconfigured selection is written last.
      _selectProviderPlaceholder();

      // A stored id the fresh list no longer knows (renamed/removed upstream) stays
      // selectable instead of silently switching the user to another provider.
      const stillThere = Array.prototype.some.call(
        _aiProviderDropdown.options,
        (option) => option.value === activeId
      );
      if (!stillThere && activeId) {
        appendOption({ id: activeId, name: _getProviderLocalizedName(activeId, activeId) });
      }
    }

    /** Show/hide "Loading" indicator */
    const _providerLoadingSpan = document.createElement("span");
    _providerLoadingSpan.className = "model-loading-msg";
    _providerLoadingSpan.setAttribute("data-i18n", "msgLoadingModels");
    _providerLoadingSpan.textContent = i18nOrDefault("msgLoadingModels", "Loading...");
    _providerLoadingSpan.style.display = "none";
    _aiProviderDropdown.parentNode?.insertBefore(_providerLoadingSpan, _aiProviderDropdown.nextSibling);

    function _showProviderLoading(show) {
      _providerLoadingSpan.style.display = show ? "" : "none";
    }

    /** Main loading logic */
    async function _loadProviderDropdown() {
      // Try to read models.dev cache
      let devData = null;
      if (typeof chrome !== "undefined" && chrome.storage?.local) {
        try {
          const cache = await chrome.storage.local.get("modelsdev:providers");
          devData = cache?.["modelsdev:providers"]?.data;
        } catch (_) {}
      }

      const isValid = devData && typeof devData === "object" && Object.keys(devData).length > 10;

      if (isValid) {
        // ① Cache valid → merge models.dev data + missing built-in providers
        const devDefs = _buildDevProviderDefs(devData);
        const devIds = new Set(devDefs.map((d) => d.id));
        for (const bp of builtInProviders) {
          if (!devIds.has(bp.id)) devDefs.push(bp);  // Supplement providers missing from models.dev
        }
        _renderProviderDropdown(devDefs);
      } else {
        // ② Cache invalid → show built-in providers
        _renderProviderDropdown(builtInProviders);
        // If no cache at all, show loading and wait
        if (!devData && typeof chrome !== "undefined" && chrome.storage?.local) {
          _showProviderLoading(true);
        }
      }
      _showProviderLoading(false);
    }

    _loadProviderDropdown();

    // ③ Listen for storage changes, auto-refresh dropdown when data arrives
    if (typeof chrome !== "undefined" && chrome.storage?.onChanged) {
      chrome.storage.onChanged.addListener((changes) => {
        if (changes["modelsdev:providers"]) {
          _loadProviderDropdown();
        }
      });
    }

    // Wire generic panel: load config for the selected provider
    // Legacy config keys → providerConfigs fallback map
    const LEGACY_KEYS = {
      openai: { apiKey: "apiKeyOpenAI", model: "openAiModel" },
      openrouter: { apiKey: "apiKeyOpenRouter", model: "openRouterModel", apiBase: "openRouterApiBase" },
      anthropic: { apiKey: "apiKeyAnthropic", model: "anthropicModel" },
      "google-gemini": { apiKey: "apiKeyGoogleGemini", model: "googleGeminiModel" },
      "azure-openai": { apiKey: "apiKeyAzureOpenAI", model: "azureOpenAIModel", apiBase: "azureOpenAIEndpoint" },
      deepseek: { apiKey: "apiKeyDeepSeek", model: "deepSeekModel" },
      grok: { apiKey: "apiKeyGrok", model: "grokModel" },
    };

    // Highlight the three config inputs to guide the user
    function _highlightConfigInputs() {
      const inputs = [
        document.querySelector("#apiKeyGeneric"),
        document.querySelector("#genericApiBase"),
        document.querySelector("#genericModel"),
      ];
      inputs.forEach(el => {
        if (!el) return;
        el.classList.add("dualtran-input-highlight");
        setTimeout(() => el.classList.remove("dualtran-input-highlight"), 1500);
      });
    }

    function _loadGenericProviderConfig(providerId) {
      const providerConfigs = twpConfig.get("providerConfigs") || {};
      let stored = providerConfigs[providerId] || {};
      _highlightConfigInputs();

      // SPEC 2.1 #3: the unconfigured state. No provider → empty endpoint carrying
      // only the "https://" hint, model picker empty + disabled, reasoning picker
      // disabled but keeping the stored sentinel. Nothing here writes config.
      if (!providerId) {
        const apiKeyInput = document.querySelector("#apiKeyGeneric");
        const apiBaseInput = document.querySelector("#genericApiBase");
        const modelSelect = document.querySelector("#genericModel");
        const reasoningSelect = document.querySelector("#genericReasoningDepth");
        if (apiKeyInput) apiKeyInput.value = "";
        if (apiBaseInput) {
          apiBaseInput.value = "";
          apiBaseInput.placeholder = "https://";
          apiBaseInput.dataset.dualtranEndpointAutofill = "";
        }
        renderModelProviderRequiredState(modelSelect, i18nOrDefault("providerRequiredForModel", "Select a provider first"));
        renderReasoningDisabledState(
          reasoningSelect,
          LOWEST_REASONING,
          i18nOrDefault("msgReasoningDepthLowest", "Lowest (default)")
        );
        const modelLabel = document.querySelector("#genericModelLabel");
        if (modelLabel) {
          modelLabel.textContent = i18nOrDefault("lblProviderModel", "Model");
          const loading = modelLabel.parentElement?.querySelector(".model-loading-msg");
          if (loading) loading.style.display = "none";
        }
        return;
      }

      // Legacy fallback: if no data in providerConfigs, try old config keys
      const legacy = LEGACY_KEYS[providerId];
      if (legacy && !stored.apiKey && !stored.model) {
        const apiKey = (twpConfig.get(legacy.apiKey) || "").trim();
        const model = (twpConfig.get(legacy.model) || "").trim();
        if (apiKey) stored.apiKey = apiKey;
        if (model) stored.model = model;
        if (legacy.apiBase) {
          const ab = (twpConfig.get(legacy.apiBase) || "").trim();
          if (ab) stored.apiBase = ab;
        }
      }
      const apiKeyInput = document.querySelector("#apiKeyGeneric");
      const apiBaseInput = document.querySelector("#genericApiBase");
      const modelSelect = document.querySelector("#genericModel");
      // Preserve a model the user just picked when an async reload (e.g. the API
      // key blur) runs before its change event has been persisted.
      const preselectedModel = modelSelect?.value || "";

      // Dynamically update panel labels (prefer registry, fallback to models.dev cache)
      let providerDef = providerRegistry.getProvider(providerId);
      function _updatePanelLabels(def) {
        const name = def?.name || providerId || "";
        const keyLabel = document.querySelector("#genericApiKeyLabel");
        const baseLabel = document.querySelector("#genericApiBaseLabel");
        const modelLabel = document.querySelector("#genericModelLabel");
        const reasoningLabel = document.querySelector("#genericReasoningDepthLabel");
        const apiKeyLink = document.querySelector("#genericApiKeyLink");
        if (keyLabel) keyLabel.textContent = i18nOrDefault("lblProviderApiKey", `${name} API Key`, [name]);
        if (baseLabel) baseLabel.textContent = i18nOrDefault("lblProviderApiEndpoint", `${name} API Endpoint URL`, [name]);
        if (modelLabel) modelLabel.textContent = i18nOrDefault("lblProviderModel", `${name} Model`, [name]);
        // Drop the i18n binding once a provider-specific label is applied —
        // the other three labels carry no data-i18n either, so a later
        // translateDocument() pass cannot revert this to the generic text.
        if (reasoningLabel) {
          reasoningLabel.textContent = i18nOrDefault("lblProviderReasoningDepth", `${name} Reasoning Depth`, [name]);
          if (name) reasoningLabel.removeAttribute("data-i18n");
        }
        if (apiKeyLink) {
          if (def?.apiKeyUrl) {
            apiKeyLink.href = def.apiKeyUrl;
            apiKeyLink.textContent = i18nOrDefault("lblHowToGetProviderApiKey", `How to get ${name} API Key?`, [name]);
            apiKeyLink.style.display = "";
          } else if (def?.doc) {
            apiKeyLink.href = def.doc;
            apiKeyLink.textContent = i18nOrDefault("lblProviderDocumentation", `${name} Documentation`, [name]);
            apiKeyLink.style.display = "";
          } else {
            apiKeyLink.style.display = "none";
          }
        }
      }
      _updatePanelLabels(providerDef);
      // When not in registry, async supplement labels from models.dev
      if (!providerDef && typeof chrome !== "undefined" && chrome.storage?.local) {
        chrome.storage.local.get("modelsdev:providers", (cacheRes) => {
          const devData = cacheRes?.["modelsdev:providers"]?.data?.[providerId];
          if (devData) {
            _updatePanelLabels({
              name: devData.name,
              apiBase: devData.api,
              apiKeyUrl: devData.apiKeyUrl || null,
              doc: devData.doc || null,
            });
          }
        });
      }
      if (apiKeyInput) apiKeyInput.value = stored.apiKey || "";
      if (apiBaseInput) {
        const providerDef = providerRegistry.getProvider(providerId);
        // SPEC 2.1 #4: the "https://" hint belongs to the unconfigured state only —
        // once a provider exists the panel shows API BASE URLs (the value keeps the
        // full endpoint path).
        function _endpointPlaceholder(apiBase) {
          if (!apiBase) return "https://";
          return apiBase
            .replace(/\/chat\/completions\/?$/, "")
            .replace(/\/messages\/?$/, "")
            .trim()
            .replace(/\/+$/, "");
        }
        const defaultPlaceholder = _endpointPlaceholder(providerDef?.apiBase || lookupKnownApiBase(providerId)) || "https://";
        // The endpoint VALUE is a real default (a placeholder is never submitted):
        // the provider API base the panel knows about.
        const defaultEndpoint = defaultPlaceholder === "https://" ? "" : defaultPlaceholder;
        // Provider lookup order lives here, next to the fallback: an earlier lookup
        // (e.g. a models.dev models-only entry without `api`) may resolve nothing —
        // the catalogue is the last place the effective default can come from.
        function _lookupCatalogueApiBase() {
          return new Promise((resolve) => {
            if (!(typeof chrome !== "undefined" && chrome.storage?.local)) {
              resolve("");
              return;
            }
            chrome.storage.local.get("modelsdev:providers", (cacheRes) => {
              const devData = cacheRes?.["modelsdev:providers"]?.data?.[providerId];
              const rawApi = devData?.api || "";
              resolve((rawApi && !rawApi.includes("${")) ? rawApi : lookupKnownApiBase(providerId));
            });
          });
        }
        const supplementEndpoint = (rawApi) => {
          // SPEC 2.1 #4: the "https://" hint is the unconfigured state only.
          if (!String(rawApi || "").trim()) return;
          const supplement = _endpointPlaceholder(rawApi);
          if (!supplement || supplement === "https://") return;
          // Re-read the live DOM state at CALL time. The snapshot taken before the
          // stored override was written always looked "untouched" (the box was still
          // empty), which is exactly what let a reload replace a stored endpoint with
          // the catalogue default. The persisted mode is the authority: a "user"
          // endpoint is never supplemented.
          const mode = apiBaseInput.dataset.dualtranEndpointMode || "";
          if (mode === "user") return;
          const live = apiBaseInput.value || "";
          const marker = apiBaseInput.dataset.dualtranEndpointAutofill || "";
          // Evaluated against the value this call started with: untouched (empty or
          // autofilled) takes the catalogue default; a user-typed value is kept.
          const untouched = !live || (marker !== "" && live === marker);
          if (!untouched) return;
          apiBaseInput.value = supplement;
          apiBaseInput.placeholder = supplement;
          apiBaseInput.dataset.dualtranEndpointAutofill = supplement;
          apiBaseInput.dataset.dualtranEndpointMode = "provider";
        };
        // The endpoint is a real default, so it belongs in the VALUE (a placeholder is
        // never submitted). The input stays editable; the marker records that the
        // current value was written by this autofill, which is what lets a later
        // provider switch (or the async models.dev supplement below) replace it —
        // a value the user typed is never overwritten.
        const previousAutofill = apiBaseInput.dataset.dualtranEndpointAutofill || "";
        const currentValue = apiBaseInput.value || "";
        const canAutofill = !currentValue || (previousAutofill !== "" && currentValue === previousAutofill);
        const storedOverride = stored.apiBase || "";
        // Where the value came from is persisted with the config, not inferred from a
        // DOM marker that dies with the page: "user" survives reloads and provider
        // switches, "provider" follows the provider default, "unset" is the empty state.
        const endpointMode = normalizeApiBaseMode(stored.apiBaseMode, storedOverride, defaultEndpoint);
        apiBaseInput.dataset.dualtranEndpointMode = endpointMode;
        if (endpointMode === "user" && storedOverride) {
          apiBaseInput.value = storedOverride;
          delete apiBaseInput.dataset.dualtranEndpointAutofill;
        } else if (defaultEndpoint && canAutofill) {
          apiBaseInput.value = defaultEndpoint;
          apiBaseInput.dataset.dualtranEndpointAutofill = defaultEndpoint;
          apiBaseInput.dataset.dualtranEndpointMode = "provider";
        } else if (!storedOverride && canAutofill) {
          apiBaseInput.value = "";
          delete apiBaseInput.dataset.dualtranEndpointAutofill;
        }
        apiBaseInput.placeholder = defaultPlaceholder;
        // When not in registry, supplement the autofill from the models.dev cache —
        // both when the registry knows nothing and when it knows only the provider
        // name (a models-only catalogue entry carries no `api`).
        if (!providerDef || !defaultEndpoint) {
          _lookupCatalogueApiBase().then(supplementEndpoint);
        }
      }
      // Populate model select
      if (modelSelect) {
        const providerDef = providerRegistry.getProvider(providerId);
        const customProviderName = (stored.name || providerId || "").trim();
        const customProviderRegistry = createProviderRegistry([
          {
            id: providerId,
            name: customProviderName || providerId,
            apiBase: stored.apiBase || "",
            modelListUrl: normalizeOpenAiCompatibleModelsEndpoint(stored.apiBase || ""),
            auth: { type: "bearer", header: "Authorization", prefix: "Bearer " },
            responseFormat: "openai-sse",
            modelListParser: { path: "data", valueKey: "id", labelKey: "id" },
          },
        ]);
        const canLoadCustomProviderModels = Boolean(
          !providerDef && stored.apiKey && normalizeOpenAiCompatibleModelsEndpoint(stored.apiBase || "")
        );
        const hasModelApi = providerDef?.modelListUrl || providerDef?.id === "google-gemini" || canLoadCustomProviderModels;
        const storedModel = stored.model || "";

        // Helper: hide the "Loading" span above the select.
        // The model list is populated and the stored model applied by this
        // point, so this is also the correct moment to rebuild the
        // reasoning-depth options for the now-active model.
        function _hideLoading() {
          // Rebuild first: the async model list load sets the select's value
          // programmatically (no change event fires), so this is the only place
          // the per-model reasoning options get refreshed after load.
          _rebuildReasoningDepthOptions(providerId, modelSelect?.value || storedModel || "");
          const labelP = modelSelect?.previousElementSibling;
          if (!labelP) return;
          const span = labelP.querySelector(".model-loading-msg");
          if (span) span.style.display = "none";
        }

        if (stored.apiKey && hasModelApi) {
          // Has API key and model list endpoint → fetch from API
          modelSelect.disabled = true;
          modelSelect.innerHTML = "";
          const loadingOpt = document.createElement("option");
          loadingOpt.value = "";
          loadingOpt.disabled = true;
          loadingOpt.textContent = i18nOrDefault("msgLoadingModels", "Loading...");
          modelSelect.appendChild(loadingOpt);
          loadAiProviderModelOptions({
            provider: providerId,
            apiKey: stored.apiKey,
            endpoint: canLoadCustomProviderModels ? stored.apiBase : undefined,
            registry: canLoadCustomProviderModels ? customProviderRegistry : undefined,
            translate: i18nOrDefault,
          }).then(models => {
            modelSelect.innerHTML = "";
            for (const m of models) {
              const opt = document.createElement("option");
              opt.value = m.value;
              opt.textContent = m.text || m.value;
              modelSelect.appendChild(opt);
            }
            if (storedModel && !models.some(m => m.value === storedModel)) {
              const opt = document.createElement("option");
              opt.value = storedModel;
              opt.textContent = storedModel;
              modelSelect.appendChild(opt);
            }
            modelSelect.disabled = false;
            const desiredModel =
              storedModel ||
              (preselectedModel && models.some((m) => m.value === preselectedModel) ? preselectedModel : "");
            if (desiredModel) {
              modelSelect.value = desiredModel;
              if (!storedModel) _saveGenericProviderConfig(providerId);
            }
            _hideLoading();
          }).catch(() => {
            // API Key fetch failed → load preview models first, then insert notice at top
            _loadPreviewModelsFallback(true);
          });
        } else {
          // No API key or no model list API → loadPreviewModels
          _loadPreviewModelsFallback(false);
        }

        function _loadPreviewModelsFallback(showErrorNotice) {
          if (!modelSelect) return;
          modelSelect.disabled = true;
          modelSelect.innerHTML = "";
          const loadingOpt = document.createElement("option");
          loadingOpt.value = "";
          loadingOpt.disabled = true;
          loadingOpt.textContent = i18nOrDefault("msgLoadingModels", "Loading...");
          modelSelect.appendChild(loadingOpt);
          loadPreviewModels({ provider: providerId }).then(models => {
            modelSelect.innerHTML = "";
            // When API Key fetch fails, insert a notice at the first row
            if (showErrorNotice) {
              const notice = chrome.i18n.getMessage("msgModelListFetchFailed") || "Failed to fetch model list with API key. Available models:";
              const noticeOpt = document.createElement("option");
              noticeOpt.value = "";
              noticeOpt.textContent = notice;
              noticeOpt.disabled = true;
              modelSelect.appendChild(noticeOpt);
            }
            for (const m of models) {
              const opt = document.createElement("option");
              opt.value = m.value;
              opt.textContent = m.text || m.value;
              modelSelect.appendChild(opt);
            }
            if (storedModel && !models.some(m => m.value === storedModel)) {
              const opt = document.createElement("option");
              opt.value = storedModel;
              opt.textContent = storedModel;
              modelSelect.appendChild(opt);
            }
            // Load custom models previously added by user
            const customModels = stored.customModels || [];
            for (const cm of customModels) {
              if (!models.some(m => m.value === cm)) {
                const opt = document.createElement("option");
                opt.value = cm;
                opt.textContent = cm;
                modelSelect.appendChild(opt);
              }
            }
            modelSelect.disabled = false;
            const desiredModel =
              storedModel ||
              (preselectedModel && models.some((m) => m.value === preselectedModel) ? preselectedModel : "");
            if (desiredModel) {
              modelSelect.value = desiredModel;
              if (!storedModel) _saveGenericProviderConfig(providerId);
            }
            _hideLoading();
          }).catch(() => {
            modelSelect.innerHTML = "";
            const errorOpt = document.createElement("option");
            errorOpt.value = "";
            errorOpt.disabled = true;
            errorOpt.textContent = i18nOrDefault("msgErrorLoadingModels", "Error loading models");
            modelSelect.appendChild(errorOpt);
            modelSelect.disabled = false;
            _hideLoading();
          });
        }
      }
    }

    /**
     * Rebuild the reasoning-depth dropdown for the current provider + model.
     *
     * Options come from models.dev's declared `reasoning_options` for the
     * SELECTED model, clipped to what the AI SDK actually accepts for this
     * provider (reasoningDepth.js is the single source of that judgment).
     * A stored value that is absent from the fresh list is preserved as an
     * option so switching models never silently discards the user's setting.
     */
    function _rebuildReasoningDepthOptions(providerId, modelId) {
      const select = document.querySelector("#genericReasoningDepth");
      if (!select || select._isMissingElement) return;
      // SPEC 2.1 #3: with no provider there is nothing to resolve — the picker
      // stays disabled and keeps the stored sentinel.
      if (!providerId) {
        renderReasoningDisabledState(
          select,
          LOWEST_REASONING,
          i18nOrDefault("msgReasoningDepthLowest", "Lowest (default)")
        );
        return;
      }
      const stored = (twpConfig.get("providerConfigs") || {})[providerId] || {};
      // undefined = the user never touched it → the lowest-effort default;
      // "" is an explicit "Provider default" (send no reasoning parameter).
      const storedDepth =
        stored.reasoningDepth === undefined ? LOWEST_REASONING : String(stored.reasoningDepth || "");

      const applyOptions = (def) => {
        const options = buildReasoningDepthOptions({
          provider: providerId,
          npm: def?.npm,
          reasoningOptions: def?.reasoningOptions,
          translate: i18nOrDefault,
        });
        select.innerHTML = "";
        const lowestOpt = document.createElement("option");
        lowestOpt.value = LOWEST_REASONING;
        lowestOpt.textContent = i18nOrDefault("msgReasoningDepthLowest", "Lowest (automatic)");
        select.appendChild(lowestOpt);
        const defaultOpt = document.createElement("option");
        defaultOpt.value = "";
        defaultOpt.textContent = i18nOrDefault("msgDefault", "Default");
        select.appendChild(defaultOpt);
        for (const opt of options) {
          if (opt.value === "") continue; // Default already added above
          const el = document.createElement("option");
          el.value = opt.value;
          el.textContent = opt.label;
          select.appendChild(el);
        }
        // Preserve a stored value that the new model does not offer — silently
        // dropping it would make the user's setting disappear on a model switch.
        if (
          storedDepth &&
          storedDepth !== LOWEST_REASONING &&
          !options.some((o) => o.value === storedDepth)
        ) {
          const el = document.createElement("option");
          el.value = storedDepth;
          el.textContent = storedDepth;
          select.appendChild(el);
        }
        select.value = storedDepth;
        select.disabled = false;
      };

      if (typeof chrome !== "undefined" && chrome.storage?.local) {
        chrome.storage.local.get("modelsdev:providers", (cacheRes) => {
          const devData = cacheRes?.["modelsdev:providers"]?.data?.[resolveModelsDevId(providerId)];
          const modelInfo = modelId ? devData?.models?.[modelId] : null;
          applyOptions({
            npm: devData?.npm,
            reasoningOptions: modelInfo?.reasoning_options,
          });
        });
      } else {
        applyOptions({});
      }
    }

    /** Persist the selected reasoning depth into providerConfigs (per provider). */
    function _saveReasoningDepth(providerId) {
      const select = document.querySelector("#genericReasoningDepth");
      if (!select || select._isMissingElement) return;
      const providerConfigs = twpConfig.get("providerConfigs") || {};
      if (!providerConfigs[providerId]) providerConfigs[providerId] = {};
      providerConfigs[providerId].reasoningDepth = select.value || "";
      twpConfig.set("providerConfigs", providerConfigs);
    }

    const API_BASE_MODES = new Set(["unset", "provider", "user"]);

    /**
     * Where does the endpoint value come from?
     *
     * Persisted with the provider config so a reload does not have to guess from a DOM
     * marker — a marker dies with the page, which is exactly how a stored endpoint used
     * to be replaced by the provider default on every restart. Legacy configs carry no
     * mode: a value equal to the provider default was autofilled, anything else belongs
     * to the user, and an unknown case is treated as "user" so a stored value is never
     * clobbered.
     *
     * @param {string} mode stored mode (absent on legacy configs)
     * @param {string} value stored endpoint
     * @param {string} defaultEndpoint the provider's default endpoint for this load
     * @returns {"unset" | "provider" | "user"}
     */
    function normalizeApiBaseMode(mode, value, defaultEndpoint) {
      if (API_BASE_MODES.has(mode)) return mode;
      if (!value) return "unset";
      return defaultEndpoint && value === defaultEndpoint ? "provider" : "user";
    }

    function _saveGenericProviderConfig(providerId) {
      const providerConfigs = twpConfig.get("providerConfigs") || {};
      if (!providerConfigs[providerId]) providerConfigs[providerId] = {};
      const apiKeyInput = document.querySelector("#apiKeyGeneric");
      const apiBaseInput = document.querySelector("#genericApiBase");
      const modelSelect = document.querySelector("#genericModel");
      if (apiKeyInput) providerConfigs[providerId].apiKey = apiKeyInput.value.trim();
      if (apiBaseInput) {
        // Persist the value AND where it came from. Only a "user" value may be replaced
        // by a provider default later, and after a reload only the persisted mode still
        // knows which one it was.
        const endpointValue = apiBaseInput.value.trim();
        const endpointMarker = apiBaseInput.dataset.dualtranEndpointAutofill || "";
        providerConfigs[providerId].apiBase = endpointValue;
        providerConfigs[providerId].apiBaseMode =
          endpointValue === ""
            ? (providerId ? "provider" : "unset")
            : (endpointMarker !== "" && endpointValue === endpointMarker ? "provider" : "user");
      }
      if (modelSelect) {
        // A transient empty value appears while the model list is rebuilt after a
        // provider/key change. Never overwrite a stored model with that empty
        // state; an explicit custom model is represented by the custom option,
        // not by "".
        const modelValue = modelSelect.value || "";
        if (modelValue || !providerConfigs[providerId].model) {
          providerConfigs[providerId].model = modelValue;
        }
      }
      const depthSelect = document.querySelector("#genericReasoningDepth");
      if (depthSelect) providerConfigs[providerId].reasoningDepth = depthSelect.value || "";
      twpConfig.set("providerConfigs", providerConfigs);
    }

    // Wire generic inputs — use "input" for real-time save (change fires only on blur)
    document.querySelector("#apiKeyGeneric")?.addEventListener("input", () => {
      const providerId = _aiProviderDropdown.value;
      _saveGenericProviderConfig(providerId);
    });
    document.querySelector("#apiKeyGeneric")?.addEventListener("change", () => {
      const providerId = _aiProviderDropdown.value;
      _loadGenericProviderConfig(providerId); // reload models on blur with new key
    });
    /**
     * Ask for host access to the configured endpoint. Providers rarely send CORS headers,
     * so without this the request is blocked (Firefox reports a network error).
     * @param {string} apiBase
     */
    function _ensureEndpointPermission(apiBase) {
      const pattern = endpointOriginPattern(apiBase);
      if (!pattern || !chrome.permissions?.request) return;
      chrome.permissions.contains({ origins: [pattern] }, (granted) => {
        if (granted || chrome.runtime.lastError) return;
        chrome.permissions.request({ origins: [pattern] }, () => { void chrome.runtime.lastError; });
      });
    }

    // Typing is the user taking ownership of the endpoint: drop the autofill marker so a
    // later provider switch cannot treat the typed value as replaceable. Persisting stays on
    // `change` — saving mid-keystroke wrote half-typed URLs and re-rendered the AI panel
    // (which rebuilds the model list and drops a custom model mid-edit).
    document.querySelector("#genericApiBase")?.addEventListener("input", () => {
      const input = document.querySelector("#genericApiBase");
      if (input) delete input.dataset.dualtranEndpointAutofill;
    });
    document.querySelector("#genericApiBase")?.addEventListener("change", () => {
      _saveGenericProviderConfig(_aiProviderDropdown.value);
      _ensureEndpointPermission(document.querySelector("#genericApiBase")?.value || "");
    });
    document.querySelector("#genericModel")?.addEventListener("change", () => {
      _saveGenericProviderConfig(_aiProviderDropdown.value);
      // The declared reasoning options are per-model — rebuild for the new model.
      _rebuildReasoningDepthOptions(_aiProviderDropdown.value, document.querySelector("#genericModel")?.value || "");
    });
    document.querySelector("#genericReasoningDepth")?.addEventListener("change", () => {
      _saveReasoningDepth(_aiProviderDropdown.value);
    });

    /**
     * Select the empty-state placeholder row. SPEC 2.1 #2/#6: the placeholder is
     * the current row only while no provider is stored — it is never re-selected
     * afterwards (no "None" item), and it is not part of the catalogue.
     */
    function _selectProviderPlaceholder() {
      const placeholder = _aiProviderDropdown.querySelector?.("[data-dualtran-provider-placeholder]");
      if (!placeholder || String(twpConfig.get("aiProvider") || "").trim()) return;
      // Real rows step aside first: a disabled row cannot be selected while it is
      // not already current (option.selected = true would be dropped silently).
      Array.prototype.forEach.call(_aiProviderDropdown.options, (option) => {
        if (option !== placeholder) option.selected = false;
      });
      placeholder.selected = true;
    }

    // All providers use the generic panel uniformly
    _aiProviderDropdown.addEventListener("change", () => {
      _loadGenericProviderConfig(_aiProviderDropdown.value);
      _rebuildReasoningDepthOptions(_aiProviderDropdown.value, document.querySelector("#genericModel")?.value || "");
    });

    // Initialize: after dropdown is populated, load config for the actually selected value
    _loadProviderDropdown().then(() => {
      // SPEC 2.1: the STORED provider is the source of truth for the panel ("" =
      // unconfigured). Reading the select's own value instead would resurrect the
      // silent "openai" default on a fresh install.
      const activeProviderId = activeId || _aiProviderDropdown.value || "";
      _loadGenericProviderConfig(activeProviderId);
      _rebuildReasoningDepthOptions(activeProviderId, document.querySelector("#genericModel")?.value || "");
    });

    // Any real pick clears the empty-state row (it stays listable but disabled).
    _aiProviderDropdown.addEventListener("change", () => {
      const placeholder = _aiProviderDropdown.querySelector?.("[data-dualtran-provider-placeholder]");
      if (placeholder) placeholder.selected = false;
    });

    // ── "Add Custom Provider" Button ──
    const _btnAddCustomProvider = document.querySelector("#btnAddCustomProvider");
    if (_btnAddCustomProvider) {
      _btnAddCustomProvider.addEventListener("click", () => {
        const name = (prompt(i18nOrDefault("msgEnterProviderName", "Enter provider name:")) || "").trim();
        if (!name) return;
        const id = "_custom_" + name.toLowerCase().replace(/\s+/g, "-").replace(/[^a-z0-9-]/g, "");
        const apiBase = (prompt(i18nOrDefault("msgEnterProviderApiBase", "Enter API Endpoint URL (optional, press OK to skip):")) || "").trim();

        // Add to dropdown list
        const opt = document.createElement("option");
        opt.value = id;
        opt.textContent = name;
        opt.selected = true;
        _aiProviderDropdown.appendChild(opt);
        _aiProviderDropdown.value = id;

        // Save to providerConfigs
        const providerConfigs = twpConfig.get("providerConfigs") || {};
        providerConfigs[id] = { name, apiBase, model: "", apiKey: "" };
        twpConfig.set("providerConfigs", providerConfigs);

        _loadGenericProviderConfig(id);
      });
    }

    // ── "Add Custom Model" Button ──
    const _btnAddCustomModel = document.querySelector("#btnAddCustomModel");
    if (_btnAddCustomModel) {
      _btnAddCustomModel.addEventListener("click", () => {
        const modelName = (prompt(i18nOrDefault("msgEnterModelName", "Enter model name/ID:")) || "").trim();
        if (!modelName) return;
        const modelSelect = document.querySelector("#genericModel");
        if (!modelSelect) return;

        const opt = document.createElement("option");
        opt.value = modelName;
        opt.textContent = modelName;
        opt.selected = true;
        modelSelect.appendChild(opt);
        modelSelect.value = modelName;

        // Persist
        const providerId = _aiProviderDropdown.value;
        const providerConfigs = twpConfig.get("providerConfigs") || {};
        if (!providerConfigs[providerId]) providerConfigs[providerId] = {};
        if (!providerConfigs[providerId].customModels) providerConfigs[providerId].customModels = [];
        if (!providerConfigs[providerId].customModels.includes(modelName)) {
          providerConfigs[providerId].customModels.push(modelName);
        }
        providerConfigs[providerId].model = modelName;
        twpConfig.set("providerConfigs", providerConfigs);
      });
    }
  }


  $("#btnCalculateStorage").style.display = "inline-block"; // Show "Calculate Storage" button
  $("#storageUsed").style.display = "none"; // Initially hide storage info
  $("#btnCalculateStorage").onclick = (e) => { // Calculate cache usage button
    $("#btnCalculateStorage").style.display = "none"; // Hide button to prevent repeated clicks

    chrome.runtime.sendMessage( // Request background to return cache size
      {
        action: "getCacheSize",
      },
      (result) => { // Callback to display result
        $("#storageUsed").textContent = result; // Display value
        $("#storageUsed").style.display = "inline-block"; // Show
      }
    );
  };

  // ── Video subtitles section (plan 148 P1) ──────────────────────────
  (function wireVideoSubtitleOptions() {
    const BOOL_KEYS = [
      "videoSubtitleEnabled",
      "videoSubtitleAutoEnable",
      "videoSubtitleQuickButton",
      "videoSubtitleYoutubeAutoEnable",
      "videoSubtitleLearningMode",
      "videoSubtitleHumanPreferred",
      "videoSubtitleFilterAmbient",
      "videoSubtitleYoutubePreTranslate",
      "videoSubtitleYoutubeMergeAsr",
      "videoSubtitleMeetingAutoEnable",
      "videoSubtitleAiSplitEnabled",
    ];
    for (const key of BOOL_KEYS) {
      const el = $(`#${key}`);
      el.checked = twpConfig.get(key) === true;
      el.onchange = (event) => {
        twpConfig.set(key, event.target.checked === true);
        if (key === "videoSubtitleEnabled") updateAiInfo();
        if (key === "videoSubtitleAutoEnable") syncSiteOverrideCheckboxes();
      };
    }

    const serviceSelect = $("#videoSubtitleService");
    const displayModeSelect = $("#videoSubtitleDisplayMode");
    const positionSelect = $("#videoSubtitleTranslationPosition");
    const positionStyleSelect = $("#videoSubtitleTranslationPositionStyle");
    const preview = $("#videoSubtitleStylePreview");
    const aiInfo = $("#videoSubtitleAiInfo");
    const aiSettingsRow = $("#videoSubtitleAiSettingsRow");

    const styleControlDefs = [
      { id: "videoSubtitleSourceFontFamily", key: "sourceFontFamily", kind: "value" },
      { id: "videoSubtitleSourceFontSize", key: "sourceFontSize", kind: "range", outputId: "videoSubtitleSourceFontSizeValue" },
      { id: "videoSubtitleSourceFontWeight", key: "sourceFontWeight", kind: "value" },
      { id: "videoSubtitleSourceTextColor", key: "sourceTextColor", kind: "value" },
      { id: "videoSubtitleTranslationFontFamily", key: "translationFontFamily", kind: "value" },
      { id: "videoSubtitleTranslationFontSize", key: "translationFontSize", kind: "range", outputId: "videoSubtitleTranslationFontSizeValue" },
      { id: "videoSubtitleTranslationFontWeight", key: "translationFontWeight", kind: "value" },
      { id: "videoSubtitleTranslationTextColor", key: "translationTextColor", kind: "value" },
      { id: "videoSubtitleBackgroundColor", key: "backgroundColor", kind: "value" },
      { id: "videoSubtitleBackgroundOpacity", key: "backgroundOpacity", kind: "range", outputId: "videoSubtitleBackgroundOpacityValue" },
      { id: "videoSubtitleTextShadowType", key: "textShadowType", kind: "value" },
    ];

    function readStyle() {
      return normalizeVideoSubtitleStyle(twpConfig.get("videoSubtitleStyle"));
    }

    function writeStyle(patch) {
      twpConfig.set("videoSubtitleStyle", normalizeVideoSubtitleStyle({ ...readStyle(), ...patch }));
      updatePreview();
    }

    function updatePreview() {
      const style = readStyle();
      const vars = buildSubtitleCssVariables(style, 20);
      for (const [name, value] of Object.entries(vars)) {
        preview.style.setProperty(name, value);
      }
      preview.classList.toggle(
        "dt-translation-first",
        resolveTranslationPosition(positionSelect.value) === "top"
      );
    }

    function applyStyleControls() {
      const style = readStyle();
      for (const def of styleControlDefs) {
        const el = $(`#${def.id}`);
        el.value = String(style[def.key]);
        if (def.outputId) {
          $(`#${def.outputId}`).textContent = `${style[def.key]}%`;
        }
      }
      updatePreview();
    }

    for (const def of styleControlDefs) {
      const el = $(`#${def.id}`);
      const handler = () => {
        const value = def.kind === "range" ? Number(el.value) : el.value;
        if (def.outputId) $(`#${def.outputId}`).textContent = `${value}%`;
        writeStyle({ [def.key]: value });
      };
      el.oninput = handler;
      el.onchange = handler;
    }

    const RESET_GROUPS = {
      videoSubtitleResetSourceStyle: ["sourceFontFamily", "sourceFontSize", "sourceFontWeight", "sourceTextColor"],
      videoSubtitleResetTranslationStyle: ["translationFontFamily", "translationFontSize", "translationFontWeight", "translationTextColor"],
      videoSubtitleResetBackgroundStyle: ["backgroundColor", "backgroundOpacity", "textShadowType"],
    };
    for (const [buttonId, keys] of Object.entries(RESET_GROUPS)) {
      $(`#${buttonId}`).onclick = () => {
        const patch = {};
        for (const key of keys) patch[key] = DEFAULT_VIDEO_SUBTITLE_STYLE[key];
        writeStyle(patch);
        applyStyleControls();
      };
    }

    function syncPosition(value) {
      const normalized = resolveTranslationPosition(value);
      positionSelect.value = normalized;
      positionStyleSelect.value = normalized;
      updatePreview();
    }
    positionSelect.onchange = (event) => {
      twpConfig.set("videoSubtitleTranslationPosition", resolveTranslationPosition(event.target.value));
      syncPosition(event.target.value);
    };
    positionStyleSelect.onchange = (event) => {
      twpConfig.set("videoSubtitleTranslationPosition", resolveTranslationPosition(event.target.value));
      syncPosition(event.target.value);
    };

    function updateAiInfo() {
      const isAi = serviceSelect.value === "ai";
      if (aiSettingsRow) aiSettingsRow.style.display = isAi ? "" : "none";
      if (!aiInfo) return;
      if (!isAi) {
        aiInfo.textContent = "";
        aiInfo.style.display = "none";
        return;
      }
      aiInfo.style.display = "";
      const providerId = twpConfig.get("aiProvider");
      if (!providerId) {
        aiInfo.textContent = i18nOrDefault("videoSubtitleAiNotConfigured", "No AI provider is configured yet.");
        return;
      }
      const providerName = resolveProviderDisplayName(providerId);
      const providerConfigs = twpConfig.get("providerConfigs") || {};
      const providerConfig = providerConfigs[providerId] || {};
      const model = providerConfig.model || "";
      const label = i18nOrDefault("videoSubtitleAiCurrent", "Current AI service");
      aiInfo.textContent = `${label}: ${model ? `${providerName} / ${model}` : providerName}`;
    }

    serviceSelect.value = twpConfig.get("videoSubtitleService") === "ai" ? "ai" : "google";
    serviceSelect.onchange = (event) => {
      twpConfig.set("videoSubtitleService", event.target.value === "ai" ? "ai" : "google");
      updateAiInfo();
    };

    const displayMode = twpConfig.get("videoSubtitleDisplayMode");
    displayModeSelect.value = ["dual", "translation", "inherit"].includes(displayMode) ? displayMode : "dual";
    displayModeSelect.onchange = (event) => {
      twpConfig.set("videoSubtitleDisplayMode", event.target.value);
    };

    syncPosition(twpConfig.get("videoSubtitleTranslationPosition"));
    applyStyleControls();
    updateAiInfo();

    const btnResetWindowPosition = $("#videoSubtitleResetWindowPosition");
    if (btnResetWindowPosition) {
      btnResetWindowPosition.onclick = () => {
        twpConfig.set("videoSubtitleWindowPosition", null);
      };
    }

    const btnRequestSite = $("#videoSubtitleRequestSite");
    btnRequestSite.onclick = () => {
      const title = encodeURIComponent(i18nOrDefault("videoSubtitleRequestSite", "Request a new video site"));
      const body = encodeURIComponent(i18nOrDefault("videoSubtitleRequestSiteBody", "I would like DualTran video subtitles to support this site: "));
      chrome.tabs.create({
        url: `https://github.com/seigwen/DualTran-extension/issues/new?title=${title}&body=${body}`,
      });
    };

    // ── P2: supported sites table + per-site auto-enable overrides ────
    const SITE_TEXT_FALLBACKS = {
      videoSubtitleSiteYouTube: "YouTube",
      videoSubtitleSiteNetflix: "Netflix",
      videoSubtitleSiteDisneyPlus: "Disney+",
      videoSubtitleSiteUdemy: "Udemy",
      videoSubtitleSiteCoursera: "Coursera",
      videoSubtitleSiteBilibili: "Bilibili",
      videoSubtitleSiteHulu: "Hulu",
      videoSubtitleSiteTed: "TED",
      videoSubtitleSiteKhanAcademy: "Khan Academy",
      videoSubtitleSiteTeams: "Microsoft Teams",
      videoSubtitleSiteZoom: "Zoom",
      videoSubtitleSiteGoogleMeet: "Google Meet",
      videoSubtitleSiteGeneric: "Other HTML5 video players",
      videoSubtitleSiteTypeVideo: "Video",
      videoSubtitleSiteTypeMeeting: "Meeting",
      videoSubtitleRegionGlobal: "Global",
      videoSubtitleRegionUs: "United States",
      videoSubtitleRegionCn: "Mainland China",
      videoSubtitleSiteDescYouTube: "YouTube timedtext captions (manual, auto-generated and translated tracks).",
      videoSubtitleSiteDescNetflix: "Netflix TTML/DFXP subtitle responses.",
      videoSubtitleSiteDescDisneyPlus: "Disney+ JSON subtitle responses.",
      videoSubtitleSiteDescUdemy: "Udemy course caption JSON responses.",
      videoSubtitleSiteDescCoursera: "Coursera WebVTT subtitle responses.",
      videoSubtitleSiteDescBilibili: "Bilibili subtitle JSON (manual and AI captions).",
      videoSubtitleSiteDescHulu: "Hulu WebVTT subtitle responses.",
      videoSubtitleSiteDescTed: "TED HTML5 text tracks.",
      videoSubtitleSiteDescKhanAcademy: "Khan Academy HTML5 text tracks.",
      videoSubtitleSiteDescTeams: "Microsoft Teams web meeting captions (live captions panel).",
      videoSubtitleSiteDescZoom: "Zoom web meeting live transcription captions.",
      videoSubtitleSiteDescGoogleMeet: "Google Meet live captions.",
      videoSubtitleSiteDescGeneric: "Any other site with readable HTML5 <track> subtitles.",
    };
    function siteText(key) {
      return i18nOrDefault(key, SITE_TEXT_FALLBACKS[key] || key);
    }

    const supportedSitesBody = $("#videoSubtitleSupportedSitesBody");
    const siteOverridesList = $("#videoSubtitleSiteOverridesList");
    const siteOverrideSites = listSupportedSitesDetailed().filter(
      (site) => !site.generic && site.id !== "youtube" && site.strategy !== "meeting"
    );

    function renderSupportedSitesTable() {
      if (!supportedSitesBody) return;
      supportedSitesBody.textContent = "";
      for (const site of listSupportedSitesDetailed()) {
        const row = document.createElement("tr");
        row.setAttribute("data-site-id", site.id);
        const nameCell = document.createElement("td");
        nameCell.textContent = siteText(site.labelKey);
        const typeCell = document.createElement("td");
        typeCell.textContent = siteText(VIDEO_SUBTITLE_SITE_TYPE_KEYS[site.siteType] || "videoSubtitleSiteTypeVideo");
        const regionCell = document.createElement("td");
        regionCell.textContent = site.regions
          .map((region) => siteText(VIDEO_SUBTITLE_REGION_KEYS[region] || region))
          .join(", ");
        const notesCell = document.createElement("td");
        notesCell.textContent = siteText(site.descriptionKey);
        row.append(nameCell, typeCell, regionCell, notesCell);
        supportedSitesBody.appendChild(row);
      }
    }

    function readSiteOverrides() {
      const value = twpConfig.get("videoSubtitleSiteOverrides");
      return value && typeof value === "object" && !Array.isArray(value) ? { ...value } : {};
    }

    function syncSiteOverrideCheckboxes() {
      const overrides = readSiteOverrides();
      const globalAuto = twpConfig.get("videoSubtitleAutoEnable") !== false;
      for (const site of siteOverrideSites) {
        const host = site.hosts[0] || "";
        if (!host) continue;
        const checkbox = $(`#videoSubtitleSiteOverride-${site.id}`);
        const hasOverride =
          Object.prototype.hasOwnProperty.call(overrides, host) && typeof overrides[host] === "boolean";
        checkbox.checked = hasOverride ? overrides[host] : globalAuto;
        try {
          checkbox.indeterminate = !hasOverride;
        } catch (_) {
          /* ignore */
        }
      }
    }

    function renderSiteOverrides() {
      if (!siteOverridesList) return;
      siteOverridesList.textContent = "";
      for (const site of siteOverrideSites) {
        const host = site.hosts[0] || "";
        if (!host) continue;
        const row = document.createElement("label");
        row.className = "dt-sub-site-override-row";
        row.setAttribute("for", `videoSubtitleSiteOverride-${site.id}`);
        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.className = "check";
        checkbox.id = `videoSubtitleSiteOverride-${site.id}`;
        checkbox.setAttribute("data-hostname", host);
        checkbox.setAttribute("data-site-id", site.id);
        checkbox.addEventListener("change", () => {
          const next = readSiteOverrides();
          next[host] = checkbox.checked === true;
          twpConfig.set("videoSubtitleSiteOverrides", next);
          checkbox.indeterminate = false;
        });
        const label = document.createElement("span");
        label.textContent = siteText(site.labelKey);
        row.append(checkbox, label);
        siteOverridesList.appendChild(row);
      }
      syncSiteOverrideCheckboxes();
    }

    const btnResetSiteOverrides = $("#videoSubtitleResetSiteOverrides");
    btnResetSiteOverrides.onclick = () => {
      twpConfig.set("videoSubtitleSiteOverrides", {});
      syncSiteOverrideCheckboxes();
    };

    renderSupportedSitesTable();
    renderSiteOverrides();
  })();

  // ── Image / manga translation section (plan 152 P1) ──────────────────
  (function wireImageTranslationOptions() {
    const BOOL_KEYS = [
      "imageTranslationEnabled",
      "imageMangaEntry",
      "imageToolsEnabled",
      "imageHoverTranslate",
      "imageAutoAdapt",
      "imageTouchGesture",
      "imageInpaintEnabled",
    ];
    const permissionStatus = $("#imagePermissionStatus");
    const permissionGrantBtn = $("#imagePermissionGrant");

    function hasImageHostPermission() {
      return new Promise((resolve) => {
        try {
          chrome.permissions.contains(
            { origins: ["https://*/*", "http://*/*"] },
            (granted) => resolve(granted === true)
          );
        } catch (_) {
          resolve(false);
        }
      });
    }

    function updatePermissionStatus() {
      hasImageHostPermission().then((granted) => {
        if (granted) {
          permissionStatus.textContent = "";
          permissionStatus.style.display = "none";
          permissionGrantBtn.style.display = "none";
        } else {
          permissionStatus.textContent = i18nOrDefault(
            "imagePermissionMissing",
            "Image access permission is not granted yet. Cross-site images need it."
          );
          permissionStatus.style.display = "";
          permissionGrantBtn.style.display = "inline-block";
        }
      });
    }

    function requestImageHostPermission() {
      try {
        chrome.permissions.request(
          { origins: ["https://*/*", "http://*/*"] },
          () => updatePermissionStatus()
        );
      } catch (_) {
        updatePermissionStatus();
      }
    }

    permissionGrantBtn.onclick = () => requestImageHostPermission();

    for (const key of BOOL_KEYS) {
      const el = $(`#${key}`);
      el.checked = twpConfig.get(key) === true;
      el.onchange = (event) => {
        const next = event.target.checked === true;
        twpConfig.set(key, next);
        if (key === "imageTranslationEnabled" && next) {
          // Click gesture: request the optional host permission immediately.
          requestImageHostPermission();
        }
        if (key === "imageInpaintEnabled") updateInpaintStatus();
      };
    }
    updatePermissionStatus();

    // Touch gesture row is only meaningful on touch / mobile devices.
    const touchRow = $("#imageTouchGestureRow");
    if (touchRow) {
      const touchCapable = Boolean(
        (platformInfo.isMobile && platformInfo.isMobile.any) ||
          (typeof window.matchMedia === "function" &&
            window.matchMedia("(pointer: coarse)").matches)
      );
      touchRow.style.display = touchCapable ? "" : "none";
    }

    // ── blocked-sites list ────────────────────────────────────────────
    const blockedInput = $("#imageToolsBlockedSiteInput");
    const blockedList = $("#imageToolsBlockedSitesList");

    function renderBlockedSites() {
      blockedList.textContent = "";
      const sites = normalizeImageToolsBlockedSites(twpConfig.get("imageToolsBlockedSites"));
      for (const host of sites) {
        const li = document.createElement("li");
        li.className = "w3-display-container";
        const label = document.createElement("span");
        label.textContent = host;
        const removeBtn = document.createElement("span");
        removeBtn.setAttribute("class", "w3-button w3-transparent w3-display-right");
        removeBtn.setAttribute("data-hostname", host);
        removeBtn.textContent = "\u00d7";
        removeBtn.onclick = () => {
          twpConfig.set(
            "imageToolsBlockedSites",
            removeImageToolsBlockedSite(twpConfig.get("imageToolsBlockedSites"), host)
          );
          renderBlockedSites();
        };
        li.append(label, removeBtn);
        blockedList.appendChild(li);
      }
    }

    function addBlockedSiteFromInput() {
      const before = normalizeImageToolsBlockedSites(twpConfig.get("imageToolsBlockedSites"));
      const next = addImageToolsBlockedSite(before, blockedInput.value);
      if (next.length === before.length) return;
      twpConfig.set("imageToolsBlockedSites", next);
      blockedInput.value = "";
      renderBlockedSites();
    }

    $("#imageToolsBlockedSiteAdd").onclick = addBlockedSiteFromInput;
    blockedInput.onkeydown = (event) => {
      if (event && event.key === "Enter") addBlockedSiteFromInput();
    };
    renderBlockedSites();

    // ── provider + delay + AI status row ──────────────────────────────
    const providerSelect = $("#imageTranslationProvider");
    providerSelect.value = normalizeImageTranslationProvider(
      twpConfig.get("imageTranslationProvider")
    );
    providerSelect.onchange = (event) => {
      twpConfig.set(
        "imageTranslationProvider",
        normalizeImageTranslationProvider(event.target.value)
      );
      updateAiStatus();
    };

    const delayInput = $("#imageToolsDelayTime");
    delayInput.value = String(normalizeImageToolsDelayTime(twpConfig.get("imageToolsDelayTime")));
    delayInput.onchange = (event) => {
      const value = normalizeImageToolsDelayTime(event.target.value);
      event.target.value = String(value);
      twpConfig.set("imageToolsDelayTime", value);
    };

    const aiStatus = $("#imageTranslationAiStatus");

    function currentAiSelection() {
      const providerId = String(twpConfig.get("aiProvider") || "").trim();
      const providerConfigs = twpConfig.get("providerConfigs") || {};
      const providerConfig = (providerId && providerConfigs[providerId]) || {};
      const legacyKey = LEGACY_MODEL_KEYS[providerId];
      const legacyModel = legacyKey ? twpConfig.get(legacyKey) : "";
      return { providerId, model: String(providerConfig.model || legacyModel || "").trim() };
    }

    function renderAiStatus(providersData) {
      const { providerId, model } = currentAiSelection();
      if (!providerId) {
        aiStatus.textContent = i18nOrDefault(
          "imageTranslationAiNotConfigured",
          "No AI provider is configured. Open AI settings to configure one."
        );
        return;
      }
      const providerName = resolveProviderDisplayName(providerId);
      const base = i18nOrDefault(
        "imageTranslationAiCurrent",
        "Current AI: $PROVIDER_NAME$ / $MODEL_NAME$",
        [providerName, model || "-"]
      );
      const vision = checkVisionSupport({ providerId, model, providersData });
      let suffix;
      if (vision.known && vision.supported) {
        suffix = i18nOrDefault("imageTranslationAiVisionYes", "supports image input");
      } else if (vision.known && !vision.supported) {
        suffix = i18nOrDefault(
          "imageTranslationAiVisionNo",
          "does not support image input; choose a vision model or use local recognition"
        );
      } else {
        suffix = i18nOrDefault(
          "imageTranslationAiVisionUnknown",
          "image input support unknown for this model"
        );
      }
      aiStatus.textContent = `${base} (${suffix})`;
    }

    function updateAiStatus() {
      try {
        chrome.storage.local.get("modelsdev:providers", (cache) => {
          const entry = cache && cache["modelsdev:providers"];
          renderAiStatus((entry && entry.data) || null);
        });
      } catch (_) {
        renderAiStatus(null);
      }
    }

    updateAiStatus();
    try {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== "local" || !changes) return;
        if (
          changes["modelsdev:providers"] ||
          changes.aiProvider ||
          changes.providerConfigs
        ) {
          updateAiStatus();
          updateInpaintStatus();
        }
      });
    } catch (_) {
      /* ignore */
    }

    // ── P3: inpainting model + status row ─────────────────────────────
    const inpaintModelInput = $("#imageInpaintModel");
    const inpaintStatus = $("#imageInpaintStatus");
    inpaintModelInput.value = String(twpConfig.get("imageInpaintModel") || "");

    function renderInpaintStatus(providersData) {
      const { providerId, model: currentModel } = currentAiSelection();
      if (!providerId) {
        inpaintStatus.textContent = i18nOrDefault(
          "imageInpaintStatusNotConfigured",
          "No AI provider is configured for image output."
        );
        return;
      }
      const override = String(twpConfig.get("imageInpaintModel") || "").trim();
      const model = override || currentModel;
      const providerName = resolveProviderDisplayName(providerId);
      const base = i18nOrDefault(
        "imageInpaintStatusCurrent",
        "Image output model: $PROVIDER_NAME$ / $MODEL_NAME$",
        [providerName, model || "-"]
      );
      const support = checkImageOutputSupport({ providerId, model, providersData });
      let suffix;
      if (support.known && support.supported) {
        suffix = i18nOrDefault("imageInpaintStatusSupported", "supports image output");
      } else if (support.known && !support.supported) {
        suffix = i18nOrDefault(
          "imageInpaintStatusUnsupported",
          "does not support image output; select an image output model"
        );
      } else {
        suffix = i18nOrDefault(
          "imageInpaintStatusUnknown",
          "image output support unknown for this model"
        );
      }
      inpaintStatus.textContent = `${base} (${suffix})`;
    }

    function updateInpaintStatus() {
      try {
        chrome.storage.local.get("modelsdev:providers", (cache) => {
          const entry = cache && cache["modelsdev:providers"];
          renderInpaintStatus((entry && entry.data) || null);
        });
      } catch (_) {
        renderInpaintStatus(null);
      }
    }

    inpaintModelInput.onchange = (event) => {
      const value = String(event.target.value || "").trim();
      event.target.value = value;
      twpConfig.set("imageInpaintModel", value);
      updateInpaintStatus();
    };
    renderInpaintStatus(null);
    updateInpaintStatus();

    // ── P3: glossary + custom prompt ───────────────────────────────────
    const glossaryInput = $("#imageGlossary");
    const customPromptInput = $("#imageCustomPrompt");
    const promptStatus = $("#imagePromptStatus");
    glossaryInput.value = formatImageGlossaryText(twpConfig.get("imageGlossary"));
    customPromptInput.value = String(twpConfig.get("imageCustomPrompt") || "");
    $("#imagePromptSave").onclick = () => {
      const glossary = parseImageGlossaryText(glossaryInput.value);
      const customPrompt = normalizeImageCustomPrompt(customPromptInput.value);
      glossaryInput.value = formatImageGlossaryText(glossary);
      customPromptInput.value = customPrompt;
      twpConfig.set("imageGlossary", glossary);
      twpConfig.set("imageCustomPrompt", customPrompt);
      promptStatus.textContent = i18nOrDefault("imagePromptSaved", "Saved");
    };

    // ── supported sites table ─────────────────────────────────────────
    const supportedSitesBody = $("#imageSupportedSitesBody");
    const TYPE_FALLBACKS = { manga: "Manga", manhwa: "Manhwa", manhua: "Manhua", comic: "Comic", webtoon: "Webtoon" };
    const REGION_FALLBACKS = { jp: "Japan", kr: "Korea", cn: "China", en: "English", global: "Global" };

    function renderSupportedSites() {
      supportedSitesBody.textContent = "";
      for (const site of MANGA_SITES) {
        const row = document.createElement("tr");
        row.setAttribute("data-site-id", site.id);
        const nameCell = document.createElement("td");
        nameCell.textContent = site.name;
        const typeCell = document.createElement("td");
        typeCell.textContent = i18nOrDefault(
          MANGA_SITE_TYPE_KEYS[site.type] || site.type,
          TYPE_FALLBACKS[site.type] || site.type
        );
        const regionCell = document.createElement("td");
        regionCell.textContent = i18nOrDefault(
          MANGA_SITE_REGION_KEYS[site.region] || site.region,
          REGION_FALLBACKS[site.region] || site.region
        );
        row.append(nameCell, typeCell, regionCell);
        supportedSitesBody.appendChild(row);
      }
    }
    renderSupportedSites();

    const btnRequestSite = $("#imageRequestSite");
    btnRequestSite.onclick = () => {
      const title = encodeURIComponent(
        i18nOrDefault("imageRequestSite", "Request support for more sites")
      );
      const body = encodeURIComponent(
        i18nOrDefault(
          "imageRequestSiteBody",
          "I would like DualTran image translation to support this manga site: "
        )
      );
      chrome.tabs.create({
        url: `https://github.com/seigwen/DualTran-extension/issues/new?title=${title}&body=${body}`,
      });
    };

    // ── auto-adapted manga sites + persistent cache clear (P2) ─────────
    const autoAdaptedList = $("#imageAutoAdaptedSitesList");
    const autoAdaptedEmpty = $("#imageAutoAdaptedSitesEmpty");
    const AUTO_ADAPT_KIND_FALLBACKS = { manga: "Manga", webtoon: "Webtoon", reader: "Reader" };
    const AUTO_ADAPT_KIND_KEYS = {
      manga: "imageSiteTypeManga",
      webtoon: "imageSiteTypeWebtoon",
      reader: "imageAutoAdaptKindReader",
    };

    function formatRuleDate(timestamp) {
      try {
        return new Date(Number(timestamp)).toISOString().slice(0, 10);
      } catch (_) {
        return "";
      }
    }

    function renderAutoAdaptedSites() {
      if (!autoAdaptedList) return;
      autoAdaptedList.textContent = "";
      const rules = normalizeAutoAdaptRules(twpConfig.get("imageAutoAdaptRules"));
      if (autoAdaptedEmpty) autoAdaptedEmpty.style.display = rules.length === 0 ? "" : "none";
      if (autoAdaptedList.style) autoAdaptedList.style.display = rules.length === 0 ? "none" : "";
      for (const rule of rules) {
        const li = document.createElement("li");
        li.className = "w3-display-container w3-padding-small dt-auto-adapt-row";
        li.setAttribute("data-host", rule.host);
        const info = document.createElement("div");
        info.style.cssText =
          "display: flex; flex-wrap: wrap; gap: 6px; align-items: center;";
        const hostSpan = document.createElement("span");
        hostSpan.textContent = rule.host;
        hostSpan.style.fontWeight = "600";
        const kindSpan = document.createElement("span");
        kindSpan.className = "w3-small w3-text-grey";
        kindSpan.textContent = i18nOrDefault(
          AUTO_ADAPT_KIND_KEYS[rule.kind] || rule.kind,
          AUTO_ADAPT_KIND_FALLBACKS[rule.kind] || rule.kind
        );
        const expirySpan = document.createElement("span");
        expirySpan.className = "w3-small w3-text-grey";
        expirySpan.setAttribute("data-expires-at", String(rule.expiresAt));
        expirySpan.textContent = `${i18nOrDefault("imageAutoAdaptedSiteExpires", "Expires")}: ${formatRuleDate(
          rule.expiresAt
        )}`;
        const actions = document.createElement("span");
        actions.style.cssText = "display: inline-flex; gap: 6px; flex-wrap: wrap;";
        const readaptBtn = document.createElement("button");
        readaptBtn.type = "button";
        readaptBtn.className = "w3-button w3-round w3-light-grey w3-small";
        readaptBtn.setAttribute("data-action", "readapt");
        readaptBtn.setAttribute("data-host", rule.host);
        readaptBtn.textContent = i18nOrDefault("imageAutoAdaptReadapt", "Re-adapt");
        readaptBtn.onclick = () => {
          const retry = { host: rule.host, at: Date.now() };
          const openTarget = () => {
            try {
              chrome.tabs.create({ url: rule.reopenUrl || `https://${rule.host}/` });
            } catch (_) {
              /* ignore */
            }
          };
          try {
            chrome.storage.local.set({ imageAutoAdaptRetry: retry }, openTarget);
          } catch (_) {
            openTarget();
          }
        };
        const deleteBtn = document.createElement("button");
        deleteBtn.type = "button";
        deleteBtn.className = "w3-button w3-round w3-light-grey w3-small";
        deleteBtn.setAttribute("data-action", "delete");
        deleteBtn.setAttribute("data-host", rule.host);
        deleteBtn.textContent = i18nOrDefault("imageAutoAdaptDelete", "Delete");
        deleteBtn.onclick = () => {
          twpConfig.set(
            "imageAutoAdaptRules",
            removeAutoAdaptRule(twpConfig.get("imageAutoAdaptRules"), rule.host)
          );
          renderAutoAdaptedSites();
        };
        actions.append(readaptBtn, deleteBtn);
        info.append(hostSpan, kindSpan, expirySpan, actions);
        li.appendChild(info);
        autoAdaptedList.appendChild(li);
      }
    }
    renderAutoAdaptedSites();

    const cacheClearBtn = $("#imageCacheClear");
    const cacheClearStatus = $("#imageCacheClearStatus");
    const showCacheCleared = () => {
      if (cacheClearStatus) {
        cacheClearStatus.textContent = i18nOrDefault(
          "imageCacheCleared",
          "Image translation cache cleared"
        );
      }
    };
    if (cacheClearBtn) {
      cacheClearBtn.onclick = () => {
        if (cacheClearStatus) cacheClearStatus.textContent = "";
        try {
          chrome.runtime.sendMessage({ action: "imageCacheClear" }, showCacheCleared);
        } catch (_) {
          showCacheCleared();
        }
      };
    }
  })();

  // ── Document translation section (plan 180) ──────────────────────────
  (function wireDocumentTranslationSection() {
    const sectionRoot = document.getElementById("documentTranslation");
    if (!sectionRoot) return;
    const serviceSelect = $("#documentTranslationDefaultService");
    const displaySelect = $("#documentTranslationDefaultDisplay");
    const cacheToggle = $("#documentTranslationJobCache");
    const cacheClear = $("#documentJobCacheClear");
    const cacheStatus = $("#documentJobCacheStatus");
    const cacheStats = $("#documentJobCacheStats");
    const glossaryInput = $("#documentGlossary");
    const promptInput = $("#documentCustomPrompt");
    const contextToggle = $("#documentTranslationContext");
    const saveBtn = $("#documentGlossarySave");
    const saveStatus = $("#documentGlossarySaveStatus");
    const historyStats = $("#documentHistoryStats");
    const historyClear = $("#documentHistoryClear");
    const historyStatus = $("#documentHistoryClearStatus");
    const openBtn = $("#documentTranslationOpen");

    const refreshStats = async () => {
      try {
        const stats = await getCacheStats();
        if (cacheStats) {
          cacheStats.textContent = i18nOrDefault(
            "documentOptionsCacheStats",
            "{0} cached tasks ({1} KB)",
            [String(stats.count), String(Math.round(stats.bytes / 1024))]
          );
        }
      } catch (_) {
        // IndexedDB may be unavailable in tests / private contexts.
      }
      try {
        const history = await listHistory();
        if (historyStats) {
          historyStats.textContent = i18nOrDefault("documentOptionsHistoryStats", "{0} history entries", [String(history.length)]);
        }
      } catch (_) {
        // ignore
      }
    };

    if (serviceSelect) {
      serviceSelect.value = twpConfig.get("documentTranslationService") === "ai" ? "ai" : "google";
      serviceSelect.onchange = () => {
        twpConfig.set("documentTranslationService", serviceSelect.value === "ai" ? "ai" : "google");
      };
    }
    if (displaySelect) {
      displaySelect.value = twpConfig.get("documentTranslationDisplayMode") === "translation" ? "translation" : "bilingual";
      displaySelect.onchange = () => {
        twpConfig.set("documentTranslationDisplayMode", displaySelect.value === "translation" ? "translation" : "bilingual");
      };
    }
    if (cacheToggle) {
      cacheToggle.checked = twpConfig.get("documentTranslationJobCache") !== false;
      cacheToggle.onchange = () => {
        twpConfig.set("documentTranslationJobCache", Boolean(cacheToggle.checked));
      };
    }
    if (openBtn) {
      openBtn.onclick = () => {
        chrome.tabs.create({ url: chrome.runtime.getURL("document/document.html") });
      };
    }
    if (cacheClear) {
      cacheClear.onclick = async () => {
        try {
          await clearAllJobs();
          await pruneJobs();
          if (cacheStatus) cacheStatus.textContent = i18nOrDefault("documentOptionsCacheCleared", "Document cache cleared");
        } catch (_) {
          if (cacheStatus) cacheStatus.textContent = "";
        }
        await refreshStats();
      };
    }
    if (glossaryInput) {
      glossaryInput.value = formatDocumentGlossaryText(normalizeDocumentGlossary(twpConfig.get("documentGlossary")));
    }
    if (promptInput) {
      promptInput.value = normalizeDocumentCustomPrompt(twpConfig.get("documentCustomPrompt") || "");
    }
    if (contextToggle) {
      contextToggle.checked = twpConfig.get("documentTranslationContextEnabled") !== false;
      contextToggle.onchange = () => {
        twpConfig.set("documentTranslationContextEnabled", Boolean(contextToggle.checked));
      };
    }
    if (saveBtn) {
      saveBtn.onclick = () => {
        const entries = parseDocumentGlossaryText(glossaryInput ? glossaryInput.value : "");
        twpConfig.set("documentGlossary", entries);
        if (glossaryInput) glossaryInput.value = formatDocumentGlossaryText(entries);
        const prompt = normalizeDocumentCustomPrompt(promptInput ? promptInput.value : "");
        twpConfig.set("documentCustomPrompt", prompt);
        if (promptInput) promptInput.value = prompt;
        if (contextToggle) twpConfig.set("documentTranslationContextEnabled", Boolean(contextToggle.checked));
        if (saveStatus) {
          saveStatus.textContent = i18nOrDefault("documentPromptSaved", "Saved");
          setTimeout(() => {
            if (saveStatus) saveStatus.textContent = "";
          }, 1500);
        }
      };
    }
    if (historyClear) {
      historyClear.onclick = async () => {
        try {
          await clearHistory();
          if (historyStatus) historyStatus.textContent = i18nOrDefault("documentOptionsHistoryCleared", "Document history cleared");
        } catch (_) {
          if (historyStatus) historyStatus.textContent = "";
        }
        await refreshStats();
      };
    }
    refreshStats();
  })();

  // ── Feedback section (plan 35 — user feedback channel) ──────────────
  // Static entry: the options page cannot know the page a bug happened on,
  // so its diagnostics block carries only environment facts (version /
  // browser / OS / services / target language). Red line: never API keys,
  // never API base configs — see src/lib/feedbackLink.js.
  (function wireFeedbackSection() {
    const feedbackVersion = chrome.runtime.getManifest().version;

    function buildLocalDiagnostics() {
      return formatDiagnosticsBlock({
        version: feedbackVersion,
        userAgent: navigator.userAgent,
        pageService: twpConfig.get("pageTranslatorService"),
        providerName: resolveProviderDisplayName(twpConfig.get("aiProvider")),
        targetLang: twpConfig.get("targetLanguage"),
      });
    }

    const btnOpenIssueForm = $("#btnOpenIssueForm");
    btnOpenIssueForm.onclick = () => {
      // Static path pre-fills version / browser / OS only — no service claim.
      chrome.tabs.create({
        url: buildIssueUrl({ version: feedbackVersion, userAgent: navigator.userAgent }),
      });
    };

    const btnCopyDiagnostics = $("#btnCopyDiagnostics");
    btnCopyDiagnostics.onclick = () => {
      const showCopied = () => {
        const originalLabel = btnCopyDiagnostics.textContent;
        btnCopyDiagnostics.textContent = chrome.i18n.getMessage("msgFeedbackCopied") || originalLabel;
        setTimeout(() => {
          btnCopyDiagnostics.textContent = originalLabel;
        }, 1500);
      };
      try {
        // writeText failure (permissions / insecure context) restores silently —
        // the page style has no toast, and a failed copy is visible enough.
        Promise.resolve(navigator.clipboard.writeText(buildLocalDiagnostics()))
          .then(showCopied)
          .catch(() => {});
      } catch (err) {
        // Clipboard API entirely unavailable — no-op.
      }
    };

    // Prefill the mailto fallback: versioned subject + diagnostics body.
    // The user can delete the body in their mail client before sending —
    // a visible draft, never a silent send.
    try {
      $("#feedbackEmailLink").setAttribute(
        "href",
        buildMailtoUrl({ version: feedbackVersion, body: buildLocalDiagnostics() })
      );
    } catch (err) {
      // Link element missing — the static href (plain mailto) still works.
    }
  })();
});

window.scrollTo({ // Ensure page scrolls to top after loading
  top: 0,
});
