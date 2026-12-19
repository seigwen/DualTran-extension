/**
 * Video subtitle controller (plan 148 P1).
 *
 * Lives in the ISOLATED content-script world. Owns the whole subtitle
 * lifecycle for one page:
 *   - config-driven activate/deactivate (master switch videoSubtitleEnabled)
 *   - YouTube track selection + timedtext fetch (via pageHook message bridge)
 *   - cue parsing / ASR merging / ambient filtering
 *   - prefetched batch translation (Google background message or AI <译泽> XML)
 *   - Shadow DOM overlay, style variables, learning mode
 *   - in-player quick button + control panel
 *
 * All host APIs (config, translation, page messaging, timers) are injected so
 * the controller can run under jsdom in tests. Text is written with
 * textContent only — never innerHTML.
 */

import { getSiteAdapter } from "../core/videoSubtitle/sites.js";
import { parseSubtitleResponse } from "../core/videoSubtitle/parsers.js";
import {
  alignTranslatedCues,
  filterAmbientSounds,
  findActiveCues,
  isSameLanguage,
  mergeAsrCues,
  selectTrack,
  toYouTubeLanguageCode,
} from "../core/videoSubtitle/cues.js";
import {
  AI_BATCH_LIMITS,
  GOOGLE_BATCH_LIMITS,
  PREFETCH_DEFAULTS,
  buildAiSubtitleContent,
  mergeTranslationsInto,
  missingTranslatedCues,
  parseAiSubtitleResponse,
  planBatches,
  selectPrefetchCues,
  splitCuesInHalf,
} from "../core/videoSubtitle/batch.js";
import {
  DEFAULT_VIDEO_SUBTITLE_STYLE,
  VIDEO_SUBTITLE_STYLE_LIMITS,
  buildSubtitleCssVariables,
  computeBaseFontSize,
  normalizeVideoSubtitleStyle,
  resolveDisplayMode,
  resolveTranslationPosition,
  resolveVideoSubtitleService,
} from "../core/videoSubtitle/style.js";

const MAX_TRANSLATION_LENGTH = 2000;
const GOOGLE_FAILURE_COOLDOWN_MS = 15000;
const MIN_PREFETCH_INTERVAL_MS = 400;
const LOOP_INTERVAL_MS = 500;
const QUICK_BUTTON_CLASS = "dt-sub-quick";
const PANEL_CLASS = "dt-sub-panel";

const OVERLAY_CSS = `
:host { all: initial; position: absolute; inset: 0; display: block; pointer-events: none; z-index: 60; }
.dt-sub-window { position: absolute; left: 5%; width: 90%; bottom: 8%; display: flex; flex-direction: column; align-items: center; gap: 2px; pointer-events: none; text-align: center; }
.dt-sub-window.dt-learning { pointer-events: auto; cursor: pointer; }
.dt-sub-line { max-width: 100%; padding: 4px 12px; border-radius: 10px; background: var(--dt-sub-bg, rgba(8, 8, 8, 0.75)); text-shadow: var(--dt-sub-text-shadow, 0 2px 4px rgba(0, 0, 0, 0.9)); line-height: 1.35; white-space: pre-wrap; word-break: break-word; box-sizing: border-box; }
.dt-sub-line:empty { display: none; }
.dt-sub-line.dt-source { color: var(--dt-sub-source-color, #ffffff); font-size: var(--dt-sub-source-size, 20px); font-weight: var(--dt-sub-source-weight, 400); font-family: var(--dt-sub-source-family, inherit); order: 1; }
.dt-sub-line.dt-translation { color: var(--dt-sub-translation-color, #ffffff); font-size: var(--dt-sub-translation-size, 20px); font-weight: var(--dt-sub-translation-weight, 400); font-family: var(--dt-sub-translation-family, inherit); order: 2; }
.dt-sub-window.dt-translation-first .dt-source { order: 2; }
.dt-sub-window.dt-translation-first .dt-translation { order: 1; }
.dt-sub-window.dt-learning .dt-translation { visibility: hidden; }
.dt-sub-window.dt-learning.dt-learning-revealed .dt-translation,
.dt-sub-window.dt-learning:hover .dt-translation { visibility: visible; }
.dt-sub-quick { position: absolute; right: 12px; bottom: 12px; pointer-events: auto; cursor: pointer; background: rgba(20, 20, 20, 0.72); color: #ffffff; border: 1px solid rgba(255, 255, 255, 0.28); border-radius: 6px; padding: 2px 8px; font-size: 12px; opacity: 0.55; z-index: 61; user-select: none; }
.dt-sub-quick:hover { opacity: 1; }
.dt-sub-quick[hidden] { display: none; }
.dt-sub-panel { position: absolute; right: 12px; bottom: 44px; width: 260px; background: rgba(24, 24, 24, 0.96); color: #ffffff; padding: 10px; border-radius: 8px; pointer-events: auto; font-size: 12px; display: flex; flex-direction: column; gap: 6px; z-index: 62; }
.dt-sub-panel[hidden] { display: none; }
.dt-sub-panel-row { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
.dt-sub-panel-row label { font-size: 12px; color: #ffffff; }
.dt-sub-panel select, .dt-sub-panel input[type="range"] { max-width: 130px; }
.dt-sub-panel button { width: 100%; cursor: pointer; }
.dt-sub-status { color: #ffd24d; font-size: 11px; }
.dt-sub-status:empty { display: none; }
`;

