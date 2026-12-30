/**
 * Page translation main script
 */

// DONE: When translated text color is not the original (default) color, still show translated text even if it is identical to the original
// DONE: In some cases, parent element height is insufficient. This is because height limits on some ancestor elements were not removed. Now all ancestor element height limits are removed
// DONE: When a text node's parent is a flex element, the translated element does not wrap. Optimized this
// DONE: When parent is inline-flex, child element's style.display becomes block but no new line is actually created. Special handling needed when determining isNewLine
// DONE: https://www.scmp.com/ scrolling issue
// DONE: After changing target language, clicking floatingBtn still used the old language (reason: currentTargetLanguage is a separate variable, not always the same as targetLanguage; fixed)
// DONE: Sometimes the translation result is not the target language but the original text (e.g., when translating a Twitter profile bio, example: https://twitter.com/therealbuni). Reason: text content violates content policies. Solution: have ChatGPT translate all text including policy-violating content.
// DONE: Set options page to large screen display
// DONE: Added OpenAI to full-page translation
// DONE: Added OpenAI to selected-text translation
// DONE: Facebook and ProductHunt re-translate some already-translated nodes. Likely caused by the page itself refreshing nodes. Solution: build a cache
// DONE: In singleTranslation mode, cannot translate "English(US)" text. Removed singleTranslation mode; now always use batchTranslation
// DONE: Selected-text translation popup sometimes fails to appear: the original code only showed the popup after receiving translation results; without VPN, results could never be obtained so the popup never appeared. Fixed.
// DONE: Added Firefox support (changed chrome. to browser.)
// DONE: When translateLongerThan is not 0, it should only apply to standalone elements, not elements embedded in long text. Temporary solution: set translateLongerThan default to 0. Final solution: this issue appears to be resolved

// TODO: In inline replacement translation, if dontSortResults is "no", links and translations may not align. Temporary solution: always set dontSortResults to "yes", disallow modification
// TODO: Custom video controls height set to unlimit causes overlay on video. Should be optimized. Temporary solution: do not set unlimit-height on pages with video elements
// TODO: In some cases, parent element height becomes excessively large. Main cause: when a block parent has multiple inline elements, if any inline element adds a block child (e.g., <translated>), it causes line breaks (example: https://developer.chrome.com/docs/extensions/mv3/getstarted/tut-reading-time/).

// TOOD: When translated text color is not the original (default), if translated color is too similar to the background color, change the translated text color. Reference: https://stackoverflow.com/questions/11867545/change-text-color-based-on-brightness-of-the-covered-background-area
// TODO: Add multi-language support for extension description
// TODO: PDF translation feature

"use strict";

console.log("pageTranslator.js is running")

import twpLang from "../lib/languages.js"
import twpConfig from "../lib/config.js"
import { getObserverRoot } from "../lib/dom.js"
import { isBlankTranslationFailure } from "../core/engines/translationErrors.js"
import { createProviderRegistry, BUILT_IN_PROVIDERS } from "../lib/ai/providerRegistry.js"
import platformInfo from "../lib/platformInfo.js"

const _providerRegistry = createProviderRegistry(BUILT_IN_PROVIDERS);
import showOriginal from "./showOriginal.js"
import { derivePageIntent } from "./intentDerivation.js"
import { translateWithAI } from "./fetchSSE.js"
import { markTextWrite, isExtensionWrittenText } from "./extensionTextWrites.js"
import { markAttributeWrite, isExtensionWrittenAttribute } from "./extensionAttributeWrites.js"
import {
  notifyAiStreamParseError,
  parseOpenAiStyleStreamMessage,
  parseTaggedPageTranslationProgress,
} from "./aiStreamMessage.js"
import {
  applyAiErrorState,
  applyAiSuccessState,
  applyAiSuccessWithModeCheck,
  applyAiTranslatingState,
  applyGoogleIdle,
  applyGoogleSuccess,
  applyGoogleErrorState,
  applyShowAiOnlyState,
  applyGoogleTranslating,
  applyShowGoogleOnlyState,
  ERROR_CROSS_COLOR,
  formatAiTranslationError,
  renderAiErrorIndicator,
  renderAiSuccessIndicator,
  resetBlockState,
} from "./aiUiState.js"
import {
  getFloatingButtonAiTooltipText,
  getFloatingButtonGoogleTooltipText,
  getMessageWithFallback,
} from "./i18n.js"
import { AI_ENGINE_LABEL } from "./engineLabels.js";
import { ENGINE_COLORS } from "../lib/engineColors.js";
import { showToast } from "./toast.js";
import { releaseAncestorHeightLimits } from "./heightLimit.js";
import { relocateTranslatedElementForLayout } from "./translationLayout.js";
import {
  isBlockBoundaryDisplay,
  isAtomicInlineDisplay,
  resolveLineBreakLayout,
  DEFAULT_LINE_BREAK_MODE,
} from "../lib/lineBreakLayout.js";
import { ensureReplaceModeAiSpan } from "./replaceOriginalSpan.js";
import {
  prepareTranslatedLayout,
  getOrCreateEngineSpans,
  showTranslatedElement,
  hideTranslatedElement,
  getTranslatedContainerForSpan,
  setEngineSpanVisible,
} from "./translatedLayout.js";
import { encode } from 'gpt-tokenizer'
import { wordsCount } from "../util/globalWordsCount.js"
import { registerBlock, createSingletonButtonGroup, destroySingletonButtonGroup, attachHoverDelegation, setCallbacks, getProxiesForTranslation, getAllProxies, getBlockState, updateSingletonUI, hideButtonGroup, setEntryPolicyProvider, syncBlockBadges, syncAllBlockBadgeActiveStates, clearAllBlockStates } from "./singletonBtnGroup.js";
import { resolveSingletonBtnClick } from "./singletonBtnClickResolver.js";
import { setBlockTranslationIndicator, injectBlockIndicatorStyles, clearLoadingBlockIndicators, clearAllBlockIndicators, getIndicatorAudit, enableIndicatorReaper } from "./blockTranslationIndicator.js";
import {
  GOOGLE_BATCH_MAX_CHARS,
  GOOGLE_BATCH_MAX_PIECES,
  GOOGLE_MAX_IN_FLIGHT_BATCHES,
  selectGoogleBatch,
} from "./googleDispatchPolicy.js";
import { installFeedbackReporter } from "./feedbackReporter.js";
import { getState as getUiStateStoreState, dumpLog as dumpUiStateLog } from "./uiStateStore.js";

/**
 * Convert the dontSortResults config value to a boolean (pure function, for unit testing).
 * @param {string} configValue — return value of twpConfig.get("dontSortResults") ("yes" | "no" | undefined)
 * @returns {boolean}
 */
export function resolveDontSortResults(configValue) {
  return configValue === "yes";
}

/**
 * Determine whether text should trigger AI improvement (pure function, for unit testing).
 * @param {number} wordCount — word count of the text
 * @param {number|string} threshold — aiImproveForLongerThan config value
 * @returns {boolean}
 */
export function shouldTriggerAiImprove(wordCount, threshold) {
  const t = parseInt(threshold);
  // threshold=0 means "always trigger" (consistent with addTranslatedContent behavior in newLine mode)
  if (isNaN(t) || t < 0) return false;
  if (t === 0) return wordCount > 0;
  return wordCount > t;
}

/**
 * Resolve which engine a page-load auto-translate trigger uses (pure function,
 * for unit testing — issue #145).
 *
 * Priority: AI lists (lang/site) > Google lists (lang/site); `never` lists are
 * handled by the caller and always win. When the AI candidate is selected but
 * no provider API key is configured, the AI candidate is UNAVAILABLE — fall
 * through to the Google lookup (a no-op in normal configs where the lists are
 * mutually exclusive) and stay silent: no prompt, no Google downgrade.
 *
 * @param {Object} options
 * @param {string|null} options.langCode — detected page language (already normalized)
 * @param {string|null} options.siteHost — current tab hostname
 * @param {string[]} options.aiLangs — alwaysTranslateLangsAI
 * @param {string[]} options.aiSites — alwaysTranslateSitesAI
 * @param {string[]} options.googleLangs — alwaysTranslateLangs
 * @param {string[]} options.googleSites — alwaysTranslateSites
 * @param {boolean} options.hasApiKey — whether the active provider has a key
 * @returns {"ai" | "google" | null} engine to use, or null to not translate
 */
export function resolveAutoTranslateEngine({
  langCode,
  siteHost,
  aiLangs = [],
  aiSites = [],
  googleLangs = [],
  googleSites = [],
  hasApiKey = false,
} = {}) {
  const hasLang = (list) => !!langCode && Array.isArray(list) && list.indexOf(langCode) !== -1;
  const hasSite = (list) => !!siteHost && Array.isArray(list) && list.indexOf(siteHost) !== -1;

  if (hasApiKey && (hasLang(aiLangs) || hasSite(aiSites))) return "ai";
  if (hasLang(googleLangs) || hasSite(googleSites)) return "google";
  return null;
}

/**
 * Resolve the next value of the AI render state (pure function, for unit testing).
 *
 * Called when the global AI button state needs to be determined based on currently registered blocks' AI states.
 * Special handling for bfcache restore scenarios — AI translations are not cached, so after bfcache restore, dynamic content
 * will be re-translated by Google cache but AI translations are missing. Need to correct stale "success"/"error"
 * states to "idle".
 *
 * @param {string} currentAiRenderState — current AI render state ("idle"|"loading"|"success"|"error")
 * @param {number} translatingCount — number of blocks currently being translated
 * @param {number} toBeTranslatedCount — number of blocks waiting to be translated
 * @param {number} totalBlockCount — total number of blocks
 * @returns {string|null} — new state, or null to keep current state unchanged
 */
export function resolveNextAiRenderState(currentAiRenderState, translatingCount, toBeTranslatedCount, totalBlockCount) {
  if (translatingCount > 0) {
    return "loading";
  }
  if (totalBlockCount > 0 && toBeTranslatedCount === 0) {
    return "success";
  }
  if (toBeTranslatedCount > 0 && translatingCount === 0) {
     // There are blocks waiting to be translated but none are currently being translated.
     // If current state is success/error, it indicates a stale state from bfcache restore or similar scenario
     // — AI translations are not cached, dynamic content added new <translated> nodes via Google cache translation,
     // but these nodes have not yet been AI-translated. Correct the state to idle.
    if (currentAiRenderState === "success" || currentAiRenderState === "error") {
      return "idle";
    }
  }
  return null;
}

function ensureSingletonInit() {
  if (window.self !== window.top) return;
  createSingletonButtonGroup();
  attachHoverDelegation();
  setCallbacks({
    onBtnClick: handleSingletonBtnClick,
  });
  setEntryPolicyProvider(blockBtnGroupEntryPolicy);
  ensureBlockBtnGroupSyncSubscription();
}

/**
 * Entry policy source (#57): the singleton reads it at every event; this
 * module owns config access. Fallbacks mirror the static defaults so a
 * missing key can never flip the pre-settings behavior.
 */
function blockBtnGroupEntryPolicy() {
  return {
    display: twpConfig.get("blockBtnGroupDisplay") || "triggered",
    alwaysStyle: twpConfig.get("blockBtnGroupAlwaysStyle") || "badge",
    showOnHover: twpConfig.get("blockBtnGroupShowOnHover") || "yes",
    showOnClick: twpConfig.get("blockBtnGroupShowOnClick") || "no",
  };
}

let _blockBtnGroupSyncSubscribed = false;

/**
 * Live settings changes (#57): display / style switches reconcile the
 * always-visible controls without a reload; every change also closes a
 * popover / hover group that no longer matches its mode.
 */
function ensureBlockBtnGroupSyncSubscription() {
  if (_blockBtnGroupSyncSubscribed) return;
  _blockBtnGroupSyncSubscribed = true;
  twpConfig.onChanged((name) => {
    if (typeof name !== "string" || !name.startsWith("blockBtnGroup")) return;
    try {
      syncBlockBadges();
    } catch (e) {
      console.warn("[DualTran] badge sync on settings change failed", e);
    }
    try {
      hideButtonGroup();
    } catch (e) {
      console.warn("[DualTran] hide on settings change failed", e);
    }
  });
}

let hasVideoInPage = false
const translationInterval = 600 // Under normal conditions, send a translation request every translationInterval ms
const aiTranslationInterval = 2500 // Under normal conditions, send an AI translation request every aiTranslationInterval ms
const openAiRateLimitWaitingTime = 10 * 1000 // When an AI translation API error occurs, wait openAiRateLimitWaitingTime ms before resuming AI translation requests.
export const abortControllers = []
export const aiCache = []

// ── Block-level indicator lifetime (RULE: block indicator lifetime rule) ─────
// A block's AI spinner must live exactly as long as the REQUEST. The settle
// callback in aiTranslateText fires it at each block's terminal state; this cap
// only covers the silent-death case (no callback ever fires: the service worker
// is killed mid-stream). The transport's own inactivity timeout (60s) covers
// stalled-but-alive streams, so the cap sits safely beyond it.
const AI_BLOCK_INDICATOR_GUARD_MS = 180_000

/**
 * Anchor the block-level AI spinner inline at the end of the text the user is
 * currently reading (parity with the Google spinner, which lands at the end of
 * the source text):
 *   - newLine mode: proxy._el IS the <translated> container → "before" puts the
 *     spinner right after the source text node it belongs to.
 *   - replaceOriginal mode: proxy._el is the block itself → "append" trails the
 *     translated text inside the block.
 * @param {Element} el
 * @returns {"before"|"append"}
 */
function aiBlockIndicatorPosition(el) {
  return el?.nodeName?.toLowerCase() === "translated" ? "before" : "append";
}

// ── Shared page-side block indicators (plan 30 / PR-A, fixes D3) ─────────────
// ONE mechanism for both the page-level flow (aiTranslateDynamically batch) and
// the block-level direct-click flow (the #65 hover buttons): a spinner at the
// block's reading position, cleaned up on ARRIVAL (promise settle /
// `onBlockSettled`), never at dispatch (RULE: block indicator lifetime rule,
// #90 — single implementation), plus a per-element silent-death guard for a
// request that never settles (the service worker was killed mid-stream).
// The page-level batch adapter (`settleBlockIndicator` inside
// aiTranslateDynamically) keeps only its own per-block idempotency and
// delegates both directions here.
const _blockIndicatorGuards = new WeakMap(); // block element → { google?: timerId, ai?: timerId }

function _cancelBlockProgressGuard(el, type) {
  const guards = _blockIndicatorGuards.get(el);
  if (guards && guards[type]) {
    clearTimeout(guards[type]);
    delete guards[type];
  }
}

function showBlockProgressIndicator(el, type) {
  if (!el || !el.parentNode) return;
  setBlockTranslationIndicator(el, type, "loading", undefined, aiBlockIndicatorPosition(el));
  _cancelBlockProgressGuard(el, type);
  const guards = _blockIndicatorGuards.get(el) || {};
  guards[type] = setTimeout(() => {
    settleBlockProgressIndicator(el, type, false);
  }, AI_BLOCK_INDICATOR_GUARD_MS);
  _blockIndicatorGuards.set(el, guards);
}

function settleBlockProgressIndicator(el, type, failed = false, message) {
  if (!el) return;
  _cancelBlockProgressGuard(el, type);
  // Do NOT bail when el.parentNode is null: the host page may have re-rendered
  // the translated node while our spinner (inserted before it) is still a live
  // sibling in the old parent. The indicator registry can remove that orphan;
  // returning early here is exactly how GitHub Actions left spinners stranded.
  if (failed) {
    setBlockTranslationIndicator(el, type, "error", message || "Translation error", aiBlockIndicatorPosition(el));
  } else {
    setBlockTranslationIndicator(el, type, "done", undefined, aiBlockIndicatorPosition(el));
  }
}

/** Remove both channels' indicators (e.g. the user restored the block). */
function clearBlockProgressIndicators(el) {
  if (!el) return;
  settleBlockProgressIndicator(el, "google");
  settleBlockProgressIndicator(el, "ai");
}

// ── Hover-button handler state (MUST stay at module top level) ───────────────
// handleSingletonBtnClick is a module-level function
// registered via setCallbacks(); it references these. If these were scoped inside
// the Promise.all(...).then() callback below, clicking the hover buttons would
// throw ReferenceError (silently swallowed by try/catch → "no response").
let currentTargetLanguage = "";
let nodesToRestore = [];
/* mili-seconds to wait for next openAI request after translation error happened. 
* initial value should be 0 so that translation can be started as soon as page is loaded.
*/
let openAiRateLimitCountDown = 0
let timerAiTran
let hadGoogleTranslationError = false
// Plan 118 / P3: one user-facing toast per translation run, even when several
// batches fail (the ban case fails dozens of batches).
let googleErrorToastShown = false
// [intent-gate:state-decls]
let shouldForceAiAfterPageTranslation = false
// Q5: whether AI results should switch the display when they arrive.
// Default true (engine applies results); the floating button sets it false
// when the user explicitly switches away to Google/Original, and true again
// when the user clicks AI.
//
// The flag alone is a LEVEL and must not be read at arrival time (#70): it
// stays false after a page-level Google click, so a later block-scope direct
// request (hover A) was vetoed on arrival even though the user explicitly
// asked for AI on that block. Suppression is an EDGE — `aiModeEpoch` bumps on
// every true→false page-level switch, each request captures the epoch at
// start, and only a switch that happened DURING the request suppresses the
// arrival (Q22 keep / Q23 discard).
let aiModeActive = true
let aiModeEpoch = 0

// ── AI translation state persistence (sessionStorage) ──────────────────────────
// Used to restore AI translation state after Turbo/pjax navigation.
// Sites like GitHub use Turbo Drive for SPA navigation and set turbo-cache-control=no-cache,
// causing Turbo to re-fetch the page from the server (not from cache) when the back button is clicked,
// so the new page's DOM contains no translations. Mutation Observer automatically re-translates Google translations,
     // Silently degrade when sessionStorage is unavailable
// By recording a "this URL was AI-translated" marker in sessionStorage,
// restore shouldForceAiAfterPageTranslation on popstate / pageshow, so AI translation is automatically re-triggered.
const AI_APPLIED_KEY_PREFIX = "dualtran:aiApplied:";

/** Get the sessionStorage key name for the current page URL */
function getAiAppliedStorageKey() {
  return AI_APPLIED_KEY_PREFIX + location.origin + location.pathname;
}

/** Mark the current page as having been AI-translated (called after AI translation is successfully applied) */
function saveAiAppliedFlag() {
  try {
    sessionStorage.setItem(getAiAppliedStorageKey(), "true");
  } catch (_) {
     // Silently degrade when sessionStorage is unavailable
  }
}

/** Check whether the current page was previously AI-translated, without consuming the marker */
function checkAiAppliedFlag() {
  try {
    return sessionStorage.getItem(getAiAppliedStorageKey()) === "true";
  } catch (_) {
    return false;
  }
}

/** Clear the AI translation marker for the current page (called when user clicks "Restore original") */
function removeAiAppliedFlag() {
  try {
    sessionStorage.removeItem(getAiAppliedStorageKey());
  } catch (_) {
  }
}

function hasCustomTranslatedColor() {
  return !(["", "rgba(0, 0, 0, 1)", undefined, null].includes(twpConfig.get("translatedColor")))
}

function applyTranslatedColorToNode(node) {
  // Translation color rule: when whereToDisplayTranslatedText is "replaceOriginal"
  // (replace original text with translation), the translation color MUST be the
  // original text color — never apply the options-page "Google translation color"
  // (translatedColor) to the in-place Google translation. Only newLine mode
  // (show translation on a new line) applies translatedColor / aiTranslatedColor.
  // See CLAUDE.md "Translation Invariants" for the full rule.
  if (twpConfig.get("whereToDisplayTranslatedText") === "replaceOriginal") {
    return
  }
  if (!hasCustomTranslatedColor() || !node?.style) {
    return
  }
  node.style.color = twpConfig.get("translatedColor")
}

/**
 * In newLine mode, apply AI translation color to the <translated> element containing translatedTextNode.
 * In replaceOriginal mode, skip (use original text color).
 * @param {object} btnAi - BtnAiProxy or similar object, must have translatedTextNode property
 * @param {string} aiColor - AI translation color value
 */
/**
 * After AI translation succeeds in replaceOriginal mode, register the visible
 * AI-translated element with showOriginal so hovering it pops up the original text.
 *
 * In replaceOriginal mode, Google-translated <font> elements are hidden when AI
 * takes over (nodesToClear). The AI text lives in translatedTextNode (a plain
 * <span>), which was never registered with showOriginal — causing "hover to show
 * original" to silently fail on AI-translated blocks.
 *
 * In newLine (dual-span) mode, the parent <translated> element is already
 * registered, so this helper is a no-op.
 */
function _registerAiForShowOriginal(btnAi) {
  if (!showOriginal.isEnabled) return;
  // In newLine (dual-span) mode, aiSpan exists and the <translated> parent is
  // already registered — nothing to do.
  if (btnAi.aiSpan) return;
  // replaceOriginal mode: register the AI text element with the source string.
  const el = btnAi.translatedTextNode;
  if (el) {
    showOriginal.add(el, btnAi.sourceString);
  }
}

export function _applyAiColorToTranslatedElement(btnAi, aiColor) {
  try {
    if (!aiColor || ["", "rgba(0, 0, 0, 1)", undefined, null].includes(aiColor)) return;
    // Dual-span mode: apply AI color to aiSpan directly
    if (btnAi?.aiSpan) {
      btnAi.aiSpan.style.color = aiColor;
      return;
    }
    const ttn = btnAi?.translatedTextNode;
    if (!ttn) return;
     // Do not apply AI color in replaceOriginal mode (use original text color)
     // Distinguish modes by checking whether nodesToClear exists: in newLine mode nodesToClear is null
    const blockState = btnAi?._st ? btnAi._st() : null;
    if (blockState && Array.isArray(blockState.nodesToClear) && blockState.nodesToClear.length > 0) return;
     // Walk up to find <translated> element and set AI translation color
    let target = ttn.nodeType === 3 ? ttn.parentNode : ttn;
    while (target && target !== document.body) {
      if (target.nodeName?.toLowerCase() === "translated") {
        target.style.color = aiColor;
        return;
      }
      target = target.parentElement || target.parentNode;
    }
  } catch (_) {}
}

/**
 * Check whether the currently selected AI provider has a non-empty API key configured.
 * Used to gate auto-improve so that providers other than OpenAI are not blocked.
 * @returns {boolean}
 */
function hasActiveProviderApiKey() {
  const providerId = String(twpConfig.get("aiProvider") || "").trim();
  // SPEC 2.1: no provider configured means no usable key — never assume OpenAI's.
  if (!providerId) return false;
  const providerDef = _providerRegistry.getProvider(providerId);

  // Check migrated providerConfigs first
  const providerConfigs = twpConfig.get("providerConfigs") || {};
  const providerConfig = providerConfigs[providerId];
  if (providerConfig?.apiKey) {
    return true;
  }

  // Legacy fallback — maps old config keys
  const legacyKeyMap = {
    openai: "apiKeyOpenAI",
    "google-gemini": "apiKeyGoogleGemini",
    anthropic: "apiKeyAnthropic",
    "azure-openai": "apiKeyAzureOpenAI",
    deepseek: "apiKeyDeepSeek",
    grok: "apiKeyGrok",
    openrouter: "apiKeyOpenRouter",
  };

  const legacyKey = legacyKeyMap[providerId] || "apiKeyOpenAI";
  return !!twpConfig.get(legacyKey);
}

/**
 * Get the current model name for the specified provider (three-tier lookup).
 *
 * Tier 1: Dedicated config key (only 7 major providers have these):
 *   openai→openAiModel, anthropic→anthropicModel, google-gemini→googleGeminiModel,
 *   azure-openai→azureOpenAIModel, deepseek→deepSeekModel, grok→grokModel,
 *   openrouter→openRouterModel
 *
 * Tier 2: providerConfigs generic storage (works for all providers, especially models.dev dynamically registered ones):
 *   twpConfig.get("providerConfigs")?.[providerId]?.model
 *
 * Tier 3: Hardcoded fallback (for known providers when the above two tiers are not set)
 *
 * @param {string} providerId — e.g. "openai", "anthropic", "zhipu"
 * @returns {string} — model name, or "" if unresolvable
 */
function getModelForProvider(providerId) {
  const DEDICATED_KEYS = {
    "openai":        "openAiModel",
    "anthropic":     "anthropicModel",
    "google-gemini": "googleGeminiModel",
    "azure-openai":  "azureOpenAIModel",
    "deepseek":      "deepSeekModel",
    "grok":          "grokModel",
    "openrouter":    "openRouterModel",
  };
  const dedicatedKey = DEDICATED_KEYS[providerId];
  if (dedicatedKey) {
    const model = twpConfig.get(dedicatedKey);
    if (model) return model;
  }

  const providerConfigs = twpConfig.get("providerConfigs") || {};
  const providerConfig = providerConfigs[providerId];
  if (providerConfig?.model) return providerConfig.model;

  const FALLBACK_MODELS = {
    "openai":        "gpt-4o-mini",
    "anthropic":     "claude-haiku-3-5-20241022",
    "google-gemini": "gemini-2.5-flash",
    "deepseek":      "deepseek-chat",
    "grok":          "grok-3-mini",
    "openrouter":    "openai/gpt-4o-mini",
    "azure-openai":  "gpt-4o-mini",
  };
  return FALLBACK_MODELS[providerId] || "";
}

/**
 * Read the configured reasoning depth for a provider.
 *
 * Stored alongside apiKey/model in providerConfigs (per-provider semantics).
 * An unset value means "send no reasoning parameter" — the pre-existing
 * behavior — so this must never fabricate a default depth.
 *
 * @param {string} providerId — e.g. "openai", "anthropic", "zhipu"
 * @returns {string} depth value, or "" when unset
 */
function getReasoningDepthForProvider(providerId) {
  const providerConfigs = twpConfig.get("providerConfigs") || {};
  return providerConfigs[providerId]?.reasoningDepth || "";
}

/**
 * Build urlWithoutParams for cache key.
 * @returns {string}
 */
function getCacheUrlKey() {
  return location.origin + location.pathname;
}

/**
 * Try to read AI translation from persistent cache.
 * @param {string} sourceLanguage
 * @param {string} targetLanguage
 * @param {string} providerId
 * @param {string} modelId
 * @param {string} reasoningDepth
 * @param {string} originalText
 * @returns {Promise<string|null>} cached translated text or null
 */
async function getCachedAiTranslation(sourceLanguage, targetLanguage, providerId, modelId, reasoningDepth, originalText) {
  if (twpConfig.get("enableAiTranslationCache") !== "yes") return null;
  try {
    return await new Promise((resolve) => {
      chrome.runtime.sendMessage({
        action: "aiTranslationCacheGet",
        sourceLanguage,
        targetLanguage,
        providerId,
        modelId,
        reasoningDepth,
        urlWithoutParams: getCacheUrlKey(),
        originalText,
      }, (result) => {
        resolve(result?.translated || null);
      });
    });
  } catch (_) {
    return null;
  }
}

/**
 * Store AI translation in persistent cache (fire-and-forget).
 * @param {string} sourceLanguage
 * @param {string} targetLanguage
 * @param {string} providerId
 * @param {string} modelId
 * @param {string} reasoningDepth
 * @param {string} originalText
 * @param {string} translatedText
 */
function setCachedAiTranslation(sourceLanguage, targetLanguage, providerId, modelId, reasoningDepth, originalText, translatedText) {
  if (twpConfig.get("enableAiTranslationCache") !== "yes") return;
  try {
    chrome.runtime.sendMessage({
      action: "aiTranslationCacheSet",
      sourceLanguage,
      targetLanguage,
      providerId,
      modelId,
      reasoningDepth,
      urlWithoutParams: getCacheUrlKey(),
      originalText,
      translatedText,
    });
  } catch (_) {
    // Best-effort; don't block on cache write failures
  }
}

