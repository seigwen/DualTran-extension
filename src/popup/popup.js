"use strict";

import twpLang from "../lib/languages.js"
import twpConfig from "../lib/config.js"
import "../lib/i18n.js"
import { enhanceSelectsToRadio } from "../lib/radioGroup.js";
import "toolcool-color-picker";

var $ = document.querySelector.bind(document);

let hostname
let tabId

twpConfig.onReady(function () {
  // Avoid outputting the error message "Receiving end does not exist" in the Console.
  function checkedLastError() {
    chrome.runtime.lastError;
  }

  let originalTabLanguage = "und";
  let currentPageLanguage = "und";
  let currentPageLanguageState = "original";
  // Last color value applied to each translation color picker (see
  // syncTranslatedColorPickers).
  let lastTranslatedColor;
  let lastAiTranslatedColor;

  // Target language dropdown
  const selectTargetLanguage = /** @type {HTMLSelectElement} */ (document.getElementById("selectTargetLanguage"));

  /**
   * Populate target language dropdown
   * First item is "Original", favorite languages at top, rest sorted by name
   */
  function populateTargetLanguageSelect() {
    selectTargetLanguage.innerHTML = "";

    // First item: Original (show original text)
    const originalOption = document.createElement("option");
    originalOption.value = "original";
    originalOption.textContent = chrome.i18n.getMessage("btnMobileOriginal") || "Original";
    selectTargetLanguage.appendChild(originalOption);

    // Separator
    const sep1 = document.createElement("option");
    sep1.disabled = true;
    sep1.textContent = "──────────";
    selectTargetLanguage.appendChild(sep1);

    // Favorite languages at top
    const targetLanguages = twpConfig.get("targetLanguages") || [];
    const insertedCodes = new Set();
    for (const code of targetLanguages) {
      if (!code) continue;
      insertedCodes.add(code);
      const option = document.createElement("option");
      option.value = code;
      option.textContent = twpLang.codeToLanguage(code);
      selectTargetLanguage.appendChild(option);
    }

    // Separator
    const sep2 = document.createElement("option");
    sep2.disabled = true;
    sep2.textContent = "──────────";
    selectTargetLanguage.appendChild(sep2);

    // All remaining languages sorted by name
    const allLangs = twpLang.getLanguageList();
    const sorted = Object.entries(allLangs)
      .filter(([code]) => !insertedCodes.has(code))
      .sort((a, b) => (a[1] || "").localeCompare(b[1] || ""));
    for (const [code, name] of sorted) {
      const option = document.createElement("option");
      option.value = code;
      option.textContent = name;
      selectTargetLanguage.appendChild(option);
    }
  }
  populateTargetLanguageSelect();
  // Static 2–3 option selects become radio groups (DUAA-52); the original
  // selects stay hidden so select.value / change listeners keep working.
  enhanceSelectsToRadio(document);

  // Dropdown selection change event
  selectTargetLanguage.addEventListener("change", () => {
    const value = selectTargetLanguage.value;
    currentPageLanguage = value;
    if (value === "original") {
      currentPageLanguageState = "original";
    } else {
      currentPageLanguageState = "translated";
      twpConfig.setTargetLanguage(value);
    }

    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      chrome.tabs.sendMessage(
        tabs[0].id,
        { action: "translatePage", targetLanguage: value || "original" },
        checkedLastError
      );
    });
  });

  // Get active tab, update language-related settings styles
  chrome.tabs.query(
    {
      active: true,
      currentWindow: true,
    },
    /**
     * Update language-related settings styles
     * @param {*} tabs 
     */
    (tabs) => {
      try {
        hostname = new URL(tabs[0].url).hostname
      } catch (_e) {
        hostname = ""
      }
      tabId = tabs[0].id
      updateInterface()

      // Get active tab's originalTabLanguage and display it on the first radio label
      chrome.tabs.sendMessage(
        tabs[0].id,
        {
          action: "getOriginalTabLanguage",
        },
        {
          frameId: 0,
        },
        (tabLanguage) => {
          checkedLastError();
          const normalizedLanguage = normalizeOriginalTabLanguage(tabLanguage);
          if (normalizedLanguage) {
            originalTabLanguage = normalizedLanguage;
            const lbl = document.getElementById("lblOriginalLanguage");
            if (lbl) lbl.textContent = twpLang.codeToLanguage(originalTabLanguage);
            // Update the language-dependent rows (always-translate rows and
            // the hover row) with the detected language name, or the
            // friendly "not detected" copy when the page language is unknown.
            // The i18n templates use a $LANGUAGE_NAME$ placeholder ($1), but
            // data-i18n processing doesn't pass substitution args, so the
            // textContent is set explicitly here after detection.
            updateLanguageRowLabels(originalTabLanguage);
            updateInterface()
            // Locale-independent readiness signal for the E2E harness. The label text cannot be
            // used: the UI ships 38 locales, so a test that greps for an English word passes on
            // an en-US runner and times out on a zh-CN one.
            document.documentElement.dataset.dualtranPopupReady = "1";
          }
        }
      );

      // Get active tab's currentPageLanguage and update UI
      chrome.tabs.sendMessage(
        tabs[0].id,
        {
          action: "getCurrentPageLanguage",
        },
        {
          frameId: 0,
        },
        (pageLanguage) => {
          checkedLastError();
          if (pageLanguage) {
            currentPageLanguage = pageLanguage;
            updateInterface();
          }
        }
      );

      // Get active tab's currentPageLanguageState (original/translated) and update UI
      chrome.tabs.sendMessage(
        tabs[0].id,
        {
          action: "getCurrentPageLanguageState",
        },
        {
          frameId: 0,
        },
        (pageLanguageState) => {
          checkedLastError();
          if (pageLanguageState) {
            currentPageLanguageState = pageLanguageState;
            updateInterface();
          }
        }
      );

      // Set "Always translate this language" checkbox click handler
      $("#cbAlwaysTranslateThisLanguage").addEventListener("change", (e) => {
        if([undefined, null, "", "und"].includes(originalTabLanguage)){
          return
        }
        if (e.target.checked) {
          twpConfig.addLangToAlwaysTranslate(originalTabLanguage, hostname);
          twpConfig.removeLangFromNeverTranslate(originalTabLanguage);
        } else {
          twpConfig.removeLangFromAlwaysTranslate(originalTabLanguage);
        }
        updateInterface();
      });
      // Set "Always translate this language with AI" checkbox click handler (issue #145)
      $("#cbAlwaysTranslateThisLanguageAI").addEventListener("change", (e) => {
        if([undefined, null, "", "und"].includes(originalTabLanguage)){
          return
        }
        if (e.target.checked) {
          twpConfig.addLangToAlwaysTranslateAI(originalTabLanguage, hostname);
        } else {
          twpConfig.removeLangFromAlwaysTranslateAI(originalTabLanguage);
        }
        updateInterface();
      });
      // Set "Never translate this language" checkbox click handler
      $("#cbNeverTranslateThisLanguage").addEventListener("change", (e) => {
        if([undefined, null, "", "und"].includes(originalTabLanguage)){
          return
        }
        if (e.target.checked) {
          console.log("originalTabLanguage to be added to never translate:", originalTabLanguage)
          twpConfig.addLangToNeverTranslate(originalTabLanguage, hostname);
          twpConfig.removeLangFromAlwaysTranslate(originalTabLanguage);
        } else {
          twpConfig.removeLangFromNeverTranslate(originalTabLanguage);
        }
        updateInterface();
      });


      // Set "Always translate this site" checkbox click handler
      $("#cbAlwaysTranslateThisSite").addEventListener("change", (e) => {
        if([undefined, null, "", "und"].includes(hostname)){
          return
        }
        if (e.target.checked) {
          twpConfig.addSiteToAlwaysTranslate(hostname);
          twpConfig.removeSiteFromNeverTranslate(hostname);
        } else {
          twpConfig.removeSiteFromAlwaysTranslate(hostname);
        }
        updateInterface();
      });
      // Set "Always translate this site with AI" checkbox click handler (issue #145)
      $("#cbAlwaysTranslateThisSiteAI").addEventListener("change", (e) => {
        if([undefined, null, "", "und"].includes(hostname)){
          return
        }
        if (e.target.checked) {
          twpConfig.addSiteToAlwaysTranslateAI(hostname);
        } else {
          twpConfig.removeSiteFromAlwaysTranslateAI(hostname);
        }
        updateInterface();
      });
      // Set "Never translate this site" checkbox click handler
      $("#cbNeverTranslateThisSite").addEventListener("change", (e) => {
        if([undefined, null, "", "und"].includes(hostname)){
          return
        }
        if (e.target.checked) {
          twpConfig.addSiteToNeverTranslate(hostname);
          twpConfig.removeSiteFromAlwaysTranslate(hostname);
        } else {
          twpConfig.removeSiteFromNeverTranslate(hostname);
        }
        updateInterface();
      });

      // Set "Show 'translate selected text' button" checkbox click handler
      $("#cbShowTranslateSelectedButton").addEventListener("change", (e) => {
        if (e.target.checked) {
          twpConfig.set("showTranslateSelectedButton", "yes");
        } else {
          twpConfig.set("showTranslateSelectedButton", "no");
        }
        updateInterface();
      });

      // Set "Where to display translated text" select change handler
      $("#whereToDisplayTranslatedText").addEventListener("change", (e) => {
        twpConfig.set("whereToDisplayTranslatedText", e.target.value);
        updateInterface();
      });

      // Set "Line break mode" select change handler
      $("#lineBreakMode").addEventListener("change", (e) => {
        twpConfig.set("lineBreakMode", e.target.value);
        updateInterface();
      });

      // Feature toggles (DUAA-52): enabling a feature stores the boolean and
      // opens the matching options section; disabling only stores the value.
      $("#cbVideoSubtitleEnabled").addEventListener("change", (e) => {
        const enabled = e.target.checked === true;
        twpConfig.set("videoSubtitleEnabled", enabled);
        if (enabled) {
          chrome.tabs.create({
            url: chrome.runtime.getURL("/options/options.html#videoSubtitles"),
          });
          window.close();
        }
        updateInterface();
      });
      $("#cbImageTranslationEnabled").addEventListener("change", (e) => {
        const enabled = e.target.checked === true;
        twpConfig.set("imageTranslationEnabled", enabled);
        if (enabled) {
          // User gesture: request the optional host permission synchronously,
          // matching the options page master switch.
          try {
            chrome.permissions.request(
              { origins: ["https://*/*", "http://*/*"] },
              () => {
                void chrome.runtime.lastError;
              }
            );
          } catch (_error) {}
          chrome.tabs.create({
            url: chrome.runtime.getURL("/options/options.html#mangaImage"),
          });
          window.close();
        }
        updateInterface();
      });

      // Translation color pickers (shared config keys with the options page)
      const googleTranslatedColorPicker = $("#translatedColorEyeDropper");
      const aiTranslatedColorPicker = $("#aiTranslatedColorEyeDropper");
      googleTranslatedColorPicker.addEventListener("change", (e) => {
        const value = e.detail?.rgba || (typeof e.target.color === "string" ? e.target.color : "");
        lastTranslatedColor = value;
        twpConfig.set("translatedColor", value);
      });
      aiTranslatedColorPicker.addEventListener("change", (e) => {
        const value = e.detail?.rgba || (typeof e.target.color === "string" ? e.target.color : "");
        lastAiTranslatedColor = value;
        twpConfig.set("aiTranslatedColor", value);
      });
      $("#resetTranslatedColor").addEventListener("click", () => {
        lastTranslatedColor = "";
        twpConfig.set("translatedColor", "");
        googleTranslatedColorPicker.color = "";
      });
      $("#resetAiTranslatedColor").addEventListener("click", () => {
        lastAiTranslatedColor = "";
        twpConfig.set("aiTranslatedColor", "");
        aiTranslatedColorPicker.color = "";
      });

      // Set "Show original text when hovering" checkbox click handler
      $("#cbShowOriginalWhenHovering").addEventListener("change", (e) => {
        if (e.target.checked) {
          twpConfig.set("showOriginalTextWhenHovering", "yes");
        } else {
          twpConfig.set("showOriginalTextWhenHovering", "no");
        }
        updateInterface();
      });
      // Set "Show translation when hovering over this site" checkbox click handler
      $("#cbShowTranslatedWhenHoveringThisSite").addEventListener(
        "change",
        (e) => {
          if([undefined, null, "", "und"].includes(hostname)){
            return
          }
          if (e.target.checked) {
            twpConfig.addSiteToTranslateWhenHovering(hostname);
          } else {
            twpConfig.removeSiteFromTranslateWhenHovering(hostname);
          }
          updateInterface();
        }
      );
      // Set "Show translation when hovering over this language" checkbox click handler
      $("#cbShowTranslatedWhenHoveringThisLang").addEventListener(
        "change",
        (e) => {
          if([undefined, null, "", "und"].includes(originalTabLanguage)){
            return
          }
          if (e.target.checked) {
            twpConfig.addLangToTranslateWhenHovering(originalTabLanguage);
          } else {
            twpConfig.removeLangFromTranslateWhenHovering(originalTabLanguage);
          }
          updateInterface();
        }
      );

      // Set "Show translation when hovering over this language" checkbox click handler
      $("#cbMoreOptions").addEventListener(
        "click",
        (e) => {
          chrome.tabs.create({
            url: chrome.runtime.getURL("/options/options.html"),
          });
          window.close
        }
      );

      // Feedback entry (plan 35): open the options feedback section.
      $("#cbReportProblem").addEventListener(
        "click",
        (e) => {
          chrome.tabs.create({
            url: chrome.runtime.getURL("/options/options.html#feedback"),
          });
          window.close
        }
      );
    }
  );

  /**
   * Normalize the language code reported by the content script.
   * A missing response (no content script on this page) and an explicit
   * "und" code both mean the page language could not be detected; the
   * latter was previously dropped by fixTLanguageCode, which left the
   * language rows stale. Unsupported codes keep the previous behavior
   * (ignored so the last known language stays on screen).
   *
   * @param {string|undefined} tabLanguage - raw language code from the tab
   * @returns {string|undefined} normalized language code, or undefined to skip
   */
  function normalizeOriginalTabLanguage(tabLanguage) {
    if (!tabLanguage || tabLanguage === "und") return "und";
    return twpLang.fixTLanguageCode(tabLanguage);
  }

  /**
   * Resolve the suffix shown after the dash in the language-dependent rows.
   * When the page language could not be detected ("und") or the code has no
   * language name, use the friendly localized status sentence instead of
   * the technical "Unknown" label (DUAA-76).
   *
   * @param {string} langCode - detected page language code (e.g. "en", "und")
   * @returns {string} language name or the localized not-detected sentence
   */
  function getLanguageRowSuffix(langCode) {
    if (!langCode || langCode === "und") {
      return chrome.i18n.getMessage("msgLanguageNotDetected");
    }
    return twpLang.codeToLanguage(langCode) || chrome.i18n.getMessage("msgLanguageNotDetected");
  }

  /**
   * Update the language-dependent row labels (the two always-translate rows
   * and the hover row) with the detected language name (issue #149) or the
   * friendly not-detected copy (DUAA-76). All three rows reach the suffix
   * through the $LANGUAGE_NAME$ placeholder ($1); data-i18n processing
   * cannot pass substitution args, so the textContent is written explicitly
   * here — the same pattern for all three rows.
   *
   * Called on initial language detection AND on every 1500ms polling refresh
   * so an SPA that swaps the page language inside the same tab keeps these
   * rows truthful (including the hover row).
   *
   * @param {string} langCode - detected page language code (e.g. "en", "und")
   */
  function updateLanguageRowLabels(langCode) {
    const suffix = getLanguageRowSuffix(langCode);
    // An empty string means the i18n lookup failed — never blank the row.
    if (!suffix) return;
    const rows = [
      ["lblAlwaysTranslateThisLanguage", "btnAlwaysTranslateThisLanguage"],
      ["lblAlwaysTranslateThisLanguageWithAi", "btnAlwaysTranslateThisLanguageWithAi"],
      ["lblShowTranslatedWhenHoveringThisLang", "lblShowTranslatedWhenHoveringThisLang"],
    ];
    for (const [labelId, key] of rows) {
      const el = document.getElementById(labelId);
      if (!el) continue;
      const msg = chrome.i18n.getMessage(key, [suffix]);
      if (msg) el.textContent = msg;
    }
  }

  /**
   * Sync the Google / AI translation color pickers with twpConfig.
   * The toolcool-color-picker `color` setter dispatches a `change` event, and
   * updateInterface() runs on every 1.5s tab-language poll — assigning an
   * unchanged color would rewrite storage on every poll. Only assign when the
   * stored value actually changed.
   */
  function syncTranslatedColorPickers() {
    const googleColor = twpConfig.get("translatedColor") || "";
    if (googleColor !== lastTranslatedColor) {
      lastTranslatedColor = googleColor;
      $("#translatedColorEyeDropper").color = googleColor;
    }
    const aiColor = twpConfig.get("aiTranslatedColor") || "";
    if (aiColor !== lastAiTranslatedColor) {
      lastAiTranslatedColor = aiColor;
      $("#aiTranslatedColorEyeDropper").color = aiColor;
    }
  }

  /**
   * toolcool-color-picker's inner button is a fixed 3rem x 1.5rem. Stretch it
   * to fill each color column (same shadow-style technique as options.js).
   */
  function syncPopupColorPickerSizes() {
    for (const picker of document.querySelectorAll("#translationColorSettings toolcool-color-picker")) {
      if (!picker.shadowRoot || picker.shadowRoot.querySelector("style[data-dt-popup]")) continue;
      const style = document.createElement("style");
      style.setAttribute("data-dt-popup", "1");
      style.textContent = ".button{width:100%;height:28px;padding:2px;box-sizing:border-box}";
      picker.shadowRoot.appendChild(style);
    }
  }
  syncPopupColorPickerSizes();
  if (window.customElements && window.customElements.whenDefined) {
    window.customElements.whenDefined("toolcool-color-picker")
      .then(syncPopupColorPickerSizes)
      .catch(() => {});
  }

  /**
   * Update interface styles
   */
  function updateInterface() {
    console.log("hostname:", hostname)
    console.log("originalTabLanguage:", originalTabLanguage)
    // Update target language dropdown selected value
    if (currentPageLanguageState === "translated") {
      selectTargetLanguage.value = currentPageLanguage;
    } else {
      // Smart default: saved > browser language > OS language > Original
      const saved = twpConfig.get("targetLanguage");
      if (saved) {
        selectTargetLanguage.value = saved;
      } else {
        const browserLang = twpLang.fixTLanguageCode(chrome.i18n.getUILanguage());
        const osLang = twpLang.fixTLanguageCode(navigator.language);
        selectTargetLanguage.value = browserLang || osLang || "original";
      }
    }

    $("#cbAlwaysTranslateThisLanguage").checked = twpConfig.get("alwaysTranslateLangs").indexOf(originalTabLanguage) !== -1;
    $("#cbAlwaysTranslateThisLanguageAI").checked = (twpConfig.get("alwaysTranslateLangsAI") || []).indexOf(originalTabLanguage) !== -1;
    $("#cbNeverTranslateThisLanguage").checked = twpConfig.get("neverTranslateLangs").indexOf(originalTabLanguage) !== -1;

    $("#cbAlwaysTranslateThisSite").checked = twpConfig.get("alwaysTranslateSites").indexOf(hostname) !== -1;
    $("#cbAlwaysTranslateThisSiteAI").checked = (twpConfig.get("alwaysTranslateSitesAI") || []).indexOf(hostname) !== -1;
    $("#cbNeverTranslateThisSite").checked = twpConfig.get("neverTranslateSites").indexOf(hostname) !== -1;

    // Set "Show translate selected text button" checkbox style
    $("#cbShowTranslateSelectedButton").checked = twpConfig.get("showTranslateSelectedButton") == "yes" ? true : false;

    // Set "Where to display translated text" select value
    $("#whereToDisplayTranslatedText").value = twpConfig.get("whereToDisplayTranslatedText") || "newLine";

    // Set "Line break mode" select value
    $("#lineBreakMode").value = twpConfig.get("lineBreakMode") || "smart";

    // Feature toggles (booleans, same keys as the options page)
    $("#cbVideoSubtitleEnabled").checked = twpConfig.get("videoSubtitleEnabled") === true;
    $("#cbImageTranslationEnabled").checked = twpConfig.get("imageTranslationEnabled") === true;

    // Set translation color picker values
    syncTranslatedColorPickers();

    // Set "Show original when hovering" checkbox style
    $("#cbShowOriginalWhenHovering").checked = twpConfig.get("showOriginalTextWhenHovering") == "yes" ? true : false;

    $("#cbShowTranslatedWhenHoveringThisLang").checked = twpConfig.get("langsToTranslateWhenHovering").indexOf(originalTabLanguage) !== -1;

    $("#cbShowTranslatedWhenHoveringThisSite").checked = twpConfig.get("sitesToTranslateWhenHovering").indexOf(hostname) !== -1;


    if (![undefined, "und"].includes(originalTabLanguage)) {
      // Set "Always translate this language" checkbox style
      $("#cbAlwaysTranslateThisLanguage").disabled = false
      // Set "Always translate this language with AI" checkbox style
      $("#cbAlwaysTranslateThisLanguageAI").disabled = false
      // Set "Always translate this language" checkbox style
      $("#cbNeverTranslateThisLanguage").disabled = false
      // Set "Show translated when hovering this language" checkbox style
      $("#cbShowTranslatedWhenHoveringThisLang").disabled = false
    } else {
      $("#cbAlwaysTranslateThisLanguage").disabled = true
      $("#cbAlwaysTranslateThisLanguageAI").disabled = true
      $("#cbNeverTranslateThisLanguage").disabled = true
      $("#cbShowTranslatedWhenHoveringThisLang").disabled = true
    }

    if (hostname) {
      // Set "Always translate this site" checkbox style
      $("#cbAlwaysTranslateThisSite").disabled = false
      // Set "Always translate this site with AI" checkbox style
      $("#cbAlwaysTranslateThisSiteAI").disabled = false
      // Set "Never translate this site" checkbox style
      $("#cbNeverTranslateThisSite").disabled = false
      // Set "Show translated when hovering this site" checkbox style
      $("#cbShowTranslatedWhenHoveringThisSite").disabled = false
    } else {
      $("#cbAlwaysTranslateThisSite").disabled = true
      $("#cbAlwaysTranslateThisSiteAI").disabled = true
      $("#cbNeverTranslateThisSite").disabled = true
      $("#cbShowTranslatedWhenHoveringThisSite").disabled = true
    }

    if (twpConfig.get("whereToDisplayTranslatedText") == "newLine") {
      $("#containerShowOriginalWhenHovering").style.display = "none"
      $("#containerShowTranslatedWhenHoveringThisSite").style.display = "none"
      $("#containerShowTranslatedWhenHoveringThisLang").style.display = "none"
      $("#hrOfLastItem").style.display = "none"
      $("#lineBreakModeContainer").style.display = "block"
    } else {
      $("#containerShowOriginalWhenHovering").style.display = "block"
      $("#containerShowTranslatedWhenHoveringThisSite").style.display = "block"
      $("#containerShowTranslatedWhenHoveringThisLang").style.display = "block"
      $("#hrOfLastItem").style.display = "block"
      $("#lineBreakModeContainer").style.display = "none"
    }
  }

  updateInterface();

  setInterval(() => {
    chrome.tabs.sendMessage(
      tabId,
      {
        action: "getOriginalTabLanguage",
      },
      {
        frameId: 0,
      },
      (tabLanguage) => {
        checkedLastError();
        const normalizedLanguage = normalizeOriginalTabLanguage(tabLanguage);
        if (normalizedLanguage) {
          console.log("tabLanguage:", tabLanguage)
          originalTabLanguage = normalizedLanguage;
          const lbl = document.getElementById("lblOriginalLanguage");
          if (lbl) lbl.textContent = twpLang.codeToLanguage(originalTabLanguage);
          // Issue #149 / DUAA-76: keep the language-dependent rows (including
          // the hover row) truthful when an SPA swaps the page language inside
          // the same tab.
          updateLanguageRowLabels(originalTabLanguage);
          updateInterface()
        }
      }
    );
  }, 1500)

  // Enable dark mode
  function enableDarkMode() {
    if (!$("#darkModeElement")) {
      const el = document.createElement("style");
      el.setAttribute("id", "darkModeElement");
      el.setAttribute("rel", "stylesheet");
      el.textContent = `
            html {
                color-scheme: dark;
            }

            body {
                color: rgb(231, 230, 228) !important;
                background-color: #181a1b !important;
            }

            /* Native checkboxes/radios must render their dark variants, not flat
               light-grey squares with no unchecked affordance. */
            input[type="checkbox"], input[type="radio"] {
                accent-color: #3b82f6;
            }

            /* W3.CSS leaves checkboxes to the browser; Chromium's dark variant is a
               flat light-grey tile here. Draw a real dark control instead. */
            input[type="checkbox"].w3-check {
                appearance: none;
                -webkit-appearance: none;
                background-color: #2b2b2b !important;
                border: 1px solid #6b6b6b !important;
                border-radius: 4px;
            }
            input[type="checkbox"].w3-check:checked {
                background-color: #3b82f6 !important;
                border-color: #3b82f6 !important;
                background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Cpath fill='white' d='M6.2 11.2 3 8l1.4-1.4 1.8 1.8 5.4-5.4L13 4.4z'/%3E%3C/svg%3E") !important;
                background-repeat: no-repeat !important;
                background-position: center !important;
                background-size: 16px 16px !important;
            }
            
            .mdiv, .md, {
                background-color: rgb(231, 230, 228);
            }

            .menuDot {
                background-image:
                    radial-gradient(rgb(231, 230, 228) 2px, transparent 2px),
                    radial-gradient(rgb(231, 230, 228) 2px, transparent 2px),
                    radial-gradient(rgb(231, 230, 228) 2px, transparent 2px);
            }

            #btnSwitchInterfaces:hover, #divMenu:hover {
                background-color: #454a4d !important;
                color: rgb(231, 230, 228) !important;
            }
            
            select {
                color: rgb(231, 230, 228) !important;
                background-color: #181a1b !important;
            }

            hr {
                border-color: #666;
            }

            .arrow {
                border-color: rgb(231, 230, 228);
            }

            .dt-color-row button {
                background-color: #2b2b2b !important;
                color: rgb(231, 230, 228) !important;
                border: 1px solid #6b6b6b !important;
            }

            #translationColorSettings toolcool-color-picker {
                --tool-cool-color-picker-btn-bg: #2b2b2b;
                --tool-cool-color-picker-btn-border-color: #6b6b6b;
                --tool-cool-color-picker-btn-border-color-inner: #8a8a8a;
            }

            /* DUAA-64: popup color cards in dark mode (border stays visible on its own) */
            #translationColorSettings .dt-color-setting {
                background-color: #202324 !important;
                border-color: #666666 !important;
            }

            input[type="radio"].dt-radio {
                background-color: #2b2b2b !important;
                border-color: #7a7a7a !important;
            }
            input[type="radio"].dt-radio:checked { border-color: #3b82f6 !important; }
            label.dt-radio-option:hover input[type="radio"].dt-radio:not(:disabled) {
                border-color: #3b82f6 !important;
            }
            `;
      document.head.appendChild(el);
    }
  }

  // Disable dark mode
  function disableDarkMode() {
    if ($("#darkModeElement")) {
      $("#darkModeElement").remove();
    }
  }

  // Enable/disable dark mode
  switch (twpConfig.get("darkMode")) {
    case "auto":
      if (matchMedia("(prefers-color-scheme: dark)").matches) {
        enableDarkMode();
      } else {
        disableDarkMode();
      }
      break;
    case "yes":
      enableDarkMode();
      break;
    case "no":
      disableDarkMode();
      break;
    default:
      break;
  }
});
