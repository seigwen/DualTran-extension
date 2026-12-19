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

import { getSiteAdapter, inferLanguageFromUrl, resolveAutoEnable } from "../core/videoSubtitle/sites.js";
import { parseSubtitleResponse, parseTextTrackCues } from "../core/videoSubtitle/parsers.js";
import {
  alignTranslatedCues,
  applyReadingSpeed,
  filterAmbientSounds,
  findActiveCues,
  isSameLanguage,
  mergeAsrCues,
  normalizeReadingSpeedMap,
  pickTextTrackIndex,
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
  computeDraggedWindowPosition,
  normalizeVideoSubtitleStyle,
  normalizeVideoSubtitleWindowPosition,
  resolveDisplayMode,
  resolveSubtitleWindowCss,
  resolveTranslationPosition,
  resolveVideoSubtitleService,
} from "../core/videoSubtitle/style.js";
import {
  buildExportFilename,
  toSrt,
  toVtt,
} from "../core/videoSubtitle/export.js";
import {
  applyAiSplitResults,
  buildAiSplitContent,
  parseAiSplitResponse,
  planAiSplitBatches,
} from "../core/videoSubtitle/asrSplit.js";
import {
  MEETING_CAPTION_DURATION_SECONDS,
  appendMeetingCue,
  normalizeMeetingCaptionText,
} from "../core/videoSubtitle/meeting.js";
import {
  LIVE_CUE_WINDOW_SECONDS,
  assignLiveCueIds,
  mergeLiveCues,
} from "../core/videoSubtitle/live.js";

const MAX_TRANSLATION_LENGTH = 2000;
const GOOGLE_FAILURE_COOLDOWN_MS = 15000;
const MIN_PREFETCH_INTERVAL_MS = 400;
const LOOP_INTERVAL_MS = 500;
const TEXT_TRACK_LOAD_ATTEMPTS = 20;
const QUICK_BUTTON_CLASS = "dt-sub-quick";
const PANEL_CLASS = "dt-sub-panel";
const AI_SPLIT_TIMEOUT_MS = 8000;
const LIVE_REFRESH_INTERVAL_MS = 2000;
const DRAG_THRESHOLD_PX = 3;