/**
 * Determine whether to skip AI auto-translation (pure decision function, no side effects, for unit testing).
 * @param {boolean} hasApiKey — whether the current provider has an API key configured
 * @param {number} rateLimitCountdown — rate limit cooldown countdown (milliseconds)
 * @param {boolean} shouldForce — shouldForceAiAfterPageTranslation flag
 * @returns {boolean} true = skip AI translation, false = proceed with AI translation
 */
function _shouldSkipAiTranslation(hasApiKey, rateLimitCountdown, shouldForce) {
  return rateLimitCountdown > 0 || !shouldForce || !hasApiKey;
}

/**
 * SPEC 2.1 #5: tell the user why the AI request did not start (no provider).
 * Same toast skin as the other AI errors; text comes from _locales.
 * @param {string} message
 */
function showProviderRequiredToast(message) {
  try {
    showToast({ text: message, duration: 8000, position: "right" });
  } catch (e) {
    console.warn("[DualTran] provider-required toast failed", e)
  }
}

/**
 * SPEC 2.1 #5 — reflect the unconfigured state on the primary AI entries.
 *
 * While no AI provider is configured every primary AI button (`#btnAi` in the
 * floating group, `[data-dualtran-primary-ai]` elsewhere) is disabled and
 * carries providerRequiredError as its tooltip/title — the same localized
 * string the request path returns. Once a provider exists the gate is lifted
 * (disabled cleared, our own title removed).
 * @param {boolean} providerConfigured
 */
function applyProviderRequiredGate(providerConfigured) {
  const message = providerConfigured
    ? ""
    : getMessageWithFallback("providerRequiredError", "Choose an AI provider in settings before translating.")
  try {
    const entries = []
    const floatingAiBtn = document.getElementById?.("btnAi")
    if (floatingAiBtn) entries.push(floatingAiBtn)
    document.querySelectorAll?.("[data-dualtran-primary-ai]")?.forEach((el) => entries.push(el))
    entries.forEach((el) => {
      el.disabled = !providerConfigured
      if (providerConfigured) {
        if (el.getAttribute?.("data-dualtran-provider-required-title") === "true") {
          el.title = ""
          el.removeAttribute?.("aria-label")
          el.removeAttribute?.("data-dualtran-provider-required-title")
        }
      } else {
        el.title = message
        el.setAttribute?.("aria-label", message)
        el.setAttribute?.("data-dualtran-provider-required-title", "true")
      }
    })
  } catch (e) {
    console.warn("[DualTran] provider-required gate failed", e)
  }
}

function promptToConfigureAiProvider() {
  const confirmMessage = chrome.i18n.getMessage("confirmSetApiKeyNow") || "API key is not set. Do you want to set it now?"
  if (!window.confirm(confirmMessage)) {
    return
  }

  chrome.runtime?.sendMessage?.({
    action: "openOptionsPage",
    hash: "#ai",
  })
}

function resetAiButtonToIdle(btnAi) {
  if (!btnAi) return

  btnAi.translationStatus = undefined
  btnAi.classList?.remove?.("dualtran-hide")
  btnAi.classList?.remove?.("dualtran-ai-loading", "dualtran-ai-success", "dualtran-ai-error")

  if (btnAi.btnAiTxtNode) {
    btnAi.btnAiTxtNode.textContent = AI_ENGINE_LABEL
  }
  if (btnAi.tooltip) {
    btnAi.tooltip.textContent = getFloatingButtonAiTooltipText()
    btnAi.tooltip.style.color = ""
  }
  if (btnAi.style) {
    btnAi.style.color = ""
  }
  if (typeof btnAi.setAttribute === "function") {
    try {
      btnAi.setAttribute("title", getFloatingButtonAiTooltipText())
    } catch (_) {
    }
  }
  try {
    if (btnAi.translatedTextNode?.classList) {
      btnAi.translatedTextNode.classList.remove("dualtran-loading")
    }
  } catch (_) {
  }
}

// ── Singleton button group click handlers ─────────────────────

/**
 * Restore per-block original text. Used by both hover-button handlers.
 * replaceOriginal mode: nodesToClear get originalText from nodesToRestore, AI span cleared.
 * newLine mode: the <translated> element is hidden (original text stays visible above).
 * Resets aiStatus/translationId/googleBtnState; displayMode becomes "original".
 */
function restoreBlockOriginal(state, translatedElement) {
  if (!state) return;
  if (state.nodesToClear && Array.isArray(state.nodesToClear)) {
    state.nodesToClear.forEach((n) => {
      try {
        const restored = nodesToRestore.find((r) => r && r.node === n);
        if (restored) {
          if (n.nodeType === 3) {
            n.textContent = restored.originalText;
            markTextWrite(n);
            const parent = n.parentNode;
            if (parent && parent.nodeType === 1 && parent.style && parent.style.display === "none") {
              parent.style.display = "";
            }
          } else if (n.nodeType === 1) {
            n.style.display = "";
            n.textContent = restored.originalText;
            markTextWrite(n);
          }
        }
      } catch (e) { console.warn("[DualTran] restoreBlockOriginal failed", e); }
    });
  }
  // Clear AI span in replaceOriginal mode
  if (state.translatedTextNode && !state.googleSpan) {
    try { state.translatedTextNode.textContent = ""; markTextWrite(state.translatedTextNode); } catch (e) { console.warn("[DualTran] restoreBlockOriginal failed", e); }
    try { state.translatedTextNode.style.display = ""; } catch (e) { console.warn("[DualTran] restoreBlockOriginal failed", e); }
  }
  // newLine mode: hide the whole <translated> element
  if (state.googleSpan && translatedElement && translatedElement.style) {
    try {
      hideTranslatedElement(translatedElement);
      state.googleSpan.style.display = "none";
      if (state.aiSpan) state.aiSpan.style.display = "none";
    } catch (e) { console.warn("[DualTran] restoreBlockOriginal failed", e); }
  }
  resetBlockState(state);
  try { updateSingletonUI(translatedElement); } catch (e) { console.warn("[DualTran] restoreBlockOriginal failed", e); }
}

/**
 * Show Google-only view for one block.
 * newLine: unhide <translated>, show googleSpan, hide aiSpan.
 * replaceOriginal: write Google text into nodesToClear (from googleTranslatedText
 * or nodesToRestore[].translatedText), hide AI span (text preserved for re-show).
 */
function showBlockGoogleOnly(state, translatedElement) {
  if (!state) return;
  if (state.googleSpan) {
    // newLine dual-span
    const container =
      getTranslatedContainerForSpan(state.googleSpan) || translatedElement;
    if (container && container.style) {
      try { showTranslatedElement(container); } catch (e) { console.warn("[DualTran] showBlockGoogleOnly failed", e); }
    }
    setEngineSpanVisible(state.googleSpan, true, container);
    if (state.aiSpan) setEngineSpanVisible(state.aiSpan, false, container);
  } else {
    // replaceOriginal: restore Google text into text nodes
    if (state.nodesToClear && Array.isArray(state.nodesToClear)) {
      if (typeof state.googleTranslatedText === "string" && state.googleTranslatedText) {
        state.nodesToClear.forEach((n, idx) => {
          try {
            if (n.nodeType === 3) {
              n.textContent = idx === 0 ? state.googleTranslatedText : "";
              markTextWrite(n);
              const parent = n.parentNode;
              if (parent && parent.nodeType === 1 && parent.style && parent.style.display === "none") {
                parent.style.display = "";
              }
            } else if (n.nodeType === 1) {
              n.style.display = idx === 0 ? "" : "none";
              n.textContent = idx === 0 ? state.googleTranslatedText : "";
              markTextWrite(n);
            }
          } catch (e) { console.warn("[DualTran] showBlockGoogleOnly failed", e); }
        });
      } else {
        state.nodesToClear.forEach((n) => {
          try {
            const restored = nodesToRestore.find((r) => r && r.node === n);
            if (restored) {
              if (n.nodeType === 3) {
                n.textContent = restored.translatedText;
                markTextWrite(n);
                const parent = n.parentNode;
                if (parent && parent.nodeType === 1 && parent.style && parent.style.display === "none") {
                  parent.style.display = "";
                }
              } else if (n.nodeType === 1) {
                n.style.display = "";
                n.textContent = restored.translatedText;
                markTextWrite(n);
              }
            }
          } catch (e) { console.warn("[DualTran] showBlockGoogleOnly failed", e); }
        });
      }
    }
    // Hide AI span but PRESERVE its text so clicking AI again can re-show it
    if (state.translatedTextNode) {
      try { state.translatedTextNode.style.display = "none"; } catch (e) { console.warn("[DualTran] showBlockGoogleOnly failed", e); }
    }
  }
  applyGoogleSuccess(state);
  // "userPinned": the user explicitly chose Google-only for this block.
  // Renders the singleton AI button in its initial (pre-AI) look, AND keeps
  // the block out of getProxiesForTranslation() so the periodic
  // aiTranslateDynamically() loop does NOT re-translate it with AI.
  state.aiStatus = "userPinned";
  state.translationId = "";
  state.errorMessage = undefined;
  try { updateSingletonUI(translatedElement); } catch (e) { console.warn("[DualTran] showBlockGoogleOnly failed", e); }
}

/**
 * Write a freshly obtained Google translation into the block (both modes).
 */
function writeGoogleIntoBlock(state, result, translatedElement) {
  if (state.googleSpan) {
    // newLine: write into googleSpan and show it
    const container =
      getTranslatedContainerForSpan(state.googleSpan) || translatedElement;
    if (container && container.style) {
      try { showTranslatedElement(container); } catch (e) { console.warn("[DualTran] showBlockGoogleOnly failed", e); }
    }
    state.googleSpan.textContent = result;
    markTextWrite(state.googleSpan);
    setEngineSpanVisible(state.googleSpan, true, container);
    if (state.aiSpan) setEngineSpanVisible(state.aiSpan, false, container);
  } else {
    // replaceOriginal: first text node gets the result, others cleared
    if (state.nodesToClear && Array.isArray(state.nodesToClear)) {
      state.nodesToClear.forEach((n, idx) => {
        try {
          if (n.nodeType === 3) {
            n.textContent = idx === 0 ? result : "";
            markTextWrite(n);
            const parent = n.parentNode;
            if (parent && parent.nodeType === 1 && parent.style && parent.style.display === "none") {
              parent.style.display = "";
            }
          } else if (n.nodeType === 1) {
            n.style.display = idx === 0 ? "" : "none";
            n.textContent = idx === 0 ? result : "";
            markTextWrite(n);
          }
        } catch (e) { console.warn("[DualTran] showBlockGoogleOnly failed", e); }
      });
    }
  }
}

/**
 * Does this block hold stored Google text for a local re-show? (#65)
 * True when the block-level cached result exists, or a nodesToRestore entry
 * for this block's nodes carries a translatedText (replaceOriginal mode
 * stores the Google text there).
 */
function _hasStoredGoogleText(state) {
  if (typeof state.googleTranslatedText === "string" && state.googleTranslatedText) return true;
  if (Array.isArray(state.nodesToClear)) {
    return state.nodesToClear.some((n) => {
      const restored = nodesToRestore.find((r) => r && r.node === n);
      return !!(restored && typeof restored.translatedText === "string" && restored.translatedText);
    });
  }
  return false;
}

/**
 * BtnAiProxy-shaped adapter for a hover-button block state. Shared by both
 * branches of the AI fetch path (they used to carry two identical inline
 * copies). The engine's UI writes go to detached dummies — the real button
 * is rendered from state by updateSingletonUI.
 */
function createSingletonBlockProxy(state) {
  return {
    _st: () => state,
    get sourceString() { return state.sourceString; },
    get translatedTextNode() { return state.translatedTextNode; },
    get googleSpan() { return state.googleSpan || null; },
    get aiSpan() { return state.aiSpan || null; },
    get translationId() { return state.translationId; },
    set translationId(v) { state.translationId = v; },
    get translationStatus() { return state.aiStatus; },
    set translationStatus(v) { state.aiStatus = v; },
    get btnAiTxtNode() { return document.createElement("span"); },
    get tooltip() { return document.createElement("span"); },
    get classList() { return { contains: () => false, add: () => {}, remove: () => {} }; },
    get style() { let _c = ""; return { set color(v) { _c = v; }, get color() { return _c; } }; },
    get ownerDocument() { return document; },
    setAttribute: () => {},
  };
}

/**
 * Single-entry executor for block-level hover button clicks (#65, NQ4).
 *
 * Decision logic lives in singletonBtnClickResolver.js (pure table); this
 * function only executes the resolved action, reusing the pre-#65 block
 * helpers (restoreBlockOriginal / showBlockGoogleOnly / writeGoogleIntoBlock /
 * applyGoogle* / aiTranslateText) unchanged.
 *
 * Late-write suppression (NQ4.3): every fetch action captures one monotonic
 * `state.requestEpoch` up front — both channels of the concurrent Google+AI
 * path share it. restoreBlock bumps the epoch, so any response landing after
 * the user restored the original is discarded instead of writing back (the
 * pre-#65 `displayMode === "original"` check could not tell "not yet
 * written" apart from "user clicked O").
 */
async function handleSingletonBtnClick(buttonId, translatedElement) {
  const state = getBlockState(translatedElement);
  if (!state) return;

  // Block-level intent write (plan 30 / Q2a): unconditional, BEFORE the
  // resolver — every click (incl. noop / promptConfig / retry) is an intent.
  // Clicking away from AI while the block's AI request is in flight bumps the
  // block intent epoch (Q2c): the arrival then keeps the result without
  // stealing the display (newLine) or discards it (replaceOriginal) — the
  // block-level counterpart of the page-level Q22/Q23 suppression.
  if (state.intentMode !== buttonId) {
    const wasAiIntent = state.intentMode === "ai";
    const aiInFlight = state.aiStatus === "queuing" || state.aiStatus === "translating";
    if (wasAiIntent && buttonId !== "ai" && aiInFlight) {
      state.blockIntentEpoch = (state.blockIntentEpoch ?? 0) + 1;
    }
    state.intentMode = buttonId;
  }

  const action = resolveSingletonBtnClick(state, buttonId, {
    hasApiKey: hasActiveProviderApiKey(),
    hasStoredGoogleText: _hasStoredGoogleText(state),
  });

  // One epoch per user action; shared by both channels of the concurrent path.
  const isFetch = action.type === "fetchGoogle" || action.type === "fetchAi" || action.type === "retryAi";
  const myEpoch = isFetch ? (state.requestEpoch = (state.requestEpoch ?? 0) + 1) : undefined;

  switch (action.type) {
    case "noop":
      return;

    case "restoreBlock":
      state.requestEpoch = (state.requestEpoch ?? 0) + 1; // invalidate all in-flight responses (#65)
      // Page-side feedback (plan 30 / PR-A): restoring invalidates the block's
      // in-flight requests, so their indicators must go at once (request
      // lifetime, not guard lifetime).
      clearBlockProgressIndicators(translatedElement);
      restoreBlockOriginal(state, translatedElement);
      return;

    case "showGoogle":
      showBlockGoogleOnly(state, translatedElement);
      return;

    case "showAi": {
      // Behavior 4 last step: re-show AI without re-translating (text preserved)
      if (state.googleSpan) {
        // newLine: toggle spans. #73: also un-hide the <translated> container —
        // a prior O restore hid it, and this click claims the AI display.
        const container = getTranslatedContainerForSpan(state.googleSpan);
        if (container && container.style && container.style.display === "none") {
          showTranslatedElement(container);
        }
        setEngineSpanVisible(state.googleSpan, false, container);
        if (state.aiSpan) setEngineSpanVisible(state.aiSpan, true, container);
      } else {
        // replaceOriginal: clear text nodes, re-show AI span (text preserved)
        if (state.nodesToClear && Array.isArray(state.nodesToClear)) {
          state.nodesToClear.forEach((n) => {
            try {
              if (n.nodeType === 3) {
                n.textContent = "";
                markTextWrite(n);
                const parent = n.parentNode;
                if (parent && parent.nodeType === 1 && parent.style && parent.style.display === "none") {
                  parent.style.display = "";
                }
              } else if (n.nodeType === 1) {
                n.style.display = "none";
              }
            } catch (e) { console.warn("[DualTran] handleSingletonBtnClick failed", e); }
          });
        }
        if (state.translatedTextNode) {
          try { state.translatedTextNode.style.display = ""; } catch (e) { console.warn("[DualTran] handleSingletonBtnClick failed", e); }
        }
      }
      state.displayMode = "ai";
      try { updateSingletonUI(translatedElement); } catch (e) { console.warn("[DualTran] handleSingletonBtnClick failed", e); }
      return;
    }

    case "promptConfig":
      promptToConfigureAiProvider();
      return;

    case "fetchGoogle": {
      applyGoogleTranslating(state);
      // Page-side feedback (plan 30 / PR-A): direct G click shows the Google-blue
      // spinner until the request settles on the page (arrival-bound).
      showBlockProgressIndicator(translatedElement, "google");
      try {
        const result = await backgroundTranslateSingleText(
          "google", currentTargetLanguage, state.sourceString
        );
        if (state.requestEpoch !== myEpoch) {
          settleBlockProgressIndicator(translatedElement, "google"); // invalidated — clear quietly
          return; // late write — discarded (#65)
        }
        if (result) {
          state.googleTranslatedText = result;
          writeGoogleIntoBlock(state, result, translatedElement);
          applyGoogleSuccess(state);
          settleBlockProgressIndicator(translatedElement, "google");
        } else {
          applyGoogleIdle(state);
          settleBlockProgressIndicator(translatedElement, "google", true, "No translation response received");
        }
      } catch (e) {
        if (state.requestEpoch === myEpoch) {
          applyGoogleIdle(state);
          settleBlockProgressIndicator(translatedElement, "google", true, e?.message);
        } else {
          settleBlockProgressIndicator(translatedElement, "google");
        }
      }
      try { updateSingletonUI(translatedElement); } catch (e) { console.warn("[DualTran] handleSingletonBtnClick failed", e); }
      return;
    }

    case "fetchAi":
    case "retryAi": {
      // Branch on effective display mode (legacy fallback mirrors the resolver).
      const mode = state.displayMode ||
        (state.aiStatus === "translated" ? "ai" : "google");

      if (mode === "google") {
        // Behavior 2: run AI on top of Google (also serves A-retry)
        state.aiStatus = "translating";
        state.errorMessage = undefined;
        // Page-side feedback (plan 30 / PR-A): purple spinner, cleared on the
        // block's terminal state via the arrival-driven settle callback.
        showBlockProgressIndicator(translatedElement, "ai");
        // #70: capture the page-level mode epoch before the request. The engine
        // keeps (but does not show) a mid-flight switch-away result (Q22), so
        // displayMode may be claimed only when the arrival was applied — the
        // block-level switch-away edge (plan 30 / Q2c) joins the page gate.
        const epochBeforeFetch = aiModeEpoch;
        try {
          await aiTranslateText([createSingletonBlockProxy(state)], false, () => {
            if (state.requestEpoch !== myEpoch) return; // invalidated — restore cleared it
            const failed = state.aiStatus === "translationError";
            settleBlockProgressIndicator(translatedElement, "ai", failed, state.errorMessage);
          });
          if (state.requestEpoch !== myEpoch) return; // late write — discarded (#65)
          if (state.aiStatus === "translated" && isBlockArrivalDisplayAllowed(state, epochBeforeFetch)) {
            state.displayMode = "ai";
          } else if (state.aiStatus === "translationError") {
            // Fall back: keep Google visible
            state.displayMode = state.googleBtnState === "success" || state.googleTranslatedText ? "google" : "original";
          }
        } catch (e) {
          if (state.requestEpoch === myEpoch) {
            state.aiStatus = "translationError";
            state.errorMessage = e?.message || "AI translation error";
            settleBlockProgressIndicator(translatedElement, "ai", true, state.errorMessage);
          }
        }
        try { updateSingletonUI(translatedElement); } catch (e) { console.warn("[DualTran] handleSingletonBtnClick failed", e); }
        return;
      }

      // mode === "original": Behavior 3 — Google+AI concurrently, final display AI
      applyGoogleTranslating(state);
      // Page-side feedback (plan 30 / PR-A): both channels run → both spinners.
      showBlockProgressIndicator(translatedElement, "google");
      backgroundTranslateSingleText("google", currentTargetLanguage, state.sourceString)
        .then((result) => {
          if (state.requestEpoch !== myEpoch) return; // late write — discarded (#65)
          if (result) {
            state.googleTranslatedText = result;
            state.googleBtnState = "success";
            // Write into googleSpan unconditionally (text needed for later "show Google only");
            // visibility toggle only if AI hasn't taken over the display yet
            if (state.googleSpan) {
              try { state.googleSpan.textContent = result; markTextWrite(state.googleSpan); } catch (e) { console.warn("[DualTran] handleSingletonBtnClick failed", e); }
            }
            if (state.displayMode === "original") {
              writeGoogleIntoBlock(state, result, translatedElement);
              state.displayMode = "google";
              try { updateSingletonUI(translatedElement); } catch (e) { console.warn("[DualTran] handleSingletonBtnClick failed", e); }
            }
            settleBlockProgressIndicator(translatedElement, "google");
          } else {
            applyGoogleIdle(state);
            settleBlockProgressIndicator(translatedElement, "google", true, "No translation response received");
          }
        })
        .catch((e) => {
          if (state.requestEpoch === myEpoch) {
            // Plan 118 / P3: a failed single-text Google request is an error
            // state, not idle (idle means "not requested yet").
            applyGoogleErrorState(state, { errorText: e?.message || "" });
            settleBlockProgressIndicator(translatedElement, "google", true, e?.message);
          }
        });

      state.aiStatus = "translating";
      state.errorMessage = undefined;
      // Page-side feedback (plan 30 / PR-A): purple spinner for the AI channel.
      showBlockProgressIndicator(translatedElement, "ai");
      // #70: same guard as the Google-shown branch — claim displayMode only
      // when the arrival was actually applied (mid-flight switch-away keeps
      // the result without showing it, Q22).
      const epochBeforeFetch = aiModeEpoch;
      try {
        await aiTranslateText([createSingletonBlockProxy(state)], false, () => {
          if (state.requestEpoch !== myEpoch) return; // invalidated — restore cleared it
          const failed = state.aiStatus === "translationError";
          settleBlockProgressIndicator(translatedElement, "ai", failed, state.errorMessage);
        });
        if (state.requestEpoch !== myEpoch) return; // late write — discarded (#65)
        if (state.aiStatus === "translated" && isBlockArrivalDisplayAllowed(state, epochBeforeFetch)) {
          state.displayMode = "ai";
        } else if (state.aiStatus === "translationError") {
          state.displayMode = state.googleBtnState === "success" || state.googleTranslatedText ? "google" : "original";
        }
      } catch (e) {
        if (state.requestEpoch === myEpoch) {
          state.aiStatus = "translationError";
          state.errorMessage = e?.message || "AI translation error";
          settleBlockProgressIndicator(translatedElement, "ai", true, state.errorMessage);
        }
      }
      try { updateSingletonUI(translatedElement); } catch (e) { console.warn("[DualTran] handleSingletonBtnClick failed", e); }
      return;
    }

    default:
      return;
  }
}

/**
 * @typedef {HTMLSpanElement & {
 *  btnAiTxtNode?: HTMLElement,
 *  tooltip?: HTMLElement,
 *  sourceString?: string,
 *  translatedTextNode?: Node,
 *  translationStatus?: "queuing"|"translating"|"translated"|"translationError",
 *  translationId?: string,
 * }} DualtranAiBtn
 */

/**
 * translate the element list with AI
 * @param {Array<any>} toBeTranslated 
 * @returns 
 */
// Pre-declare AI render state (for use by onError/onFinished)
let aiRenderState = "idle";
const aiRenderStateObservers = [];
function setAiRenderState(state) {
  if (aiRenderState !== state) {
    aiRenderState = state;
    aiRenderStateObservers.forEach((cb) => cb(state));
  }
}

// ── #70 arrival gate ──────────────────────────────────────────────────────────
// Block-scope gate: apply the arrival when page-level mode is still AI, or when
// no true→false page-level switch happened since the request was captured
// (stale flag never suppresses — see the `aiModeActive` comment above).
// [intent-gate:arrival-gate]
function isAiArrivalAllowedForBlock(capturedEpoch) {
  if (aiModeActive) return true
  return capturedEpoch === aiModeEpoch
}

// Panel surfaces (selected-text / hover-translate panels) carry no block state
// (`_st`); the page-level display switch does not own their display, so their
// arrivals are never suppressed.
function shouldApplyAiArrival(btnAi, capturedEpoch) {
  const isPageBlock = !!(btnAi && typeof btnAi._st === "function")
  if (!isPageBlock) return true
  // Block-level switch-away edge (plan 30 / Q2c / D5): the block's request
  // record captured `aiRequestBlockIntentEpoch` at dispatch; if the live
  // `blockIntentEpoch` moved since (a block-level click switched away from
  // the in-flight AI), the arrival is kept/discarded without stealing the
  // display — the block-level counterpart of Q22/Q23.
  try {
    const st = btnAi._st()
    if (
      st &&
      st.aiRequestBlockIntentEpoch !== undefined &&
      st.blockIntentEpoch !== st.aiRequestBlockIntentEpoch
    ) {
      return false
    }
  } catch (_) {}
  return isAiArrivalAllowedForBlock(capturedEpoch)
}

/**
 * Block-scope arrival verdict for the HOVER-GROUP executor (plan 30 / Q2c):
 * combines the page-level #70 gate with the block-level switch-away edge.
 * The executor captured `epochBeforeFetch` (page) and the request captured
 * `state.aiRequestBlockIntentEpoch` (block) at dispatch — if either moved,
 * the arrival is kept/discarded without stealing the display.
 */
function isBlockArrivalDisplayAllowed(state, epochBeforeFetch) {
  if (!isAiArrivalAllowedForBlock(epochBeforeFetch)) return false
  try {
    if (
      state.aiRequestBlockIntentEpoch !== undefined &&
      state.blockIntentEpoch !== state.aiRequestBlockIntentEpoch
    ) {
      return false
    }
  } catch (_) {}
  return true
}