function copyStylePatch(patch) {
  const out = {};
  if (!patch || typeof patch !== "object") return out;
  for (const key of Object.keys(DEFAULT_VIDEO_SUBTITLE_STYLE)) {
    if (key in patch) out[key] = patch[key];
  }
  return out;
}

function validateTracksPayload(payload) {
  if (!payload || typeof payload !== "object") return null;
  const videoId = typeof payload.videoId === "string" ? payload.videoId.slice(0, 64) : "";
  const isLive = payload.isLive === true;
  const rawTracks = Array.isArray(payload.tracks) ? payload.tracks.slice(0, 200) : [];
  const tracks = [];
  for (const raw of rawTracks) {
    if (!raw || typeof raw !== "object") continue;
    if (typeof raw.baseUrl !== "string" || !raw.baseUrl || raw.baseUrl.length > 8000) continue;
    tracks.push({
      languageCode: typeof raw.languageCode === "string" ? raw.languageCode.slice(0, 64) : "",
      kind: typeof raw.kind === "string" ? raw.kind.slice(0, 32) : "",
      name: typeof raw.name === "string" ? raw.name.slice(0, 200) : "",
      baseUrl: raw.baseUrl,
    });
  }
  return { videoId, isLive, tracks };
}

function withQueryParam(url, name, value) {
  try {
    const parsed = new URL(url);
    parsed.searchParams.set(name, value);
    return parsed.toString();
  } catch (_) {
    return url;
  }
}

