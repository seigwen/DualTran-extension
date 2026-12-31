"use strict";

console.log("config.js is running")

import twpLang from "../lib/languages.js"
import { GOOGLE_ENGINE_COLORS, AI_ENGINE_COLORS } from "../lib/engineColors.js"
import { DEFAULT_LINE_BREAK_MODE } from "./lineBreakLayout.js"
import { DEFAULT_VIDEO_SUBTITLE_STYLE } from "../core/videoSubtitle/style.js"
import { PDF_STYLE_DEFAULTS } from "../core/document/options.js"

const twpConfig = (function () {
  /**
   * twpConfig change listener queue
   *  @type {function[]} 
   **/
  const observers = [];
  const defaultTargetLanguages = ["en", "es", "de"];
  /**
   * all configName available
  * @typedef {"aiImproveForLongerThan" | "apiKeyOpenAI" | "openAiModel" | "apiKeyAnthropic" | "anthropicModel" | "apiKeyGoogleGemini" | "googleGeminiModel" | "apiKeyAzureOpenAI" | "azureOpenAIModel" | "azureOpenAIEndpoint" | "apiKeyDeepSeek" | "deepSeekModel" | "apiKeyGrok" | "grokModel" | "translatedColor" | "aiTranslatedColor" | "translateLongerThan" | "whereToDisplayTranslatedText" | "lineBreakMode" | "pageTranslatorService" | "textTranslatorService" | "ttsSpeed" | "enableDeepL" | "targetLanguage" | "targetLanguageTextTranslation" | "targetLanguages" | "alwaysTranslateSites" | "neverTranslateSites" | "sitesToTranslateWhenHovering" | "langsToTranslateWhenHovering" | "alwaysTranslateLangs" | "neverTranslateLangs" | "alwaysTranslateSitesAI" | "alwaysTranslateLangsAI" | "customDictionary" | "showTranslatePageContextMenu" | "showTranslateSelectedContextMenu" | "showButtonInTheAddressBar" | "blockBtnGroupDisplay" | "blockBtnGroupAlwaysStyle" | "blockBtnGroupShowOnHover" | "blockBtnGroupShowOnClick" | "showOriginalTextWhenHovering" | "showTranslateSelectedButton" | "showPopupMobile" | "showFloatingBtn" | "useOldPopup" | "darkMode" | "popupBlueWhenSiteIsTranslated" | "showReleaseNotes" | "dontShowIfPageLangIsTargetLang" | "dontShowIfPageLangIsUnknown" | "dontShowIfSelectedTextIsTargetLang" | "dontShowIfSelectedTextIsUnknown" | "hotkeys" | "expandPanelTranslateSelectedText" | "translateTag_pre" | "dontSortResults" | "translateDynamicallyCreatedContent" | "autoTranslateWhenClickingALink" | "translateSelectedWhenPressTwice" | "translateTextOverMouseWhenPressTwice" | "translateClickingOnce" | "aiProvider" | "apiKeyOpenRouter" | "openRouterModel" | "openRouterApiBase" | "openRouterReferer" | "openRouterTitle" | "floatingBtnPosition" | "floatingBtnWidth" | "googleTransport"} DefaultConfigNames
   */
  const defaultConfig = {
    openAiUserType: "paid",
    enableAiTranslationCache: "yes", // yes no
    aiImproveForLongerThan: 0,
    apiKeyOpenAI: "",
    openAiModel: "gpt-4o-mini",
    openAiApiBase: "",
    apiKeyAnthropic: "",
    anthropicModel: "claude-haiku-3-5-20241022",
    anthropicApiBase: "",
    apiKeyGoogleGemini: "",
    googleGeminiModel: "gemini-2.5-flash",
    googleGeminiApiBase: "",
    apiKeyAzureOpenAI: "",
    azureOpenAIModel: "gpt-4o-mini",
    azureOpenAIEndpoint: "",
    apiKeyDeepSeek: "",
    deepSeekApiBase: "",
    deepSeekModel: "deepseek-chat",
    apiKeyGrok: "",
    grokApiBase: "",
    grokModel: "grok-3-mini",
    // SPEC 2.1: a fresh install has NO AI provider — the settings picker shows a
    // disabled "Select a provider" placeholder until the user chooses one, and the
    // request path refuses instead of silently falling back to OpenAI.
    aiProvider: "",
    apiKeyOpenRouter: "",
    openRouterModel: "openai/gpt-4o-mini",
    openRouterApiBase: "",
    openRouterReferer: "",
    openRouterTitle: "",
    translatedColor: GOOGLE_ENGINE_COLORS.text, // Google-blue — same module as the floating button palette (BTN_COLORS/BUTTON_STYLES google)
    aiTranslatedColor: AI_ENGINE_COLORS.text, // AI-purple — same module as the floating button palette (BTN_COLORS/BUTTON_STYLES ai)
    translateLongerThan: 0,
    whereToDisplayTranslatedText: "newLine", // newLine replaceOriginal 
    lineBreakMode: DEFAULT_LINE_BREAK_MODE, // smart always — bilingual line-break strategy for newLine mode
    // Video subtitles (plan 148 P1). Disabled by default: no subtitle fetch,
    // translation or overlay until the user enables it in the "Video subtitles" page.
    videoSubtitleEnabled: false,
    videoSubtitleAutoEnable: true,
    videoSubtitleQuickButton: true,
    videoSubtitleYoutubeAutoEnable: true,
    videoSubtitleService: "google", // google ai
    videoSubtitleDisplayMode: "dual", // dual translation inherit
    videoSubtitleTranslationPosition: "bottom", // bottom = source above | top = translation above
    videoSubtitleLearningMode: false,
    videoSubtitleHumanPreferred: true,
    videoSubtitleFilterAmbient: true,
    videoSubtitleYoutubePreTranslate: true,
    videoSubtitleYoutubeMergeAsr: true,
    videoSubtitleStyle: { ...DEFAULT_VIDEO_SUBTITLE_STYLE },
    videoSubtitleSiteOverrides: {}, // P2: hostname -> boolean
    videoSubtitleAiSplitEnabled: false, // P3: BYOK AI sentence splitting for ASR cues
    videoSubtitleMeetingAutoEnable: true, // P3: auto-enable on Teams/Zoom/Google Meet
    videoSubtitleWindowPosition: null, // P3: { leftPct, bottomPct } | null
    videoSubtitleReadingSpeed: {}, // P3: { ja: 7 } extra display seconds per language
    // Image / manga translation (plan 152 P1). Disabled by default: no entry,
    // no image fetch and no request until the user enables it.
    imageTranslationEnabled: false,
    imageMangaEntry: true,
    imageToolsEnabled: false,
    imageToolsBlockedSites: [],
    imageHoverTranslate: true,
    imageToolsDelayTime: 200,
    imageTranslationProvider: "auto", // auto | ai | local
    // P2: auto-adapt detected manga readers + saved 90-day site rules,
    // touch long-press gesture toggle (shown on touch devices only).
    imageAutoAdapt: true,
    imageAutoAdaptRules: [],
    imageTouchGesture: true,
    // P3: opt-in BYOK image-output redraw (default off) + glossary/custom prompt.
    imageInpaintEnabled: false,
    imageInpaintModel: "",
    imageInpaintTimeoutMs: 120000,
    imageGlossary: [],
    imageCustomPrompt: "",
    // Document translation (plan 180 P1-P3). All work happens inside the
    // document translator tab; nothing here triggers background work.
    documentTranslationService: "google", // google ai
    documentTranslationDisplayMode: "bilingual", // bilingual translation
    documentTranslationTxtBlankLines: false,
    documentTranslationJsonScope: "value", // all key value
    documentTranslationSubtitleOrder: "original", // original translation
    documentTranslationSubtitleTrack: "single", // single dual
    documentTranslationSubtitleIncludeTimestamp: true,
    documentTranslationSubtitleAutoExport: false,
    documentTranslationPdfMode: "reflow", // reflow inplace
    documentTranslationPdfStyle: { ...PDF_STYLE_DEFAULTS },
    documentTranslationJobCache: true,
    documentGlossary: [],
    documentCustomPrompt: "",
    documentTranslationContextEnabled: true,
    pageTranslatorService: "google", // google yandex microsoft
    googleTransport: "batch", // batch | legacy — hidden rollback switch, no options UI
    textTranslatorService: "google", // google yandex bing deepl microsoft
    ttsSpeed: 1.0,
    enableDeepL: "yes",
    targetLanguage: null,
    targetLanguageTextTranslation: null,
    targetLanguages: [],
    alwaysTranslateSites: [],
    neverTranslateSites: [],
    sitesToTranslateWhenHovering: [],
    langsToTranslateWhenHovering: [],
    alwaysTranslateLangs: [],
    neverTranslateLangs: [],
    alwaysTranslateSitesAI: [],
    alwaysTranslateLangsAI: [],
    customDictionary: new Map(),
    showTranslatePageContextMenu: "yes",
    showTranslateSelectedContextMenu: "yes",
    showButtonInTheAddressBar: "yes",
    showOriginalTextWhenHovering: "no",
    blockBtnGroupDisplay: "triggered", // triggered always — "always": badge/buttons shown at the end of each block's text
    blockBtnGroupAlwaysStyle: "badge", // badge buttons — always-mode control style
    blockBtnGroupShowOnHover: "yes", // yes no — triggered mode: show group on hover
    blockBtnGroupShowOnClick: "no", // yes no — triggered mode: show group on tap/click; static default = desktop, mobile/tablet backfilled to "yes" at install/update
    showTranslateSelectedButton: "yes",
    showPopupMobile: "no", // yes no threeFingersOnTheScreen
    showFloatingBtn: "yes",
    useOldPopup: "no",
    darkMode: "auto", // auto yes no
    popupBlueWhenSiteIsTranslated: "no",
    showReleaseNotes: "no",
    dontShowIfPageLangIsTargetLang: "no",
    dontShowIfPageLangIsUnknown: "no",
    dontShowIfSelectedTextIsTargetLang: "no",
    dontShowIfSelectedTextIsUnknown: "no",
    hotkeys: {}, // Hotkeys are obtained from the manifest file
    expandPanelTranslateSelectedText: "yes",
    translateTag_pre: "no",
    dontSortResults: "yes",  // yes: display in translated node order (smoother). no: reorder to original HTML node order (may cause awkward phrasing)
    translateDynamicallyCreatedContent: "yes",
    autoTranslateWhenClickingALink: "no",
    translateSelectedWhenPressTwice: "no",
    translateTextOverMouseWhenPressTwice: "no",
    translateClickingOnce: "no",
    floatingBtnPosition: null, // { left: number, top: number }
    floatingBtnWidth: 92,
  };
  const config = structuredClone(defaultConfig);
  /**
   * twpConfig ready listener queue. Called when config is loaded from storage.local
   *  @type {function[]} 
   **/
  let onReadyObservers = [];
  // Called when config has finished loading from storage.local
  let configIsReady = false;
  let onReadyResolvePromise;
  const onReadyPromise = new Promise(
    (resolve) => (onReadyResolvePromise = resolve)
  );

  /**
   * Called when config has finished loading from storage.local
   */
  /**
   * Conformance builds carry a config overlay (`version_name === "conformance"`).
   *
   * Firefox temporary add-ons cannot have their storage written by a test process, so the
   * dual-engine matrix ships a throwaway build with this flag and a `conformance.json`
   * beside the manifest. Production builds never set `version_name` and never include the
   * file, so this is inert in the store.
   */
  function applyConformanceOverrides() {
    try {
      if (chrome.runtime.getManifest().version_name !== "conformance") return;
      fetch(chrome.runtime.getURL("conformance.json"))
        .then((response) => (response.ok ? response.json() : {}))
        .then((overrides) => {
          Object.assign(config, overrides);
          chrome.storage.local.set(overrides);
        })
        .catch(() => {});
    } catch (_) {
      /* getManifest is unavailable in some contexts; nothing to do */
    }
  }

  function readyConfig() {
    configIsReady = true;
    onReadyObservers.forEach((callback) => callback());
    onReadyObservers = [];
    onReadyResolvePromise();
  }

  const twpConfig = {};

  /**
   * create a listener to run when the settings are ready
   * @param {function} callback
   * @returns {Promise}
   */
  twpConfig.onReady = function (callback=undefined) {
    if (callback) {
      if (configIsReady) {
        callback();
      } else {
        onReadyObservers.push(callback);
      }
    }
    return onReadyPromise;
  };

  /**
   * get the value of a config
   * @example
   * twpConfig.get("targetLanguages")
   * // returns ["en", "es", "de"]
   * @param {DefaultConfigNames} name
   * @returns {*} value
   */
  twpConfig.get = function (name) {
    return config[name];
  };

  /**
   * set the value of a config, store it into storage.local, and run the callbacks in array 'observers' added by twpConfig.onChange()
   * @example
   * twpConfig.set("showReleaseNotes", "no")
   * @param {DefaultConfigNames} name
   * @param {*} value
   */
  twpConfig.set = function (name, value) {
    // @ts-ignore
    config[name] = value;
    const obj = {};
    obj[name] = toObjectOrArrayIfTypeIsMapOrSet(value);
    chrome.storage.local.set(obj);
    observers.forEach((callback) => callback(name, value));
  };

  /**
   * export config as JSON string
   * @returns {string} configJSON
   */
  twpConfig.export = function () {
    const r = {
      timeStamp: Date.now(),
      version: chrome.runtime.getManifest().version,
    };

    // Convert Maps to objects, Sets to arrays
    for (const key in defaultConfig) {
      //@ts-ignore
      r[key] = toObjectOrArrayIfTypeIsMapOrSet(twpConfig.get(key));
    }

    return JSON.stringify(r, null, 4);
  };

  /**
   * import config and reload the extension
   * @param {string} configJSON
   */
  twpConfig.import = function (configJSON) {
    const newconfig = JSON.parse(configJSON);

    for (const key in defaultConfig) {
      if (typeof newconfig[key] !== "undefined") {
        let value = newconfig[key];
        value = fixObjectType(key, value);
        //@ts-ignore
        twpConfig.set(key, value);
      }
    }

    // Push hotkeys to the browser-level API when that capability exists.
    // `browser` alone is not a sufficient signal: Chrome 148+ exposes the
    // `browser` namespace as an alias but has no commands.update (issue #85).
    if (
      typeof browser !== "undefined" &&
      typeof browser.commands?.update === "function"
    ) {
      for (const name in config.hotkeys) {
        browser.commands.update({
          name: name,
          shortcut: config.hotkeys[name],
        });
      }
    }

    // Reload the extension
    chrome.runtime.reload();
  };

  /**
   * restore the config to default and reaload the extension
   */
  twpConfig.restoreToDefault = function () {
    // try to reset the keyboard shortcuts (Firefox-only capability; see #85)
    if (
      typeof browser !== "undefined" &&
      typeof browser.commands?.update === "function"
    ) {
      for (const name of Object.keys(
        chrome.runtime.getManifest().commands || {}
      )) {
        const info = chrome.runtime.getManifest().commands[name];
        if (info.suggested_key && info.suggested_key.default) {
          browser.commands.update({
            name: name,
            shortcut: info.suggested_key.default,
          });
        } else {
          browser.commands.update({
            name: name,
            shortcut: "",
          });
        }
      }
    }

    twpConfig.import(JSON.stringify(defaultConfig));
  };

  /**
   * create a listener to run when a config changes in chrome.storage
   * @param {function} callback
   */
  twpConfig.onChanged = function (callback) {
    observers.push(callback);
  };

  // Listen for storage changes: when storage changes, update in-memory twpConfig values,
  // then fire all registered observers.
  // Since both background and content scripts run config.js, there are two twpConfig
  // instances in different threads. When one calls set(), only its memory and storage
  // are updated. This listener ensures both instances stay in sync and both fire callbacks.
  chrome.storage.onChanged.addListener((changes, areaName) => {
    twpConfig.onReady(function () {
      if (areaName === "local") {
        for (const name in changes) {
          const newValue = changes[name].newValue;
          if (config[name] !== newValue) {
            config[name] = fixObjectType(name, newValue);
            observers.forEach((callback) => callback(name, newValue));
          }
        }
      }
    });
  });

  // load config from storage.local
  chrome.i18n.getAcceptLanguages((acceptedLanguages) => {
    chrome.storage.local.get(null, (onGot) => {
      // load config; convert object/array to map/set if necessary
      for (const name in onGot) {
        config[name] = fixObjectType(name, onGot[name]);
      }

      // if there are any targetLanguage undefined, replace them
      if (config.targetLanguages.some((tl) => !tl)) {
        config.targetLanguages = [...defaultTargetLanguages];
        chrome.storage.local.set({
          targetLanguages: config.targetLanguages,
        });
      }

      // Probably at this point it doesn't have 3 target languages.

      // try to get the 3 target languages through the user defined languages in the browser configuration.
      for (let lang of acceptedLanguages) {
        if (config.targetLanguages.length >= 3) break;
        lang = twpLang.fixTLanguageCode(lang);
        if (lang && config.targetLanguages.indexOf(lang) === -1) {
          config.targetLanguages.push(lang);
        }
      }

      // then try to use de array defaultTargetLanguages ["en", "es", "de"]
      for (const lang in defaultTargetLanguages) {
        if (config.targetLanguages.length >= 3) break;
        if (
          config.targetLanguages.indexOf(defaultTargetLanguages[lang]) === -1
        ) {
          config.targetLanguages.push(defaultTargetLanguages[lang]);
        }
      }

      // if targetLanguages is bigger than 3 remove the surplus
      while (config.targetLanguages.length > 3) config.targetLanguages.pop();

      /*
      // remove the duplicates languages
      config.targetLanguages = [... new Set(config.targetLanguages)]
      //*
      // then try to use de array defaultTargetLanguages ["en", "es", "de"]
      for (const lang of defaultTargetLanguages) {
        if (config.targetLanguages.length >= 3) break;
        if (config.targetLanguages.indexOf(lang) === -1) {
          config.targetLanguages.push(lang);
        }
      }
      //*/

      // if targetLanguage does not exits in targetLanguages, then set it to targetLanguages[0]
      if (
        !config.targetLanguage ||
        config.targetLanguages.indexOf(config.targetLanguage) === -1
      ) {
        config.targetLanguage = config.targetLanguages[0];
      }

      // if targetLanguageTextTranslation does not exits in targetLanguages, then set it to targetLanguages[0]
      if (
        !config.targetLanguageTextTranslation ||
        config.targetLanguages.indexOf(config.targetLanguageTextTranslation) ===
          -1
      ) {
        config.targetLanguageTextTranslation = config.targetLanguages[0];
      }

      // fix targetLanguages
      config.targetLanguages = config.targetLanguages.map((lang) =>
        twpLang.fixTLanguageCode(lang)
      );
      // fix neverTranslateLangs
      config.neverTranslateLangs = config.neverTranslateLangs.map((lang) =>
        twpLang.fixTLanguageCode(lang)
      );
      // fix alwaysTranslateLangs
      config.alwaysTranslateLangs = config.alwaysTranslateLangs.map((lang) =>
        twpLang.fixTLanguageCode(lang)
      );
      // fix alwaysTranslateLangsAI (issue #145) — lang codes need the same
      // normalization as alwaysTranslateLangs; the sites list carries raw
      // hostnames like alwaysTranslateSites (no normalization).
      config.alwaysTranslateLangsAI = config.alwaysTranslateLangsAI.map((lang) =>
        twpLang.fixTLanguageCode(lang)
      );
      // fix targetLanguage
      config.targetLanguage = twpLang.fixTLanguageCode(config.targetLanguage);
      // fix targetLanguageTextTranslation
      config.targetLanguageTextTranslation = twpLang.fixTLanguageCode(
        config.targetLanguageTextTranslation
      );

      // if targetLanguage does not exits in targetLanguages, then set it to targetLanguages[0]
      if (config.targetLanguages.indexOf(config.targetLanguage) === -1) {
        config.targetLanguage = config.targetLanguages[0];
      }
      // if targetLanguageTextTranslation does not exits in targetLanguages, then set it to targetLanguages[0]
      if (
        config.targetLanguages.indexOf(config.targetLanguageTextTranslation) ===
        -1
      ) {
        config.targetLanguageTextTranslation = config.targetLanguages[0];
      }

      // try to save de keyboard shortcuts in the config
      applyConformanceOverrides();

      if (typeof chrome.commands !== "undefined") {
        chrome.commands.getAll((results) => {
          try {
            for (const result of results) {
              config.hotkeys[result.name] = result.shortcut;
            }
            twpConfig.set("hotkeys", config.hotkeys);
          } catch (e) {
            console.error(e);
          } finally {
            readyConfig();
          }
        });
      } else {
        readyConfig();
      }
    });
  });

  function addInArray(configName, value) {
    const array = twpConfig.get(configName);
    if (array.indexOf(value) === -1) {
      array.push(value);
      twpConfig.set(configName, array);
    }
  }

  function addInMap(configName, key, value) {
    let map = twpConfig.get(configName);
    if (typeof map.get(key) === "undefined") {
      map.set(key, value);
      twpConfig.set(configName, map);
    }
  }

  function removeFromArray(configName, value) {
    const array = twpConfig.get(configName);
    const index = array.indexOf(value);
    if (index > -1) {
      array.splice(index, 1);
      twpConfig.set(configName, array);
    }
  }

  function removeFromMap(configName, key) {
    const map = twpConfig.get(configName);
    if (typeof map.get(key) !== "undefined") {
      map.delete(key);
      twpConfig.set(configName, map);
    }
  }

  twpConfig.addSiteToTranslateWhenHovering = function (hostname) {
    addInArray("sitesToTranslateWhenHovering", hostname);
  };

  twpConfig.removeSiteFromTranslateWhenHovering = function (hostname) {
    removeFromArray("sitesToTranslateWhenHovering", hostname);
  };

  twpConfig.addLangToTranslateWhenHovering = function (lang) {
    addInArray("langsToTranslateWhenHovering", lang);
  };

  twpConfig.removeLangFromTranslateWhenHovering = function (lang) {
    removeFromArray("langsToTranslateWhenHovering", lang);
  };

  twpConfig.addSiteToAlwaysTranslate = function (hostname) {
    addInArray("alwaysTranslateSites", hostname);
    removeFromArray("neverTranslateSites", hostname);
    removeFromArray("alwaysTranslateSitesAI", hostname);
  };
  twpConfig.removeSiteFromAlwaysTranslate = function (hostname) {
    removeFromArray("alwaysTranslateSites", hostname);
  };
  twpConfig.addSiteToNeverTranslate = function (hostname) {
    addInArray("neverTranslateSites", hostname);
    removeFromArray("alwaysTranslateSites", hostname);
    removeFromArray("alwaysTranslateSitesAI", hostname);
    removeFromArray("sitesToTranslateWhenHovering", hostname);
  };

  // AI always-translate lists (issue #145). Three-way mutual exclusion:
  // a language/site can live in at most one of {Google always, AI always,
  // never} — every add path evicts the other two (mirrored on the Google /
  // never add paths above and below).
  twpConfig.addSiteToAlwaysTranslateAI = function (hostname) {
    addInArray("alwaysTranslateSitesAI", hostname);
    removeFromArray("alwaysTranslateSites", hostname);
    removeFromArray("neverTranslateSites", hostname);
  };
  twpConfig.removeSiteFromAlwaysTranslateAI = function (hostname) {
    removeFromArray("alwaysTranslateSitesAI", hostname);
  };
  twpConfig.addKeyWordTocustomDictionary = function (key, value) {
    addInMap("customDictionary", key, value);
  };
  twpConfig.removeSiteFromNeverTranslate = function (hostname) {
    removeFromArray("neverTranslateSites", hostname);
  };
  twpConfig.removeKeyWordFromcustomDictionary = function (keyWord) {
    removeFromMap("customDictionary", keyWord);
  };
  twpConfig.addLangToAlwaysTranslate = function (lang, hostname) {
    addInArray("alwaysTranslateLangs", lang);
    removeFromArray("neverTranslateLangs", lang);
    removeFromArray("alwaysTranslateLangsAI", lang);

    if (hostname) {
      removeFromArray("neverTranslateSites", hostname);
    }
  };
  twpConfig.removeLangFromAlwaysTranslate = function (lang) {
    removeFromArray("alwaysTranslateLangs", lang);
  };
  twpConfig.addLangToNeverTranslate = function (lang, hostname) {
    addInArray("neverTranslateLangs", lang);
    removeFromArray("alwaysTranslateLangs", lang);
    removeFromArray("alwaysTranslateLangsAI", lang);
    removeFromArray("langsToTranslateWhenHovering", lang);

    if (hostname) {
      removeFromArray("alwaysTranslateSites", hostname);
    }
  };
  twpConfig.removeLangFromNeverTranslate = function (lang) {
    removeFromArray("neverTranslateLangs", lang);
  };
  twpConfig.addLangToAlwaysTranslateAI = function (lang, hostname) {
    addInArray("alwaysTranslateLangsAI", lang);
    removeFromArray("alwaysTranslateLangs", lang);
    removeFromArray("neverTranslateLangs", lang);

    if (hostname) {
      removeFromArray("neverTranslateSites", hostname);
    }
  };
  twpConfig.removeLangFromAlwaysTranslateAI = function (lang) {
    removeFromArray("alwaysTranslateLangsAI", lang);
  };

  /**
   * Add a new lang to the targetLanguages and remove the last target language. If the language is already in the targetLanguages then move it to the first position
   * @example
   * addTargetLanguage("de")
   * @param {string} lang - langCode
   * @returns
   */
  function addTargetLanguage(lang) {
    const targetLanguages = twpConfig.get("targetLanguages");
    lang = twpLang.fixTLanguageCode(lang);
    if (!lang) return;

    const index = targetLanguages.indexOf(lang);
    if (index === -1) {
      targetLanguages.unshift(lang);
      targetLanguages.pop();
    } else {
      targetLanguages.splice(index, 1);
      targetLanguages.unshift(lang);
    }

    twpConfig.set("targetLanguages", targetLanguages);
  }

  /**
   * set lang as target language for page translation only (not text translation)
   *
   * if the lang in not in targetLanguages then call addTargetLanguage
   * @example
   * twpConfig.setTargetLanguage("de",  true)
   * @param {string} lang - langCode
   * @param {boolean} forTextToo - also call setTargetLanguageTextTranslation
   * @returns
   */
  twpConfig.setTargetLanguage = function (lang, forTextToo = false) {
    const targetLanguages = twpConfig.get("targetLanguages");
    lang = twpLang.fixTLanguageCode(lang);
    if (!lang) return;

    if (targetLanguages.indexOf(lang) === -1 || forTextToo) {
      addTargetLanguage(lang);
    }

    twpConfig.set("targetLanguage", lang);
    console.log("target language is change to:", twpConfig.get("targetLanguage"))

    if (forTextToo) {
      twpConfig.setTargetLanguageTextTranslation(lang);
    }
  };

  /**
   * set lang as target language for text translation only (not page translation)
   * @example
   * twpConfig.setTargetLanguage("de")
   * @param {string} lang - langCode
   * @returns
   */
  twpConfig.setTargetLanguageTextTranslation = function (lang) {
    lang = twpLang.fixTLanguageCode(lang);
    if (!lang) return;

    twpConfig.set("targetLanguageTextTranslation", lang);
  };

  /**
   * convert object to map or set if necessary, otherwise return the value itself
   * @example
   * fixObjectType("customDictionary", {})
   * // returns Map
   * fixObjectType("targetLanguages", ["en", "es", "de"])
   * // return ["en", "es", "de"] -- Array
   * @param {string} key
   * @param {*} value
   * @returns {Map | Set | *}
   */
  function fixObjectType(key, value) {
    if (defaultConfig[key] instanceof Map) {
      return new Map(Object.entries(value));
    } else if (defaultConfig[key] instanceof Set) {
      return new Set(value);
    } else {
      return value;
    }
  }

  /**
   * convert map and set to object and array respectively, otherwise return the value itself
   * @example
   * toObjectOrArrayIfTypeIsMapOrSet(new Map())
   * // returns {}
   * toObjectOrArrayIfTypeIsMapOrSet({})
   * // returns {}
   * @param {Map | Set | *} value
   * @returns {Object | Array | *}
   */
  function toObjectOrArrayIfTypeIsMapOrSet(value) {
    if (value instanceof Map) {
      return Object.fromEntries(value);
    } else if (value instanceof Set) {
      return Array.from(value);
    } else {
      return value;
    }
  }

  return twpConfig;
})();

export default twpConfig