let aiTranslateText = async (toBeTranslated, showToastForError = true, onBlockSettled = null)=>{
  // Block-settle callback: fires once per block when it reaches a terminal
  // state (translated / error / discarded). The caller owns the indicator
  // lifecycle (RULE: block indicator lifetime rule) — aiTranslateText returns
  // at dispatch time, so "request finished" cannot be inferred from its return
  // value.
  const settleBlock = (btn) => {
    if (typeof onBlockSettled !== "function") return
    try { onBlockSettled(btn) } catch (e) { console.warn("[DualTran] onBlockSettled failed", e) }
  }

  // SPEC 2.1 #5: no AI provider configured → localized error, zero requests.
  // Checked before the API-key gate (which would ask for a key of a provider
  // that does not exist) and before any cache lookup.
  const configuredProviderId = String(twpConfig.get("aiProvider") || "").trim()
  if (!configuredProviderId) {
    const providerRequiredError = getMessageWithFallback(
      "providerRequiredError",
      "Choose an AI provider in settings before translating."
    )
    toBeTranslated.forEach((btnAi) => {
      try { const st = btnAi._st?.(); if (st) st.errorMessage = providerRequiredError } catch (e) { console.warn("[DualTran] aiTranslateText failed", e) }
      applyAiErrorState(btnAi, {
        errorText: providerRequiredError,
        translatedText: btnAi.classList && btnAi.classList.contains('dualtran-ai-selected-btn') ? providerRequiredError : undefined,
        tooltipColor: "red",
        titleText: null,
      })
      settleBlock(btnAi)
    })
    if (showToastForError) showProviderRequiredToast(providerRequiredError)
    setAiRenderState("error")
    return false
  }

  if (!hasActiveProviderApiKey()) {
    toBeTranslated.forEach((btnAi) => { resetAiButtonToIdle(btnAi); settleBlock(btnAi) })
    promptToConfigureAiProvider()
    return false
  }

  // Detect context and choose the correct target language for AI
  const isSelectedPanel = Array.isArray(toBeTranslated) && toBeTranslated.some(btn => {
    try { return btn?.classList?.contains('dualtran-ai-selected-btn') } catch { return false }
  })
  // #70: epoch captured at request start. The arrival gate compares it with the
  // live epoch to detect a page-level switch-away that happened DURING this
  // request — the only case that suppresses block arrivals (Q22/Q23).
  const arrivalEpoch = aiModeEpoch
  const targetLanguageCodeForAI = isSelectedPanel
    ? (twpConfig.get("targetLanguageTextTranslation") || twpConfig.get("targetLanguage"))
    : twpConfig.get("targetLanguage")
  let contentSequence = ""
  for (let i = 0; i < toBeTranslated.length; i++) {
  let btnAi = toBeTranslated[i]
  // Capture the block's intent epoch at dispatch (plan 30 / Q2c / D5) — ONE
  // implementation point covering all three arrival paths (memory-cache,
  // persistent-cache, stream). The arrival gate compares it with the live
  // value to detect a block-level switch-away during this request.
  try {
    const st = btnAi._st ? btnAi._st() : null
    if (st) st.aiRequestBlockIntentEpoch = st.blockIntentEpoch ?? 0
  } catch (_) {}
  // 1. Check in-memory cache first (fast path)
  // @arrival-path: memory-cache
  let cacheItem = aiCache.find(item => btnAi.sourceString === item.original && item.targetLanguage === targetLanguageCodeForAI)
    if (cacheItem) {
      applyAiSuccessWithModeCheck(btnAi, {
        translatedText: cacheItem.translated || "",
        translatedTextColor: twpConfig.get("aiTranslatedColor"),
        tooltipText: "Translated, click to translate again",
        titleText: null,
      }, aiModeActive, shouldApplyAiArrival(btnAi, arrivalEpoch))
       // newLine mode: ensure AI translation color overrides Google translation color
      _applyAiColorToTranslatedElement(btnAi, twpConfig.get("aiTranslatedColor"));
      _registerAiForShowOriginal(btnAi);
       // After page-level AI translation succeeds, mark this URL as AI-translated in sessionStorage,
       // so AI translation state is automatically restored on Turbo/pjax navigation back
      if (!isSelectedPanel) saveAiAppliedFlag();
      settleBlock(btnAi);
      continue
    }

    // 2. Check persistent AI cache (IndexedDB, via SW).
    // @arrival-path: persistent-cache
    //    Source language defaults to "und" (same convention as Google cache).
    // Configured provider (already non-empty: the unconfigured state returned above).
    const providerId = String(twpConfig.get("aiProvider") || "").trim();
    const modelId = getModelForProvider(providerId);
    const cached = await getCachedAiTranslation(
      "und", targetLanguageCodeForAI,
      providerId, modelId, getReasoningDepthForProvider(providerId), btnAi.sourceString
    );
    if (cached) {
      applyAiSuccessWithModeCheck(btnAi, {
        translatedText: cached,
        translatedTextColor: twpConfig.get("aiTranslatedColor"),
        tooltipText: "Translated (cached), click to translate again",
        titleText: null,
      }, aiModeActive, shouldApplyAiArrival(btnAi, arrivalEpoch));
       // newLine mode: ensure AI translation color overrides Google translation color
      _applyAiColorToTranslatedElement(btnAi, twpConfig.get("aiTranslatedColor"));
      _registerAiForShowOriginal(btnAi);
       // After page-level AI translation succeeds (persistent cache hit), mark this URL in sessionStorage
      if (!isSelectedPanel) saveAiAppliedFlag();
      // Populate in-memory cache for subsequent lookups
      aiCache.push({
        original: btnAi.sourceString,
        targetLanguage: targetLanguageCodeForAI,
        translated: cached,
      });
      settleBlock(btnAi);
      continue;
    }

    // 3. No cache hit — queue for API translation
    // @arrival-path: stream
    btnAi.translationId = "i" + Math.random().toString().substring(2, 10)
    btnAi.translationStatus = "queuing"
    // Clear previous error message (if any) to prevent stale errors after successful retry
    try { const st = btnAi._st(); if (st) st.errorMessage = undefined; } catch (e) { console.warn("[DualTran] aiTranslateText failed", e); }
    contentSequence = contentSequence + `<译泽 id="${btnAi.translationId}">${btnAi.sourceString}</译泽>`
  }
  console.log("contentSequence:", contentSequence)

   // contentSequence is empty → all cache hits, no API request needed
  if (!(contentSequence.trim().length)) {
    console.log("contentSequence is empty (all cache hits)")
    return true
  }

  let accumulatedText = ""
   // Parse the response
  let onMessage = (msg) => {
    console.log(11111, 'received message', msg)

    const parsedChunk = parseOpenAiStyleStreamMessage(msg)
    if (parsedChunk.kind === "empty" || parsedChunk.kind === "done") {
      if (parsedChunk.kind === "done") {
        console.log("AI stream completion marker received")
      }
      return
    }

    if (accumulatedText === "") {
      chrome.runtime.sendMessage({
        action: "recordNewRequestToOpenAI",
        result: "successful",
        timeStamp: Date.now()
      })
    }
    if (parsedChunk.kind === "parse-error") {
      console.log("Response parsing error 1", parsedChunk.error)
      notifyAiStreamParseError({
        error: parsedChunk.error,
        controller,
        onError,
      })
      return
    }

    if (parsedChunk.kind === "no-result") {
      console.log(33333, 'No result')
      return { error: 'No result' }
    }
    if (parsedChunk.kind === "finished") {
      console.log(4444444, parsedChunk.finishReason)
      return
    }

    if (parsedChunk.kind !== "delta") {
      return
    }

    let targetTxt = ''
    targetTxt = parsedChunk.text
    console.log("targetTxt:", targetTxt)

    if ([undefined, null, ""].includes(targetTxt)) {
      return
    }
    accumulatedText = accumulatedText + targetTxt
    console.log("accumulatedText:", accumulatedText)

    // Process all complete translation blocks from accumulatedText.
    // The AI may return multiple blocks in a single stream chunk, so we
    // loop until no more complete blocks can be extracted.
    while (true) {
      // Trim leading whitespace that AI may insert between XML blocks
      // (e.g. newlines). The regex in parseTaggedPageTranslationProgress
       // expects the text to start with "<译泽".
      accumulatedText = accumulatedText.trimStart()

       // Some AI models (e.g., DeepSeek R1/V4) may output reasoning text or explanatory content
       // before the translation XML. Detect and discard everything before the first <译泽 tag here,
       // ensuring parseTaggedPageTranslationProgress can correctly identify XML blocks.
      if (accumulatedText && !accumulatedText.startsWith("<译泽")) {
        const firstTagIndex = accumulatedText.indexOf("<译泽")
        if (firstTagIndex > 0) {
          console.log("[AI-STATE] stripping preamble before first <译泽> tag:",
            accumulatedText.substring(0, firstTagIndex).trim().substring(0, 100))
          accumulatedText = accumulatedText.substring(firstTagIndex)
        }
      }

      if (!accumulatedText) {
        break
      }
      const progress = parseTaggedPageTranslationProgress(accumulatedText)
      if (!progress) {
        break
      }
      let btnAi
      try {
        let translationId = progress.translationId
        console.log("translationId:", translationId)
        console.log("translatedText:", progress.translatedText)

         // Replace original translation with AI translation
        btnAi = toBeTranslated.find(btnAi => btnAi.translationId === translationId)
        if (!btnAi) {
           // Translation block no longer exists in DOM (may have been removed during translation),
           // skip current block and continue processing remaining translations to avoid losing all remaining paragraphs.
          console.log("btnAi not found, skipping this block:", translationId)
          if (progress.remainingAccumulatedText !== null) {
            accumulatedText = progress.remainingAccumulatedText
            continue
          }
          break
        }
        console.log("btnAi:", btnAi)
        applyAiTranslatingState(btnAi, {
          translatedText: progress.translatedText,
          translatedTextColor: twpConfig.get("aiTranslatedColor"),
        })
         // newLine mode: ensure AI translation color overrides Google translation color
        _applyAiColorToTranslatedElement(btnAi, twpConfig.get("aiTranslatedColor"));

        console.log("indexOfCloseTag:", progress.remainingAccumulatedText === null ? -1 : 0)

        if (progress.remainingAccumulatedText !== null) {
          accumulatedText = progress.remainingAccumulatedText
          console.log("accumulatedText is changed to:", accumulatedText)
          applyAiSuccessWithModeCheck(btnAi, {
            translatedTextColor: twpConfig.get("aiTranslatedColor"),
            tooltipText: "translated, click to translate again",
            titleText: null,
          }, aiModeActive, shouldApplyAiArrival(btnAi, arrivalEpoch))
           // newLine mode: ensure AI translation color overrides Google translation color
          _applyAiColorToTranslatedElement(btnAi, twpConfig.get("aiTranslatedColor"));
          _registerAiForShowOriginal(btnAi);
           // After page-level AI translation succeeds (streaming response complete), mark this URL in sessionStorage
          if (!isSelectedPanel) saveAiAppliedFlag();
           // replaceOriginal mode: AI translation start already hid original text nodes via display:none,
           // just keep them hidden here (nodes were already hidden in applyAiTranslatingState)
          // In-memory cache write.
          // Dual-span mode: AI text lives in aiSpan (translatedTextNode is googleSpan),
          // so read the AI text from aiSpan when present.
          // Q5 fix (cold external-op discard): an arrival that was display-discarded
          // (switch-away during the request) leaves the span EMPTY — caching that ""
          // poisoned every later AI request for the same text (cache-hit -> empty
          // apply -> nothing ever shows: button AI / content unchanged). Prefer the
          // parsed stream text whenever the DOM read-back carries nothing, and never
          // write an empty translation to either cache.
          const domReadBack = btnAi.aiSpan
            ? btnAi.aiSpan.textContent
            : (btnAi.translatedTextNode ? btnAi.translatedTextNode.textContent : "");
          const aiTextForCache = (domReadBack && domReadBack.trim().length > 0)
            ? domReadBack
            : (progress.translatedText || "");
          if (aiTextForCache && aiTextForCache.trim().length > 0) {
            aiCache.push({
              original: btnAi.sourceString,
              targetLanguage: targetLanguageCodeForAI,
              translated: aiTextForCache
            })
            // Persistent cache write (fire-and-forget, sourceLanguage defaults to "und")
            setCachedAiTranslation(
              "und", targetLanguageCodeForAI,
              configuredProviderId,
              getModelForProvider(configuredProviderId),
              getReasoningDepthForProvider(configuredProviderId),
              btnAi.sourceString,
              aiTextForCache
            );
          }
          settleBlock(btnAi);
          // Continue loop — there may be more blocks in the remainder.
        } else {
          // Incomplete block, wait for more stream data.
          break
        }

      } catch (e) {
        console.log("Response parsing error 2", e)
        break
      }
    }
  }
  let onError = (err) => {
    console.log("[AI-STATE] onError fired, calling setAiRenderState(error)")
    setAiRenderState("error")

    chrome.runtime.sendMessage({
      action: "recordNewRequestToOpenAI",
      result: "failed",
      timeStamp: Date.now()
    })

    openAiRateLimitCountDown = openAiRateLimitWaitingTime // Wait

     // Unified error message: if timeout, show "server response timeout"; otherwise show both code and message (if present)
    const errTxt = formatAiTranslationError(err)
    console.log(999999, err)
    // Toastify({
    //   text: errTxt,
    //   duration: 5000,
    //   newWindow: true,
    //   close: true,
    //   gravity: "top", // `top` or `bottom`
    //   position: "left", // `left`, `center` or `right`
    //   stopOnFocus: true, // Prevents dismissing of toast on hover
    //   style: {
    //     background: "linear-gradient(to bottom, red, darkred)",
    //     fontSize: "12px"
    //   },
    //   onClick: function () { } // Callback after click
    // }).showToast();

    toBeTranslated
      .filter(btnAi => btnAi.translationStatus != "translated")
      .map(btnAi => {
         // Persist error info to blockState for updateSingletonUI to restore tooltip on hover
        try { const st = btnAi._st(); if (st) st.errorMessage = errTxt; } catch (e) { console.warn("[DualTran] aiTranslateText failed", e); }
        applyAiErrorState(btnAi, {
          errorText: errTxt,
          translatedText: btnAi.classList && btnAi.classList.contains('dualtran-ai-selected-btn') ? errTxt : undefined,
          tooltipColor: "red",
          titleText: null,
        })
        settleBlock(btnAi)
      })

    if(showToastForError){
      showToast({ text: errTxt });
    }
  }
  let onFinished = () => {
     // AI response is complete; mark remaining unmatched queuing blocks as errors
     // (these blocks have no corresponding 译泽 tags in the AI response XML)
    let stuckCount = 0;
     // Diagnostic: log residual text to help troubleshoot AI response format issues
    if (accumulatedText && accumulatedText.trim().length > 0) {
      console.log("[AI-STATE] onFinished: residual accumulatedText (no matching <译泽> tags):",
        accumulatedText.trim().substring(0, 200));
    }
    toBeTranslated.forEach((btn) => {
      if (btn.translationStatus === "queuing") {
         // Uniformly apply error state (including visual markers) via applyAiErrorState,
         // to avoid UI inconsistency from only modifying status (e.g., red X only appearing on hover).
        const errTxt = accumulatedText && accumulatedText.trim().length > 0
          ? (chrome.i18n.getMessage("errorAiResponseNoTranslationTags") || "AI response did not contain expected translation tags")
          : (chrome.i18n.getMessage("errorAiNoResponse") || "No response from AI provider");
        try { const st = btn._st(); if (st) st.errorMessage = errTxt; } catch (e) { console.warn("[DualTran] aiTranslateText failed", e); }
        applyAiErrorState(btn, {
          errorText: errTxt,
          translatedText: btn.classList && btn.classList.contains('dualtran-ai-selected-btn') ? errTxt : undefined,
          tooltipColor: "red",
          titleText: null,
        });
        settleBlock(btn);
        stuckCount++;
      }
    });
    if (stuckCount > 0) {
      console.log("[AI-STATE] onFinished: marked " + stuckCount + " stuck blocks as translationError");
      setAiRenderState("error");
    } else {
      console.log("[AI-STATE] onFinished fired, calling setAiRenderState(success)")
      setAiRenderState("success")
    }
  }

  const controller = new AbortController();
  abortControllers.push(controller)
  const signal = controller.signal;
  translateWithAI(contentSequence, onMessage, onError, onFinished, signal, false, targetLanguageCodeForAI)
  return true
}

function countTokens(str) {
  let tokens = []
  try {
    tokens = encode(str)
  } catch (e) {
    console.error(e)
  }
  return tokens.length
}

function insertGlobalRule() {
   // Insert styles: 1. Remove height limits 2. Change element display to block
  var style = document.createElement("style");
  style.innerHTML = `
    .dualtran-hide{
      display: none
    }
    .unlimit-height.unlimit-height-2 {
      -webkit-line-clamp: unset !important; 
      max-height: unset !important; 
      height: auto !important;
    }
    .columnified {
      display: inline-flex !important; 
      flex-direction: column !important; 
    }
    .dualtran-inline-btn-group {
      position: absolute;
      left: 0%;
      margin-left: 6px;
      top: 160%;
      transform: translateY(-50%);
      display: inline-flex;
      flex-direction: row;
      gap: 4px;
      z-index: 99999;
      white-space: nowrap;
    }
    .dualtran-inline-google-btn {
      font-size: 12px;
      font-weight: 700;
      padding: 8px 10px;
      border-radius: 8px;
      cursor: pointer;
      border: 1px solid ${ENGINE_COLORS.google.border};
      white-space: nowrap;
      position: relative;
      background: ${ENGINE_COLORS.google.tint};
      color: ${ENGINE_COLORS.google.text};
      transition: all 0.2s ease;
      box-sizing: border-box;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .dualtran-inline-ai-btn {
      font-size: 12px;
      font-weight: 700;
      padding: 8px 10px;
      border-radius: 8px;
      cursor: pointer;
      border: 1px solid ${ENGINE_COLORS.ai.border};
      white-space: nowrap;
      position: relative;
      background: ${ENGINE_COLORS.ai.tint};
      color: ${ENGINE_COLORS.ai.text};
      transition: all 0.2s ease;
      box-sizing: border-box;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    /* Engine buttons are intent-only (plan 30 / #106): the old per-state
       decoration (grey loading / green success) is gone, so an AI button can
       never wear the Google color. Only the failure face keeps its own red. */
    .dualtran-inline-ai-btn.dualtran-ai-loading {
      background: ${ENGINE_COLORS.ai.tint};
      color: ${ENGINE_COLORS.ai.text};
      border-color: ${ENGINE_COLORS.ai.border};
    }
    .dualtran-inline-ai-btn.dualtran-ai-success {
      background: ${ENGINE_COLORS.ai.tint};
      color: ${ENGINE_COLORS.ai.text};
      border-color: ${ENGINE_COLORS.ai.border};
    }
    .dualtran-inline-ai-btn.dualtran-ai-error {
      background: #fef2f2;
      color: #dc2626;
      border-color: #fecaca;
    }
    .dualtran-inline-btn-spinner {
      display: inline-block;
      width: 10px;
      height: 10px;
      border: 2px solid currentColor;
      border-right-color: transparent;
      border-radius: 999px;
      animation: dualtranInlineBtnSpin 0.7s linear infinite;
      box-sizing: border-box;
      vertical-align: middle;
      margin-right: 3px;
    }
    @keyframes dualtranInlineBtnSpin {
      from { transform: rotate(0deg); }
      to { transform: rotate(360deg); }
    }
    .dualtran-ai-btn{
      margin-left:6px;
      position: relative;
      opacity: 1;
    }
    .dualtran-ai-btn:hover{
      cursor: pointer;
    }
    .dualtran-ai-tooltip{
      display: none;
      position: absolute;
      color: #1f2937; /* darker text for better contrast on light bg */
      font-size: 12px;
      background-color: #f3f4f6; /* lighter background */
      border: 1px solid #e5e7eb; /* subtle border to distinguish */
      padding: 4px 5px 5px 4px;
      border-radius: 6px;
      max-width: min(90vw, 600px);
      min-width: max-content;
      top: 30px;
      left: -50%;
      opacity: 1;
      z-index: 2147483647;
    }
    .dualtran-ai-btn:hover .dualtran-ai-tooltip{
      display: block;
    }
    .dualtran-ai-btn.dualtran-inline-ai-btn:hover {
      overflow: visible;
    }
    @media (hover: hover) and (pointer: fine) {
      .dualtran-inline-btn-group {
        opacity: 0;
        visibility: hidden;
        transition: opacity 0.2s, visibility 0.2s;
      }
      .dualtran-result-container:hover > .dualtran-inline-btn-group,
      .dualtran-result-container:hover .dualtran-inline-btn-group,
      .dualtran-inline-btn-group:hover {
        opacity: 1;
        visibility: visible;
      }
    }
    /* below is for styles for Toastify js 1.12.0*/
    .toastify {
      padding: 12px 20px;
      color: #fff;
      display: inline-block;
      box-shadow: 0 3px 6px -1px rgba(0, 0, 0, .12), 0 10px 36px -4px rgba(77, 96, 232, .3);
      background: -webkit-linear-gradient(315deg, #73a5ff, #5477f5);
      background: linear-gradient(135deg, #73a5ff, #5477f5);
      position: fixed;
      opacity: 0;
      transition: all .4s cubic-bezier(.215, .61, .355, 1);
      border-radius: 2px;
      cursor: pointer;
      text-decoration: none;
      max-width: calc(50% - 20px);
      z-index: 2147483647
    }
    
    .toastify.on {
      opacity: 1
    }
    
    .toast-close {
      background: 0 0;
      border: 0;
      color: #fff;
      cursor: pointer;
      font-family: inherit;
      font-size: 1em;
      opacity: .4;
      padding: 0 5px
    }
    
    .toastify-right {
      right: 15px
    }
    
    .toastify-left {
      left: 15px
    }
    
    .toastify-top {
      top: -150px
    }
    
    .toastify-bottom {
      bottom: -150px
    }
    
    .toastify-rounded {
      border-radius: 25px
    }
    
    .toastify-avatar {
      width: 1.5em;
      height: 1.5em;
      margin: -7px 5px;
      border-radius: 2px
    }
    
    .toastify-center {
      margin-left: auto;
      margin-right: auto;
      left: 0;
      right: 0;
      max-width: fit-content;
      max-width: -moz-fit-content
    }
    
    @media only screen and (max-width:360px) {
    
      .toastify-left,
      .toastify-right {
        margin-left: auto;
        margin-right: auto;
        left: 0;
        right: 0;
        max-width: fit-content
      }
    }
  `
  document.head.appendChild(style);
}
insertGlobalRule()

var backgroundTranslateSingleText
var pageTranslator = {};

/**
 * This mark cannot contain words, like <customskipword>12</customskipword>34
 *
 * Google will reorder as <customskipword>1234</customskipword>
 *
 * Under certain circumstances，Google broken the translation, returned startMark0 in some cases
 * */
const startMark = "@%";
const endMark = "#$";
const startMark0 = "@ %";
const endMark0 = "# $";

let currentIndex;
let compressionMap;


/**
 *  Replace matched keywords (from customDictionary) with special numbers before sending to translation engine. These keywords are filtered out (replaced with numbers).
 *  This allows users to customize translation terminology.
 *  Only effective for languages with spaces between words, such as English, French, etc. Not effective for languages without spaces like Chinese, Burmese, etc.
 *  Paired with handleCustomWords()
 * 
 *  Convert matching keywords to a string of special numbers to skip translation before sending to the translation engine.
 * 
 *  For English words, ignore case when matching.
 *
 *  But for the word "app" , We don't want to "Happy" also matched.
 *
 *  So we match only isolated words, by checking the two characters before and after the keyword.
 *
 *  But this will also cause this method to not work for Chinese, Burmese and other languages without spaces.
 * */
function filterKeywordsInText(textContext) {
  // a map
  let customDictionary = twpConfig.get("customDictionary");
  if (customDictionary.size > 0) {
    // reordering the map, we want to match the keyword "Spring Boot" first then the keyword "Spring"
    customDictionary = new Map(
      [...customDictionary.entries()].sort(
        (a, b) => String(b[0]).length - String(a[0]).length
      )
    );
    for (let keyWord of customDictionary.keys()) {
      while (true) {
        let index = textContext.toLowerCase().indexOf(keyWord);
        if (index === -1) {
          break;
        } else {
          textContext = removeExtraDelimiter(textContext);
          let previousIndex = index - 1;
          let nextIndex = index + keyWord.length;
          let previousChar =
            previousIndex === -1 ? "\n" : textContext.charAt(previousIndex);
          let nextChar =
            nextIndex === textContext.length
              ? "\n"
              : textContext.charAt(nextIndex);
          let placeholderText = "";
          let keyWordWithCase = textContext.substring(
            index,
            index + keyWord.length
          );
          if (
            isPunctuationOrDelimiter(previousChar) &&
            isPunctuationOrDelimiter(nextChar)
          ) {
            placeholderText =
              startMark + handleHitKeywords(keyWordWithCase, true) + endMark;
          } else {
            placeholderText = "#n%o#";
            for (let c of Array.from(keyWordWithCase)) {
              placeholderText += c;
              placeholderText += "#n%o#";
            }
          }
          let frontPart = textContext.substring(0, index);
          let backPart = textContext.substring(index + keyWord.length);
          textContext = frontPart + placeholderText + backPart;
        }
      }
      textContext = textContext.replaceAll("#n%o#", "");
    }
  }
  return textContext;
}

/**
 *  Replace matched keywords (from customDictionary) with special numbers in the translated result,
 *  Paired with filterKeywordsInText()
 * 
 *  handle the keywords in translatedText, replace it if there is a custom replacement value.
 *
 *  When encountering Google Translate reordering, the original text contains our mark, etc. , 
 *  we will catch these exceptions and call the text translation method to retranslate this section.
 */
async function handleCustomWords(
  translated,
  originalText,
  currentPageTranslatorService,
  currentTargetLanguage
) {
  try {
    const customDictionary = twpConfig.get("customDictionary");
    if (customDictionary.size > 0) {
      translated = removeExtraDelimiter(translated);
      translated = translated.replaceAll(startMark0, startMark);
      translated = translated.replaceAll(endMark0, endMark);

      while (true) {
        let startIndex = translated.indexOf(startMark);
        let endIndex = translated.indexOf(endMark);
        if (startIndex === -1 && endIndex === -1) {
          break;
        } else {
          let placeholderText = translated.substring(
            startIndex + startMark.length,
            endIndex
          );
          // At this point placeholderText is actually currentIndex , the real value is in compressionMap
          let keyWord = handleHitKeywords(placeholderText, false);
          if (keyWord === "undefined") {
            throw new Error("undefined");
          }
          let frontPart = translated.substring(0, startIndex);
          let backPart = translated.substring(endIndex + endMark.length);
          let customValue = customDictionary.get(keyWord.toLowerCase());
          customValue = customValue === "" ? keyWord : customValue;
          // Highlight custom words, make it have a space before and after it
          frontPart = isPunctuationOrDelimiter(
            frontPart.charAt(frontPart.length - 1)
          )
            ? frontPart
            : frontPart + " ";
          backPart = isPunctuationOrDelimiter(backPart.charAt(0))
            ? backPart
            : " " + backPart;
          translated = frontPart + customValue + backPart;
        }
      }
    }
  } catch (e) {
    try {
      return await backgroundTranslateSingleText(
        currentPageTranslatorService,
        currentTargetLanguage,
        originalText
      );
    } catch (translationError) {
      // Plan 118 / P3: the single-text path now rejects on engine failure.
      // Custom-word substitution is best-effort; fall back to the already
      // available page translation instead of rejecting the block writer.
      console.warn("[DualTran] custom words fallback translation failed:", translationError?.message || translationError);
      return translated;
    }
  }

  return translated;
}

/**
 * Store the keyword in the Map and return the index or Extract keywords by index
 * @param {*} value keyword
 * @param {boolean} mode True : Store the keyword in the Map and return the index; False : Extract keywords by index
 * @returns 
 */
function handleHitKeywords(value, mode) {
  // Store the keyword in the Map and return the index;
  if (mode) {
    if (currentIndex === undefined) {
      currentIndex = 1;
      compressionMap = new Map();
      compressionMap.set(currentIndex, value);
    } else {
      compressionMap.set(++currentIndex, value);
    }
    return String(currentIndex);
  }
  // Extract keywords by index
  else {
    return String(compressionMap.get(Number(value)));
  }
}