export function createVideoSubtitleController(deps = {}) {
  const doc = deps.document || (typeof document !== "undefined" ? document : null);
  const win = deps.win || (doc ? doc.defaultView : null);
  const config = deps.config;
  const adapter = deps.adapter || getSiteAdapter(deps.hostname || (win && win.location && win.location.hostname) || "");
  const t = deps.t || ((key) => key);
  const now = deps.now || (() => Date.now());
  const translateGoogle = deps.translateGoogle || (async () => ({ results: null, outcomes: null }));
  const translateAi = deps.translateAi || (async () => "");
  const requestTrack = deps.requestTrack || (async () => "");
  const openOptions = deps.openOptions || (() => {});
  const getTargetLanguage = deps.getTargetLanguage || (() => config.get("targetLanguage"));
  const AbortControllerImpl = deps.AbortControllerImpl !== undefined
    ? deps.AbortControllerImpl
    : (typeof AbortController !== "undefined" ? AbortController : null);
  const setIntervalFn = deps.setInterval || ((fn, ms) => win.setInterval(fn, ms));
  const clearIntervalFn = deps.clearInterval || ((id) => win.clearInterval(id));
  const requestAnimationFrameFn = deps.requestAnimationFrame !== undefined
    ? deps.requestAnimationFrame
    : (win && typeof win.requestAnimationFrame === "function" ? win.requestAnimationFrame.bind(win) : null);
  const setTimeoutFn = deps.setTimeout || ((fn, ms) => win.setTimeout(fn, ms));
  const clearTimeoutFn = deps.clearTimeout || ((id) => win.clearTimeout(id));

  let started = false;
  let active = false;
  let player = null;
  let video = null;
  let host = null;
  let shadow = null;
  let windowEl = null;
  let sourceLine = null;
  let translationLine = null;
  let quickBtn = null;
  let panel = null;
  let panelDisplaySelect = null;
  let panelPositionSelect = null;
  let panelSourceSize = null;
  let panelTranslationSize = null;
  let panelOpacity = null;
  let panelToggleBtn = null;
  let panelStatus = null;
  let nativeStyleEl = null;
  let nativeHidden = false;

  let baseCues = [];
  let cues = [];
  let translations = new Map();
  let queuedIds = new Set();
  let inflightIds = new Set();
  let failedIds = new Set();
  let queuedKeys = new Set();
  let queue = [];
  let processing = false;
  let generation = 0;
  let abortController = null;
  let cooldownUntil = 0;
  let lastError = "";
  let lastTracksPayload = null;
  let currentTrack = null;
  let currentTrackIsAsr = false;
  let skipTranslation = false;
  let videoId = "";
  let loaded = false;
  let noSubtitles = false;
  let isLiveVideo = false;
  let isAdShowingState = false;
  let sessionTranslateChoice = null;
  let pendingPlatformTranslations = null;
  let lastSourceText = "";
  let lastTranslationText = "";
  let lastPrefetchCheck = 0;
  let lastPrefetchTime = -1;
  let loopId = null;
  let rafPending = false;
  let messageHandler = null;
  let panelOpen = false;

  function currentTime() {
    try {
      if (video && Number.isFinite(Number(video.currentTime))) return Number(video.currentTime);
      if (player) {
        const found = player.querySelector(adapter.videoSelector || "video");
        if (found && Number.isFinite(Number(found.currentTime))) return Number(found.currentTime);
      }
    } catch (_) {
      /* ignore */
    }
    return 0;
  }

  function postToPage(type, payload) {
    try {
      if (!win || typeof win.postMessage !== "function") return;
      win.postMessage({ __dualtranVideoSubtitle: 1, type, payload }, "*");
    } catch (_) {
      /* ignore */
    }
  }

  function abortCurrent() {
    if (abortController) {
      try {
        abortController.abort();
      } catch (_) {
        /* ignore */
      }
      abortController = null;
    }
  }

  function setNativeCaptionHiding(hide) {
    if (!doc || !adapter) return;
    if (hide === nativeHidden) return;
    nativeHidden = hide;
    try {
      if (hide) {
        doc.documentElement.setAttribute("data-dualtran-video-subtitle", "1");
        if (!nativeStyleEl) {
          nativeStyleEl = doc.createElement("style");
          nativeStyleEl.id = "dualtran-video-subtitle-native-css";
          nativeStyleEl.textContent = `${adapter.nativeCaptionSelectors.join(", ")} { opacity: 0 !important; }`;
          (doc.head || doc.documentElement).appendChild(nativeStyleEl);
        }
      } else {
        doc.documentElement.removeAttribute("data-dualtran-video-subtitle");
        if (nativeStyleEl && nativeStyleEl.parentNode) nativeStyleEl.parentNode.removeChild(nativeStyleEl);
        nativeStyleEl = null;
      }
    } catch (_) {
      /* ignore */
    }
  }

  function createPanelSelect(className, key, options) {
    const select = doc.createElement("select");
    select.className = className;
    for (const option of options) {
      const optionEl = doc.createElement("option");
      optionEl.value = option.value;
      optionEl.textContent = t(option.labelKey);
      select.appendChild(optionEl);
    }
    select.addEventListener("change", () => {
      config.set(key, select.value);
    });
    return select;
  }

  function createPanelRange(className, styleKey) {
    const input = doc.createElement("input");
    input.type = "range";
    input.className = className;
    input.min = String(styleKey === "backgroundOpacity" ? VIDEO_SUBTITLE_STYLE_LIMITS.opacityMin : VIDEO_SUBTITLE_STYLE_LIMITS.fontSizeMin);
    input.max = String(styleKey === "backgroundOpacity" ? VIDEO_SUBTITLE_STYLE_LIMITS.opacityMax : VIDEO_SUBTITLE_STYLE_LIMITS.fontSizeMax);
    input.step = "5";
    input.addEventListener("input", () => {
      updateStyle({ [styleKey]: Number(input.value) });
    });
    return input;
  }

  function createPanelRow(labelKey, control) {
    const row = doc.createElement("div");
    row.className = "dt-sub-panel-row";
    const label = doc.createElement("label");
    label.textContent = t(labelKey);
    row.append(label, control);
    return row;
  }

  function buildPanel() {
    const el = doc.createElement("div");
    el.className = PANEL_CLASS;
    el.hidden = true;
    panelDisplaySelect = createPanelSelect("dt-sub-panel-display", "videoSubtitleDisplayMode", [
      { value: "dual", labelKey: "videoSubtitleDisplayModeDual" },
      { value: "translation", labelKey: "videoSubtitleDisplayModeTranslation" },
    ]);
    panelPositionSelect = createPanelSelect("dt-sub-panel-position", "videoSubtitleTranslationPosition", [
      { value: "bottom", labelKey: "videoSubtitleSourceFirst" },
      { value: "top", labelKey: "videoSubtitleTranslationFirst" },
    ]);
    panelSourceSize = createPanelRange("dt-sub-panel-source-size", "sourceFontSize");
    panelTranslationSize = createPanelRange("dt-sub-panel-translation-size", "translationFontSize");
    panelOpacity = createPanelRange("dt-sub-panel-opacity", "backgroundOpacity");
    panelToggleBtn = doc.createElement("button");
    panelToggleBtn.type = "button";
    panelToggleBtn.className = "dt-sub-panel-toggle";
    panelToggleBtn.addEventListener("click", () => {
      sessionTranslateChoice = !isOverlayEnabled();
      renderTick();
      refreshPanel();
    });
    const settingsBtn = doc.createElement("button");
    settingsBtn.type = "button";
    settingsBtn.className = "dt-sub-panel-settings";
    settingsBtn.textContent = t("videoSubtitleQuickSettings");
    settingsBtn.addEventListener("click", () => openOptions());
    const neverShowBtn = doc.createElement("button");
    neverShowBtn.type = "button";
    neverShowBtn.className = "dt-sub-panel-never-show";
    neverShowBtn.textContent = t("videoSubtitleQuickNeverShow");
    neverShowBtn.addEventListener("click", () => {
      config.set("videoSubtitleQuickButton", false);
    });
    panelStatus = doc.createElement("div");
    panelStatus.className = "dt-sub-status";

    el.append(
      createPanelRow("videoSubtitleDisplayMode", panelDisplaySelect),
      createPanelRow("videoSubtitleTranslationPosition", panelPositionSelect),
      createPanelRow("videoSubtitleFontSize", panelSourceSize),
      createPanelRow("videoSubtitleTranslationFontSize", panelTranslationSize),
      createPanelRow("videoSubtitleBackgroundOpacity", panelOpacity),
      panelToggleBtn,
      settingsBtn,
      neverShowBtn,
      panelStatus
    );
    return el;
  }

  function mountOverlay(targetPlayer) {
    host = doc.createElement("dualtran-video-subtitle-host");
    host.className = "notranslate";
    host.setAttribute("translate", "no");
    shadow = host.attachShadow({ mode: "open" });
    const styleEl = doc.createElement("style");
    styleEl.textContent = OVERLAY_CSS;
    shadow.appendChild(styleEl);
    windowEl = doc.createElement("div");
    windowEl.className = "dt-sub-window";
    sourceLine = doc.createElement("div");
    sourceLine.className = "dt-sub-line dt-source";
    translationLine = doc.createElement("div");
    translationLine.className = "dt-sub-line dt-translation";
    windowEl.append(sourceLine, translationLine);
    windowEl.addEventListener("click", () => {
      if (config.get("videoSubtitleLearningMode") === true) {
        windowEl.classList.toggle("dt-learning-revealed");
      }
    });
    quickBtn = doc.createElement("button");
    quickBtn.type = "button";
    quickBtn.className = QUICK_BUTTON_CLASS;
    quickBtn.textContent = t("videoSubtitleQuickButtonLabel");
    quickBtn.title = t("videoSubtitleQuickTitle");
    quickBtn.addEventListener("click", (event) => {
      try {
        event.preventDefault();
        event.stopPropagation();
      } catch (_) {
        /* ignore */
      }
      togglePanel();
    });
    panel = buildPanel();
    shadow.append(windowEl, quickBtn, panel);
    targetPlayer.appendChild(host);
  }

  function ensureMounted() {
    if (!doc || !adapter) return;
    let foundPlayer = null;
    try {
      foundPlayer = doc.querySelector(adapter.playerSelector);
    } catch (_) {
      foundPlayer = null;
    }
    if (!foundPlayer) return;
    if (foundPlayer !== player || !host || !host.isConnected) {
      player = foundPlayer;
      if (!host) {
        try {
          mountOverlay(player);
        } catch (_) {
          host = null;
          shadow = null;
        }
      } else if (host.parentNode !== player) {
        player.appendChild(host);
      }
    }
    try {
      const foundVideo = player.querySelector(adapter.videoSelector || "video") || doc.querySelector(adapter.videoSelector || "video");
      if (foundVideo) video = foundVideo;
    } catch (_) {
      /* ignore */
    }
  }

  function togglePanel() {
    panelOpen = !panelOpen;
    if (panel) panel.hidden = !panelOpen;
    refreshPanel();
  }

  function isAutoEnabled() {
    if (config.get("videoSubtitleAutoEnable") === false) return false;
    if (adapter && adapter.id === "youtube" && config.get("videoSubtitleYoutubeAutoEnable") === false) return false;
    return true;
  }

  function isOverlayEnabled() {
    if (config.get("videoSubtitleEnabled") !== true) return false;
    if (sessionTranslateChoice !== null) return sessionTranslateChoice;
    return isAutoEnabled();
  }

  function updateStyle(patch) {
    const next = {
      ...normalizeVideoSubtitleStyle(config.get("videoSubtitleStyle")),
      ...copyStylePatch(patch),
    };
    config.set("videoSubtitleStyle", next);
  }

  function applyStyle() {
    if (!host) return;
    const style = normalizeVideoSubtitleStyle(config.get("videoSubtitleStyle"));
    const height = player && Number.isFinite(Number(player.clientHeight)) ? Number(player.clientHeight) : 0;
    const vars = buildSubtitleCssVariables(style, computeBaseFontSize(height));
    for (const [name, value] of Object.entries(vars)) {
      try {
        host.style.setProperty(name, value);
      } catch (_) {
        /* ignore */
      }
    }
  }

  function setLineTexts(sourceText, translationText) {
    if (!sourceLine || !translationLine) return;
    if (sourceText !== lastSourceText) {
      lastSourceText = sourceText;
      sourceLine.textContent = sourceText;
    }
    if (translationText !== lastTranslationText) {
      lastTranslationText = translationText;
      translationLine.textContent = translationText;
    }
  }

  function detectionIsAdShowing() {
    try {
      if (player && player.classList && player.classList.contains("ad-showing")) return true;
      if (doc && doc.querySelector && doc.querySelector(".ad-showing")) return true;
    } catch (_) {
      /* ignore */
    }
    return false;
  }

  function statusText() {
    if (lastError) return lastError;
    if (isLiveVideo) return t("videoSubtitleLiveUnsupported");
    if (loaded && cues.length === 0) return t("videoSubtitleNoSubtitles");
    return "";
  }

  function refreshPanel() {
    if (!panel) return;
    const style = normalizeVideoSubtitleStyle(config.get("videoSubtitleStyle"));
    const displayMode = config.get("videoSubtitleDisplayMode") === "translation" ? "translation" : "dual";
    if (panelDisplaySelect) panelDisplaySelect.value = displayMode;
    if (panelPositionSelect) panelPositionSelect.value = resolveTranslationPosition(config.get("videoSubtitleTranslationPosition"));
    if (panelSourceSize) panelSourceSize.value = String(style.sourceFontSize);
    if (panelTranslationSize) panelTranslationSize.value = String(style.translationFontSize);
    if (panelOpacity) panelOpacity.value = String(style.backgroundOpacity);
    if (panelToggleBtn) {
      panelToggleBtn.textContent = isOverlayEnabled()
        ? t("videoSubtitleQuickDisableThisTime")
        : t("videoSubtitleQuickEnableThisTime");
    }
    if (panelStatus) panelStatus.textContent = statusText();
    if (quickBtn) {
      const visible = config.get("videoSubtitleQuickButton") !== false && config.get("videoSubtitleEnabled") === true;
      quickBtn.hidden = !visible;
      if (!visible && panel) {
        panelOpen = false;
        panel.hidden = true;
      }
    }
  }

  function isPlayerPlaying() {
    try {
      return Boolean(video && video.paused === false);
    } catch (_) {
      return false;
    }
  }

  function renderTick() {
    if (!active) return;
    ensureMounted();
    if (!host || !windowEl) return;
    const overlayEnabled = isOverlayEnabled();
    const adShowing = detectionIsAdShowing();
    isAdShowingState = adShowing;
    applyStyle();

    const displayMode = resolveDisplayMode(
      config.get("videoSubtitleDisplayMode"),
      config.get("whereToDisplayTranslatedText")
    );
    const position = resolveTranslationPosition(config.get("videoSubtitleTranslationPosition"));
    const learningMode = config.get("videoSubtitleLearningMode") === true;
    windowEl.classList.toggle("dt-translation-first", position === "top");
    windowEl.classList.toggle("dt-learning", learningMode);
    if (!learningMode) windowEl.classList.remove("dt-learning-revealed");

    const hideNative = overlayEnabled && cues.length > 0 && !isLiveVideo;
    setNativeCaptionHiding(hideNative);

    if (!overlayEnabled || adShowing || cues.length === 0) {
      setLineTexts("", "");
      refreshPanel();
      scheduleNextFrame();
      return;
    }

    const time = currentTime();
    const activeCues = findActiveCues(cues, time);
    if (activeCues.length === 0) {
      setLineTexts("", "");
      refreshPanel();
      maybePrefetch(time);
      scheduleNextFrame();
      return;
    }
    const sourceText = activeCues.map((cue) => cue.text).join("\n").trim();
    const translationText = activeCues
      .map((cue) => translations.get(cue.id) || "")
      .filter((text) => text && text.trim())
      .join("\n")
      .trim();

    if (displayMode === "translation") {
      setLineTexts("", translationText || sourceText);
    } else {
      setLineTexts(sourceText, translationText);
    }
    refreshPanel();
    maybePrefetch(time);
    scheduleNextFrame();
  }

  function scheduleNextFrame() {
    if (!active || rafPending || !requestAnimationFrameFn) return;
    if (!isPlayerPlaying()) return;
    rafPending = true;
    try {
      requestAnimationFrameFn(() => {
        rafPending = false;
        if (active) renderTick();
      });
    } catch (_) {
      rafPending = false;
    }
  }

  function maybePrefetch(time) {
    if (!active || skipTranslation || !isOverlayEnabled()) return;
    if (loaded === false) return;
    const stamp = now();
    if (stamp < cooldownUntil) return;
    if (stamp === lastPrefetchCheck && time === lastPrefetchTime) return;
    if (stamp - lastPrefetchCheck < MIN_PREFETCH_INTERVAL_MS && Math.abs(time - lastPrefetchTime) < 1) return;
    lastPrefetchCheck = stamp;
    lastPrefetchTime = time;
    if (stamp >= cooldownUntil && failedIds.size > 0) failedIds.clear();
    queuePrefetch(time);
  }

  function queuePrefetch(time) {
    if (!cues.length || skipTranslation) return;
    if (!isOverlayEnabled()) return;
    const service = resolveVideoSubtitleService(config.get("videoSubtitleService"));
    const limits = service === "ai" ? AI_BATCH_LIMITS : GOOGLE_BATCH_LIMITS;
    const windowCues = selectPrefetchCues(cues, time, PREFETCH_DEFAULTS);
    const pending = windowCues.filter((cue) => {
      if (!cue || !cue.text) return false;
      if (translations.has(cue.id)) return false;
      if (queuedIds.has(cue.id) || inflightIds.has(cue.id) || failedIds.has(cue.id)) return false;
      return true;
    });
    if (!pending.length) return;
    const batches = planBatches(pending, limits);
    for (const batch of batches) {
      const key = batch.map((cue) => cue.id).join("|");
      if (queuedKeys.has(key)) continue;
      queuedKeys.add(key);
      batch.forEach((cue) => queuedIds.add(cue.id));
      queue.push(batch);
    }
    drainQueue();
  }

  function drainQueue() {
    if (processing) return;
    processing = true;
    (async () => {
      try {
        while (queue.length && active) {
          const batch = queue.shift();
          const key = batch.map((cue) => cue.id).join("|");
          queuedKeys.delete(key);
          batch.forEach((cue) => queuedIds.delete(cue.id));
          const gen = generation;
          const service = resolveVideoSubtitleService(config.get("videoSubtitleService"));
          if (service === "ai") {
            await processAiBatch(batch, gen, 0);
          } else {
            await processGoogleBatch(batch, gen);
          }
          if (gen !== generation) break;
        }
      } finally {
        processing = false;
        if (queue.length && active) drainQueue();
      }
    })();
  }

  async function processGoogleBatch(batch, gen) {
    batch.forEach((cue) => inflightIds.add(cue.id));
    try {
      const response = await translateGoogle({
        texts: batch.map((cue) => cue.text),
        targetLanguage: getTargetLanguage(),
      });
      if (gen !== generation || !active) return;
      const results = response && Array.isArray(response.results) ? response.results : null;
      const outcomes = response && Array.isArray(response.outcomes) ? response.outcomes : null;
      const outcomeError = outcomes && outcomes.some((outcome) => outcome && outcome.status === "error");
      if (!results || outcomeError) {
        batch.forEach((cue) => failedIds.add(cue.id));
        cooldownUntil = now() + GOOGLE_FAILURE_COOLDOWN_MS;
        const firstError = outcomes && outcomes.find((outcome) => outcome && outcome.status === "error");
        lastError = (firstError && firstError.errorMessage) || t("videoSubtitleTranslationError");
        return;
      }
      for (let i = 0; i < batch.length; i++) {
        const text = results[i];
        if (typeof text === "string" && text.trim()) {
          translations.set(batch[i].id, text.trim().slice(0, MAX_TRANSLATION_LENGTH));
          failedIds.delete(batch[i].id);
        } else {
          failedIds.add(batch[i].id);
        }
      }
      lastError = "";
    } catch (error) {
      if (gen !== generation || !active) return;
      batch.forEach((cue) => failedIds.add(cue.id));
      cooldownUntil = now() + GOOGLE_FAILURE_COOLDOWN_MS;
      lastError = (error && error.message) || t("videoSubtitleTranslationError");
    } finally {
      batch.forEach((cue) => inflightIds.delete(cue.id));
      if (gen === generation && active) renderTick();
    }
  }

  async function processAiBatch(batch, gen, depth) {
    const targetLanguage = getTargetLanguage();
    const content = buildAiSubtitleContent(batch);
    batch.forEach((cue) => inflightIds.add(cue.id));
    try {
      let signal;
      if (AbortControllerImpl) {
        abortController = new AbortControllerImpl();
        signal = abortController.signal;
      }
      const accumulated = await translateAi({ content, targetLanguage, signal });
      if (gen !== generation || !active) return;
      const parsed = parseAiSubtitleResponse(accumulated);
      const scoped = new Map();
      for (const cue of batch) {
        if (parsed.has(cue.id)) scoped.set(cue.id, parsed.get(cue.id).slice(0, MAX_TRANSLATION_LENGTH));
      }
      mergeTranslationsInto(translations, scoped);
      const missing = missingTranslatedCues(batch, translations);
      if (missing.length > 0) {
        if (depth === 0 && batch.length > 1) {
          const [left, right] = splitCuesInHalf(batch);
          if (left.length) await processAiBatch(left, gen, depth + 1);
          if (gen !== generation || !active) return;
          if (right.length) await processAiBatch(right, gen, depth + 1);
        } else {
          missing.forEach((cue) => failedIds.add(cue.id));
          cooldownUntil = now() + GOOGLE_FAILURE_COOLDOWN_MS;
          if (!lastError) lastError = t("videoSubtitleTranslationError");
        }
      } else if (depth === 0) {
        lastError = "";
      }
    } catch (error) {
      if (gen !== generation) return;
      if (error && (error.name === "AbortError" || error.name === "CanceledError")) return;
      batch.forEach((cue) => failedIds.add(cue.id));
      cooldownUntil = now() + GOOGLE_FAILURE_COOLDOWN_MS;
      lastError = (error && error.message) || t("videoSubtitleAiProviderMissing");
    } finally {
      batch.forEach((cue) => inflightIds.delete(cue.id));
      if (gen === generation && active) renderTick();
    }
  }

  function rebuildCues() {
    generation++;
    abortCurrent();
    let next = baseCues.map((cue) => ({ ...cue }));
    const mergeEnabled = config.get("videoSubtitleYoutubeMergeAsr") !== false;
    if (currentTrackIsAsr && mergeEnabled) {
      next = mergeAsrCues(next);
    }
    if (config.get("videoSubtitleFilterAmbient") !== false) {
      next = next
        .map((cue) => ({ ...cue, text: filterAmbientSounds(cue.text) }))
        .filter((cue) => cue.text && cue.text.trim());
    }
    cues = next;
    translations.clear();
    queuedIds.clear();
    inflightIds.clear();
    failedIds.clear();
    queuedKeys.clear();
    queue = [];
    cooldownUntil = 0;
    lastSourceText = "";
    lastTranslationText = "";
  }

  function resetForVideo() {
    generation++;
    abortCurrent();
    baseCues = [];
    cues = [];
    translations.clear();
    queuedIds.clear();
    inflightIds.clear();
    failedIds.clear();
    queuedKeys.clear();
    queue = [];
    processing = false;
    cooldownUntil = 0;
    lastError = "";
    loaded = false;
    noSubtitles = false;
    isLiveVideo = false;
    currentTrack = null;
    currentTrackIsAsr = false;
    skipTranslation = false;
    pendingPlatformTranslations = null;
    lastSourceText = "";
    lastTranslationText = "";
  }

  function applyPendingPlatformTranslations() {
    if (!pendingPlatformTranslations) return;
    for (const [id, text] of pendingPlatformTranslations.entries()) {
      if (cues.some((cue) => cue.id === id)) {
        translations.set(id, String(text).slice(0, MAX_TRANSLATION_LENGTH));
      }
    }
    pendingPlatformTranslations = null;
  }

  async function loadTrack(track) {
    const gen = ++generation;
    abortCurrent();
    baseCues = [];
    cues = [];
    translations.clear();
    queuedIds.clear();
    inflightIds.clear();
    failedIds.clear();
    queuedKeys.clear();
    queue = [];
    cooldownUntil = 0;
    lastError = "";
    loaded = true;
    noSubtitles = false;
    currentTrack = track;
    currentTrackIsAsr = track.kind === "asr";
    skipTranslation = Boolean(track.skipTranslation);

    const json3Url = withQueryParam(track.baseUrl, "fmt", "json3");
    let body = "";
    try {
      body = await requestTrack(json3Url);
    } catch (error) {
      if (gen !== generation || !active) return;
      noSubtitles = true;
      lastError = "";
      renderTick();
      refreshPanel();
      return;
    }
    if (gen !== generation || !active) return;
    baseCues = parseSubtitleResponse(body).map((cue) => ({ ...cue, asr: currentTrackIsAsr }));
    if (baseCues.length === 0) {
      noSubtitles = true;
      renderTick();
      refreshPanel();
      return;
    }
    noSubtitles = false;

    const preTranslate = config.get("videoSubtitleYoutubePreTranslate") !== false;
    const targetLanguage = getTargetLanguage();
    if (!skipTranslation && !preTranslate && adapter && adapter.id === "youtube" && targetLanguage) {
      if (!isSameLanguage(track.languageCode, targetLanguage)) {
        try {
          let tlangUrl = withQueryParam(track.baseUrl, "fmt", "json3");
          tlangUrl = withQueryParam(tlangUrl, "tlang", toYouTubeLanguageCode(targetLanguage));
          const translatedBody = await requestTrack(tlangUrl);
          if (gen !== generation || !active) return;
          const translatedCues = parseSubtitleResponse(translatedBody);
          if (translatedCues.length) {
            pendingPlatformTranslations = alignTranslatedCues(baseCues, translatedCues);
          }
        } catch (_) {
          /* platform translation unavailable — fall back to DualTran */
        }
      }
    }
    rebuildCues();
    applyPendingPlatformTranslations();
    renderTick();
    refreshPanel();
    queuePrefetch(currentTime());
  }

  function handleTracks(payload) {
    if (!active) return;
    const clean = validateTracksPayload(payload);
    if (!clean) return;
    if (clean.videoId && clean.videoId !== videoId) {
      videoId = clean.videoId;
      resetForVideo();
    }
    lastTracksPayload = clean;
    if (clean.isLive) {
      isLiveVideo = true;
      loaded = true;
      noSubtitles = false;
      cues = [];
      baseCues = [];
      translations.clear();
      setNativeCaptionHiding(false);
      renderTick();
      refreshPanel();
      return;
    }
    isLiveVideo = false;
    if (clean.tracks.length === 0) {
      loaded = true;
      noSubtitles = true;
      cues = [];
      baseCues = [];
      currentTrack = null;
      renderTick();
      refreshPanel();
      return;
    }
    const targetLanguage = getTargetLanguage();
    const humanPreferred = config.get("videoSubtitleHumanPreferred") !== false;
    const chosen = selectTrack(clean.tracks, { targetLanguage, humanPreferred });
    if (!chosen) return;
    if (currentTrack && currentTrack.baseUrl === chosen.baseUrl && currentTrack.skipTranslation === chosen.skipTranslation) {
      return;
    }
    loadTrack(chosen);
  }

  function handleConfigChange(name) {
    if (name === "videoSubtitleEnabled") {
      syncEnabled();
      return;
    }
    if (!active) return;
    if (name === "videoSubtitleStyle") {
      applyStyle();
      refreshPanel();
      return;
    }
    if (name === "targetLanguage") {
      if (lastTracksPayload) {
        currentTrack = null;
        handleTracks(lastTracksPayload);
      }
      return;
    }
    if (name === "videoSubtitleHumanPreferred" || name === "videoSubtitleYoutubePreTranslate") {
      if (lastTracksPayload) {
        currentTrack = null;
        handleTracks(lastTracksPayload);
      }
      return;
    }
    if (name === "videoSubtitleYoutubeMergeAsr" || name === "videoSubtitleFilterAmbient") {
      rebuildCues();
      renderTick();
      refreshPanel();
      queuePrefetch(currentTime());
      return;
    }
    if (name === "videoSubtitleService") {
      generation++;
      abortCurrent();
      translations.clear();
      queuedIds.clear();
      inflightIds.clear();
      failedIds.clear();
      queuedKeys.clear();
      queue = [];
      cooldownUntil = 0;
      lastError = "";
      renderTick();
      refreshPanel();
      queuePrefetch(currentTime());
      return;
    }
    if (name === "videoSubtitleDisplayMode" || name === "whereToDisplayTranslatedText" ||
        name === "videoSubtitleTranslationPosition" || name === "videoSubtitleLearningMode" ||
        name === "videoSubtitleQuickButton" || name === "videoSubtitleAutoEnable" ||
        name === "videoSubtitleYoutubeAutoEnable") {
      renderTick();
      refreshPanel();
      if (name === "videoSubtitleAutoEnable" || name === "videoSubtitleYoutubeAutoEnable") {
        queuePrefetch(currentTime());
      }
      return;
    }
    applyStyle();
    renderTick();
    refreshPanel();
  }

  function startLoop() {
    if (loopId !== null) return;
    loopId = setIntervalFn(() => {
      if (!active) return;
      ensureMounted();
      renderTick();
    }, LOOP_INTERVAL_MS);
  }

  function stopLoop() {
    if (loopId !== null) {
      clearIntervalFn(loopId);
      loopId = null;
    }
  }

  function activate() {
    if (active || !adapter) return;
    active = true;
    sessionTranslateChoice = null;
    ensureMounted();
    applyStyle();
    requestTracks();
    startLoop();
    renderTick();
    refreshPanel();
  }

  function deactivate() {
    if (!active) return;
    active = false;
    generation++;
    abortCurrent();
    stopLoop();
    queue = [];
    queuedIds.clear();
    inflightIds.clear();
    failedIds.clear();
    queuedKeys.clear();
    processing = false;
    resetForVideo();
    sessionTranslateChoice = null;
    setNativeCaptionHiding(false);
    if (host && host.parentNode) host.parentNode.removeChild(host);
    host = null;
    shadow = null;
    windowEl = null;
    sourceLine = null;
    translationLine = null;
    quickBtn = null;
    panel = null;
    panelDisplaySelect = null;
    panelPositionSelect = null;
    panelSourceSize = null;
    panelTranslationSize = null;
    panelOpacity = null;
    panelToggleBtn = null;
    panelStatus = null;
    panelOpen = false;
    player = null;
    video = null;
    videoId = "";
    lastTracksPayload = null;
  }

  function syncEnabled() {
    const enabled = config.get("videoSubtitleEnabled") === true;
    if (enabled && !active) activate();
    else if (!enabled && active) deactivate();
  }

  function requestTracks() {
    postToPage("requestTracks");
  }

  function start() {
    if (started || !adapter || !config || !doc || !win) return;
    started = true;
    messageHandler = (event) => {
      try {
        if (!event || event.source !== win) return;
        const data = event.data;
        if (!data || typeof data !== "object" || data.__dualtranVideoSubtitle !== 1) return;
        if (data.type !== "tracks") return;
        handleTracks(data.payload);
      } catch (_) {
        /* ignore malformed messages */
      }
    };
    win.addEventListener("message", messageHandler);
    config.onChanged((name) => handleConfigChange(name));
    syncEnabled();
  }

  function stop() {
    if (!started) return;
    started = false;
    if (messageHandler) win.removeEventListener("message", messageHandler);
    messageHandler = null;
    deactivate();
  }

  function handlePageMessageData(data) {
    try {
      if (!data || typeof data !== "object" || data.__dualtranVideoSubtitle !== 1) return false;
      if (data.type !== "tracks") return false;
      if (!validateTracksPayload(data.payload)) return false;
      handleTracks(data.payload);
      return true;
    } catch (_) {
      return false;
    }
  }

  return {
    start,
    stop,
    activate,
    deactivate,
    renderTick,
    _handlePageMessageData: handlePageMessageData,
    _renderTick: renderTick,
    _queuePrefetch: queuePrefetch,
    _getState() {
      return {
        active,
        enabled: config.get("videoSubtitleEnabled") === true,
        cues: cues.slice(),
        translations: new Map(translations),
        skipTranslation,
        videoId,
        loaded,
        noSubtitles,
        isLiveVideo,
        lastError,
        sessionTranslateChoice,
        queueLength: queue.length,
        processing,
        currentTrack: currentTrack ? { ...currentTrack } : null,
        adapter: adapter ? adapter.id : null,
      };
    },
  };
}