const OVERLAY_CSS = `
:host { all: initial; position: absolute; inset: 0; display: block; pointer-events: none; z-index: 60; }
.dt-sub-window { position: absolute; left: 5%; width: 90%; bottom: 8%; display: flex; flex-direction: column; align-items: center; gap: 2px; pointer-events: auto; cursor: grab; text-align: center; user-select: none; -webkit-user-select: none; }
.dt-sub-window.dt-dragging { cursor: grabbing; user-select: none; }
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
.dt-sub-panel button:disabled { opacity: 0.45; cursor: default; }
.dt-sub-panel-download-row { display: flex; gap: 6px; }
.dt-sub-panel-download-row button { flex: 1; width: auto; }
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
  const hostname = deps.hostname || (win && win.location && win.location.hostname) || "";
  const adapter = deps.adapter || getSiteAdapter(hostname);
  const t = deps.t || ((key) => key);
  const now = deps.now || (() => Date.now());
  const translateGoogle = deps.translateGoogle || (async () => ({ results: null, outcomes: null }));
  const translateAi = deps.translateAi || (async () => "");
  const translateAiSplit = deps.translateAiSplit || (async () => "");
  const downloadFile = deps.download || null;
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
  let panelDownloadSrt = null;
  let panelDownloadVtt = null;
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
  let lastVideoSource = "";
  let selectedTextTrack = null;
  let selectedTextTrackPrevMode = null;
  let textTrackSignature = "";
  let textTrackApplied = false;
  let textTrackUnreadable = false;
  let textTrackAttempts = 0;
  let textTrackForceReselect = false;
  let textTrackEmptyHandled = false;
  let boundTextTrackVideo = null;
  let textTrackCleanup = null;
  let trackCueCleanup = null;
  let capturedSubtitle = null;

  let downloadError = "";
  let lastWindowCss = "";
  let splitGeneration = 0;
  let splitAbortController = null;
  let meetingObserver = null;
  let liveTimerId = null;
  let liveUnsupported = false;

  function isMeetingAdapter() {
    return Boolean(adapter && adapter.strategy === "meeting");
  }

  function currentTime() {
    if (isMeetingAdapter()) {
      const stamp = Number(now());
      return Number.isFinite(stamp) ? stamp / 1000 : 0;
    }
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

  // ── Local subtitle download (P3) ─────────────────────────────────────

  function getVideoTitle() {
    let title = "";
    try {
      title = String((doc && doc.title) || "");
    } catch (_) {
      title = "";
    }
    if (!title && video) {
      try {
        title = String(video.title || "");
      } catch (_) {
        title = "";
      }
    }
    if (adapter && adapter.id === "youtube") {
      title = title.replace(/\s*-\s*YouTube\s*$/i, "");
    }
    return title.trim();
  }

  function performDownload(filename, content, mime) {
    if (typeof downloadFile === "function") {
      downloadFile({ filename, content, mime });
      return;
    }
    const BlobImpl = (win && win.Blob) || (typeof Blob !== "undefined" ? Blob : null);
    const urlApi = (win && win.URL) || (typeof URL !== "undefined" ? URL : null);
    if (!BlobImpl || !urlApi || typeof urlApi.createObjectURL !== "function") {
      throw new Error("download unsupported");
    }
    const blob = new BlobImpl([content], { type: mime });
    const url = urlApi.createObjectURL(blob);
    const anchor = doc.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    anchor.style.display = "none";
    const mount = (shadow && shadow.nodeType === 11) ? shadow : (doc.body || doc.documentElement);
    mount.appendChild(anchor);
    try {
      anchor.click();
    } finally {
      try {
        anchor.remove();
      } catch (_) {
        /* ignore */
      }
      try {
        setTimeoutFn(() => {
          try {
            if (typeof urlApi.revokeObjectURL === "function") urlApi.revokeObjectURL(url);
          } catch (_) {
            /* ignore */
          }
        }, 1000);
      } catch (_) {
        /* ignore */
      }
    }
  }

  function downloadSubtitles(format) {
    const kind = format === "vtt" ? "vtt" : "srt";
    if (!cues.length) return false;
    try {
      const displayMode = resolveDisplayMode(
        config.get("videoSubtitleDisplayMode"),
        config.get("whereToDisplayTranslatedText")
      );
      const options = {
        translations,
        includeSource: displayMode !== "translation",
        includeTranslation: true,
        translationFirst: resolveTranslationPosition(config.get("videoSubtitleTranslationPosition")) === "top",
      };
      const content = kind === "vtt" ? toVtt(cues, options) : toSrt(cues, options);
      const filename = buildExportFilename({
        title: getVideoTitle() || (adapter && adapter.labelKey ? t(adapter.labelKey) : "subtitles"),
        targetLanguage: getTargetLanguage(),
        format: kind,
      });
      performDownload(
        filename,
        content,
        kind === "vtt" ? "text/vtt;charset=utf-8" : "application/x-subrip;charset=utf-8"
      );
      downloadError = "";
      refreshPanel();
      return true;
    } catch (_) {
      downloadError = t("videoSubtitleDownloadFailed");
      refreshPanel();
      return false;
    }
  }

  // ── Draggable subtitle window (P3) ───────────────────────────────────

  function applyWindowPosition() {
    if (!windowEl) return;
    const css = resolveSubtitleWindowCss(config.get("videoSubtitleWindowPosition"));
    const key = `${css.left}|${css.bottom}`;
    if (key === lastWindowCss) return;
    lastWindowCss = key;
    try {
      windowEl.style.left = css.left;
      windowEl.style.bottom = css.bottom;
    } catch (_) {
      /* ignore */
    }
  }

  function handleWindowPointerDown(event) {
    if (!windowEl || !event) return;
    if (event.button === 1 || event.button === 2) return;
    if (!isOverlayEnabled()) return;
    const startX = Number(event.clientX) || 0;
    const startY = Number(event.clientY) || 0;
    const current =
      normalizeVideoSubtitleWindowPosition(config.get("videoSubtitleWindowPosition")) || {
        leftPct: 5,
        bottomPct: 8,
      };
    const startLeftPct = current.leftPct;
    const startBottomPct = current.bottomPct;
    let playerWidth = 0;
    let playerHeight = 0;
    try {
      if (player && typeof player.getBoundingClientRect === "function") {
        const rect = player.getBoundingClientRect();
        playerWidth = Number(rect && rect.width) || 0;
        playerHeight = Number(rect && rect.height) || 0;
      }
    } catch (_) {
      playerWidth = 0;
      playerHeight = 0;
    }
    let moved = false;
    let lastPos = { leftPct: startLeftPct, bottomPct: startBottomPct };

    const seenEvents = typeof WeakSet !== "undefined" ? new WeakSet() : null;
    const isDuplicateEvent = (ev) => {
      if (!seenEvents || !ev || typeof ev !== "object") return false;
      if (seenEvents.has(ev)) return true;
      seenEvents.add(ev);
      return false;
    };

    const onMove = (ev) => {
      if (isDuplicateEvent(ev)) return;
      const deltaX = (Number(ev && ev.clientX) || 0) - startX;
      const deltaY = (Number(ev && ev.clientY) || 0) - startY;
      if (!moved && Math.abs(deltaX) + Math.abs(deltaY) < DRAG_THRESHOLD_PX) return;
      if (!moved) {
        moved = true;
        try {
          windowEl.classList.add("dt-dragging");
        } catch (_) {
          /* ignore */
        }
      }
      const pos = computeDraggedWindowPosition({
        startLeftPct,
        startBottomPct,
        deltaX,
        deltaY,
        playerWidth,
        playerHeight,
      });
      if (!pos) return;
      lastPos = pos;
      try {
        windowEl.style.left = `${pos.leftPct}%`;
        windowEl.style.bottom = `${pos.bottomPct}%`;
      } catch (_) {
        /* ignore */
      }
      lastWindowCss = `${pos.leftPct}%|${pos.bottomPct}%`;
    };
    const onUp = (ev) => {
      if (isDuplicateEvent(ev)) return;
      try {
        windowEl.removeEventListener("pointermove", onMove);
        windowEl.removeEventListener("pointerup", onUp);
        windowEl.removeEventListener("pointercancel", onUp);
      } catch (_) {
        /* ignore */
      }
      try {
        if (win && typeof win.removeEventListener === "function") {
          win.removeEventListener("pointermove", onMove);
          win.removeEventListener("pointerup", onUp);
          win.removeEventListener("pointercancel", onUp);
        }
      } catch (_) {
        /* ignore */
      }
      try {
        windowEl.classList.remove("dt-dragging");
      } catch (_) {
        /* ignore */
      }
      if (moved) {
        try {
          config.set("videoSubtitleWindowPosition", lastPos);
        } catch (_) {
          /* ignore */
        }
      }
    };
    try {
      if (typeof windowEl.setPointerCapture === "function" && event.pointerId != null) {
        windowEl.setPointerCapture(event.pointerId);
      }
    } catch (_) {
      /* ignore */
    }
    try {
      windowEl.addEventListener("pointermove", onMove);
      windowEl.addEventListener("pointerup", onUp);
      windowEl.addEventListener("pointercancel", onUp);
    } catch (_) {
      /* ignore */
    }
    try {
      if (win && win !== windowEl && typeof win.addEventListener === "function") {
        win.addEventListener("pointermove", onMove);
        win.addEventListener("pointerup", onUp);
        win.addEventListener("pointercancel", onUp);
      }
    } catch (_) {
      /* ignore */
    }
  }

  function setNativeCaptionHiding(hide) {
    if (!doc || !adapter) return;
    if (hide === nativeHidden) return;
    nativeHidden = hide;
    try {
      if (hide) {
        const selectors = (adapter.nativeCaptionSelectors || []).filter(Boolean);
        if (selectors.length === 0) return;
        doc.documentElement.setAttribute("data-dualtran-video-subtitle", "1");
        if (!nativeStyleEl) {
          nativeStyleEl = doc.createElement("style");
          nativeStyleEl.id = "dualtran-video-subtitle-native-css";
          nativeStyleEl.textContent = `${selectors.join(", ")} { opacity: 0 !important; }`;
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

    panelDownloadSrt = doc.createElement("button");
    panelDownloadSrt.type = "button";
    panelDownloadSrt.className = "dt-sub-panel-download-srt";
    panelDownloadSrt.textContent = t("videoSubtitleDownloadSrt");
    panelDownloadSrt.addEventListener("click", () => downloadSubtitles("srt"));
    panelDownloadVtt = doc.createElement("button");
    panelDownloadVtt.type = "button";
    panelDownloadVtt.className = "dt-sub-panel-download-vtt";
    panelDownloadVtt.textContent = t("videoSubtitleDownloadVtt");
    panelDownloadVtt.addEventListener("click", () => downloadSubtitles("vtt"));
    const downloadButtons = doc.createElement("div");
    downloadButtons.className = "dt-sub-panel-download-row";
    downloadButtons.append(panelDownloadSrt, panelDownloadVtt);
    const downloadRow = createPanelRow("videoSubtitleQuickDownload", downloadButtons);

    el.append(
      createPanelRow("videoSubtitleDisplayMode", panelDisplaySelect),
      createPanelRow("videoSubtitleTranslationPosition", panelPositionSelect),
      createPanelRow("videoSubtitleFontSize", panelSourceSize),
      createPanelRow("videoSubtitleTranslationFontSize", panelTranslationSize),
      createPanelRow("videoSubtitleBackgroundOpacity", panelOpacity),
      panelToggleBtn,
      downloadRow,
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
    windowEl.addEventListener("pointerdown", handleWindowPointerDown);
    lastWindowCss = "";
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
    if ((adapter && adapter.id === "generic-track") || isMeetingAdapter()) {
      if (targetPlayer === doc.body || targetPlayer === doc.documentElement) {
        try {
          host.style.position = "fixed";
          host.style.inset = "0";
        } catch (_) {
          /* ignore */
        }
      }
    }
    targetPlayer.appendChild(host);
  }

  function ensureMounted() {
    if (!doc || !adapter) return;
    if (isMeetingAdapter()) {
      let foundPlayer = null;
      try {
        if (adapter.playerSelector) foundPlayer = doc.querySelector(adapter.playerSelector);
      } catch (_) {
        foundPlayer = null;
      }
      if (!foundPlayer) foundPlayer = doc.body || doc.documentElement;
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
      return;
    }
    let foundPlayer = null;
    try {
      if (adapter.playerSelector) foundPlayer = doc.querySelector(adapter.playerSelector);
    } catch (_) {
      foundPlayer = null;
    }
    let foundVideo = null;
    try {
      if (foundPlayer) foundVideo = foundPlayer.querySelector(adapter.videoSelector || "video");
      if (!foundVideo) foundVideo = doc.querySelector(adapter.videoSelector || "video");
    } catch (_) {
      foundVideo = null;
    }
    if (!foundPlayer && adapter.id !== "youtube" && foundVideo && foundVideo.parentElement) {
      foundPlayer = foundVideo.parentElement;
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
    if (foundVideo) video = foundVideo;
  }

  function togglePanel() {
    panelOpen = !panelOpen;
    if (panel) panel.hidden = !panelOpen;
    refreshPanel();
  }

  function isAutoEnabled() {
    return resolveAutoEnable({
      siteId: adapter ? adapter.id : "",
      hostname,
      config,
      isYouTube: Boolean(adapter && adapter.id === "youtube"),
    });
  }

  function isOverlayEnabled() {
    if (config.get("videoSubtitleEnabled") !== true) return false;
    if (sessionTranslateChoice !== null) return sessionTranslateChoice;
    return isAutoEnabled();
  }

  function toggleSessionOverlay() {
    if (config.get("videoSubtitleEnabled") !== true) return false;
    sessionTranslateChoice = !isOverlayEnabled();
    renderTick();
    refreshPanel();
    return true;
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
    applyWindowPosition();
    const style = normalizeVideoSubtitleStyle(config.get("videoSubtitleStyle"));
    let height = 0;
    try {
      if (player && Number.isFinite(Number(player.clientHeight))) height = Number(player.clientHeight);
      if (!height && video && Number.isFinite(Number(video.clientHeight))) height = Number(video.clientHeight);
    } catch (_) {
      height = 0;
    }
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
    if (downloadError) return downloadError;
    if (liveUnsupported) return t("videoSubtitleLiveUnsupported");
    if (textTrackUnreadable) return t("videoSubtitleSubtitlesUnreadable");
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
    const noCues = cues.length === 0;
    if (panelDownloadSrt) panelDownloadSrt.disabled = noCues;
    if (panelDownloadVtt) panelDownloadVtt.disabled = noCues;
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

  function isTextTracksAdapter() {
    return Boolean(adapter && adapter.strategy === "textTracks");
  }

  function isHookCaptureAdapter() {
    return Boolean(adapter && adapter.strategy === "hook" && adapter.capture);
  }

  function getTextTracksList() {
    if (!video) return null;
    try {
      return video.textTracks || null;
    } catch (_) {
      return null;
    }
  }

  function isTextTrackDefault(track) {
    if (!track) return false;
    if (track.default === true) return true;
    if (!video) return false;
    try {
      const elements = Array.from(video.querySelectorAll("track"));
      for (const el of elements) {
        if (el.track === track && el.default === true) return true;
      }
    } catch (_) {
      /* ignore */
    }
    return false;
  }

  function textTrackDescriptors(list) {
    const out = [];
    const len = Number(list && list.length) || 0;
    for (let i = 0; i < len; i++) {
      let track = null;
      try {
        track = list[i];
      } catch (_) {
        track = null;
      }
      out.push(
        track
          ? {
              kind: track.kind || "",
              label: track.label || "",
              language: track.language || "",
              default: isTextTrackDefault(track),
              mode: track.mode || "",
            }
          : null
      );
    }
    return out;
  }

  function textTracksSignature(list) {
    return textTrackDescriptors(list)
      .map((descriptor, index) =>
        descriptor
          ? `${index}:${descriptor.kind}:${descriptor.language}:${descriptor.label}:${descriptor.default ? 1 : 0}`
          : `${index}:-`
      )
      .join("|");
  }

  function clearTrackCueListeners() {
    if (!trackCueCleanup) return;
    try {
      trackCueCleanup();
    } catch (_) {
      /* ignore */
    }
    trackCueCleanup = null;
  }

  function restoreSelectedTextTrack() {
    if (selectedTextTrack) {
      try {
        selectedTextTrack.mode = selectedTextTrackPrevMode == null ? "disabled" : selectedTextTrackPrevMode;
      } catch (_) {
        /* ignore */
      }
    }
    clearTrackCueListeners();
    selectedTextTrack = null;
    selectedTextTrackPrevMode = null;
    textTrackApplied = false;
    textTrackAttempts = 0;
  }

  function clearTextTrackState({ restore = true } = {}) {
    if (restore) restoreSelectedTextTrack();
    else {
      clearTrackCueListeners();
      selectedTextTrack = null;
      selectedTextTrackPrevMode = null;
    }
    textTrackSignature = "";
    textTrackApplied = false;
    textTrackUnreadable = false;
    textTrackAttempts = 0;
    textTrackForceReselect = false;
    textTrackEmptyHandled = false;
  }

  function bindTextTrackListListeners() {
    if (textTrackCleanup) {
      try {
        textTrackCleanup();
      } catch (_) {
        /* ignore */
      }
      textTrackCleanup = null;
    }
    boundTextTrackVideo = video;
    const list = getTextTracksList();
    if (!list || typeof list.addEventListener !== "function") return;
    const onListChange = () => {
      textTrackForceReselect = true;
    };
    try {
      list.addEventListener("addtrack", onListChange);
      list.addEventListener("removetrack", onListChange);
      list.addEventListener("change", onListChange);
      textTrackCleanup = () => {
        try {
          list.removeEventListener("addtrack", onListChange);
          list.removeEventListener("removetrack", onListChange);
          list.removeEventListener("change", onListChange);
        } catch (_) {
          /* ignore */
        }
      };
    } catch (_) {
      textTrackCleanup = null;
    }
  }

  function isTextTrackElementCrossOrigin(track) {
    if (!video || !track) return false;
    let elements = [];
    try {
      elements = Array.from(video.querySelectorAll("track"));
    } catch (_) {
      return false;
    }
    if (elements.length === 0) return false;
    const kind = String(track.kind || "");
    const lang = String(track.language || "").toLowerCase();
    const label = String(track.label || "");
    const candidates = elements.filter((el) => {
      const elKind = el.getAttribute("kind") || "subtitles";
      const elLang = String(el.getAttribute("srclang") || el.getAttribute("lang") || "").toLowerCase();
      const elLabel = el.getAttribute("label") || "";
      if (kind && elKind !== kind) return false;
      if (lang && elLang && elLang !== lang) return false;
      if (label && elLabel && elLabel !== label) return false;
      return true;
    });
    const pool = candidates.length > 0 ? candidates : elements.length === 1 ? elements : [];
    if (pool.length === 0) return false;
    let origin = "";
    let base = undefined;
    try {
      origin = win && win.location && win.location.origin ? win.location.origin : "";
      base = win && win.location && win.location.href ? win.location.href : undefined;
    } catch (_) {
      origin = "";
    }
    for (const el of pool) {
      let src = "";
      try {
        src = el.src || el.getAttribute("src") || "";
      } catch (_) {
        src = "";
      }
      if (!src) continue;
      try {
        const absolute = base ? new URL(src, base) : new URL(src);
        if (origin && absolute.origin && absolute.origin !== origin) return true;
      } catch (_) {
        /* ignore malformed URLs */
      }
    }
    return false;
  }

  function markTextTrackUnreadable() {
    textTrackUnreadable = true;
    textTrackApplied = true;
    loaded = true;
    noSubtitles = true;
    baseCues = [];
    cues = [];
    currentTrack = null;
    currentTrackIsAsr = false;
    skipTranslation = false;
    lastError = "";
    setNativeCaptionHiding(false);
    refreshPanel();
  }

  function applySelectedTextTrack(track) {
    if (!track || !active) return;
    let rawCues = null;
    let threw = false;
    try {
      rawCues = track.cues;
    } catch (_) {
      threw = true;
    }
    if (threw || rawCues == null) {
      textTrackAttempts += 1;
      if (threw || isTextTrackElementCrossOrigin(track) || textTrackAttempts >= TEXT_TRACK_LOAD_ATTEMPTS) {
        markTextTrackUnreadable();
      }
      return;
    }
    const parsed = parseTextTrackCues(rawCues);
    if (parsed.length === 0) {
      textTrackAttempts += 1;
      if (textTrackAttempts >= TEXT_TRACK_LOAD_ATTEMPTS) {
        textTrackApplied = true;
        textTrackUnreadable = false;
        loaded = true;
        noSubtitles = true;
        baseCues = [];
        cues = [];
        currentTrack = null;
        currentTrackIsAsr = false;
        skipTranslation = false;
        refreshPanel();
      }
      return;
    }
    const languageCode = String(track.language || "");
    const kind = String(track.kind || "");
    baseCues = parsed.map((cue) => ({ ...cue, asr: false }));
    currentTrack = {
      baseUrl: String(track.src || track.label || "text-track"),
      languageCode,
      kind,
      skipTranslation: false,
    };
    currentTrackIsAsr = false;
    skipTranslation = Boolean(languageCode) && isSameLanguage(languageCode, getTargetLanguage());
    currentTrack.skipTranslation = skipTranslation;
    loaded = true;
    noSubtitles = false;
    textTrackUnreadable = false;
    textTrackApplied = true;
    lastError = "";
    pendingPlatformTranslations = null;
    rebuildCues();
    refreshPanel();
    queuePrefetch(currentTime());
  }

  function selectTextTrack(list) {
    const descriptors = textTrackDescriptors(list);
    const index = pickTextTrackIndex(descriptors);
    restoreSelectedTextTrack();
    resetForVideo();
    textTrackUnreadable = false;
    textTrackAttempts = 0;
    textTrackApplied = true;
    textTrackSignature = textTracksSignature(list);
    if (index < 0) {
      loaded = true;
      noSubtitles = true;
      baseCues = [];
      cues = [];
      currentTrack = null;
      skipTranslation = false;
      refreshPanel();
      return;
    }
    let track = null;
    try {
      track = list[index];
    } catch (_) {
      track = null;
    }
    if (!track) {
      loaded = true;
      noSubtitles = true;
      return;
    }
    selectedTextTrack = track;
    selectedTextTrackPrevMode = track.mode || "disabled";
    try {
      const len = Number(list.length) || 0;
      for (let i = 0; i < len; i++) {
        let other = null;
        try {
          other = list[i];
        } catch (_) {
          other = null;
        }
        if (other && other !== track && other.mode === "showing") {
          try {
            other.mode = "disabled";
          } catch (_) {
            /* ignore */
          }
        }
      }
    } catch (_) {
      /* ignore */
    }
    try {
      track.mode = "hidden";
    } catch (_) {
      /* ignore */
    }
    textTrackSignature = textTracksSignature(list);
    textTrackApplied = false;
    if (typeof track.addEventListener === "function") {
      const onCueLoad = () => {
        textTrackAttempts = 0;
        if (active) {
          try {
            renderTick();
          } catch (_) {
            /* ignore */
          }
        }
      };
      try {
        track.addEventListener("load", onCueLoad);
        track.addEventListener("cuechange", onCueLoad);
        trackCueCleanup = () => {
          try {
            track.removeEventListener("load", onCueLoad);
            track.removeEventListener("cuechange", onCueLoad);
          } catch (_) {
            /* ignore */
          }
        };
      } catch (_) {
        trackCueCleanup = null;
      }
    }
    applySelectedTextTrack(track);
  }

  function desiredTextTrackMode(overlayEnabled) {
    if (!selectedTextTrack) return "disabled";
    const gaveUp = textTrackApplied && noSubtitles && cues.length === 0;
    if (overlayEnabled && !textTrackUnreadable && !gaveUp) return "hidden";
    return selectedTextTrackPrevMode == null ? "disabled" : selectedTextTrackPrevMode;
  }

  function syncTextTrackVisibility(overlayEnabled) {
    if (!isTextTracksAdapter() || !selectedTextTrack) return;
    const desired = desiredTextTrackMode(overlayEnabled);
    if (selectedTextTrack.mode !== desired) {
      try {
        selectedTextTrack.mode = desired;
      } catch (_) {
        /* ignore */
      }
    }
  }

  function syncTextTracks() {
    if (!active || !isTextTracksAdapter() || !video) return;
    if (boundTextTrackVideo !== video) {
      clearTextTrackState();
      bindTextTrackListListeners();
    }
    const list = getTextTracksList();
    if (!list || (Number(list.length) || 0) === 0) {
      if (!textTrackEmptyHandled) {
        textTrackEmptyHandled = true;
        restoreSelectedTextTrack();
        textTrackSignature = "";
        textTrackApplied = true;
        textTrackUnreadable = false;
        loaded = true;
        noSubtitles = true;
        baseCues = [];
        cues = [];
        currentTrack = null;
        skipTranslation = false;
      }
      return;
    }
    textTrackEmptyHandled = false;
    const signature = textTracksSignature(list);
    const forced = textTrackForceReselect;
    textTrackForceReselect = false;
    let reselect = signature !== textTrackSignature || !selectedTextTrack;
    if (!reselect && forced && selectedTextTrack) {
      const desired = desiredTextTrackMode(isOverlayEnabled());
      let external = selectedTextTrack.mode !== desired;
      if (!external) {
        const len = Number(list.length) || 0;
        for (let i = 0; i < len; i++) {
          let other = null;
          try {
            other = list[i];
          } catch (_) {
            other = null;
          }
          if (other && other !== selectedTextTrack && other.mode === "showing") {
            external = true;
            break;
          }
        }
      }
      if (external) reselect = true;
    }
    if (reselect) {
      selectTextTrack(list);
      return;
    }
    if (!textTrackApplied && selectedTextTrack) applySelectedTextTrack(selectedTextTrack);
  }

  function syncVideoSource() {
    if (!video || !adapter || adapter.id === "youtube") return;
    let src = "";
    try {
      src = video.currentSrc || video.src || "";
    } catch (_) {
      src = "";
    }
    if (!src) return;
    if (lastVideoSource && src !== lastVideoSource) {
      if (adapter.strategy === "hook") {
        clearTextTrackState();
        resetForVideo();
      } else if (adapter.strategy === "textTracks") {
        clearTextTrackState();
        resetForVideo();
      }
    }
    lastVideoSource = src;
  }

  function applyCapturedSubtitle(capture) {
    if (!capture || !isHookCaptureAdapter()) return false;
    const url = typeof capture.url === "string" ? capture.url.slice(0, 8000) : "";
    const body = typeof capture.body === "string" ? capture.body : "";
    const languageCode = typeof capture.languageCode === "string" ? capture.languageCode : "";
    const format = adapter.capture && adapter.capture.format ? adapter.capture.format : "auto";
    const parsed = parseSubtitleResponse(body, { format });
    if (parsed.length === 0) return false;
    capturedSubtitle = { url, body, languageCode };
    baseCues = parsed.map((cue) => ({ ...cue, asr: false }));
    currentTrack = { baseUrl: url, languageCode, kind: "", skipTranslation: false };
    currentTrackIsAsr = false;
    skipTranslation = Boolean(languageCode) && isSameLanguage(languageCode, getTargetLanguage());
    currentTrack.skipTranslation = skipTranslation;
    loaded = true;
    noSubtitles = false;
    isLiveVideo = false;
    textTrackUnreadable = false;
    lastError = "";
    pendingPlatformTranslations = null;
    rebuildCues();
    renderTick();
    refreshPanel();
    queuePrefetch(currentTime());
    return true;
  }

  function handleCapturedSubtitle(payload) {
    if (!active || !isHookCaptureAdapter()) return false;
    if (!payload || typeof payload !== "object") return false;
    if (payload.ok === false) return false;
    const url = typeof payload.url === "string" ? payload.url.slice(0, 8000) : "";
    const body = typeof payload.body === "string" ? payload.body : "";
    if (!body || body.length > 2 * 1024 * 1024) return false;
    if (capturedSubtitle && capturedSubtitle.url === url && capturedSubtitle.body === body) return true;
    const languageCode = inferLanguageFromUrl(url) || (adapter && adapter.defaultLanguage) || "";
    return applyCapturedSubtitle({ url, body, languageCode });
  }

  function renderTick() {
    if (!active) return;
    ensureMounted();
    syncVideoSource();
    syncTextTracks();
    if (isMeetingAdapter()) syncMeetingCaptions();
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

    const hideNative = overlayEnabled && cues.length > 0;
    setNativeCaptionHiding(hideNative);
    syncTextTrackVisibility(overlayEnabled);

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

  // ── Meeting site captions (P3) ───────────────────────────────────────

  function readMeetingCaptionText() {
    if (!doc || !adapter || !Array.isArray(adapter.captionSelectors)) return "";
    for (const selector of adapter.captionSelectors) {
      let nodes = [];
      try {
        nodes = Array.from(doc.querySelectorAll(selector));
      } catch (_) {
        continue;
      }
      let text = "";
      for (const node of nodes) {
        const raw = node && typeof node.textContent === "string" ? node.textContent : "";
        const normalized = normalizeMeetingCaptionText(raw);
        if (normalized) text = normalized;
      }
      if (text) return text;
    }
    return "";
  }

  function syncMeetingCaptions() {
    if (!isMeetingAdapter() || !active) return;
    if (!isOverlayEnabled()) return;
    const text = readMeetingCaptionText();
    if (!text) return;
    const result = appendMeetingCue(cues, text, currentTime(), {
      duration: MEETING_CAPTION_DURATION_SECONDS,
    });
    if (!result.added) return;
    cues = result.cues;
    baseCues = cues;
    loaded = true;
    noSubtitles = false;
    textTrackUnreadable = false;
    lastError = "";
    const ids = new Set(cues.map((cue) => cue.id));
    for (const id of Array.from(translations.keys())) if (!ids.has(id)) translations.delete(id);
    for (const id of Array.from(failedIds)) if (!ids.has(id)) failedIds.delete(id);
    queuePrefetch(currentTime());
  }

  function startMeetingObserver() {
    if (!isMeetingAdapter() || meetingObserver) return;
    const MO = (win && win.MutationObserver) || (typeof MutationObserver !== "undefined" ? MutationObserver : null);
    if (!MO || !doc.documentElement) return;
    try {
      meetingObserver = new MO(() => {
        if (!active) return;
        syncMeetingCaptions();
        renderTick();
      });
      meetingObserver.observe(doc.documentElement, { childList: true, subtree: true, characterData: true });
    } catch (_) {
      meetingObserver = null;
    }
  }

  function stopMeetingObserver() {
    if (!meetingObserver) return;
    try {
      meetingObserver.disconnect();
    } catch (_) {
      /* ignore */
    }
    meetingObserver = null;
  }

  // ── YouTube live captions (P3) ───────────────────────────────────────

  function startLiveRefresh() {
    if (liveTimerId !== null) return;
    liveTimerId = setIntervalFn(() => {
      if (active && isLiveVideo && currentTrack) refreshLiveTrack();
    }, LIVE_REFRESH_INTERVAL_MS);
  }

  function stopLiveRefresh() {
    if (liveTimerId !== null) {
      clearIntervalFn(liveTimerId);
      liveTimerId = null;
    }
  }

  async function refreshLiveTrack() {
    if (!active || !isLiveVideo || !currentTrack) return false;
    const gen = generation;
    const url = withQueryParam(currentTrack.baseUrl, "fmt", "json3");
    let body = "";
    try {
      body = await requestTrack(url);
    } catch (_) {
      return false;
    }
    if (gen !== generation || !active || !isLiveVideo || !currentTrack) return false;
    const parsed = parseSubtitleResponse(body);
    if (parsed.length === 0) return false;
    const incoming = assignLiveCueIds(parsed.map((cue) => ({ ...cue, asr: currentTrackIsAsr })));
    const merged = mergeLiveCues(cues.length ? cues : baseCues, incoming, {
      nowSeconds: currentTime(),
      windowSeconds: LIVE_CUE_WINDOW_SECONDS,
    });
    if (merged.length === 0) return false;
    cues = merged;
    baseCues = merged;
    const ids = new Set(cues.map((cue) => cue.id));
    for (const id of Array.from(translations.keys())) if (!ids.has(id)) translations.delete(id);
    for (const id of Array.from(failedIds)) if (!ids.has(id)) failedIds.delete(id);
    loaded = true;
    noSubtitles = false;
    liveUnsupported = false;
    renderTick();
    refreshPanel();
    queuePrefetch(currentTime());
    return true;
  }

  // ── BYOK AI smart split (P3) ─────────────────────────────────────────

  function shouldAiSplit() {
    return config.get("videoSubtitleAiSplitEnabled") === true && currentTrackIsAsr === true;
  }

  function withAiSplitTimeout(promise, controller) {
    return new Promise((resolve, reject) => {
      let done = false;
      const timer = setTimeoutFn(() => {
        if (done) return;
        done = true;
        try {
          if (controller) controller.abort();
        } catch (_) {
          /* ignore */
        }
        reject(new Error("ai split timeout"));
      }, AI_SPLIT_TIMEOUT_MS);
      Promise.resolve(promise).then(
        (value) => {
          if (done) return;
          done = true;
          clearTimeoutFn(timer);
          resolve(value);
        },
        (error) => {
          if (done) return;
          done = true;
          clearTimeoutFn(timer);
          reject(error);
        }
      );
    });
  }

  async function runAiSplit(sourceCues, baseGen, mySplitGen) {
    const batches = planAiSplitBatches(sourceCues);
    if (!batches.length) return;
    const controller = AbortControllerImpl ? new AbortControllerImpl() : null;
    splitAbortController = controller;
    const splits = new Map();
    for (const batch of batches) {
      if (mySplitGen !== splitGeneration || baseGen !== generation || !active) return;
      try {
        const accumulated = await withAiSplitTimeout(
          translateAiSplit({
            content: buildAiSplitContent(batch),
            signal: controller ? controller.signal : undefined,
          }),
          controller
        );
        if (mySplitGen !== splitGeneration || baseGen !== generation || !active) return;
        const parsed = parseAiSplitResponse(accumulated, batch);
        for (const [id, sentences] of parsed.entries()) splits.set(id, sentences);
      } catch (error) {
        if (mySplitGen !== splitGeneration || baseGen !== generation) return;
        if (error && error.code === "provider-required") {
          lastError = error.message || t("videoSubtitleAiProviderMissing");
          refreshPanel();
        }
        break;
      }
    }
    if (splitAbortController === controller) splitAbortController = null;
    if (mySplitGen !== splitGeneration || baseGen !== generation || !active) return;
    if (splits.size === 0) return;
    const next = applyAiSplitResults(cues, splits);
    const unchanged =
      next.length === cues.length &&
      next.every((cue, index) => {
        const prev = cues[index];
        return (
          prev &&
          cue.id === prev.id &&
          cue.text === prev.text &&
          cue.start === prev.start &&
          cue.end === prev.end
        );
      });
    if (unchanged) return;
    generation += 1;
    abortCurrent();
    cues = next;
    translations.clear();
    queuedIds.clear();
    inflightIds.clear();
    failedIds.clear();
    queuedKeys.clear();
    queue = [];
    cooldownUntil = 0;
    lastSourceText = null;
    lastTranslationText = null;
    renderTick();
    refreshPanel();
    queuePrefetch(currentTime());
  }

  function scheduleAiSplit() {
    splitGeneration += 1;
    if (splitAbortController) {
      try {
        splitAbortController.abort();
      } catch (_) {
        /* ignore */
      }
      splitAbortController = null;
    }
    if (!shouldAiSplit() || cues.length === 0) return;
    const mySplitGen = splitGeneration;
    const baseGen = generation;
    runAiSplit(
      cues.map((cue) => ({ ...cue })),
      baseGen,
      mySplitGen
    );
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
    const readingSpeed = normalizeReadingSpeedMap(config.get("videoSubtitleReadingSpeed"));
    if (Object.keys(readingSpeed).length > 0) {
      const languageCode =
        (currentTrack && currentTrack.languageCode) || (adapter && adapter.defaultLanguage) || "";
      next = applyReadingSpeed(next, languageCode, readingSpeed);
    }
    cues = next;
    translations.clear();
    queuedIds.clear();
    inflightIds.clear();
    failedIds.clear();
    queuedKeys.clear();
    queue = [];
    cooldownUntil = 0;
    lastSourceText = null;
    lastTranslationText = null;
    scheduleAiSplit();
  }

  function resetForVideo() {
    generation++;
    abortCurrent();
    splitGeneration++;
    if (splitAbortController) {
      try {
        splitAbortController.abort();
      } catch (_) {
        /* ignore */
      }
      splitAbortController = null;
    }
    stopLiveRefresh();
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
    liveUnsupported = false;
    currentTrack = null;
    currentTrackIsAsr = false;
    skipTranslation = false;
    pendingPlatformTranslations = null;
    lastSourceText = null;
    lastTranslationText = null;
    textTrackUnreadable = false;
    capturedSubtitle = null;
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

    if (isLiveVideo) {
      const liveCues = assignLiveCueIds(baseCues.map((cue) => ({ ...cue })));
      baseCues = liveCues;
      cues = liveCues.map((cue) => ({ ...cue }));
      translations.clear();
      queuedIds.clear();
      inflightIds.clear();
      failedIds.clear();
      queuedKeys.clear();
      queue = [];
      cooldownUntil = 0;
      lastError = "";
      liveUnsupported = false;
      loaded = true;
      noSubtitles = false;
      renderTick();
      refreshPanel();
      startLiveRefresh();
      queuePrefetch(currentTime());
      return;
    }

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
    if (clean.isLive && clean.tracks.length === 0) {
      isLiveVideo = true;
      liveUnsupported = true;
      loaded = true;
      noSubtitles = false;
      cues = [];
      baseCues = [];
      translations.clear();
      stopLiveRefresh();
      setNativeCaptionHiding(false);
      renderTick();
      refreshPanel();
      return;
    }
    isLiveVideo = clean.isLive === true;
    liveUnsupported = false;
    if (clean.tracks.length === 0) {
      stopLiveRefresh();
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
      if (isTextTracksAdapter()) {
        const language = currentTrack ? currentTrack.languageCode : "";
        skipTranslation = Boolean(language) && isSameLanguage(language, getTargetLanguage());
        if (currentTrack) currentTrack.skipTranslation = skipTranslation;
        rebuildCues();
        renderTick();
        refreshPanel();
        queuePrefetch(currentTime());
        return;
      }
      if (isHookCaptureAdapter() && capturedSubtitle) {
        applyCapturedSubtitle(capturedSubtitle);
        return;
      }
      if (lastTracksPayload) {
        currentTrack = null;
        handleTracks(lastTracksPayload);
      }
      return;
    }
    if (name === "videoSubtitleHumanPreferred" || name === "videoSubtitleYoutubePreTranslate") {
      if (isTextTracksAdapter()) {
        textTrackSignature = "";
        textTrackApplied = false;
        textTrackForceReselect = true;
        renderTick();
        return;
      }
      if (lastTracksPayload) {
        currentTrack = null;
        handleTracks(lastTracksPayload);
      }
      return;
    }
    if (
      name === "videoSubtitleYoutubeMergeAsr" ||
      name === "videoSubtitleFilterAmbient" ||
      name === "videoSubtitleReadingSpeed" ||
      name === "videoSubtitleAiSplitEnabled"
    ) {
      rebuildCues();
      renderTick();
      refreshPanel();
      queuePrefetch(currentTime());
      return;
    }
    if (name === "videoSubtitleWindowPosition") {
      applyWindowPosition();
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
        name === "videoSubtitleYoutubeAutoEnable" || name === "videoSubtitleSiteOverrides" ||
        name === "videoSubtitleMeetingAutoEnable") {
      renderTick();
      refreshPanel();
      if (
        name === "videoSubtitleAutoEnable" ||
        name === "videoSubtitleYoutubeAutoEnable" ||
        name === "videoSubtitleSiteOverrides" ||
        name === "videoSubtitleMeetingAutoEnable"
      ) {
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
    if (adapter.id === "youtube") requestTracks();
    if (isMeetingAdapter()) startMeetingObserver();
    startLoop();
    renderTick();
    refreshPanel();
  }

  function deactivate() {
    if (!active) return;
    active = false;
    generation++;
    splitGeneration++;
    abortCurrent();
    if (splitAbortController) {
      try {
        splitAbortController.abort();
      } catch (_) {
        /* ignore */
      }
      splitAbortController = null;
    }
    stopLoop();
    stopMeetingObserver();
    stopLiveRefresh();
    clearTextTrackState();
    if (textTrackCleanup) {
      try {
        textTrackCleanup();
      } catch (_) {
        /* ignore */
      }
      textTrackCleanup = null;
    }
    boundTextTrackVideo = null;
    lastVideoSource = "";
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
    panelDownloadSrt = null;
    panelDownloadVtt = null;
    panelStatus = null;
    panelOpen = false;
    downloadError = "";
    lastWindowCss = "";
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
        if (data.type === "tracks") {
          if (!adapter || adapter.id !== "youtube") return;
          handleTracks(data.payload);
        } else if (data.type === "subtitleResponse") {
          handleCapturedSubtitle(data.payload);
        }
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
      if (data.type === "tracks") {
        if (!validateTracksPayload(data.payload)) return false;
        handleTracks(data.payload);
        return true;
      }
      if (data.type === "subtitleResponse") {
        return handleCapturedSubtitle(data.payload);
      }
      return false;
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
    toggleSubtitlesSession: toggleSessionOverlay,
    _handlePageMessageData: handlePageMessageData,
    _renderTick: renderTick,
    _queuePrefetch: queuePrefetch,
    _refreshLiveTrack: refreshLiveTrack,
    _downloadSubtitles: downloadSubtitles,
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
        liveUnsupported,
        lastError,
        sessionTranslateChoice,
        queueLength: queue.length,
        processing,
        currentTrack: currentTrack ? { ...currentTrack } : null,
        adapter: adapter ? adapter.id : null,
        textTrackUnreadable,
      };
    },
  };
}