/**
 * Whether the character is punctuation or a separator
 * any kind of punctuation character (including international e.g. Chinese and Spanish punctuation), and spaces, newlines
 *
 * source: https://github.com/slevithan/xregexp/blob/41f4cd3fc0a8540c3c71969a0f81d1f00e9056a9/src/addons/unicode/unicode-categories.js#L142
 *
 * note: XRegExp unicode output taken from http://jsbin.com/uFiNeDOn/3/edit?js,console (see chrome console.log), then converted back to JS escaped unicode here http://rishida.net/tools/conversion/, then tested on http://regexpal.com/
 *
 * suggested by: https://stackoverflow.com/a/7578937
 *
 * added: extra characters like "$", "\uFFE5" [yen symbol], "^", "+", "=" which are not consider punctuation in the XRegExp regex (they are currency or mathmatical characters)
 *
 * added: Chinese Punctuation: \u3002|\uff1f|\uff01|\uff0c|\u3001|\uff1b|\uff1a|\u201c|\u201d|\u2018|\u2019|\uff08|\uff09|\u300a|\u300b|\u3010|\u3011|\u007e
 *
 * added: special html space symbol: &nbsp; &ensp; &emsp; &thinsp; &zwnj; &zwj; -> \u00A0|\u2002|\u2003|\u2009|\u200C|\u200D
 * @see https://stackoverflow.com/a/21396529/19616126
 * */
function isPunctuationOrDelimiter(str) {
  if (typeof str !== "string") return false;
  if (str === "\n" || str === " ") return true;
  const regex =
    /[\$\uFFE5\^\+=`~<>{}\[\]|\u00A0|\u2002|\u2003|\u2009|\u200C|\u200D|\u3002|\uff1f|\uff01|\uff0c|\u3001|\uff1b|\uff1a|\u201c|\u201d|\u2018|\u2019|\uff08|\uff09|\u300a|\u300b|\u3010|\u3011|\u007e!-#%-\x2A,-/:;\x3F@\x5B-\x5D_\x7B}\u00A1\u00A7\u00AB\u00B6\u00B7\u00BB\u00BF\u037E\u0387\u055A-\u055F\u0589\u058A\u05BE\u05C0\u05C3\u05C6\u05F3\u05F4\u0609\u060A\u060C\u060D\u061B\u061E\u061F\u066A-\u066D\u06D4\u0700-\u070D\u07F7-\u07F9\u0830-\u083E\u085E\u0964\u0965\u0970\u0AF0\u0DF4\u0E4F\u0E5A\u0E5B\u0F04-\u0F12\u0F14\u0F3A-\u0F3D\u0F85\u0FD0-\u0FD4\u0FD9\u0FDA\u104A-\u104F\u10FB\u1360-\u1368\u1400\u166D\u166E\u169B\u169C\u16EB-\u16ED\u1735\u1736\u17D4-\u17D6\u17D8-\u17DA\u1800-\u180A\u1944\u1945\u1A1E\u1A1F\u1AA0-\u1AA6\u1AA8-\u1AAD\u1B5A-\u1B60\u1BFC-\u1BFF\u1C3B-\u1C3F\u1C7E\u1C7F\u1CC0-\u1CC7\u1CD3\u2010-\u2027\u2030-\u2043\u2045-\u2051\u2053-\u205E\u207D\u207E\u208D\u208E\u2329\u232A\u2768-\u2775\u27C5\u27C6\u27E6-\u27EF\u2983-\u2998\u29D8-\u29DB\u29FC\u29FD\u2CF9-\u2CFC\u2CFE\u2CFF\u2D70\u2E00-\u2E2E\u2E30-\u2E3B\u3001-\u3003\u3008-\u3011\u3014-\u301F\u3030\u303D\u30A0\u30FB\uA4FE\uA4FF\uA60D-\uA60F\uA673\uA67E\uA6F2-\uA6F7\uA874-\uA877\uA8CE\uA8CF\uA8F8-\uA8FA\uA92E\uA92F\uA95F\uA9C1-\uA9CD\uA9DE\uA9DF\uAA5C-\uAA5F\uAADE\uAADF\uAAF0\uAAF1\uABEB\uFD3E\uFD3F\uFE10-\uFE19\uFE30-\uFE52\uFE54-\uFE61\uFE63\uFE68\uFE6A\uFE6B\uFF01-\uFF03\uFF05-\uFF0A\uFF0C-\uFF0F\uFF1A\uFF1B\uFF1F\uFF20\uFF3B-\uFF3D\uFF3F\uFF5B\uFF5D\uFF5F-\uFF65]+/g;
  return regex.test(str);
}

/**
 * Remove useless newlines, spaces inside, which may affect our semantics
 * */
function removeExtraDelimiter(textContext) {
  textContext = textContext.replaceAll("\n", " ");
  textContext = textContext.replace(/  +/g, " ");
  return textContext;
}

/**
 * Write debug information to the content-script console.
 *
 * The earlier page-world injection approach made the message easier to see in
 * DevTools, but it also triggered CSP violations on strict pages. Keeping the
 * log inside the isolated world preserves diagnostics without breaking sites.
 *
 * @param {"log"|"error"} level — "error" routes to console.error; any other value falls back to console.log
 * @param {string} marker
 * @param {*} payload
 * @returns {void}
 */
function emitDualTranDebugLog(level, marker, payload) {
  if (level === "error") {
    console.error(marker, payload);
    return;
  }
  console.log(marker, payload);
}

/**
 * Request background to translate a node list
 *  
 * @param {*} translationService 
 * @param {*} targetLanguage 
 * @param {*} sourceArray2d 
 * @param {*} dontSortResults  // true: maintain original HTML node order; false: use translated node order
 * @returns 
 */
function backgroundTranslateHTML(
  translationService,
  targetLanguage,
  sourceArray2d,
  dontSortResults
) {
  return new Promise((resolve, reject) => {
    emitDualTranDebugLog("log", "[DualTran][TranslateHTMLRequestStart]", {
      translationService,
      targetLanguage,
      dontSortResults,
      pieceCount: Array.isArray(sourceArray2d) ? sourceArray2d.length : 0,
      requestPreview: Array.isArray(sourceArray2d)
        ? sourceArray2d.slice(0, 5).map((row) => row.join(" ").slice(0, 160))
        : [],
    });
    chrome.runtime.sendMessage(
      {
        action: "translateHTML",
        translationService,
        targetLanguage,
        sourceArray2d,
        dontSortResults,
      },
      (response) => {
        if (chrome.runtime.lastError) {
          emitDualTranDebugLog("error", "[DualTran][TranslateHTMLRuntimeError]", {
            translationService,
            targetLanguage,
            dontSortResults,
            message: chrome.runtime.lastError.message,
            requestPreview: sourceArray2d.slice(0, 5).map((row) => row.join(" ").slice(0, 160)),
          });
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }
        if (response === undefined) {
          emitDualTranDebugLog("error", "[DualTran][TranslateHTMLUndefinedResponse]", {
            translationService,
            targetLanguage,
            dontSortResults,
            requestPreview: sourceArray2d.slice(0, 5).map((row) => row.join(" ").slice(0, 160)),
          });
          reject(new Error("No translation response received"));
          return;
        }
        emitDualTranDebugLog("log", "[DualTran][TranslateHTMLResponse]", {
          translationService,
          targetLanguage,
          dontSortResults,
          isArray: Array.isArray(response),
          topLevelLength: Array.isArray(response) ? response.length : null,
          firstRowLength: Array.isArray(response) && Array.isArray(response[0]) ? response[0].length : null,
        });
        resolve(response);
      }
    );
  });
}

/**
 * Request background to translate node list with per-piece failure truth
 * (plan 118 / P3). Resolves `{ results, outcomes }`; legacy array responses
 * are treated as "all complete" so an older SW cannot break the page.
 */
function backgroundTranslateHTMLDetailed(
  translationService,
  targetLanguage,
  sourceArray2d,
  dontSortResults
) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(
      {
        action: "translateHTMLDetailed",
        translationService,
        targetLanguage,
        sourceArray2d,
        dontSortResults,
      },
      (response) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }
        if (response === undefined) {
          reject(new Error("No translation response received"));
          return;
        }
        if (Array.isArray(response)) {
          resolve({ results: response, outcomes: null });
          return;
        }
        resolve({
          results: Array.isArray(response.results) ? response.results : [],
          outcomes: Array.isArray(response.outcomes) ? response.outcomes : null,
        });
      }
    );
  });
}

/**
 * Request background to translate an attribute text list
 * 
 * @param {*} translationService 
 * @param {*} targetLanguage 
 * @param {*} sourceArray 
 * @returns 
 */
function backgroundTranslateText(
  translationService,
  targetLanguage,
  sourceArray
) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(
      {
        action: "translateText",
        translationService,
        targetLanguage,
        sourceArray,
      },
      (response) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }
        if (response === undefined) {
          reject(new Error("No translation response received"));
          return;
        }
        resolve(response);
      }
    );
  });
}

/**
 * Request background to translate an attribute text list with per-item
 * failure truth (plan 118 / P3).
 */
function backgroundTranslateTextDetailed(
  translationService,
  targetLanguage,
  sourceArray
) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(
      {
        action: "translateTextDetailed",
        translationService,
        targetLanguage,
        sourceArray,
      },
      (response) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }
        if (response === undefined) {
          reject(new Error("No translation response received"));
          return;
        }
        if (Array.isArray(response)) {
          resolve({ results: response, outcomes: null });
          return;
        }
        resolve({
          results: Array.isArray(response.results) ? response.results : [],
          outcomes: Array.isArray(response.outcomes) ? response.outcomes : null,
        });
      }
    );
  });
}

/**
 * Request background to translate a single string (used for title translation or selected-text translation)
 * 
 * @param {*} translationService 
 * @param {*} targetLanguage 
 * @param {*} source a string to be translated
 * @returns 
 */
backgroundTranslateSingleText = function (
  translationService,
  targetLanguage,
  source
) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(
      {
        // Plan 118 / P3: detailed variant carries the engine outcome; a
        // failed Google request must reject, not resolve as "".
        action: "translateSingleTextDetailed",
        translationService,
        targetLanguage,
        source,
      },
      (response) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }
        if (response === undefined) {
          reject(new Error("No translation response received"));
          return;
        }
        if (typeof response === "string") {
          resolve(response);
          return;
        }
        if (response?.outcome?.status === "error") {
          reject(new Error(response.outcome.errorMessage || "Translation failed"));
          return;
        }
        resolve(typeof response?.result === "string" ? response.result : "");
      }
    );
  });
}

/**
 * Get the tab hostname
 * @returns 
 */
function getTabHostName() {
  return new Promise((resolve) =>
    chrome.runtime.sendMessage({ action: "getTabHostName" }, (result) =>
      resolve(result)
    )
  );
}

Promise.all([twpConfig.onReady(), getTabHostName()]).then(function (_) {
  console.log("pageTranslator.js promise.all is resolved")

  const tabHostName = _[1];
   // inline text
  const htmlTagsInlineText = [
    "#text",
    "a",
    "abbr",
    "acronym",
    "b",
    "bdo",
    "big",
    "cite",
    "code",
    "dfn",
    "em",
    "i",
    "label",
    "q",
    "s",
    "small",
    "span",
    "strong",
    "sub",
    "sup",
    "u",
    "tt",
    "var",
    "mark"
  ];

   // Non-translatable inline elements. If the original text sent to Google is missing some inline elements, the translation quality will suffer. So we send all inline elements for translation (but when adding to translated, we still use the pre-translation original text). Therefore, this array is left empty.
  const htmlTagsInlineIgnore = []

   // Non-translatable block elements
  const htmlTagsNoTranslate = ["title", "script", "style", "textarea", "translated", "noscript"];

  if (twpConfig.get("translateTag_pre") !== "yes") {
    htmlTagsInlineIgnore.push("pre");
  }

   // Listen for config changes and reflect them in the htmlTagsInlineIgnore memory variable in real time
  twpConfig.onChanged((name, newvalue) => {
    switch (name) {
       // Whether to translate content inside <pre> tags
      case "translateTag_pre":
        const index = htmlTagsInlineIgnore.indexOf("pre");
        if (index !== -1) {
          htmlTagsInlineIgnore.splice(index, 1);
        }
        if (newvalue !== "yes") {
          htmlTagsInlineIgnore.push("pre");
        }
        break;
    }
  });

  // Pieces are a set of nodes separated by inline tags that form a sentence or paragraph.
  let piecesToTranslate = [];
  let isDynamicTranslating = false; // guard against concurrent translateDynamically calls
   // Original language of the page
  let originalTabLanguage = "und";
   // Current language of the page
  let currentPageLanguage = "und";
   // Page language state (original/translated)
  let pageLanguageState = "original"; // "original" or "translated"
  /**
   * Current page-level intent (plan 30 / Q4d): new blocks register with the
   * page's live intent so incremental content matches what the user asked
   * for. Single derivation source (intentDerivation.derivePageIntent — plan 51;
   * previously mirrored uiStateStore.deriveIntentUi): the engine mirrors drive
   * it — no dependency on the floating button.
   */
  // [intent-gate:page-intent-derive]
  function currentPageIntentMode() {
    return derivePageIntent({ pageLanguageState, aiRenderState, aiModeActive });
  }
   // Current target language. Initially loaded from config; when the user changes the target language during use, currentTargetLanguage updates accordingly
  currentTargetLanguage = twpConfig.get("targetLanguage");
   // Translation service engine (google/yandex)
  let currentPageTranslatorService = twpConfig.get("pageTranslatorService");
   // Google returns translations with HTML node order different from the original for fluency.
   // You can choose to re-sort (dontSortResults === false) to display in original HTML node order, which better matches the original layout, but may reduce fluency (e.g. in languages like Chinese where word order differs significantly from English).
   // Or set to not re-sort (dontSortResults === true) to display in Google's order, which is more fluent but the layout may be incorrect
  let dontSortResults =
    twpConfig.get("dontSortResults") == "yes" ? true : false;
  let fooCount = 0;

  let originalPageTitle;
   // Attributes to translate (e.g., placeholder, etc.)
  let attributesToTranslate = [];
   // Periodic translation of new nodes (using setInterval)
  let translateNewNodesTimerHandler;
   // New nodes (added by mutationObserver)
  let newNodes = [];
   // Removed nodes (removed by mutationObserver)
  let removedNodes = [];
   // Text nodes the SITE rewrote in place (characterData mutations, e.g. x.com
   // "Show more" expanding a truncated post). Tracked separately from newNodes so
   // updatePiecesToTranslateWithNewNodes can tell "site updated existing text"
   // apart from "new node appeared" — the node identity is unchanged, so the
   // normal new-piece dedupe would swallow the update. Consumed and cleared on
   // every updatePiecesToTranslateWithNewNodes tick.
  const hostUpdatedTextNodes = new Set();
   // Attribute-channel counterpart (#98 follow-up): the site rewrote a
   // translatable attribute (placeholder/alt/title/value) on an EXISTING
   // element. element → Set<attrName>, consumed and cleared on every
   // updatePiecesToTranslateWithNewNodes tick. Without this channel a site
   // update of an attribute after translation is never re-translated — the
   // same user-visible family as the x.com "Show more" escape, one level up.
  const hostUpdatedAttributes = new Map();
   // Freshness guard bookkeeping (#98): consecutive stale drops per source node.
   // A node whose text keeps changing between request dispatch and response
   // (live counters, ticking clocks) must not spin the request loop forever —
   // after STALE_DROP_LIMIT consecutive drops the result is accepted anyway.
  const staleDropCounts = new WeakMap();
  const STALE_DROP_LIMIT = 2;
   // Attribute-channel counterpart of staleDropCounts (#98 follow-up):
   // element → Map<attrName, consecutive stale drops>. After
   // STALE_DROP_LIMIT drops the result is accepted anyway, so a site that
   // rewrites an attribute faster than the request round-trip cannot spin
   // the loop forever.
  const attrStaleDropCounts = new WeakMap();

   // NOTE: nodesToRestore is declared at module top level (hoisted) so the
   // module-level hover-button handlers can access it. Do not redeclare here.



  /**
    * Check if a node is a descendant of a <translated> element.
    * Walks up the entire ancestor chain, not just the immediate parent.
    * This prevents AI translation output (text inside aiSpan/googleSpan within
    * <translated>) from being picked up by the MutationObserver as new content
    * to translate, which would cause duplicate <translated> elements.
   */
  function isDescendantOfTranslated(node) {
    let parent = node.parentNode;
    while (parent && parent !== document) {
      if (parent.nodeName && parent.nodeName.toLowerCase() === "translated") {
        return true;
      }
      parent = parent.parentNode;
    }
    return false;
  }

  /**
   * Check if a node was generated by DualTran itself (not page content).
   * Used by the MutationObserver to filter out DualTran-generated DOM changes
   * so they are not fed back into the translation engine as "new content".
   *
   * Currently detects:
   * - .dualtran-aitranslatedtext-replacemode: AI translation result span (replaceOriginal mode)
   * - .dualtran-block-indicator: loading spinner / error icon
   * - .dualtran-block-badge / .dualtran-block-btn-row / .dualtran-block-btn: always-visible
   *   paragraph controls (#171)
   * - .dualtran-toast: toast root from contentScript/toast.js (never page content)
   * - [data-dualtran-encapsulated]: <font> wrapper from encapsulateTextNode (showOriginal)
   *
   * @param {Node} node
   * @returns {boolean}
   */
  function isDualTranGeneratedNode(node) {
    return node.nodeType === 1 && (
      node.classList?.contains("dualtran-aitranslatedtext-replacemode") ||
      node.classList?.contains("dualtran-block-indicator") ||
      node.classList?.contains("dualtran-block-badge") ||
      node.classList?.contains("dualtran-block-btn-row") ||
      node.classList?.contains("dualtran-block-btn") ||
      node.classList?.contains("dualtran-toast") ||
      node.hasAttribute?.("data-dualtran-encapsulated")
    );
  }

  /**
    * Update newNodes and removedNodes arrays in real time
    * Principle: Create a MutationObserver instance, continuously adding new nodes to newNodes array and removed nodes to removedNodes array
   */
   const mutationObserver = new MutationObserver(handleObserverMutations);

  /**
    * MutationObserver callback — classifies each queued DOM change (#98).
    * Extracted to a named function so tests can drive it deterministically.
    *
    * @param {MutationRecord[]} mutations
   */
  function handleObserverMutations(mutations) {
    const tmpNewNodes = [];
    mutations.forEach((mutation) => {
       // characterData mutations: text changed inside an EXISTING text node.
       // Two sources must be told apart (#98):
       //   1. The extension itself writing a translation result into a page text
       //      node (newLine replace path, AI state writes, block restore/switch).
       //      These must NOT re-enter the pipeline (feedback loop guarded by #16).
       //   2. The SITE rewriting page text in place — e.g. x.com "Show more"
       //      expanding a truncated post via React nodeValue assignment. These
       //      updates MUST be re-translated, otherwise expanded content stays in
       //      the source language.
       // Classification is by value: if the node's current data equals the value
       // the extension last wrote there, it is a self-write; anything else is a
       // host update. Value comparison (not mere membership) matters: a later
       // SITE write to the same node produces a different value and must still
       // count as a host mutation (same semantics as read-frog's
       // wasCharacterDataChangeExtensionDriven).
       if (mutation.type === "characterData") {
        const target = mutation.target;
        if (target.nodeType !== 3) return;
        // Rewrite that leaves the text unchanged (React re-renders commonly
        // reassign identical values): not new content, nothing to re-translate.
        if (mutation.oldValue === target.data) return;
        if (isExtensionWrittenText(target)) return;
        // Defense in depth: text inside <translated> or any DualTran-generated
        // element is extension output, never page content.
        if (isDescendantOfTranslated(target)) return;
        const targetEl = target.nodeType === 3 ? target.parentElement : target;
        if (targetEl && isDualTranGeneratedNode(targetEl)) return;
        hostUpdatedTextNodes.add(target);
        return;
       }
       // attribute mutations (#98 follow-up, attribute channel): the site
       // rewrote a translatable attribute on an EXISTING element (lazy
       // placeholder swap, dynamic alt/title/value update). Same two-source
       // classification as characterData: value comparison against the
       // extension's own last write decides self-write vs host update.
       if (mutation.type === "attributes") {
        const target = mutation.target;
        if (target.nodeType !== 1) return;
        const attrName = mutation.attributeName;
        if (!attrName) return;
        // Rewrite that leaves the value unchanged (React re-renders commonly
        // reassign identical values): nothing new to translate.
        if (mutation.oldValue === target.getAttribute(attrName)) return;
        // The extension's own write (translateAttributes) — must not re-enter
        // the pipeline (attribute-channel twin of the #16 feedback loop).
        if (isExtensionWrittenAttribute(target, attrName)) return;
        // Defense in depth: attributes of extension-generated elements are
        // extension output, never page content.
        if (isDescendantOfTranslated(target) || isDualTranGeneratedNode(target)) return;
        // Honor the same opt-outs the scan honors.
        if (target.closest && target.closest(".notranslate, [translate=\"no\"]")) return;
        if (target.isContentEditable) return;
        if (!hostUpdatedAttributes.has(target)) hostUpdatedAttributes.set(target, new Set());
        hostUpdatedAttributes.get(target).add(attrName);
        return;
       }
       // New nodes: if a block-level element belonging to translatable tags, add to local tmpNewNodes array
       mutation.addedNodes.forEach((addedNode) => {
        const nodeName = addedNode.nodeName.toLowerCase();
        // A text node created by one of the extension's own element writes
        // (el.textContent = ...) is not page content either — skip it when its
        // value matches what the extension last wrote (#98).
        if (addedNode.nodeType === 3 && isExtensionWrittenText(addedNode)) return;
        // Skip nodes inside <head> (title/meta/script/style). The observer
        // watches document.documentElement (bug 2026-09-10: Turbo replaces
        // the <body> ELEMENT, so a body-scoped observer dies with it), which
        // also sees <head> mutations — <title> text nodes would otherwise be
        // picked up as new content and get a <translated> element appended
        // inside <title> (feedback loop: 19 → 20 translated elements).
        if (document.head && document.head.contains(addedNode)) return;
        if (nodeName.toLowerCase() !== "translated" && !isDescendantOfTranslated(addedNode)) {
          // Skip DualTran-generated elements in replaceOriginal mode.
          // Without this filter, the MutationObserver picks these up as "new content"
          // and feeds them back into translateResults, creating duplicate translated elements.
          if (isDualTranGeneratedNode(addedNode)) {
            return;
          }
          if (htmlTagsNoTranslate.indexOf(nodeName) == -1) {
            if (htmlTagsInlineText.indexOf(nodeName) == -1) {
              if (htmlTagsInlineIgnore.indexOf(nodeName) == -1) {
                tmpNewNodes.push(addedNode);
              }
            } else {
              // Inline text element (span, a, b, etc.): add for re-scanning
              // so lazily-loaded content (like X/Twitter "show more") gets translated.
              tmpNewNodes.push(addedNode);
            }
          }
        }
      });

       // Add removed nodes to removedNodes array
      mutation.removedNodes.forEach((removedNode) => {
        removedNodes.push(removedNode);
      });
    });

     // If tmpNewNodes array elements are not in newNodes array, push them into newNodes array
    tmpNewNodes.forEach((node) => {
      if (newNodes.indexOf(node) == -1) {
        newNodes.push(node);
      }
    });
  }

  /**
    * Update piecesToTranslate array every 2 seconds (based on newNodes information)
   */
  function updatePiecesToTranslateWithNewNodes() {
    let hasNewPieces = false;
    try {
      newNodes.forEach((nn) => {
        if (removedNodes.indexOf(nn) != -1) return;

        // Skip DualTran-generated wrappers picked up by the scanner.
        // In replaceOriginal mode with showOriginal enabled, encapsulateTextNode
        // creates <font data-dualtran-encapsulated> elements inside the source
        // container; text written into them (element.textContent = ...) surfaces
        // as their text child. Both must not re-enter the pipeline or the
        // feedback loop repeats (issue #16).
        // NOTE (#98): this used to skip EVERYTHING inside
        // .dualtran-result-container, but in replaceOriginal mode that class
        // sits on the SOURCE container — the blanket skip also swallowed SITE
        // updates (e.g. x.com "Show more" replacing the truncated span), so the
        // expanded text was never translated. Classify by the generated marker
        // instead of by container ancestry.
        {
          const checkNode = nn.nodeType === 3 ? nn.parentElement : nn;
          if (checkNode && isDualTranGeneratedNode(checkNode)) {
            return;
          }
        }

         // Get pieces from each new node
        let newPiecesToTranslate = getPiecesToTranslate(nn);

         // Attribute channel (#98 follow-up): a NEW element carrying a
         // translatable attribute (dynamic form fields, lazily inserted img)
         // must have that attribute collected too. The initial scan runs
         // getAttributesToTranslate() once at translatePage time; without this
         // the attribute of an injected element is never translated.
        {
          const attrRoot = nn.nodeType === 3 ? nn.parentElement : nn;
          if (attrRoot && attrRoot.nodeType === 1) {
            const newAttrs = getAttributesToTranslate(attrRoot);
            for (const ati of newAttrs) {
              const tracked = attributesToTranslate.some(
                (existing) => existing.node === ati.node && existing.attrName === ati.attrName
              );
              if (!tracked) {
                attributesToTranslate.push(ati);
                hasNewPieces = true;
              }
            }
          }
        }

         // Check if piecesToTranslate array already contains the newly obtained piece; if not, push it into piecesToTranslate array
        for (const i in newPiecesToTranslate) {
          const newNodes = newPiecesToTranslate[i].nodes;
          let finded = false;

          for (const ntt of piecesToTranslate) {
            if (ntt.nodes.some((n1) => newNodes.some((n2) => n1 === n2))) {
              finded = true;
            }
          }

          if (!finded) {
            piecesToTranslate.push(newPiecesToTranslate[i]);
            hasNewPieces = true;
          }
        }
      });

       // Site rewrote existing text in place (characterData, e.g. x.com "Show
       // more" expanding a truncated post via React nodeValue assignment). The
       // node identity is unchanged, so the new-piece dedupe above cannot notice
       // the update — handle these explicitly:
       //   1. A piece already references the node → mark it for re-translation
       //      (isTranslated=false). The pipeline re-reads node.textContent at
       //      request time, so the expanded text gets translated and the stale
       //      truncated translation is overwritten in place (newLine) or written
       //      back over the source node (replaceOriginal).
       //   2. No piece references it (e.g. the node was empty during the first
       //      scan) → re-scan the node so it enters the pipeline like new content.
      for (const tn of hostUpdatedTextNodes) {
        let referenced = false;
        for (const ntt of piecesToTranslate) {
          if (ntt.nodes && ntt.nodes.some((n) => n === tn)) {
            referenced = true;
            if (ntt.isTranslated) {
              ntt.isTranslated = false;
              hasNewPieces = true;
            }
          }
        }
        if (referenced) continue;

        // Honor the same opt-outs the full-page scan honors, so a site write
        // inside a notranslate/editable region stays untranslated.
        const parentEl = tn.parentElement;
        if (parentEl && parentEl.closest && parentEl.closest(".notranslate, [translate=\"no\"]")) continue;
        if (parentEl && parentEl.isContentEditable) continue;

        const newPiecesToTranslate = getPiecesToTranslate(tn);
        for (const i in newPiecesToTranslate) {
          const candidateNodes = newPiecesToTranslate[i].nodes;
          const finded = piecesToTranslate.some((ntt) =>
            ntt.nodes && candidateNodes.some((n2) => ntt.nodes.some((n1) => n1 === n2))
          );
          if (!finded) {
            piecesToTranslate.push(newPiecesToTranslate[i]);
            hasNewPieces = true;
          }
        }
      }
       // Site rewrote a translatable attribute on an existing element
       // (#98 follow-up, attribute channel). Merge into attributesToTranslate:
       // an already-tracked (element, attr) pair is reset for re-translation;
       // an untracked pair enters the pipeline like newly discovered content.
       if (hostUpdatedAttributes.size > 0) {
        for (const [el, attrNames] of hostUpdatedAttributes) {
          for (const attrName of attrNames) {
            const freshEntries = getAttributesToTranslate(el).filter(
              (ati) => ati.node === el && ati.attrName === attrName
            );
            if (freshEntries.length === 0) continue; // attribute gone / now empty / opted out
            const fresh = freshEntries[0];
            const existing = attributesToTranslate.find(
              (ati) => ati.node === el && ati.attrName === attrName
            );
            if (existing) {
              // Site wrote a different value than the one we translated →
              // requeue. `original` becomes the site's current value so
              // restorePage puts back the latest site text, not a stale one.
              existing.original = fresh.original;
              existing.isTranslated = false;
            } else {
              attributesToTranslate.push(fresh);
            }
          }
        }
       }
    } catch (e) {
      console.error(e);
    } finally {
      newNodes = [];
      removedNodes = [];
      hostUpdatedTextNodes.clear();
      hostUpdatedAttributes.clear();
    }
    // Trigger translation for newly discovered pieces
    // But not if translateDynamically() is already running (prevents duplicate translations)
    if (hasNewPieces) {
      // Plan 118 / P1: dynamic pieces get their block at scan time too, so AI
      // can translate them even if the Google request for this batch fails.
      registerSourceBlocks(piecesToTranslate);
    }
    if (hasNewPieces && !isDynamicTranslating) {
      translateDynamically();
    }
  }

  /**
    * Use the observer instance to observe the entire document, i.e., listen for all node changes in document.body tree, update newNodes in real time, and push appropriate newNodes into piecesToTranslate array every 2 seconds
   */
  function enableMutatinObserver() {
    disableMutatinObserver();

    if (twpConfig.get("translateDynamicallyCreatedContent") == "yes") {
       // Set up timer: push new nodes into piecesToTranslate array every 2 seconds
      translateNewNodesTimerHandler = setInterval(updatePiecesToTranslateWithNewNodes, 2000);
       // Listen for document updates in real time.
       // CRITICAL (bug 2026-09-10): observe getObserverRoot() (document.documentElement),
       // NOT document.body. Real Turbo Drive (GitHub) replaces the <body> ELEMENT
       // itself on back-nav (verified live: document.body !== oldBody after
       // goBack). An observer on the old body goes dead with it — dynamically
       // created content (and the fresh body after Turbo back-nav) is never
       // picked up, so Google translation does not auto-restore. The <html>
       // element survives Turbo navigation (verified live), so observing it
       // with subtree:true catches body replacement via childList mutations.
       mutationObserver.observe(getObserverRoot(), {
        childList: true,
        characterData: true,
        // oldValue lets the callback drop re-writes that leave the text
        // unchanged (React re-renders often reassign identical values) — a
        // no-op must not trigger a re-translation (#98).
        characterDataOldValue: true,
        // Attribute channel (#98 follow-up): without `attributes` a site that
        // updates placeholder/alt/title/value after translation is invisible
        // to the observer, so the updated attribute is never re-translated.
        // attributeOldValue lets the callback drop identical-value writes and
        // classify extension self-writes by value (same semantics as the
        // characterData branch).
        attributes: true,
        attributeOldValue: true,
        attributeFilter: ["placeholder", "alt", "title", "value"],
        subtree: true,
      });
    }
  }

  /**
    * Disconnect the observer instance from the entire document; cancel the periodic translator
   */
  function disableMutatinObserver() {
    clearInterval(translateNewNodesTimerHandler);
    newNodes = [];
    removedNodes = [];
    hostUpdatedTextNodes.clear();
     // Disconnect listener
    mutationObserver.disconnect();
     // Besides using callback functions, we can also use takeRecords to actively pull all pending notifications from the notification queue. This action clears all notifications.
    mutationObserver.takeRecords();
  }

  let pageIsVisible = document.visibilityState == "visible";
  // this causes parts of youtube not to be translated
  // new IntersectionObserver(entries => {
  //         if (entries[0].isIntersecting && document.visibilityState == "visible") {
  //             pageIsVisible = true
  //         } else {
  //             pageIsVisible = false
  //         }

  //         if (pageIsVisible && pageLanguageState === "translated") {
  //             enableMutatinObserver()
  //         } else {
  //             disableMutatinObserver()
  //         }
  //     }, {
  //         root: null
  //     })
  //     .observe(document.body)

  /**
    * Monitor page visibility. When the page is visible, enable the mutationObserver to watch the page; otherwise disable it.
   */
  const handleVisibilityChange = function () {
    if (document.visibilityState == "visible") {
      pageIsVisible = true;
    } else {
      pageIsVisible = false;
    }

    if (pageIsVisible && pageLanguageState === "translated") {
      enableMutatinObserver();
    } else {
      disableMutatinObserver();
    }
  };
  document.addEventListener("visibilitychange", handleVisibilityChange, false);

  /**
    * Handle bfcache (back/forward cache) restore events.
    * When a page is restored from bfcache, the JavaScript heap state is preserved, but dynamic content may have been
    * re-fetched by the page's JavaScript. Google translations have cache so they can be re-applied to new DOM nodes,
    * but AI translations have no cache — causing the AI button to claim a stale success state,
    * while the actual page has no AI translations (only Google translations remain).
   *
    * Re-evaluate AI render state immediately on bfcache restore to correct stale states.
   *
    * For non-bfcache pageshow events (full page reload),
    * check sessionStorage for an AI translation marker,
    * and if present, set shouldForceAiAfterPageTranslation so subsequent auto-translations include AI.
   */
  const handlePageShow = function (event) {
    if (event.persisted) {
      console.log("[AI-STATE] page restored from bfcache, re-evaluating AI render state");
      updateAiRenderStateInternal();
    } else {
       // Non-bfcache restore (full page load): check if AI translation state needs to be restored
      if (checkAiAppliedFlag()) {
        // [intent-gate:flag-restore-handlers]
        console.log("[AI-STATE] pageshow (non-bfcache): restoring shouldForceAiAfterPageTranslation");
        shouldForceAiAfterPageTranslation = true;
        setAiRenderState("loading");
      }
    }
  };
  window.addEventListener("pageshow", handlePageShow, false);

  /**
    * Handle popstate events (browser back/forward buttons).
   *
    * Sites like GitHub use Turbo Drive for SPA navigation and set turbo-cache-control=no-cache.
    * When the user clicks the back button:
    * 1. popstate event fires (URL has switched to the target page)
    * 2. Turbo re-fetches page content from the server (because no-cache)
    * 3. Turbo replaces data-turbo-body content with brand-new original HTML (no translations)
    * 4. Mutation Observer detects new nodes and automatically translates Google translations
    * 5. But AI translation does not auto-trigger (shouldForceAiAfterPageTranslation was reset to false after last translation completed)
   *
    * By checking the sessionStorage marker on popstate, restore shouldForceAiAfterPageTranslation.
    * Since Turbo/SPA body replacement is asynchronous (fetch → then → innerHTML),
    * use setTimeout to delay translatePage() call, ensuring the SPA has completed body replacement before re-translating.
    * Delay is set to 1500ms — most SPAs complete fetch + DOM replacement within one second.
    * Use pendingPopstateTranslate to prevent repeated translations from multiple rapid popstate events.
   */
  let pendingPopstateTranslate = null;
  const handlePopState = function () {
    if (checkAiAppliedFlag()) {
      console.log("[AI-STATE] popstate: restoring shouldForceAiAfterPageTranslation for Turbo back-nav");
      shouldForceAiAfterPageTranslation = true;
      setAiRenderState("loading");

       // Clear previous pending timer (prevent multiple rapid popstate events from piling up)
      if (pendingPopstateTranslate !== null) {
        clearTimeout(pendingPopstateTranslate);
      }

       // Allow time for SPA body replacement, then re-translate the entire page.
       // Note: pageLanguageState is still "translated" (SPA navigation did not reset it),
       // but body content has been replaced with brand-new HTML and needs to be translated from scratch.
       // translatePage internally calls restorePage to clear old state,
       // then re-scans the DOM and translates both Google and AI translations.
      pendingPopstateTranslate = setTimeout(() => {
        pendingPopstateTranslate = null;
         // Re-check the marker (may have been cleared by restorePage during the wait)
        if (checkAiAppliedFlag()) {
          console.log("[AI-STATE] popstate: SPA body likely replaced, triggering translatePage");
          pageTranslator.translatePage();
        }
      }, 1500);
    }
  };
  window.addEventListener("popstate", handlePopState, false);

  /**
    * Get information about all nodes that need translation in the tree of the given node (including the node itself and all its descendants)
    * Principle: Through traversal, get information about all elements. Each block-level element's info is placed in an object, with its inline child elements stored in the object's nodes property. Then push the object into an array and return it.
   * @param {*} root 
    * @returns {array} piecesToTranslate, one-dimensional array with elements in the following format:
   *  {
        isTranslated: boolean,
         parentElement: node, // Ancestor element of the previous text node needing translation (not necessarily the direct parentNode); <translated> child elements are added under this node
         topElement: node, // First element of this piece
         bottomElement: node, // Last element of this piece
         nodes: [], // All text nodes to translate
         nodesToBeInTranslatedNode: [] // All original nodes that will enter the <translated> node (including those to translate and those to copy directly without translation)
      },
   */
  function getPiecesToTranslate(root = document.body) {
    let translateLongerThan = parseInt(twpConfig.get('translateLongerThan'))
    const tmpPiecesToTranslate = [
      {
        isTranslated: false,
        parentElement: null,
        topElement: null,
        bottomElement: null,
        nodes: [],
        nodesToBeInTranslatedNode: []
      },
    ];
    let index = 0;
    let currentParagraphSize = 0;

    /**
     * Per-scan computed-style cache. opencode.ai (plan 130 field report) has a
     * style graph where calling getComputedStyle for every ancestor during the
     * synchronous DOM scan blocks the main thread for 15–20 s. The scan is
     * read-only, so one computed-style object per element can be reused for the
     * whole scan; the cache dies with this getPiecesToTranslate call.
     */
    const computedStyleCache = new WeakMap();

    /**
     * Some sites insert Text, Comment, ShadowRoot, and other non-Element nodes
     * between real DOM elements. getComputedStyle() only accepts Elements, so we
     * normalize the input before reading layout information.
     * @param {*} node
     * @returns {Element|null}
     */
    function getStyleElement(node) {
      if (node instanceof Element) {
        return node;
      }
      if (node?.nodeType === 11 && node.host instanceof Element) {
        return node.host;
      }
      return null;
    }

    function getComputedStyleFor(node) {
      const styleElement = getStyleElement(node);
      if (!styleElement) return null;
      let style = computedStyleCache.get(styleElement);
      if (!style) {
        style = window.getComputedStyle(styleElement);
        computedStyleCache.set(styleElement, style);
      }
      return style;
    }

    /**
     * Safely read the display value for a node-like value.
     * @param {*} node
     * @returns {string}
     */
    function getDisplayValue(node) {
      return getComputedStyleFor(node)?.display || "";
    }

    /** HTML default block-level tags: skip getComputedStyle for the common
     *  case. opencode.ai's 3D homepage makes a per-element style read expensive;
     *  CSS-overridden tags still go through the computed-style path when they
     *  are not in these sets. */
    const HTML_BLOCK_TAGS = new Set([
      "address", "article", "aside", "blockquote", "body", "canvas", "dd",
      "div", "dl", "dt", "fieldset", "figcaption", "figure", "footer", "form",
      "h1", "h2", "h3", "h4", "h5", "h6", "header", "hr", "html", "li", "main",
      "nav", "ol", "p", "pre", "section", "table", "tbody", "td", "tfoot",
      "th", "thead", "tr", "ul", "video",
    ]);

    /**
     * Detect a flex parent without paying one getComputedStyle per text node.
     *
     * Historically this branch read getComputedStyle(node.parentNode) for every
     * text node. On opencode.ai's animated 3D homepage that was ~400 style
     * reads and blocked the click handler for 13–20 seconds. Utility-class and
     * inline-style hints cover the common flex layouts; unknown/custom CSS flex
     * parents fall back to the old non-wrapping behaviour instead of freezing.
     *
     * @param {*} parentNode
     * @returns {boolean}
     */
    function isFlexParent(parentNode) {
      const parent = getStyleElement(parentNode);
      if (!parent) return false;
      const className = typeof parent.className === "string" ? parent.className : "";
      const inlineStyle = parent.getAttribute?.("style") || "";
      if (!/(?:^|[\s_-])flex(?:$|[\s_-])|display\s*:\s*flex/i.test(`${className} ${inlineStyle}`)) {
        return false;
      }
      const display = getDisplayValue(parent);
      return display.includes("flex") && !display.includes("inline");
    }

    /** Text-bearing HTML block tags whose computed display sites commonly
     *  override to inline/inline-block (e.g. elmundo card headers render
     *  <h2> inline next to a kicker span, france24 h1 inline). IT's Dl rule is
     *  purely computed-display based, so these must be verified instead of
     *  taking the HTML tag fast path. Structural containers (div/table/etc.)
     *  keep the fast path to avoid per-element style reads on huge pages. */
    const DISPLAY_VERIFIED_BLOCK_TAGS = new Set([
      "p", "h1", "h2", "h3", "h4", "h5", "h6",
      "li", "dt", "dd", "figcaption", "blockquote", "address",
    ]);

    /**
     * Decide whether a node should start a new translation block.
     *
     * Mirrors Immersive Translate's `Dl` paragraph boundary rule: a node is a
     * block boundary when its computed display is not an inline-level display
     * (inline, inline-block, inline-flex, inline-grid, inline-table, contents,
     * ruby*, math). This matters for <a>/<span>/<time> elements that sites
     * style as flex or block (agent cards, sidebar nav items), and for
     * text-bearing block tags that sites style inline (elmundo/france24
     * headlines with kickers). Children of an inline-flex parent stay in the
     * same paragraph.
     *
     * @param {*} node
     * @returns {boolean}
     */
    function isNewLineBoundary(node) {
      const nodeName = node?.nodeName?.toLowerCase?.() || "";
      if (["button", "br", "input"].includes(nodeName)) {
        return true;
      }

      if (!(node instanceof Element)) {
        return HTML_BLOCK_TAGS.has(nodeName);
      }

      const parentDisplay = getDisplayValue(node.parentElement || node.parentNode);
      if (parentDisplay === "inline-flex") {
        return false;
      }

      if (DISPLAY_VERIFIED_BLOCK_TAGS.has(nodeName) || !HTML_BLOCK_TAGS.has(nodeName)) {
        const display = getDisplayValue(node);
        if (display) {
          if (display === "none") {
            return false;
          }
          return isBlockBoundaryDisplay(display);
        }
      }

      return HTML_BLOCK_TAGS.has(nodeName);
    }

    /**
     * Get all nodes in the node's tree (i.e., the node and its descendants) and update the piecesToTranslate array.
     * Process: recursive calls. Depth-first, pre-order traversal
     * @param {*} node 
     * @param {*} lastHTMLElement   // The last HTML element encountered during analysis, dynamically assigned — usually the node currently being analyzed. (Note: textNode is not an HTML element)
     * @param {*} lastSelectOrDataListElement 
     * @returns 
     */
    const getAllNodes = function (
      node,
      lastHTMLElement = null,
      lastSelectOrDataListElement = null
    ) {
       // Ignore "translated" nodes
      if (node?.nodeName.toLowerCase() === "translated"
      ) {
        return
      }

      /**
       * nodeType:
       *  
        1	Node.ELEMENT_NODE                 An element node, e.g., <p> and <div>。
        2	Node.ATTRIBUTE_NODE	              A coupled attribute of an element.
        3	Node.TEXT_NODE                    Actual text in an Element or Attr
        4	Node.CDATA_SECTION_NODE           A CDATASection, e.g., <!CDATA[[ … ]]>.
        7	Node.PROCESSING_INSTRUCTION_NODE	A ProcessingInstruction for an XML document (en-US), e.g., <?xml-stylesheet ... ?> declaration.
        8	Node.COMMENT_NODE	                A Comment node.
        9	Node.DOCUMENT_NODE	              A Document node.
        10 Node.DOCUMENT_TYPE_NODE	        A DocumentType describing the document type. E.g., <!DOCTYPE html> is for HTML5.
        11 Node.DOCUMENT_FRAGMENT_NODE		  A DocumentFragment node
       */
      // Empty subtrees cannot contribute translatable text. Skipping them is
      // not only faster; opencode.ai's 3D hero is a large textless <div>/SVG
      // tree whose getComputedStyle traversal freezes the animation. Attribute
      // translation is handled separately by getAttributesToTranslate().
      if (node.nodeType === 1 && !node.textContent?.trim() && !node.shadowRoot) {
        return;
      }
       // element node or fragment node — these two types have child nodes
      if (node.nodeType == 1 || node.nodeType == 11) {
         // When video element is present, remove unlimit-height from the entire page
        if (node.nodeName === "VIDEO" && !hasVideoInPage) {
          document.querySelectorAll(".unlimit-height").forEach((node) => { node.classList.remove('unlimit-height') })
          document.querySelectorAll(".unlimit-height-2").forEach((node) => { node.classList.remove('unlimit-height-2') })
          hasVideoInPage = true
        }
         // When it is a video element, remove unlimit-height class from the video element and all its ancestor elements
        // if (node.nodeName === "VIDEO"){
        //   let tmp = node
        //   while(tmp !== document.body){
        //     tmp?.classList?.remove?.('unlimit-height')
        //     tmp = tmp.parentNode
        //   }
        // }
        // fragment node
        if (node.nodeType == 11) {
          lastHTMLElement = node.host;
          lastSelectOrDataListElement = null;
        }
         // If it is an element node
        else if (node.nodeType == 1) {

          lastHTMLElement = node;
          const nodeName = node?.nodeName.toLowerCase();

          if (nodeName === "select" || nodeName === "datalist")
            lastSelectOrDataListElement = node;

           // If the root element is one that should not be translated
           // Special case: when the element is <code> and not inside <pre>, it should be translated (even with translate="no" or notranslate class)
           //       Only when <code> is a descendant of <pre> should it not be translated.
          let shouldSkipTranslate =
            htmlTagsInlineIgnore.indexOf(nodeName) !== -1 ||
            htmlTagsNoTranslate.indexOf(nodeName) !== -1 ||
            node.classList.contains("notranslate") ||
            node.getAttribute("translate") === "no" ||
            node.isContentEditable ||
            node.classList.contains("material-icons") ||
            node.classList.contains("material-symbols-outlined");

          try {
            if (nodeName === "code") {
              const insidePre = !!(node.closest && node.closest("pre"));
               // Rule: <code> inside <pre> → don't translate; otherwise → translate
              shouldSkipTranslate = insidePre ? true : false;
            }
          } catch (e) {
             // Safety fallback: if closest is unavailable or throws, keep original determination
          }

          if (shouldSkipTranslate) {
            const isNewLine = isNewLineBoundary(node)


             // If it is a block element
            if (isNewLine) {
               // Nothing to translate before this
              if (tmpPiecesToTranslate[index].nodes.length === 0
                || countTokens(tmpPiecesToTranslate[index].nodes.reduce((accumulated, current) => { return accumulated + " " + current.textContent }, "")) <= translateLongerThan
              ) {
                tmpPiecesToTranslate[index] = {
                  isTranslated: false,
                  parentElement: null,
                  topElement: null,
                  bottomElement: null,
                  nodes: [],
                  nodesToBeInTranslatedNode: [],
                }
              }
               // There is content to translate before this
              else {
                console.log(111111, tmpPiecesToTranslate[index].nodes)
                currentParagraphSize = 0;
                tmpPiecesToTranslate[index].bottomElement = lastHTMLElement;

                let translatedElement = document.createElement("translated")
                translatedElement.style.display = "none"
                console.log(2222222, lastHTMLElement)
                lastHTMLElement.appendChild(translatedElement)
                // let translatedInnerElement = document.createElement("span")
                // translatedElement.appendChild(translatedInnerElement)
                tmpPiecesToTranslate[index].translatedElement = translatedElement

                 // Push a new object (representing a new line) into piecesToTranslate array as a top-level element, and exit getAllNodes function!!!!!!!!!
                tmpPiecesToTranslate.push({
                  isTranslated: false,
                  parentElement: null,
                  topElement: null,
                  bottomElement: null,
                  nodes: [],
                  nodesToBeInTranslatedNode: [],
                });
                index++;
              }
            }
             // If it is an inline element
            else {
               // Directly add to nodesToBeInTranslatedNode, do not translate
              tmpPiecesToTranslate[index].nodesToBeInTranslatedNode.push(node)
            }

             // Exit!!!!!!!!!
            return;
          }
        }

        /**
          * Get all child nodes of the given node
         * 
          * @param {*} childNodes !!!!Note: childNodes is actually all child nodes of the parent node, including whitespace between element start and next element tags (counted as a #text)\element nodes\text nodes\comment nodes etc.!!!!!!!
         */
        function getAllChilds(childNodes) {
          let prevNode
          Array.from(childNodes).forEach((_node) => {
            const nodeName = _node?.nodeName.toLowerCase();
            if (nodeName === "translated") {
              return
            }

            // element node
            if (_node.nodeType == 1) {
              lastHTMLElement = _node;
              if (nodeName === "select" || nodeName === "datalist")
                lastSelectOrDataListElement = _node;
            }

             // If the node is a "non-inline element" or button element or br element or flex child element
            const isNewLine = isNewLineBoundary(_node)
            if (isNewLine) {
               // Nothing to translate before this
              if (tmpPiecesToTranslate[index].nodes.length === 0
                || countTokens(tmpPiecesToTranslate[index].nodes.reduce((accumulated, current) => { return accumulated + " " + current.textContent }, "")) <= translateLongerThan
              ) {
                // console.log(333333, tmpPiecesToTranslate[index].nodes.length, tmpPiecesToTranslate[index].nodes)
                tmpPiecesToTranslate[index] = {
                  isTranslated: false,
                  parentElement: null,
                  topElement: null,
                  bottomElement: null,
                  nodes: [],
                  nodesToBeInTranslatedNode: [],
                }
              }
               // There is content to translate before this
              else {
                console.log(333333, tmpPiecesToTranslate[index].nodes)
                currentParagraphSize = 0;
                tmpPiecesToTranslate[index].bottomElement = lastHTMLElement;
                let translatedElement = document.createElement("translated")
                translatedElement.style.display = "none"

                if (!prevNode) {
                  try {
                    if (tmpPiecesToTranslate[index].parentElement) {
                      tmpPiecesToTranslate[index].parentElement.appendChild(translatedElement)
                    } else {
                      childNodes[0].parentNode.previousSibling.appendChild(translatedElement)
                    }
                  } catch (error) {
                     console.log("Error inserting translation node:", error)
                  }

                }
                 // If tmpPiecesToTranslate[index] has only one node and it is an element node (not a text node)
                else if (tmpPiecesToTranslate[index].nodes.length === 1 && tmpPiecesToTranslate[index].nodes[0].nodeType == 1) {
                  prevNode.appendChild(translatedElement)
                }
                else {
                  _node.parentNode.insertBefore(translatedElement, _node)
                }
                tmpPiecesToTranslate[index].translatedElement = translatedElement

                 // Push a new object (representing a line) into piecesToTranslate array as a top-level element
                tmpPiecesToTranslate.push({
                  isTranslated: false,
                  parentElement: null,
                  topElement: null,
                  bottomElement: null,
                  nodes: [],
                  nodesToBeInTranslatedNode: [],
                });
                index++;
              }

               // Get all child nodes of this child node
              getAllNodes(_node, lastHTMLElement, lastSelectOrDataListElement);

               // Nothing to translate before this
              if (tmpPiecesToTranslate[index].nodes.length === 0
                || countTokens(tmpPiecesToTranslate[index].nodes.reduce((accumulated, current) => { return accumulated + " " + current.textContent }, "")) <= translateLongerThan
              ) {
                // console.log(555555, tmpPiecesToTranslate[index].nodes)
                // console.log(666666, countTokens(tmpPiecesToTranslate[index].nodes.reduce((accumulated, current)=>{return accumulated+" "+current.textContent},"")))
                tmpPiecesToTranslate[index] = {
                  isTranslated: false,
                  parentElement: null,
                  topElement: null,
                  bottomElement: null,
                  nodes: [],
                  nodesToBeInTranslatedNode: [],
                }
              }
               // There is content to translate before this
              else {
                // console.log(777777, tmpPiecesToTranslate[index].nodes)
                currentParagraphSize = 0;
                tmpPiecesToTranslate[index].bottomElement = lastHTMLElement;

                let translatedElement = document.createElement("translated")
                translatedElement.style.display = "none"
                lastHTMLElement.appendChild(translatedElement)
                tmpPiecesToTranslate[index].translatedElement = translatedElement

                 // Push an initial object into piecesToTranslate array as a top-level element
                tmpPiecesToTranslate.push({
                  isTranslated: false,
                  parentElement: null,
                  topElement: null,
                  bottomElement: null,
                  nodes: [],
                  nodesToBeInTranslatedNode: [],
                });
                index++;
              }
            }
             // If the node is an inline element
            else {
               // Get all child nodes of this child node
              getAllNodes(_node, lastHTMLElement, lastSelectOrDataListElement);
            }
            prevNode = _node
          });
        }
        getAllChilds(node.childNodes);

        if (!tmpPiecesToTranslate[index].bottomElement) {
          tmpPiecesToTranslate[index].bottomElement = node;
        }
        if (node.shadowRoot) {
          getAllChilds(node.shadowRoot.childNodes);
          if (!tmpPiecesToTranslate[index].bottomElement) {
            tmpPiecesToTranslate[index].bottomElement = node;
          }
        }
      }
       // Text node
      else if (node.nodeType == 3) {
         // Text length greater than 0
        if (node.textContent.trim().length > 0) {
           // For developer.mozilla.org, remove newlines from text
          if (location.hostname.includes("developer.mozilla.org")) {
            node.textContent = node.textContent.replace(/[\r\n]/g, '')
          }

           // Assign parentElement to the piece element (note: the final value may not be the actual parentNode)
          if (!tmpPiecesToTranslate[index].parentElement) {
             // If it is a child of an option element
            if (
              node &&
              node.parentNode &&
              node.parentNode?.nodeName.toLowerCase() === "option" &&
              lastSelectOrDataListElement
            ) {
              tmpPiecesToTranslate[index].parentElement =
                lastSelectOrDataListElement;
              tmpPiecesToTranslate[index].bottomElement =
                lastSelectOrDataListElement;
              tmpPiecesToTranslate[index].topElement = lastSelectOrDataListElement;
            }
             // If it is not a child of an option element
            else {
              let temp = node.parentNode;
               // Recursively walk up to find parent element (if parent is inline, keep walking up until root)
              let isNewLine = isNewLineBoundary(temp)
              while (
                temp &&
                temp != root &&
                !isNewLine
              ) {
                temp = temp.parentNode;
                isNewLine = isNewLineBoundary(temp)
              }


              if (temp && temp.nodeType === 11) {
                temp = temp.host;
              }
              tmpPiecesToTranslate[index].parentElement = temp;
            }
          }

           // Assign topElement to the piece element (actually the last non-text element node)
          if (!tmpPiecesToTranslate[index].topElement) {
            tmpPiecesToTranslate[index].topElement = lastHTMLElement;
          }


          if (currentParagraphSize > 1000) {

             // Create a new translatedElement and assign it to tmpPiecesToTranslate[index].translatedElement
            let translatedElement = document.createElement("translated")
            translatedElement.style.display = "none"
            lastHTMLElement.appendChild(translatedElement)
            tmpPiecesToTranslate[index].translatedElement = translatedElement

            tmpPiecesToTranslate[index].bottomElement = lastHTMLElement;

             // Create a new piece
            const pieceInfo = {
              isTranslated: false,
              parentElement: null,
              topElement: lastHTMLElement,
              bottomElement: null,
              nodes: [],
              nodesToBeInTranslatedNode: [],
            };
            pieceInfo.parentElement = tmpPiecesToTranslate[index].parentElement;

            tmpPiecesToTranslate.push(pieceInfo);
            index++;

            currentParagraphSize = 0;
          }

          const isParentBlockFlex = isFlexParent(node.parentNode)
          if (isParentBlockFlex) {
            currentParagraphSize = 0;
            tmpPiecesToTranslate[index].bottomElement = lastHTMLElement;
            let translatedElement = document.createElement("translated")
            translatedElement.style.display = "none"

            let wrapNode = document.createElement("span")
            wrapNode.style.display = "flex"
            wrapNode.style.flexDirection = "column"
            node.parentNode.insertBefore(wrapNode, node)
            wrapNode.appendChild(node)
            wrapNode.appendChild(translatedElement)

            tmpPiecesToTranslate[index].translatedElement = translatedElement

             // Push the text node into the nodes array of the piecesToTranslate element
            tmpPiecesToTranslate[index].nodes.push(node);
            tmpPiecesToTranslate[index].bottomElement = null;
            tmpPiecesToTranslate[index].nodesToBeInTranslatedNode.push(node);

             // Push a new object (representing a line) into piecesToTranslate array as a top-level element
            tmpPiecesToTranslate.push({
              isTranslated: false,
              parentElement: null,
              topElement: null,
              bottomElement: null,
              nodes: [],
              nodesToBeInTranslatedNode: [],
            });
            index++;
          } else {
             // Push the text node into the nodes array of the piecesToTranslate element
            tmpPiecesToTranslate[index].nodes.push(node);
            tmpPiecesToTranslate[index].bottomElement = null;
            tmpPiecesToTranslate[index].nodesToBeInTranslatedNode.push(node);

            currentParagraphSize += node.textContent.length;
          }
        }
      }


    };
    getAllNodes(root);

     // If the last piece's nodes array is empty, remove that piece
    if (
      tmpPiecesToTranslate.length > 0 &&
      tmpPiecesToTranslate[tmpPiecesToTranslate.length - 1].nodes.length == 0
    ) {
      tmpPiecesToTranslate.pop();
    }

     // The translatedElement is normally created when the NEXT block boundary is
     // encountered. A traversal whose root IS the final block (e.g., a single <p>
     // injected by the MutationObserver) never hits that boundary, so the last
     // piece is left without a translatedElement — addTranslatedContent then
     // silently skips it and the Google translation result is discarded.
     // Create the element here so dynamically injected single blocks are rendered.
    const lastPiece =
      tmpPiecesToTranslate[tmpPiecesToTranslate.length - 1];
    if (
      lastPiece &&
      lastPiece.nodes.length > 0 &&
      !lastPiece.translatedElement
    ) {
      const anchor =
        lastPiece.bottomElement ||
        lastPiece.parentElement ||
        lastPiece.topElement ||
        lastPiece.nodes[lastPiece.nodes.length - 1].parentNode;
      if (anchor) {
        const translatedElement = document.createElement("translated");
        translatedElement.style.display = "none";
        anchor.appendChild(translatedElement);
        lastPiece.translatedElement = translatedElement;
      }
    }

    // Bilingual line-break layout (plan 145): classify every piece before
    // block registration and prepare its DOM shape. The inline decision reads
    // the source text and the anchor container's computed display BEFORE any
    // relocation. Block-form translations keep the horizontal flex/grid
    // relocation guard; inline-form translations stay beside the source text.
    const lineBreakMode = twpConfig.get("lineBreakMode") || DEFAULT_LINE_BREAK_MODE;
    for (const piece of tmpPiecesToTranslate) {
      const el = piece?.translatedElement;
      if (!el) continue;
      const text = (piece.nodes || []).map((n) => n.textContent || "").join("");
      const display = getComputedStyleFor(el.parentElement)?.display || "";
      const inline =
        resolveLineBreakLayout({ lineBreakMode, text, display }) === "inline";
      prepareTranslatedLayout(el, { inline });
      piece.layoutInline = inline;
      // Layout guard (translation block container rule): a block-form
      // <translated> inserted into a horizontal flex/grid container is laid
      // out as a flex/grid item and squeezed into the leftover row width.
      // Move it after the offending container before block registration so
      // badges and loading indicators anchor at its final position.
      if (!inline) {
        relocateTranslatedElementForLayout(el, getComputedStyleFor);
      }
    }

    /**
     * Plan 179 (F1): a piece made ONLY of sibling atomic-inline anchors —
     * each anchor's own text is one of the piece's text nodes, all anchors
     * share one parent (GitHub pagination: Previous / 1..4 / Next) — is split
     * into one piece per anchor. AI translates one string per piece, so a
     * merged piece cleared every link's text and wrote the whole string into
     * the last anchor. Every guard is strict: inline formatting inside a
     * sentence, plain inline anchors, or anchors surrounded by text keep the
     * legacy single piece (zero behavior change otherwise).
     *
     * @param {Object} piece - piece from the source scan
     * @returns {Array<Object>|null} split pieces, or null to keep the original
     */
    function splitPieceByAtomicAnchors(piece) {
      const nodes = piece?.nodes || [];
      if (nodes.length < 2) return null;
      const anchors = [];
      for (const node of nodes) {
        if (!node || node.nodeType !== 3) return null;
        const parent = node.parentElement;
        if (!parent || parent.nodeName.toLowerCase() !== "a") return null;
        if (!isAtomicInlineDisplay(getDisplayValue(parent))) return null;
        if ((parent.textContent || "").trim() !== (node.textContent || "").trim()) {
          return null;
        }
        if (anchors.includes(parent)) return null;
        anchors.push(parent);
      }
      const container = anchors[0].parentNode;
      if (!container) return null;
      for (const anchor of anchors) {
        if (anchor.parentNode !== container) return null;
      }
      return nodes.map((node, index) => ({
        ...piece,
        parentElement: anchors[index],
        topElement: anchors[index],
        bottomElement: anchors[index],
        nodes: [node],
        nodesToBeInTranslatedNode: [node],
      }));
    }

    if (twpConfig.get("whereToDisplayTranslatedText") === "replaceOriginal") {
      const splitPieces = [];
      for (const piece of tmpPiecesToTranslate) {
        const parts = splitPieceByAtomicAnchors(piece);
        if (parts) splitPieces.push(...parts);
        else splitPieces.push(piece);
      }
      return splitPieces;
    }

    return tmpPiecesToTranslate;
  }

  /**
    * Get information about all attributes that need translation in the tree of the given node (including the node itself and all its descendants)
   * 
   * @param {*} root 
    * @returns {array} attributesToTranslate, one-dimensional array (through traversal, get info for all attributes, place each attribute's info in an object, then push into this one-dimensional array). Element format:
   *  {
        node: e,
        original: "Reset",
        attrName: "value",
      }
   */
  function getAttributesToTranslate(root = document.body) {
    const attributesToTranslate = [];

    // Element-level re-scan support (#98 follow-up): when called with an
    // ELEMENT root (dynamic consumption of a host attribute update), the
    // element ITSELF must be considered too — the attribute-rewrite channel
    // targets an element already in the tree, not a descendant of a new node.
    function collect(selector) {
      const out = [];
      try {
        if (root && root.nodeType === 1 && root.matches && root.matches(selector)) {
          out.push(root);
        }
      } catch (_) {
        /* detached / invalid root — descendants below still work */
      }
      if (root && typeof root.querySelectorAll === "function") {
        out.push(...root.querySelectorAll(selector));
      }
      return out;
    }

    const placeholdersElements = collect(
      "input[placeholder], textarea[placeholder]"
    );
    const altElements = collect(
      'area[alt], img[alt], input[type="image"][alt]'
    );
    const valueElements = collect(
      'input[type="button"], input[type="submit"], input[type="reset"]'
    );
    // `body [title]` is the document-level selector (excludes <body> itself);
    // for an element-level re-scan the root may BE the title-bearing element.
    const titleElements = collect(root === document.body ? "body [title]" : "[title]");

    function hasNoTranslate(elem) {
      if (
        elem &&
        (elem.classList.contains("notranslate") ||
          elem.getAttribute("translate") === "no")
      ) {
        return true;
      }
    }

    placeholdersElements.forEach((e) => {
      if (hasNoTranslate(e)) return;

      const txt = e.getAttribute("placeholder");
      if (txt && txt.trim()) {
        attributesToTranslate.push({
          node: e,
          original: txt,
          attrName: "placeholder",
        });
      }
    });

    altElements.forEach((e) => {
      if (hasNoTranslate(e)) return;

      const txt = e.getAttribute("alt");
      if (txt && txt.trim()) {
        attributesToTranslate.push({
          node: e,
          original: txt,
          attrName: "alt",
        });
      }
    });

    valueElements.forEach((e) => {
      if (hasNoTranslate(e)) return;

      const txt = e.getAttribute("value");
      if (e.type == "submit" && !txt) {
        attributesToTranslate.push({
          node: e,
          original: "Submit Query",
          attrName: "value",
        });
      } else if (e.type == "reset" && !txt) {
        attributesToTranslate.push({
          node: e,
          original: "Reset",
          attrName: "value",
        });
      } else if (txt && txt.trim()) {
        attributesToTranslate.push({
          node: e,
          original: txt,
          attrName: "value",
        });
      }
    });

    titleElements.forEach((e) => {
      if (hasNoTranslate(e)) return;

      const txt = e.getAttribute("title");
      if (txt && txt.trim()) {
        attributesToTranslate.push({
          node: e,
          original: txt,
          attrName: "title",
        });
      }
    });

    return attributesToTranslate;
  }

  /**
    * Wrap a text node with a font tag
    * @param {*} node text node
   * @returns 
   */
  // encapsulating the text makes the video disappear 
  // when using a function like Pai.removeChild(child) 
  // an error can be generated when encapsulating
  function encapsulateTextNode(node) {
    const fontNode = document.createElement("font");
    fontNode.setAttribute("style", "vertical-align: inherit;");
    // Mark as DualTran-generated so the MutationObserver can filter it out.
    // Without this mark, the observer picks up the <font> as "new content"
    // and feeds it back into translation, creating a feedback loop.
    fontNode.setAttribute("data-dualtran-encapsulated", "true");
    fontNode.textContent = node.textContent;

    node.replaceWith(fontNode);

    return fontNode;
  }

  /**

  /**
    * Replace node text with translated text
   * 
    * @param {*} piecesToTranslateNow nodes to translate
    * @param {*} results translation results. Structure is a two-dimensional array.
   */
  function translateResults(piecesToTranslateNow, results) {
     // true: maintain original HTML node order; false: true: use translated node order; false: maintain original HTML node order (re-sorted results)
    if (dontSortResults) {
      for (let i = 0; i < results.length; i++) {
        const nodes = piecesToTranslateNow[i].nodes;
        const parentForBlock = nodes.length > 0 ? nodes[nodes.length - 1].parentNode : null;
        const blockStateForPiece = parentForBlock ? getBlockState(parentForBlock) : null;
        // AI already owns this block's display (AI may arrive before Google in
        // the source-derived model). Google text must be stored for a later
        // "show Google" switch, but NEVER written into the cleared source nodes
        // — that would resurrect the original line next to the AI text.
        const aiOwnsDisplay = !!blockStateForPiece && blockStateForPiece.displayMode === "ai";

         // Google arrival UPDATE (registration happens at the source scan —
         // plan 118 / P2). The Google text itself is written into the source
         // nodes below (nodesToRestore); this only owns the block's channel
         // status. Never re-register and never steal an AI display.
        if (nodes.length > 0 && nodes[0]) {
          let sourceString = nodes.reduce((accumulator, currentNode) => accumulator + currentNode.textContent, "")
          if (shouldTriggerAiImprove(wordsCount(sourceString), twpConfig.get("aiImproveForLongerThan"))) {
            let lastTextNode = nodes[nodes.length - 1]
            const parent = lastTextNode && lastTextNode.parentNode
            if (parent) {
              parent.classList.add("dualtran-result-container")
              const st = getBlockState(parent)
              if (st) {
                applyGoogleSuccess(st, { preserveAiDisplay: true })
                try {
                  updateSingletonUI(parent)
                } catch (e) {
                  console.warn("[DualTran] translateResults google update failed", e)
                }
              }
            }
          }
        }

        for (let j = 0; j < results[i].length; j++) {
          if (nodes[j]) {
            let translated = results[i][j] + " ";

             // Sometimes results[i] array is longer than piecesToTranslateNow[i].nodes array; in that case, append remaining results to last node
            if (
              piecesToTranslateNow[i].nodes.length - 1 === j &&
              results[i].length > j
            ) {
              const restResults = results[i].slice(j + 1);
              translated += restResults.join(" ");
            }

            const originalTextNode = nodes[j];

             // "Hover to show original" is enabled
            if (showOriginal.isEnabled) {
               // Wrap the text node with a font tag
              nodes[j] = encapsulateTextNode(nodes[j]);
              showOriginal.add(nodes[j]);
            }

             // Store the node's original text for restoration
            const toRestore = {
               original: originalTextNode,  // Original text node
               originalText: originalTextNode.textContent, // Original text
               node: nodes[j],  // Text node (when "hover to show original" is enabled, this is the wrapped text node; otherwise, the original text node)
               translatedText: translated,  // Translated text
            };
            nodesToRestore.push(toRestore);

             // Handle custom translation
            handleCustomWords(
              translated,
              nodes[j].textContent,
              currentPageTranslatorService,
              currentTargetLanguage
            ).then((results) => {
              if (aiOwnsDisplay) {
                toRestore.translatedText = results;
                return;
              }
               // If the node has been hidden by AI translation (display: none), skip updating
               // This avoids overwriting the hide operation in applyAiTranslatingState
              if (nodes[j].nodeType === 1 && nodes[j].style?.display === "none") {
                return;
              }
               // Set the text node's text value to the translated text
              // nodes[j].textContent = results;
              nodes[j].textContent = results;
              markTextWrite(nodes[j]);
              applyTranslatedColorToNode(nodes[j]);
              toRestore.translatedText = results;
            });
          }

        }
      }
    } else {
      for (const i in piecesToTranslateNow) {
        for (const j in piecesToTranslateNow[i].nodes) {
          if (results[i][j]) {
            const nodes = piecesToTranslateNow[i].nodes;
            const parentForBlock = nodes.length > 0 ? nodes[nodes.length - 1].parentNode : null;
            const blockStateForPiece = parentForBlock ? getBlockState(parentForBlock) : null;
            const aiOwnsDisplay = !!blockStateForPiece && blockStateForPiece.displayMode === "ai";
            const translated = results[i][j] + " ";

            const originalTextNode = nodes[j];

             // "Hover to show original" is enabled
            if (showOriginal.isEnabled) {
              nodes[j] = encapsulateTextNode(nodes[j]);
              showOriginal.add(nodes[j]);
            }

             // Store the node's original text for restoration
            const toRestore = {
              node: nodes[j],
              original: originalTextNode,
              originalText: originalTextNode.textContent,
              translatedText: translated,
            };
            nodesToRestore.push(toRestore);

             // Handle custom translation
            handleCustomWords(
              translated,
              nodes[j].textContent,
              currentPageTranslatorService,
              currentTargetLanguage
            ).then((results) => {
              if (aiOwnsDisplay) {
                toRestore.translatedText = results;
                return;
              }
               // Set the text node's text value to the translated text
              nodes[j].textContent = results;
              markTextWrite(nodes[j]);
              applyTranslatedColorToNode(nodes[j]);
              toRestore.translatedText = results;
            });
          }
        }
      }
    }
    mutationObserver.takeRecords();
  }


  /**
   * Register AI translation blocks from the SOURCE DOM scan (plan 118 / P1+P2).
   *
   * Blocks used to be created as a side effect of the Google arrival
   * (`addTranslatedContent` / `translateResults`). That made AI's work set
   * depend on the OTHER engine's output: a banned/failed Google pass resolved
   * with empty strings and registered nothing, so the page-level AI loop found
   * no blocks ("no blocks to translate"). Registration is derived from the
   * source nodes here, at translation-run start (and for dynamic pieces when
   * they enter the pipeline); arrivals only UPDATE the block's channels.
   *
   * newLine: the block anchor is the `<translated>` element created by
   * getPiecesToTranslate; google/ai spans are ensured now so either engine can
   * arrive first.
   * replaceOriginal: the block anchor is the last source text node's parent
   * (the same anchor translateResults used); the AI span is ensured now and
   * `nodesToClear` is captured before any engine writes.
   *
   * @param {Array<Object>} pieces — piecesToTranslate-shaped records
   */
  function registerSourceBlocks(pieces) {
    if (!Array.isArray(pieces) || pieces.length === 0) return;
    if (window.self !== window.top) return;
    const mode = twpConfig.get("whereToDisplayTranslatedText");

    const candidates = [];
    for (const piece of pieces) {
      try {
        const nodes = piece?.nodes;
        if (!nodes || nodes.length === 0) continue;
        const sourceString = nodes.reduce(
          (accumulator, node) => accumulator + (node?.textContent || ""),
          ""
        );
        if (!shouldTriggerAiImprove(wordsCount(sourceString), twpConfig.get("aiImproveForLongerThan"))) {
          continue;
        }

        if (mode === "newLine") {
          const translatedElement = piece.translatedElement;
          if (!translatedElement || !translatedElement.isConnected) continue;
          // Never overwrite an existing block (dynamic-content rescans, reruns).
          if (getBlockState(translatedElement)) continue;
          // Engine spans live inside the line-break layout box (migrated from
          // the legacy flat structure when present).
          const { googleSpan, aiSpan } = getOrCreateEngineSpans(translatedElement);
          candidates.push({
            anchor: translatedElement,
            sourceString,
            nodesToClear: null,
            googleSpan,
            aiSpan,
            stateAiSpan: aiSpan,
          });
        } else {
          // replaceOriginal: same anchor semantics as translateResults.
          const anchor = nodes[nodes.length - 1]?.parentNode;
          if (!anchor || !anchor.isConnected || anchor.nodeType !== 1) continue;
          if (getBlockState(anchor)) continue;
          // Plan 179 (F2): place the AI span at the source text position (not
          // appendChild) so a trailing icon keeps its side: "Next<svg/>" must
          // become "<span>…</span><svg/>", not "<svg/><span>…</span>".
          const aiSpan = ensureReplaceModeAiSpan(anchor, nodes);
          candidates.push({
            anchor,
            sourceString,
            nodesToClear: nodes,
            googleSpan: null,
            aiSpan,
            // Keep the legacy replaceOriginal state shape: aiSpan stays null
            // so the AI result path uses translatedTextNode and the mode-aware
            // color rule (replaceOriginal must NOT paint aiTranslatedColor).
            stateAiSpan: null,
          });
        }
      } catch (e) {
        console.warn("[DualTran] registerSourceBlocks scan failed", e);
      }
    }

    if (candidates.length === 0) return;
    ensureSingletonInit();
    for (const candidate of candidates) {
      try {
        registerBlock(
          candidate.anchor,
          candidate.sourceString,
          // Legacy translatedTextNode: googleSpan in newLine (dual-span),
          // the AI span in replaceOriginal.
          candidate.googleSpan || candidate.aiSpan,
          "",
          candidate.nodesToClear,
          {
            googleSpan: candidate.googleSpan,
            aiSpan: candidate.stateAiSpan,
            // No engine has arrived yet: the block shows the source text.
            initialDisplayMode: "original",
            initialIntentMode: currentPageIntentMode(),
          }
        );
      } catch (e) {
        console.warn("[DualTran] registerSourceBlocks failed", e);
      }
    }
  }

  /**
    * Add translated text to an existing translatedElement node
   * 
    * @param {*} piecesToTranslateNow nodes to translate
    * @param {*} results translation results. Structure is a two-dimensional array.
   */
  async function addTranslatedContent(piecesToTranslateNow, results) {
    console.log("piecesToTranslateNow:", piecesToTranslateNow)
    console.log("results:", results)
    for (const i in piecesToTranslateNow) {
      try {
         // Get reference to the <translated> element
        const translatedElement = piecesToTranslateNow[i].translatedElement
        if (!translatedElement) {
          continue
        }

         // Last defense: if all source nodes of this piece are inside an existing
         // <translated> element, this piece was created from translation output
         // (e.g. AI text written into aiSpan). Remove the duplicate translatedElement
         // and skip to prevent duplicate translated lines.
         // This is independent of the MutationObserver isDescendantOfTranslated filter
         // (which is the first defense). Even if the observer filter is bypassed,
         // this check prevents duplicate visual output.
        const sourceNodes = piecesToTranslateNow[i].nodes || [];
        if (sourceNodes.length > 0 && sourceNodes.every(n => isDescendantOfTranslated(n))) {
          try { translatedElement.remove(); } catch (_) {}
          continue;
        }

         // Set styles
        // translatedElement.classList.add("columnified")
        translatedElement.classList.add("dualtran-result-container")

        // Re-resolve the bilingual line-break layout against the CURRENT source
        // text and anchor display (a re-translated block can switch form when
        // the site rewrites its text). prepareTranslatedLayout is idempotent.
        const lineBreakMode = twpConfig.get("lineBreakMode") || DEFAULT_LINE_BREAK_MODE
        const sourceText = sourceNodes
          .map((node) => node?.textContent || "")
          .join("")
        const parentEl = translatedElement.parentElement
        const anchorDisplay =
          parentEl && typeof window !== "undefined" && typeof window.getComputedStyle === "function"
            ? window.getComputedStyle(parentEl).display || ""
            : ""
        const layoutInline =
          resolveLineBreakLayout({
            lineBreakMode,
            text: sourceText,
            display: anchorDisplay,
          }) === "inline"
        const layoutBox = prepareTranslatedLayout(translatedElement, {
          inline: layoutInline,
        })
        piecesToTranslateNow[i].layoutInline = layoutInline
        showTranslatedElement(translatedElement)
        applyTranslatedColorToNode(translatedElement)

         // Remove height limits
        if (!hasVideoInPage) {
          releaseAncestorHeightLimits(translatedElement)
        }
         // dontSortResults: true: use translated node order; false: maintain original HTML node order (re-sorted results)
        if (dontSortResults) {
           // If there was only one element before translation
          if (piecesToTranslateNow[i].nodes.length === 1) {
             // If the type is code or kbd element
            if (["code", "kbd"].includes(piecesToTranslateNow[i].nodes[0].parentNode?.nodeName.toLowerCase())
               // Or the text before and after translation is identical and the translation color is the original color
              // || (['','rgba(0, 0, 0, 1)'].includes(twpConfig.get("translatedColor")) && piecesToTranslateNow[i].nodes[0]?.textContent === results[i].reduce((accumulated, item) => { return "" + accumulated + item }))
            ) {
               // Then hide the translatedElement node
              hideTranslatedElement(translatedElement)
              continue
            }
          }

           // If the translation color is the original color
          if (['', 'rgba(0, 0, 0, 1)'].includes(twpConfig.get("translatedColor"))) {
             // If the text before and after translation is identical, hide the translatedElement node
            let same = true
            for (let k = 0; k < results[i].length; k++) {
              if (results[i][k].trim() !== piecesToTranslateNow[i].nodes[k].textContent.trim()) {
                same = false
                break
              }
            }
            if (same) {
              hideTranslatedElement(translatedElement)
              continue
            }
          }

           // Concatenate translated text

          let finalResults = ""
          for (let k = 0; k < results[i].length; k++) {

             // Since results array length may be longer than piecesToTranslateNow[i].nodes array length, the following approach won't work (piecesToTranslateNow[i].nodes[k] may not exist)
            // let nodeName = piecesToTranslateNow[i].nodes[k].parentNode.nodeName.toLowerCase()
             // // If it is a code or kbd node
            // if (["code", "kdb"].includes(nodeName)) {
             //   // Copy the node directly (regardless of translation)
            //   translatedElement.appendChild(piecesToTranslateNow[i].nodes[k].parentNode.cloneNode(true))
            // } else {
            //   const translated = results[i][k]
             //   // Run through custom dictionary again
            //   finalResults = await handleCustomWords(
            //     translated,
            //     piecesToTranslateNow[i].nodes[k].textContent,
            //     currentPageTranslatorService,
            //     currentTargetLanguage
            //   )
             //   // Add translated text
            //   translatedElement.appendChild(document.createTextNode(finalResults))
            // }

            const translated = results[i][k]
            if (piecesToTranslateNow[i].nodes[k]) {
              finalResults = finalResults + await handleCustomWords(
                translated,
                piecesToTranslateNow[i].nodes[k].textContent,
                currentPageTranslatorService,
                currentTargetLanguage
              )
            } else {
              finalResults = finalResults + translated
            }
          }
          const translatedTextNode = document.createTextNode(finalResults)
          // Dual-span mode: one Google span + one AI span per <translated>.
          // On RE-translation (site rewrote the source text in place, #98) the
          // existing spans must be REUSED, not appended again — appending would
          // leave the stale truncated translation visible and the container
          // non-duplicate assertion would pass while the page shows two lines.
          const { googleSpan, aiSpan } = getOrCreateEngineSpans(translatedElement)
          googleSpan.textContent = finalResults
          // Mark the write so the observer classifies the resulting
          // characterData mutation as extension output (#98).
          markTextWrite(googleSpan)

           // Google arrival UPDATE (registration happens at the source scan —
           // plan 118 / P1). Never touch the AI channel: AI may already have
           // arrived and claimed the display, and re-registering here was the
           // structural coupling that let a Google outage remove AI's work set.
          const blockState = getBlockState(translatedElement);
          if (blockState) {
            blockState.googleTranslatedText = finalResults;
            applyGoogleSuccess(blockState, { preserveAiDisplay: true });
            try {
              updateSingletonUI(translatedElement);
            } catch (e) {
              console.warn("[DualTran] addTranslatedContent google update failed", e);
            }
          }
        }
         // dontSortResult: true: use translated node order; false: maintain original HTML node order (re-sorted results)
        else {
           // TODO: Sometimes results array is longer than piecesToTranslateNow[i] array, e.g., one English sentence translated into two Chinese sentences. Need to add handling logic for this case.

          const allChildNodes = piecesToTranslateNow[i].nodesToBeInTranslatedNode
          for (let k = 0; k < allChildNodes.length; k++) {
            const node = allChildNodes[k]

            let m = piecesToTranslateNow[i].nodes.indexOf(node)

             // If the node needs to be translated
            if (m > -1) {
               // Get the machine translation result
              const translated = results[i][m] + " ";
               // Run through custom dictionary again
              const finalResults = await handleCustomWords(
                translated,
                piecesToTranslateNow[i].nodes[m].textContent,
                currentPageTranslatorService,
                currentTargetLanguage
              )
               // Add translated text into the layout box (same host as the
               // engine spans) so the line-break form stays uniform.
              layoutBox.appendChild(document.createTextNode(finalResults))
            }
             // If the node does not need translation
            else {
               // Copy the node directly
              layoutBox.appendChild(node.cloneNode(true))
            }
          }
        }

         // "Hover to show original" is enabled — register the translated block
         // with its original (source-language) text so hovering the translation
         // pops up the original. This is the newLine-mode counterpart of the
         // per-source-node registration in translateResults (replaceOriginal mode).
        if (showOriginal.isEnabled) {
          const originalTextForBlock = piecesToTranslateNow[i].nodes.reduce(
            (accumulator, node) => accumulator + node.textContent,
            ""
          );
          showOriginal.add(translatedElement, originalTextForBlock);
        }

        if (!translatedElement) {
          translatedElement.style.display = "none"
        }
      } catch (e) {
        console.log(e, piecesToTranslateNow[i])
      }
    }
    mutationObserver.takeRecords();
  }

  /**
    * Replace attribute text with translated attribute text
   * @param {*} attributesToTranslateNow 
   * @param {*} results 
   */
  function translateAttributes(attributesToTranslateNow, results, outcomes) {
    const failures = [];
    for (const i in attributesToTranslateNow) {
      const ati = attributesToTranslateNow[i];
      // Plan 118 / P3: an engine failure must leave the site's original
      // attribute untouched. Do not write, show ⚠, and report the failure.
      // Page-level defense (#259): a blank result is a failure even when the
      // outcome claims success.
      const blankResult = isBlankTranslationFailure(
        typeof ati.original === "string" ? ati.original : "",
        typeof results[i] === "string" ? results[i] : ""
      );
      if ((outcomes && outcomes[i]?.status === "error") || blankResult) {
        const errorText =
          outcomes?.[i]?.errorMessage ||
          (blankResult ? "Empty translation result" : "");
        failures.push({ ati, errorText });
        setBlockTranslationIndicator(ati.node, "google", "error", errorText || "Translation error");
        continue;
      }
      try {
        // Freshness guard (#98 follow-up, attribute channel): if the site
        // rewrote this attribute while the request was in flight, the result
        // is for STALE text — writing it would replace a fresh translation
        // with one for the old value. Requeue instead (isTranslated=false;
        // the next tick re-reads the current value and re-requests).
        if (ati.node.getAttribute(ati.attrName) !== ati.original) {
          let perElement = attrStaleDropCounts.get(ati.node);
          if (!perElement) {
            perElement = new Map();
            attrStaleDropCounts.set(ati.node, perElement);
          }
          const drops = (perElement.get(ati.attrName) || 0) + 1;
          perElement.set(ati.attrName, drops);
          if (drops <= STALE_DROP_LIMIT) {
            ati.isTranslated = false;
            continue;
          }
          // Convergence bound reached: accept the (possibly stale) result so
          // a continuously-rewritten attribute cannot loop forever. Refresh
          // `original` first so restorePage still restores the site's text.
          ati.original = ati.node.getAttribute(ati.attrName) || ati.original;
          perElement.delete(ati.attrName);
        } else {
          const perElement = attrStaleDropCounts.get(ati.node);
          if (perElement) perElement.delete(ati.attrName);
        }
        ati.node.setAttribute(ati.attrName, results[i]);
        // Mark the write so the observer classifies the resulting attribute
        // mutation as extension output (#98 follow-up).
        markAttributeWrite(ati.node, ati.attrName);
        ati.isTranslated = true;
      } catch (e) {
        console.log(e)
      }
    }
    return failures;
  }

  let pendingGoogleBatches = 0;
  let googleBatchInFlight = 0;
  let googleDispatchAborted = false;
  let googleCooldownUntil = 0;
  let googleDispatchEpoch = 0;

  /**
   * Reset the per-run Google dispatch state. Called by translatePage and
   * restorePage; the epoch invalidates callbacks from the previous run.
   */
  function resetGoogleDispatchState() {
    googleBatchInFlight = 0;
    googleDispatchAborted = false;
    googleCooldownUntil = 0;
    googleDispatchEpoch++;
    hadGoogleTranslationError = false;
    googleErrorToastShown = false;
    pendingGoogleBatches = 0;
  }

  function updateGoogleRenderState() {
    if (pageLanguageState !== "translated") return;
    if (pendingGoogleBatches > 0) {
      setPageRenderState("loading");
    } else if (hadGoogleTranslationError) {
      // Plan 118 / P3: a failed Google run is an error, not a silent idle.
      // The page render state drives the floating button + retry path.
      setPageRenderState("error");
    } else {
      setPageRenderState("success");
    }
  }

  /**
   * Resolve the block anchor for a piece in the current display mode
   * (newLine: <translated>; replaceOriginal: last source node's parent).
   */
  function blockAnchorForPiece(piece) {
    if (!piece) return null;
    if (twpConfig.get("whereToDisplayTranslatedText") === "newLine") {
      return piece.translatedElement || null;
    }
    const nodes = piece.nodes || [];
    return nodes.length > 0 ? nodes[nodes.length - 1].parentNode : null;
  }

  /**
   * Mark a piece's Google channel as failed: block state + page-side ⚠.
   * Plan 118 / P3 — a failed request must never look like an empty success.
   */
  function markPieceGoogleFailure(piece, errorText) {
    const anchor = blockAnchorForPiece(piece);
    const st = anchor ? getBlockState(anchor) : null;
    if (st) {
      applyGoogleErrorState(st, { errorText });
      try { updateSingletonUI(anchor); } catch (e) {
        console.warn("[DualTran] google failure block update failed", e);
      }
    }
    const firstNode = piece?.nodes?.[0];
    if (firstNode) {
      // Even when a host re-render detached this source node, the indicator
      // registry must be allowed to remove the spinner it left in the old parent.
      setBlockTranslationIndicator(firstNode, "google", "error", errorText || "Translation error");
    }
  }

  /**
   * One toast per translation run (a ban fails many batches; one message is
   * enough and avoids a toast storm). Plan 118 / P3.
   */
  function showGoogleErrorToastOnce(errorText, errorCode = "", retryAfterMs = null) {
    if (googleErrorToastShown) return;
    googleErrorToastShown = true;
    if (errorCode === "rate_limited") {
      const text = getMessageWithFallback(
        "errorGoogleRateLimited",
        "Google is temporarily limiting automated requests from this network. Try again later or switch to AI translation."
      );
      showToast({ text, duration: 8000 });
      return;
    }
    const text = errorText
      ? getMessageWithFallback("errorTranslationWithMessage", `Translation failed: ${errorText}`, [errorText])
      : getMessageWithFallback("errorTranslationUnknown", "Unknown translation error");
    showToast({ text });
  }

  /**
   * Select and dispatch up to GOOGLE_MAX_IN_FLIGHT_BATCHES batches. The
   * transport groups each selected batch into one or more HTTP requests, while
   * the content side keeps the visible text ahead of the offscreen remainder.
   */
  function pumpGoogleBatches(dispatchEpoch = googleDispatchEpoch) {
    if (!piecesToTranslate || !pageIsVisible) return;
    if (dispatchEpoch !== googleDispatchEpoch) return;
    if (googleDispatchAborted || Date.now() < googleCooldownUntil) return;

    while (googleBatchInFlight < GOOGLE_MAX_IN_FLIGHT_BATCHES) {
      const selected = selectGoogleBatch(piecesToTranslate, {
        viewportHeight: window.innerHeight,
        maxChars: GOOGLE_BATCH_MAX_CHARS,
        maxPieces: GOOGLE_BATCH_MAX_PIECES,
      });
      if (selected.length === 0) break;
      dispatchGoogleBatch(selected, dispatchEpoch);
    }

    isDynamicTranslating = googleBatchInFlight > 0 || pendingGoogleBatches > 0;
  }

  /**
   * Dispatch one selected batch and render it as soon as it arrives. The
   * dispatch epoch invalidates callbacks from a previous translate/restore run.
   */
  function dispatchGoogleBatch(pieces, dispatchEpoch) {
    if (dispatchEpoch !== googleDispatchEpoch || googleDispatchAborted) return;

    googleBatchInFlight++;
    pendingGoogleBatches++;
    updateGoogleRenderState();

    pieces.forEach((ptt) => {
      ptt.isTranslated = true;
      if (ptt.nodes && ptt.nodes.length > 0 && ptt.nodes[0] && ptt.nodes[0].parentNode) {
        setBlockTranslationIndicator(ptt.nodes[0], "google", "loading");
      }
    });

    const array2d = pieces.map((ptt) =>
      ptt.nodes.map((node) => filterKeywordsInText(node.textContent))
    );

    backgroundTranslateHTMLDetailed(
      currentPageTranslatorService,
      currentTargetLanguage,
      array2d,
      dontSortResults
    )
      .then(({ results, outcomes }) =>
        applyGoogleBatchResults(pieces, array2d, results, outcomes, dispatchEpoch)
      )
      .catch((e) => {
        if (dispatchEpoch !== googleDispatchEpoch) return;
        hadGoogleTranslationError = true;
        emitDualTranDebugLog("error", "[DualTran][TranslateHTMLCatch]", {
          translationService: currentPageTranslatorService,
          targetLanguage: currentTargetLanguage,
          pieceCount: pieces.length,
          requestPreview: array2d.slice(0, 5).map((row) => row.join(" ").slice(0, 160)),
          errorMessage: e?.message,
          errorName: e?.name,
        });
        showGoogleErrorToastOnce(e?.message || "", e?.errorCode || "");
        pieces.forEach((ptt) => markPieceGoogleFailure(ptt, e?.message || ""));
        updateGoogleRenderState();
      })
      .finally(() => {
        if (dispatchEpoch !== googleDispatchEpoch) return;
        googleBatchInFlight--;
        pendingGoogleBatches--;
        isDynamicTranslating = googleBatchInFlight > 0 || pendingGoogleBatches > 0;
        updateGoogleRenderState();
        setTimeout(() => pumpGoogleBatches(dispatchEpoch), 0);
      });
  }

  /**
   * Apply one batch's results. This is the plan-118/P3 write path, scoped to
   * the batch that produced it: partial failures stay partial, a rate limit
   * aborts the rest of the run, and stale pieces become eligible again.
   */
  async function applyGoogleBatchResults(pieces, array2d, results, outcomes, dispatchEpoch) {
    if (
      pageLanguageState !== "translated" ||
      dispatchEpoch !== googleDispatchEpoch
    ) {
      return;
    }

    if (!Array.isArray(results) || results.length === 0) {
      hadGoogleTranslationError = true;
      emitDualTranDebugLog("error", "[DualTran][UnknownTranslationError]", {
        translationService: currentPageTranslatorService,
        targetLanguage: currentTargetLanguage,
        pieceCount: pieces.length,
        requestPreview: array2d.slice(0, 5).map((row) => row.join(" ").slice(0, 160)),
        rawResults: results,
      });
      pieces.forEach((ptt) => markPieceGoogleFailure(ptt, ""));
      showGoogleErrorToastOnce("");
      updateGoogleRenderState();
      return;
    }

    const freshPieces = [];
    const freshResults = [];
    let firstErrorMessage = "";
    let firstErrorCode = "";
    let firstRetryAfterMs = null;
    let failedCount = 0;

    for (let k = 0; k < pieces.length; k++) {
      const ptt = pieces[k];
      const outcome = outcomes ? outcomes[k] : null;

      // Plan 118 / P3: an engine-reported failure is NOT an empty translation.
      // Page-level defense (#259): even if the engine/outcome claims success,
      // a blank translation of a non-blank source must never be rendered as a
      // translation block (Google intermittently answers HTTP 200 with "").
      const row = array2d[k] || [];
      const rowIsBlankTranslation =
        Array.isArray(results[k]) &&
        isBlankTranslationFailure(
          row.join("\n"),
          results[k]
            .map((part) => (typeof part === "string" ? part : ""))
            .join("")
        );
      if (
        outcome?.status === "error" ||
        !Array.isArray(results[k]) ||
        rowIsBlankTranslation
      ) {
        failedCount++;
        if (!firstErrorMessage) {
          firstErrorMessage =
            outcome?.errorMessage ||
            (rowIsBlankTranslation ? "Empty translation result" : "");
        }
        if (!firstErrorCode) {
          firstErrorCode =
            outcome?.errorCode ||
            (rowIsBlankTranslation ? "bad_response" : "");
        }
        if (firstRetryAfterMs === null && outcome?.retryAfterMs != null) {
          firstRetryAfterMs = outcome.retryAfterMs;
        }
        if (outcome?.errorCode === "rate_limited") {
          googleDispatchAborted = true;
          const retryAfterMs = outcome.retryAfterMs || 60000;
          googleCooldownUntil = Math.max(
            googleCooldownUntil,
            Date.now() + retryAfterMs
          );
        }
        markPieceGoogleFailure(
          ptt,
          outcome?.errorMessage ||
            (rowIsBlankTranslation ? "Empty translation result" : "")
        );
        continue;
      }
      let stale = false;
      if (ptt.nodes) {
        for (let j = 0; j < ptt.nodes.length; j++) {
          const node = ptt.nodes[j];
          if (row[j] === undefined || node.nodeType !== 3) continue;
          if (filterKeywordsInText(node.textContent) !== row[j]) {
            const drops = (staleDropCounts.get(node) || 0) + 1;
            staleDropCounts.set(node, drops);
            if (drops <= STALE_DROP_LIMIT) stale = true;
          } else {
            staleDropCounts.delete(node);
          }
        }
      }
      if (stale) {
        ptt.isTranslated = false;
        continue;
      }
      freshPieces.push(ptt);
      freshResults.push(results[k]);
    }

    if (failedCount > 0) {
      hadGoogleTranslationError = true;
      showGoogleErrorToastOnce(
        firstErrorMessage,
        firstErrorCode,
        firstRetryAfterMs
      );
      updateGoogleRenderState();
    }

    if (freshPieces.length > 0) {
      if (twpConfig.get("whereToDisplayTranslatedText") === "newLine") {
        await addTranslatedContent(freshPieces, freshResults);
      } else {
        await translateResults(freshPieces, freshResults);
      }
    }

    if (dispatchEpoch !== googleDispatchEpoch) return;

    freshPieces.forEach((ptt) => {
      if (ptt.nodes && ptt.nodes.length > 0 && ptt.nodes[0]) {
        // No parentNode guard: a host re-render can detach the source node
        // while our spinner survives as a sibling in the old parent.
        setBlockTranslationIndicator(ptt.nodes[0], "google", "done");
      }
    });
  }

  /**
    * Every 600ms, find nodes in piecesToTranslate and attributesToTranslate arrays that are in the visible screen area, and translate them
   * This iterates element coordinates rather than using intersectionObserver — not sure why??? (possibly for easier coding or compatibility)
   */
  function translateDynamically() {
    try {
      if (piecesToTranslate && pageIsVisible) {
        (function () {
          const innerHeight = window.innerHeight;

          /**
           * Check if the element is completely within the screen.
           * @param {*} element
           * @returns {boolean}
           */
          function isInScreen(element) {
            const rect = element.getBoundingClientRect();
            if (
              (rect.top > 0 && rect.top <= innerHeight) ||
              (rect.bottom > 0 && rect.bottom <= innerHeight)
            ) {
              return true;
            }
            return false;
          }

          const currentFooCount = fooCount;

          // Select untranslated elements from attributesToTranslate array that
          // are in the visible screen area.
          const attributesToTranslateNow = [];
          attributesToTranslate.forEach((ati) => {
            if (!ati.isTranslated) {
              if (isInScreen(ati.node)) {
                ati.isTranslated = true;
                attributesToTranslateNow.push(ati);
              }
            }
          });

          // Text batches are selected viewport-first by googleDispatchPolicy.
          pumpGoogleBatches(googleDispatchEpoch);

          if (attributesToTranslateNow.length > 0) {
            // Translate attribute list
            backgroundTranslateTextDetailed(
              currentPageTranslatorService,
              currentTargetLanguage,
              attributesToTranslateNow.map((ati) => ati.original)
            ).then(({ results, outcomes }) => {
              if (
                pageLanguageState === "translated" &&
                currentFooCount === fooCount
              ) {
                // Replace attribute text with translated attribute text
                const failures = translateAttributes(attributesToTranslateNow, results, outcomes);
                if (failures.length > 0) {
                  hadGoogleTranslationError = true;
                  showGoogleErrorToastOnce(failures[0].errorText || "");
                  updateGoogleRenderState();
                }
              }
            }).catch((e) => {
              hadGoogleTranslationError = true;
              attributesToTranslateNow.forEach((ati) => {
                setBlockTranslationIndicator(ati.node, "google", "error", e?.message || "Translation error");
              });
              showGoogleErrorToastOnce(e?.message || "");
              updateGoogleRenderState();
            });
          }
        })();
      }
    } catch (e) {
      console.error(e);
    }

    isDynamicTranslating = googleBatchInFlight > 0 || pendingGoogleBatches > 0;
    setTimeout(translateDynamically, translationInterval);
  }

  translateDynamically();

  // Inject CSS animation keyframes for block-level translation indicators
  injectBlockIndicatorStyles();
  // Plan 127: a low-frequency orphan reaper is the last-resort cleanup when a
  // host re-render detaches a target and its request never settles. Page init
  // is the single enable point; the reaper starts lazily on the first indicator.
  enableIndicatorReaper();

  // Feedback entry (plan 35): clicking a block error icon sends the page
  // context + error text to the SW, which opens the prefilled issue form.
  // Context values are read at click time (closure over the live variables).
  installFeedbackReporter({
    getContext: () => ({
      hostname: location.hostname,
      sourceLang: originalTabLanguage,
      targetLang: currentTargetLanguage,
    }),
    send: (payload) => chrome.runtime.sendMessage(payload),
  });

  function updateAiRenderStateInternal() {
    if (pageLanguageState !== "translated") return;
    let allProxies = getAllProxies();
    let allTranslating = allProxies.filter(p => ["queuing", "translating"].includes(p.translationStatus));
    let toBeTranslated = allProxies.filter(p => !["queuing", "translating", "translated", "userPinned"].includes(p.translationStatus));

    const nextState = resolveNextAiRenderState(
      aiRenderState,
      allTranslating.length,
      toBeTranslated.length,
      allProxies.length
    );
    if (nextState !== null) {
      setAiRenderState(nextState);
    }
  }

   // Auto-translate with AI.
   // Note: Since this is a cross-origin request, the browser will send a preflight request. Unfortunately, OpenAI also counts preflight requests as valid... making rate limits easier to trigger
  //
   // [intent-gate:ai-loop-gate]
   // shouldForceAiAfterPageTranslation semantics:
   // Set to true when the user clicks the AI button, and remains true for the entire page session,
   // so that subsequently loaded dynamic content (e.g., x.com feed, infinite scroll pages) is also automatically AI-translated.
   // Only reset to false in the following cases:
   //   1. restorePage() — user actively restores original text
   //   2. pageTranslator.stopAiAutoTranslate() — user switches from AI translation to Google translation
   //   3. translatePageAi() detects no API key — unable to perform AI translation
  async function aiTranslateDynamically() {
    console.log("aiTranslateDynamically() is called")
    updateAiRenderStateInternal();
    try {
      openAiRateLimitCountDown = openAiRateLimitCountDown - aiTranslationInterval
      if (_shouldSkipAiTranslation(hasActiveProviderApiKey(), openAiRateLimitCountDown, shouldForceAiAfterPageTranslation)) {
        clearTimeout(timerAiTran)
        timerAiTran = setTimeout(aiTranslateDynamically, aiTranslationInterval);
        return
      }
      let toBeTranslated = getProxiesForTranslation();
      if (!toBeTranslated.length) {
        console.log("[AI-STATE] no blocks to translate")
        clearTimeout(timerAiTran)
        timerAiTran = setTimeout(aiTranslateDynamically, aiTranslationInterval);
        return
      }

      console.log("[AI-STATE] aiTranslateDynamically: translating " + toBeTranslated.length + " blocks")

      // Show purple loading indicators for each block, and clean each one up
      // when its own request settles. The indicator must live as long as the
      // REQUEST, not the dispatch: aiTranslateText() returns at dispatch time
      // (the stream arrives via callbacks), so clearing here would flash the
      // spinner for a few milliseconds only (RULE: block indicator lifetime rule).
      // Plan 30 / PR-A: both directions delegate to the shared per-block helpers
      // (showBlockProgressIndicator / settleBlockProgressIndicator) — the
      // silent-death guard now lives per element in _blockIndicatorGuards, one
      // implementation shared with the direct-click path.
      const pendingIndicatorBlocks = new Set(toBeTranslated);

      const settleBlockIndicator = (proxy) => {
        if (!pendingIndicatorBlocks.delete(proxy)) return; // idempotent per block
        if (proxy.translationStatus === "translationError") {
          const message = proxy._st?.()?.errorMessage || "AI translation error";
          settleBlockProgressIndicator(proxy._el, "ai", true, message);
        } else {
          settleBlockProgressIndicator(proxy._el, "ai");
        }
      };

      toBeTranslated.forEach((proxy) => {
        showBlockProgressIndicator(proxy._el, "ai");
      });

      await aiTranslateText(toBeTranslated, true, settleBlockIndicator)
      console.log("[AI-STATE] aiTranslateDynamically: aiTranslateText returned")

       // Note: shouldForceAiAfterPageTranslation is NOT reset here.
       // Keep it as true so subsequently loaded dynamic content is also automatically AI-translated.
      updateAiRenderStateInternal()
    } catch (e) {
      console.error(e)
    }
    clearTimeout(timerAiTran)
    timerAiTran = setTimeout(aiTranslateDynamically, aiTranslationInterval);
  }

  aiTranslateDynamically()

  function translatePageTitle() {
    const title = document.querySelector("title");
    if (
      title &&
      (title.classList.contains("notranslate") ||
        title.getAttribute("translate") === "no")
    ) {
      return;
    }
    if (document.title.trim().length < 1) return;
    originalPageTitle = document.title;

    backgroundTranslateSingleText(
      currentPageTranslatorService,
      currentTargetLanguage,
      originalPageTitle
    ).then((result) => {
      if (result) {
        document.title = result;
      }
    }).catch((e) => {
      // Plan 118 / P3: a failed Google request now rejects; title translation
      // is best-effort, so keep the original title and log the failure.
      console.warn("[DualTran] page title translation failed:", e?.message || e);
    });
  }

  const pageLanguageStateObservers = [];
  pageTranslator.onPageLanguageStateChange = function (callback) {
    pageLanguageStateObservers.push(callback);
  };

  /**
   * Single announcement outlet for `pageLanguageState` (plan 40 / #137).
   *
   * ALL emissions of the pageLanguageState announcement — the observer
   * broadcast AND the SW `setPageLanguageState` message — MUST go through
   * this function. Rationale: every raw emit site hand-rolled both channels,
   * so "forgot one channel" was possible by construction (#134: the silent
   * flag covered only the intent event while the observer + SW channels kept
   * firing; the leaked mid-run "original" ran user-level restore semantics in
   * the floating button). With a single outlet:
   *   - the `silent` flag covers BOTH channels by construction — an internal
   *     transition announces nothing, and any future channel added here is
   *     suppressed automatically;
   *   - `check-announcement-channels.js` (plan 40 / PR-B) can assert that no
   *     raw emit site exists outside this function body.
   *
   * @param {string} nextState - "translated" | "original"
   * @param {{ silent?: boolean }} [options] - silent=true for internal
   *   transitions that must not announce (translatePage's internal restore).
   */
  function announcePageLanguageState(nextState, { silent = false } = {}) {
    if (silent) return;
    chrome.runtime.sendMessage({
      action: "setPageLanguageState",
      pageLanguageState: nextState,
    });
    pageLanguageStateObservers.forEach((callback) => callback(nextState));
  }

  let pageRenderState = "idle";
  const pageRenderStateObservers = [];
  pageTranslator.onPageRenderStateChange = function (callback) {
    pageRenderStateObservers.push(callback);
  };

  pageTranslator.onAiRenderStateChange = function (callback) {
    aiRenderStateObservers.push(callback);
  };

  /**
    * Stop AI auto-translate mode.
    * Reset the shouldForceAiAfterPageTranslation flag so that subsequently loaded dynamic content is no longer automatically AI-translated.
    * Used when the user actively switches from AI translation to Google translation.
    * Note: restorePage() already includes this reset internally, so no extra call is needed when restoring original text.
   */
  // [intent-gate:flag-reset-stop]
  pageTranslator.stopAiAutoTranslate = function () {
    shouldForceAiAfterPageTranslation = false;
  };

  /**
   * Intent event (plan 30 / PR-B, D1/D2): the engine announces a REQUESTED
   * display mode ("google" | "ai" | "original") at the semantic emit points
   * (E1 translatePage / E2 restorePage / E3 translatePageAi). The floating
   * button subscribes and applies it to the highlight + aiModeActive mirror +
   * intent latch — so external ops (popup / context menu / shortcut) and
   * automatic paths (auto-translate / SPA recovery) update the button exactly
   * like a direct click does.
   *
   * Emitted AFTER the engine mirrors are updated (order discipline): the
   * subscriber's derivation is already correct when the intent lands, and the
   * latch covers any residual ordering window.
   */
  const requestedModeObservers = [];
  pageTranslator.onRequestedModeChange = function (callback) {
    requestedModeObservers.push(callback);
  };
  function emitRequestedModeChange(mode) {
    requestedModeObservers.forEach((callback) => {
      try { callback(mode); } catch (e) { console.warn("[DualTran] onRequestedModeChange failed", e); }
    });
  }

  /**
   * Q5: set whether the user is currently in AI mode. The floating button calls
   * this when the user clicks AI (true) or switches away to Google/Original
   * (false). Every switch-away bumps `aiModeEpoch` (#70): the engine suppresses
   * an arrival only when the epoch moved DURING the request — a stale flag from
   * an earlier switch must not veto a later block-scope direct request.
   */
  // [intent-gate:intent-accessors]
  pageTranslator.setAiModeActive = function (active) {
    const next = !!active
    // #70: bump the epoch on every true→false switch (page-level switch-away).
    if (aiModeActive && !next) aiModeEpoch++
    aiModeActive = next
  };

  /**
   * Q: expose current state for UI rebuild (e.g. floating button recreated
   * after SPA navigation). The UI cannot rely on change events alone: when
   * state did not change (page stays "translated" across SPA navigation), no
   * event fires, so a rebuilt UI would fall back to its hardcoded initial
   * state ("original") and highlight the wrong button.
   *
   * Single query interface (B2): all UI components initialize from getState()
   * instead of hardcoding initial values. Individual getters are kept for
   * backward compatibility with the PR #23 implementation.
   */
  pageTranslator.getState = function () {
    return {
      pageLanguageState,
      pageRenderState,
      aiRenderState,
      aiModeActive,
    };
  };

  pageTranslator.getPageLanguageState = function () {
    return pageLanguageState;
  };

  pageTranslator.getPageRenderState = function () {
    return pageRenderState;
  };

  pageTranslator.getAiRenderState = function () {
    return aiRenderState;
  };

  pageTranslator.getAiModeActive = function () {
    return aiModeActive;
  };

  /**
   * Intent propagation (plan 30 / Q2a): a page-level intent action reaches
   * every registered block at the dispatch moment. Blocks that are already
   * in-flight (AI) do not re-fire anything — the write is a plain intent
   * record change; display keeps following actual events.
   */
  pageTranslator.propagateIntentToBlocks = function (mode) {
    if (mode !== "google" && mode !== "ai" && mode !== "original") return;
    getAllProxies().forEach((p) => {
      try {
        const st = p._st ? p._st() : null;
        if (!st) return;
        if (st.intentMode === mode) return;
        // Switch-away edge (Q2c): leaving AI intent while an AI request is in
        // flight bumps the block's intent epoch, so the arrival keeps/loses
        // the display instead of stealing it (newLine keeps / replaceOriginal
        // discards — applied by the arrival gate below). Rule symmetry: the
        // same in-flight predicate as the click path in
        // handleSingletonBtnClick — an idle block has nothing to suppress,
        // and bumping it would churn the epoch for later requests.
        if (st.intentMode === "ai" && mode !== "ai") {
          const aiInFlight = st.aiStatus === "queuing" || st.aiStatus === "translating";
          if (aiInFlight) {
            st.blockIntentEpoch = (st.blockIntentEpoch ?? 0) + 1;
          }
        }
        st.intentMode = mode;
      } catch (e) { console.warn("[DualTran] propagateIntentToBlocks failed", e); }
    });
    // #57: the always-visible inline rows render from intentMode — one
    // page-level write, every row follows.
    try { syncAllBlockBadgeActiveStates(); } catch (e) { console.warn("[DualTran] inline control sync failed", e); }
  };

  /**
   * Show only Google translations (hide AI spans). Called when user clicks Google button
   * while AI is active — switches from AI view to Google-only view without re-translating.
   */
  // [intent-gate:show-only-writes]
  pageTranslator.showGoogleOnly = function () {
    getAllProxies().forEach((p) => {
      // Per-block logic lives in aiUiState.applyShowGoogleOnlyState so the
      // replaceOriginal-mode restoration bug is locked down by a unit test
      // at the same seam the bug occurs.
      applyShowGoogleOnlyState(p, nodesToRestore);
    });
    shouldForceAiAfterPageTranslation = false;
  };

  /**
   * Show only AI translations (hide Google spans). Called when user clicks AI button
   * while Google is active and AI results are already available (newLine mode).
   * Local switch only — zero network requests (Q10a/Q17).
   */
  pageTranslator.showAiOnly = function () {
    getAllProxies().forEach((p) => {
      // Per-block logic lives in aiUiState.applyShowAiOnlyState so the
      // local-switch semantics (zero requests, aiStatus preserved) are
      // locked down by a unit test at the same seam the bug occurs.
      applyShowAiOnlyState(p);
    });
    shouldForceAiAfterPageTranslation = true;
  };

  /**
   * Whether any registered block has an AI result available for local re-show
   * (newLine mode: aiSpan has text). Used by the floating button to decide
   * between local switch (showAiOnly) and re-request (Q10a).
   */
  pageTranslator.hasAiResults = function () {
    return getAllProxies().some((p) => {
      try {
        return !!(p.aiSpan && p.aiSpan.textContent && p.aiSpan.textContent.trim().length > 0);
      } catch (_) {
        return false;
      }
    });
  };

  function setPageRenderState(state) {
    if (pageRenderState !== state) {
      pageRenderState = state;
      pageRenderStateObservers.forEach((cb) => cb(state));
    }
  }  

  // [intent-gate:translate-page-ai-flag]
  pageTranslator.applyProviderRequiredGate = applyProviderRequiredGate;
  pageTranslator.translatePageAi = function (targetLanguage) {
    // SPEC 2.1 #5: no provider configured → the primary AI entry is disabled and
    // carries providerRequiredError as its tooltip; no flow starts, no request.
    // This shares the no-key early return below: both mean "AI is not usable
    // yet", and both must announce the same intent.
    const providerConfigured = !!String(twpConfig.get("aiProvider") || "").trim();
    pageTranslator.applyProviderRequiredGate(providerConfigured);

    if (!providerConfigured || !hasActiveProviderApiKey()) {
      // E3 (plan 30 / §3.2, audit fix): the intent is announced even on the
      // no-key early return. An external no-key AI op (popup / context menu /
      // shortcut) must still move the highlight (D1): the click path writes
      // it inline, external ops depend on this event. Q4: the latch holds AI
      // until derivation converges — with no flow started it releases only
      // via restore/rebuild.
      emitRequestedModeChange("ai");
      shouldForceAiAfterPageTranslation = false;
      if (providerConfigured) {
        promptToConfigureAiProvider();
      } else {
        // The missing thing is the provider itself, not an API key: say so
        // instead of opening the "set an API key" prompt.
        showProviderRequiredToast(
          getMessageWithFallback(
            "providerRequiredError",
            "Choose an AI provider in settings before translating."
          )
        );
      }
      return false;
    }

    shouldForceAiAfterPageTranslation = true;
     // User actively clicks AI button → clear the rate limit countdown after clearing errors,
     // otherwise _shouldSkipAiTranslation will skip the request due to rateLimitCountdown > 0
    openAiRateLimitCountDown = 0;
    setAiRenderState("loading");
    // E3 (plan 30): the AI intent is announced after the engine mirror update.
    emitRequestedModeChange("ai");
    if (pageLanguageState === "original") {
      pageTranslator.translatePage(targetLanguage);
      // Start the first AI batch immediately instead of waiting for the next
      // aiTranslationInterval tick. This also gives the AI spinners a chance
      // to appear before the Google spinners are cleared below.
      clearTimeout(timerAiTran);
      aiTranslateDynamically();
    } else {
       // Page is already translated (e.g., by Google) → reset error blocks to idle,
      // otherwise getProxiesForTranslation() will filter out blocks in translationError state,
      // causing aiTranslateDynamically() to have no blocks to translate and not send requests
      getAllProxies().forEach((p) => {
        if (p.translationStatus === "translationError" || p.translationStatus === "userPinned") {
          p.translationStatus = "idle";
        }
      });
      // If already translated, force AI on remaining un-AI-translated nodes
      clearTimeout(timerAiTran);
      aiTranslateDynamically();
    }
    // GitHub Actions-style pages can have a slow Google backlog (2 in flight,
    // 150ms apart) while AI finishes the whole page first. AI is now the active
    // engine, so stop new Google batches and clear their loading spinners —
    // otherwise the page reads "AI translated" with old Google spinners stuck
    // on every actor/label block.
    googleDispatchAborted = true;
    clearLoadingBlockIndicators("google");
    return true;
  };

  /**
    * Translate the entire page
   * @param {*} targetLanguage 
   */
  pageTranslator.translatePage = function (targetLanguage) {
    // [intent-gate:run-arm-restore]
    const shouldForceAiForThisRun = shouldForceAiAfterPageTranslation
    fooCount++;
     // Restore original page. silent=true (plan 30 / E2): this internal call
     // must not announce an "original" intent — the run's own intent is
     // announced below (E1), and a spurious original would race it.
    pageTranslator.restorePage(true);
    // #152 (D6 follow-up): the flag restore reads the SAME source as the E1
    // announcement below (`&& aiModeActive`). An armed run whose effective
    // intent is google (the user explicitly switched away before this run)
    // must NOT keep the AI auto-loop armed: the batch would dispatch AI
    // anyway, and its arrivals pass the #70 epoch gate (no switch DURING the
    // request) to steal the display — button google, page AI (cross-page
    // back-nav + same-page armed cells). Disarming here is the loop-side
    // twin of the announcement gate; the user's one AI click re-arms it.
    shouldForceAiAfterPageTranslation = shouldForceAiForThisRun && aiModeActive
    resetGoogleDispatchState()
    setPageRenderState("loading")
    setAiRenderState(shouldForceAiAfterPageTranslation ? "loading" : "idle")
     // Enable hover-to-show-original text
    showOriginal.enable();
     // Remove erroneous translations
    chrome.runtime.sendMessage({ action: "removeTranslationsWithError" });

     // true: use translated node order; false: maintain original HTML node order (re-sorted results)
    dontSortResults = resolveDontSortResults(twpConfig.get("dontSortResults"));

    if (targetLanguage) {
      currentTargetLanguage = targetLanguage;
    } else {
      currentTargetLanguage = twpConfig.get("targetLanguage")
    }

     // Get info list for all nodes to translate (one-dimensional array)
    piecesToTranslate = getPiecesToTranslate();

     // Plan 118 / P1: register the AI blocks from the SOURCE scan, before any
     // engine arrives. A Google failure must not be able to remove AI's work
     // set (the pre-#218 "no blocks to translate" coupling).
    registerSourceBlocks(piecesToTranslate);

     // Get info list for all attributes to translate (one-dimensional array)
    attributesToTranslate = getAttributesToTranslate();

    pageLanguageState = "translated";
    // Single announcement outlet (plan 40 / #137): observer broadcast + SW
    // message in one place — see announcePageLanguageState.
    announcePageLanguageState(pageLanguageState);
    currentPageLanguage = currentTargetLanguage;

    // E1 (plan 30): announce the run's intent AFTER the mirror update and
    // AFTER the observers (order discipline — see onRequestedModeChange).
    // D6: the announcement is gated by the derivation rule (aiModeActive),
    // not the raw armed flag. When the user explicitly switched away (the
    // Google click wrote aiModeActive=false before this run), the run's AI
    // arrivals are kept/discarded without stealing the display (Q22/Q23),
    // so the run's effective intent is Google — announcing "ai" from the
    // stale armed flag alone clobbered the explicit click (E2E
    // floating-btn-three-state replaceOriginal step 2: armed marker from
    // the previous pass, Google click → AI highlighted).
    // [intent-gate:announce-e1]
    emitRequestedModeChange(shouldForceAiForThisRun && aiModeActive ? "ai" : "google");

     // Translate title
    translatePageTitle();

     // Listen for node changes
    enableMutatinObserver();

     // Translate nodes and attributes (with setTimeout timer)
    translateDynamically();
  };

   // Restore original page
  // [intent-gate:restore-page-reset]
  pageTranslator.restorePage = function (silent = false) {
    shouldForceAiAfterPageTranslation = false;
    resetGoogleDispatchState();
    setPageRenderState("idle");
    setAiRenderState("idle");
     // User actively restores original text; clear AI translation marker to avoid auto-triggering AI translation on back navigation
    removeAiAppliedFlag();
     // Plan 118 / P2: drop stale block registrations before the views are
     // removed. replaceOriginal source elements survive restore; without this
     // the next run would see the old state and skip re-registration.
    try { clearAllBlockStates(); } catch (e) { console.warn("[DualTran] clearAllBlockStates failed", e); }
     // Remove all <translated> elements
    document.querySelectorAll("translated").forEach((node) => { node.parentNode.removeChild(node); node = null })

    // Remove all block-level translation indicators (plan 127: also clears the
    // lifecycle ledger, so a restore cannot leave audit records for removed DOM).
    clearAllBlockIndicators()

     // Remove all inline button groups (including their AI and Google buttons)
     // Destroy the singleton button group
    destroySingletonButtonGroup();
     // Remove all leftover AI buttons
    document.querySelectorAll(".dualtran-ai-btn").forEach((node) => { if (node.parentNode) node.parentNode.removeChild(node); node = null })

     // Remove all AI translated text in inline replacement mode
    document.querySelectorAll(".dualtran-aitranslatedtext-replacemode").forEach((node) => { node.parentNode.removeChild(node); node = null })

     // Remove all unlimit-height classes
    document.querySelectorAll(".unlimit-height").forEach((node) => { node.classList.remove('unlimit-height') })
    document.querySelectorAll(".unlimit-height-2").forEach((node) => { node.classList.remove('unlimit-height-2') })

    fooCount++;
    piecesToTranslate = [];

     // Disable hover-to-show-original text (because we are already on the original page)
    showOriginal.disable();

     // Stop listening for node changes
    disableMutatinObserver();

    pageLanguageState = "original";
    // #134: silent=true (translatePage's internal restore) must not announce
    // "original" on ANY channel. The leaked observer broadcast previously ran
    // the floating button's full user-level restore semantics mid-run
    // (cleared aiModeActive + bumped aiModeEpoch), so E1 then announced
    // "google" while the run restored AI text — both button groups highlighted
    // Google after SPA back/forward navigation. The same synchronous run
    // re-declares "translated" below, so consumers still converge; a
    // user-initiated restore (silent=false) keeps both channels untouched.
    // Plan 40 / #137: both channels now live in the single outlet
    // (announcePageLanguageState), so "suppress on every channel" is the
    // outlet's contract, not a per-site duty.
    announcePageLanguageState(pageLanguageState, { silent });
    currentPageLanguage = originalTabLanguage;

    // E2 (plan 30): announce the restore intent AFTER the mirror update and
    // the observers. silent=true suppresses it for internal calls (translatePage
    // restores first, then announces its own intent — E1).
    if (!silent) emitRequestedModeChange("original");

    if (originalPageTitle) {
      document.title = originalPageTitle;
    }
    originalPageTitle = null;

    for (const ntr of nodesToRestore) {
       // If the current element is the same as the original element
      if (ntr.node === ntr.original) {
         // // If the current element content is translated text
        // if (ntr.node.textContent === ntr.translatedText) {
         //   // Replace translated text with original text
        //   ntr.node.textContent = ntr.originalText;
        // }
        ntr.node.textContent = ntr.originalText;
        markTextWrite(ntr.node);
      }
       // Current element is different from original element
      else {
         // Replace current element with original element
        ntr.node.replaceWith(ntr.original);
      }
    }
    nodesToRestore = [];

    //TODO do not restore attributes that have been modified
    for (const ati of attributesToTranslate) {
      if (ati.isTranslated) {
        ati.node.setAttribute(ati.attrName, ati.original);
        // Mark the restore write too — otherwise the observer would read this
        // as a host update and re-translate the restored source text
        // (#98 follow-up, attribute channel).
        markAttributeWrite(ati.node, ati.attrName);
      }
    }
    attributesToTranslate = [];
  };

  /**
    * Switch translation service
   */
  pageTranslator.swapTranslationService = function () {
    if (currentPageTranslatorService === "google") {
      currentPageTranslatorService = "yandex";
    } else {
      currentPageTranslatorService = "google";
    }
    if (pageLanguageState === "translated") {
      pageTranslator.translatePage();
    }
  };

   // Expose internal functions for testing (following the precedent of resolveDontSortResults / shouldTriggerAiImprove)
   /** @internal — for testing translateResults and addTranslatedContent behavior */
  pageTranslator._translateResults = translateResults;
   /** @internal — for testing */
  pageTranslator._addTranslatedContent = addTranslatedContent;
   /** @internal — for testing source-derived block registration (plan 118 / P1) */
  pageTranslator._registerSourceBlocks = registerSourceBlocks;
   /** @internal — for testing getPiecesToTranslate DOM parsing behavior */
  pageTranslator._getPiecesToTranslate = getPiecesToTranslate;
   /** @internal — for testing custom dictionary filtering */
  pageTranslator._filterKeywordsInText = filterKeywordsInText;
   /** @internal — for testing custom dictionary replacement */
  pageTranslator._handleCustomWords = handleCustomWords;
   /** @internal — for testing the single-entry hover button click executor (#65) */
   pageTranslator._handleSingletonBtnClick = handleSingletonBtnClick;
   /** @internal — for testing viewport-aware translation */
  pageTranslator._translateDynamically = translateDynamically;
   /** @internal — for testing provider → model mapping */
  pageTranslator._getModelForProvider = getModelForProvider;
   /** @internal — for testing provider → reasoning depth mapping */
  pageTranslator._getReasoningDepthForProvider = getReasoningDepthForProvider;
   /** @internal — for testing AI continuous translation mode (detects "dynamic content AI translation failure" regressions) */
  pageTranslator._aiTranslateDynamically = aiTranslateDynamically;
   /** @internal — for testing: set shouldForceAiAfterPageTranslation internal state */
  // [intent-gate:test-hooks]
  pageTranslator._setForceAiTranslation = (v) => { shouldForceAiAfterPageTranslation = v; };
   /** @internal — for testing the #152 disarm contract: read shouldForceAiAfterPageTranslation */
  pageTranslator._getForceAiTranslation = () => shouldForceAiAfterPageTranslation;
   /** @internal — for testing the #70 arrival gate: read the page-level mode epoch */
  pageTranslator._getAiModeEpoch = () => aiModeEpoch;
   /** @internal — for testing the #70 arrival gate: evaluate an arrival against a captured epoch */
  pageTranslator._isAiArrivalAllowed = (capturedEpoch) => isAiArrivalAllowedForBlock(capturedEpoch);
   /** @internal — for testing per-block restore: replace the nodesToRestore array */
   pageTranslator._setNodesToRestoreForTest = (arr) => { nodesToRestore = arr; };
   /** @internal — for testing MutationObserver translated-descendant filtering */
   pageTranslator._isDescendantOfTranslated = isDescendantOfTranslated;
   /** @internal — for testing MutationObserver DualTran-generated node filtering */
   pageTranslator._isDualTranGeneratedNode = isDualTranGeneratedNode;
   /** @internal — for testing: trigger updatePiecesToTranslateWithNewNodes manually */
   pageTranslator._updatePiecesToTranslateWithNewNodes = updatePiecesToTranslateWithNewNodes;
   /** @internal — for testing: read current observer newNodes array */
  pageTranslator._getNewNodes = () => newNodes;
   /** @internal — for testing #98: drive the observer callback with synthetic records */
  pageTranslator._handleObserverMutations = handleObserverMutations;
   /** @internal — for testing #98: read the host-updated text node set */
  pageTranslator._getHostUpdatedTextNodes = () => hostUpdatedTextNodes;
   /** @internal — for testing #98 follow-up: read the host-updated attribute map */
  pageTranslator._getHostUpdatedAttributes = () => hostUpdatedAttributes;
   /** @internal — for testing #98 follow-up: read the attributesToTranslate array */
  pageTranslator._getAttributesToTranslateArray = () => attributesToTranslate;
   /** @internal — for testing #98 follow-up: run getAttributesToTranslate on a root */
  pageTranslator._getAttributesToTranslate = (root) => getAttributesToTranslate(root);
   /** @internal — for testing #98 follow-up: run translateAttributes with fixed results */
  pageTranslator._translateAttributes = (now, results, outcomes) => translateAttributes(now, results, outcomes);
   /** @internal — for testing #98: read the current piecesToTranslate array */
  pageTranslator._getPiecesToTranslateArray = () => piecesToTranslate;

  let alreadyGotTheLanguage = false;
   // Callback function for when tab language is detected
  const observersOnTabLanguageDetected = [];

  /**
    * Call callback or add callback for "get tab language" message
   * @param {Function} callback 
   */
  pageTranslator.onGetOriginalTabLanguage = function (callback) {
    if (alreadyGotTheLanguage) {
      callback(originalTabLanguage);
    } else {
      observersOnTabLanguageDetected.push(callback);
    }
  };

  chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === "translatePage") {
      if (request.targetLanguage === "original") {
        pageTranslator.restorePage();
      } else {
        pageTranslator.translatePage(request.targetLanguage);
      }
    } else if (request.action === "restorePage") {
      pageTranslator.restorePage();
    } else if (request.action === "getFloatingUiState") {
      // Plan 30 / Q5b: the floating button's intent SSOT (highlight + latch +
      // displayMode) for E2E state-consistency assertions. The store module
      // is the single owner — query it directly (same process, shared import).
      sendResponse({ ...getUiStateStoreState() });
    } else if (request.action === "getFloatingUiStateLog") {
      // Diagnostic aid (plan 30 / D6): the floating UI store's change log,
      // for E2E failure dumps — "which writer moved the highlight" is the
      // first question for every state bug (08-ui-state-ssot-plan.md).
      sendResponse(dumpUiStateLog());
    } else if (request.action === "getOriginalTabLanguage") {
      pageTranslator.onGetOriginalTabLanguage(function () {
        sendResponse(originalTabLanguage);
      });
      return true;
    } else if (request.action === "getCurrentPageLanguage") {
      sendResponse(currentPageLanguage);
    } else if (request.action === "getCurrentPageLanguageState") {
      sendResponse(pageLanguageState);
    } else if (request.action === "getCurrentUiState") {
      // [intent-gate:engine-payload]
      // A2: full engine state for E2E state-consistency assertions
      // (assertUiStateMatchesEngine). Mirrors pageTranslator.getState().
      sendResponse({
        pageLanguageState,
        pageRenderState,
        aiRenderState,
        aiModeActive,
      });
    } else if (request.action === "getIndicatorAudit") {
      // Plan 127: read-only lifecycle ledger for E2E/canary assertions.
      // Isolated world only — do not expose this on the page window.
      sendResponse(getIndicatorAudit());
    } else if (request.action === "getCurrentPageTranslatorService") {
      sendResponse(currentPageTranslatorService);
    } else if (request.action === "swapTranslationService") {
      pageTranslator.swapTranslationService();
    } else if (request.action === "toggle-translation") {
      if (pageLanguageState === "translated") {
        pageTranslator.restorePage();
      } else {
        pageTranslator.translatePage();
      }
    } else if (request.action === "translate-page-google") {
      pageTranslator.translatePage();
    } else if (request.action === "translate-page-ai") {
      pageTranslator.translatePageAi();
    } else if (request.action === "restore-original") {
      pageTranslator.restorePage();
    } else if (request.action === "autoTranslateBecauseClickedALink") {
      if (twpConfig.get("autoTranslateWhenClickingALink") === "yes") {
        pageTranslator.onGetOriginalTabLanguage(function () {
          if (
            pageLanguageState === "original" &&
            originalTabLanguage !== currentTargetLanguage &&
            twpConfig
              .get("neverTranslateLangs")
              .indexOf(originalTabLanguage) === -1
          ) {
            pageTranslator.translatePage();
          }
        });
      }
    }
  });

  // Requests the detection of the tab language in the background

   // Main frame
  if (window.self === window.top) {
    // is main frame
    const onTabVisible = function () {
      chrome.runtime.sendMessage(
        {
          action: "detectTabLanguage",
        },
        (result) => {
          result = result || "und";
          if (result === "und") {
            originalTabLanguage = result;
            // Issue #145: engine-explicit auto-translate — AI site list wins
            // over the Google site list; AI without a provider key is
            // unavailable (silent: no prompt, no downgrade).
            const undEngine = resolveAutoTranslateEngine({
              langCode: null,
              siteHost: tabHostName,
              aiLangs: twpConfig.get("alwaysTranslateLangsAI") || [],
              aiSites: twpConfig.get("alwaysTranslateSitesAI") || [],
              googleLangs: [],
              googleSites: twpConfig.get("alwaysTranslateSites") || [],
              hasApiKey: hasActiveProviderApiKey(),
            });
            if (undEngine === "ai") {
              pageTranslator.translatePageAi();
            } else if (undEngine === "google") {
              pageTranslator.translatePage();
            }
          } else {
            const langCode = twpLang.fixTLanguageCode(result);
            if (langCode) {
              originalTabLanguage = langCode;
            }
            if (
              location.hostname === "translatewebpages.org" &&
              location.href.indexOf("?autotranslate") !== -1 &&
              twpConfig.get("neverTranslateSites").indexOf(tabHostName) === -1
            ) {
              pageTranslator.translatePage();
            } else {
              if (
                location.hostname !== "translate.googleusercontent.com" &&
                location.hostname !== "translate.google.com" &&
                location.hostname !== "translate.yandex.com"
              ) {
                if (
                  pageLanguageState === "original" &&
                  !platformInfo.isMobile.any &&
                  !chrome.extension.inIncognitoContext
                ) {
                  if (
                    twpConfig
                      .get("neverTranslateSites")
                      .indexOf(tabHostName) === -1
                  ) {
                    // Issue #145: same engine resolution as the 'und' branch.
                    // The `langCode !== currentTargetLanguage` gate that
                    // historically protected the Google language list applies
                    // equally to the AI language list.
                    const knownEngine = resolveAutoTranslateEngine({
                      langCode:
                        langCode && langCode !== currentTargetLanguage
                          ? langCode
                          : null,
                      siteHost: tabHostName,
                      aiLangs: twpConfig.get("alwaysTranslateLangsAI") || [],
                      aiSites: twpConfig.get("alwaysTranslateSitesAI") || [],
                      googleLangs: twpConfig.get("alwaysTranslateLangs") || [],
                      googleSites: twpConfig.get("alwaysTranslateSites") || [],
                      hasApiKey: hasActiveProviderApiKey(),
                    });
                    if (knownEngine === "ai") {
                      pageTranslator.translatePageAi();
                    } else if (knownEngine === "google") {
                      pageTranslator.translatePage();
                    }
                  }
                }
              }
            }
          }

          observersOnTabLanguageDetected.forEach((callback) => callback(originalTabLanguage));
          alreadyGotTheLanguage = true;

           // If sessionStorage has an AI translation marker (indicating this page was previously AI-translated),
           // and the page is currently untranslated, force call translatePage() to restore translation.
           // This handles the scenario where a page is reloaded after Turbo/pjax navigation back:
           // the page is fresh original HTML, but the user had previously translated it, so translation should be auto-restored.
          if (needAutoTranslateFromSession && pageLanguageState === "original") {
            console.log("[AI-STATE] onTabVisible: auto-restoring translation from sessionStorage flag");
            pageTranslator.translatePage();
          }
        }
      );
    };
     // [intent-gate:init-restore]
     // Safety fallback: if the pageshow event fired before the pageshow listener was registered,
     // supplement the sessionStorage marker check here to ensure shouldForceAiAfterPageTranslation
     // is correctly set before onTabVisible → translatePage.
     // Also record the "needs auto-translation" flag so that translatePage() is forced in onTabVisible.
    const needAutoTranslateFromSession = checkAiAppliedFlag();
    if (needAutoTranslateFromSession) {
      console.log("[AI-STATE] init: restoring shouldForceAiAfterPageTranslation from sessionStorage");
      shouldForceAiAfterPageTranslation = true;
      setAiRenderState("loading");
    }
     // Listen for main page visibility and set up visibility change callback
    setTimeout(function () {
      // Teardown guard (issue #47): this module-load visibility timer cannot be
      // cancelled and may fire after the DOM context is gone. In vitest, the
      // jsdom environment can be torn down before the 120ms elapses (the test
      // file imports a fresh module per test); a bare `document` access then
      // throws ReferenceError, reported as an unhandled error that fails the
      // zero-tolerance CI job even when every test passes (PR #46 CI, run
      // 34965080915). No document context → nothing to check → no-op.
      // Symmetric with the module-load guard in singletonBtnGroup.js (DUMMY_NODE).
      if (typeof document === "undefined") return;
      // Failure containment (issue #96): this timer also fires MID-FILE when
      // the importing test file runs longer than 120ms (guaranteed under
      // coverage instrumentation) while the test file's host mocks are still
      // thin (e.g. platformInfo mocked as {} → platformInfo.isMobile is
      // undefined). The visibility check is best-effort — the user can always
      // translate manually — so no failure in the whole chain may escape the
      // callback: an escaped TypeError is reported by vitest as an unhandled
      // error and fails the zero-tolerance job even when every test passes
      // (master 34f0e01 Coverage job, run 36236786748). Contained and warned,
      // never rethrown — in production and under test alike.
      const runVisibilityCheck = function () {
        try {
          onTabVisible();
        } catch (e) {
          console.warn("[DualTran] module-load visibility check failed; auto-translate skipped", e);
        }
      };
      if (document.visibilityState == "visible") {
        runVisibilityCheck();
      } else {
        const handleVisibilityChange = function () {
          if (document.visibilityState == "visible") {
            document.removeEventListener(
              "visibilitychange",
              handleVisibilityChange
            );
            runVisibilityCheck();
          }
        };
        document.addEventListener(
          "visibilitychange",
          handleVisibilityChange,
          false
        );
      }
    }, 120);
  }
   // Non-main frame
  else {
    // is subframe (iframe)
    chrome.runtime.sendMessage(
      {
        action: "getMainFrameTabLanguage",
      },
      (result) => {
        originalTabLanguage = result || "und";
        observersOnTabLanguageDetected.forEach((callback) => callback(originalTabLanguage));
        alreadyGotTheLanguage = true;
      }
    );

     // Get main frame state
    chrome.runtime.sendMessage(
      {
        action: "getMainFramePageLanguageState",
      },
      (result) => {
        if (result === "translated" && pageLanguageState === "original") {
          pageTranslator.translatePage();
        }
      }
    );
  }

  showOriginal.enabledObserverSubscribe(function () {
    if (pageLanguageState !== "original") {
      pageTranslator.translatePage();
    }
  });
});

window.addEventListener("beforeunload", (event) => {
   console.log("beforeunload event triggered")
  abortControllers.forEach((controller) => {
    controller.abort()
  })
});

export { backgroundTranslateSingleText, pageTranslator, aiTranslateText, _shouldSkipAiTranslation, getAiAppliedStorageKey, saveAiAppliedFlag, checkAiAppliedFlag, removeAiAppliedFlag, _registerAiForShowOriginal, emitDualTranDebugLog }
