/**
 * Image / manga translation controller (plan 152 P1).
 *
 * Lives in the ISOLATED content-script world. Owns the per-page lifecycle:
 *   - opt-in master switch (`imageTranslationEnabled`; off = zero work)
 *   - image discovery + queue (concurrency 2) + in-memory cache
 *   - two engines: BYOK AI vision (`translateVision`) and free local OCR
 *     (`recognizeLocal` + Google `translateTexts`)
 *   - clone-image swap / restore / retranslate, per-image status pill
 *   - hover quick button (imageTools), manga entry button (entryButton)
 *   - context-menu runtime commands + double-Ctrl hover shortcut bridge
 *
 * All host capabilities are injected so the controller runs under jsdom in
 * tests. Text is written with textContent only — never innerHTML.
 */

import { DEFAULT_IMAGE_TRANSLATION_OPTIONS, isImageToolsBlockedHost } from "../../core/imageTranslation/options.js";
import { filterLocalOcrBlocks, ocrLinesToBlocks } from "../../core/imageTranslation/blocks.js";
import {
  LEGACY_MODEL_KEYS,
  checkVisionSupport,
  isLocalOcrTextSupported,
  resolveImageTranslationProvider,
} from "../../core/imageTranslation/provider.js";
import { getMangaSite } from "../../core/imageTranslation/sites.js";
import {
  applyTranslatedImage,
  replaceTranslatedImageUrl,
  restoreTranslatedImage,
} from "./renderDom.js";
import { createImageTools } from "./imageTools.js";
import { createImageEntryButton } from "./entryButton.js";
import { createImageStatusLayer } from "./statusPill.js";
import { findHoveredImage, setImageHoverHandler } from "./imageHover.js";

export const PAGE_STATES = Object.freeze({
  original: "original",
  translating: "translating",
  translated: "translated",
});

/** Error code → i18n key. */
export const IMAGE_ERROR_KEYS = Object.freeze({
  provider_required: "imageErrorProviderRequired",
  no_vision: "imageErrorNoVision",
  permission_needed: "imageErrorPermissionNeeded",
  permission_denied: "imageErrorPermissionNeeded",
  too_large: "imageErrorTooLarge",
  gif_not_supported: "imageErrorGifNotSupported",
  unsupported_type: "imageErrorFetchFailed",
  fetch_failed: "imageErrorFetchFailed",
  empty: "imageErrorFetchFailed",
  invalid_request: "imageErrorFetchFailed",
  no_text: "imageStateNoText",
  local_lang_unsupported: "imageErrorLocalLangUnsupported",
  ocr_unavailable: "imageErrorOcrUnavailable",
  no_target_language: "alertSpecifyTargetLanguage",
});

const PENDING_STATUSES = new Set(["queued", "reading", "recognizing", "translating"]);

export function createImageTranslationError(code) {
  const error = new Error(code);
  error.code = code;
  return error;
}

export function describeImageError(error, t) {
  const code = (error && error.code) || "failed";
  const key = IMAGE_ERROR_KEYS[code];
  if (key) return { code, text: t(key) };
  return {
    code,
    text: (error && error.message) || t("imageStateError"),
  };
}

function normalizeVisionResult(result) {
  if (Array.isArray(result)) return result;
  if (result && Array.isArray(result.blocks)) return result.blocks;
  return null;
}

export function createImageTranslationController(deps = {}) {
  const {
    document,
    win,
    config,
    hostname = "",
    t = (key) => key,
    fetchImage = async () => ({ ok: false, error: "fetch_failed" }),
    readLocalImage = async () => ({ ok: false, error: "fetch_failed" }),
    getProvidersData = async () => null,
    translateVision = async () => ({ blocks: [] }),
    recognizeLocal = async () => ({ ok: false, error: "ocr_unavailable" }),
    translateTexts = async () => [],
    renderImage = async () => ({ ok: false, error: "render_failed" }),
    openOptions = () => {},
    showToast = () => {},
    AbortControllerImpl = typeof AbortController !== "undefined" ? AbortController : null,
    setTimeoutFn = (fn, ms) => setTimeout(fn, ms),
    clearTimeoutFn = (id) => clearTimeout(id),
    MutationObserverImpl = typeof MutationObserver !== "undefined" ? MutationObserver : null,
    URLImpl = typeof URL !== "undefined" ? URL : null,
  } = deps;

  const options = DEFAULT_IMAGE_TRANSLATION_OPTIONS;
  const stateMap = new WeakMap();
  const cache = new Map();
  const tracked = new Set();
  let active = false;
  let pageState = PAGE_STATES.original;
  let pageQueue = [];
  let pageActive = 0;
  let pageDone = 0;
  let pageTotal = 0;
  let pageErrors = 0;
  let pageObserver = null;
  let tools = null;
  let entryButton = null;
  let statusLayer = null;

  function isEnabled() {
    return config.get("imageTranslationEnabled") === true;
  }

  function isMangaSite() {
    return Boolean(getMangaSite(hostname));
  }

  function resolveOriginalImage(img) {
    if (!img || typeof img !== "object") return img;
    return img.dualtranOriginalImage || img;
  }

  function getState(img) {
    const state = stateMap.get(resolveOriginalImage(img));
    return state ? state.status : "original";
  }

  function ensureState(img) {
    let state = stateMap.get(img);
    if (!state) {
      state = { status: "original", aborted: false };
      stateMap.set(img, state);
    }
    return state;
  }

  function setStatus(img, status, extra = {}) {
    const state = ensureState(img);
    state.status = status;
    Object.assign(state, extra);
    if (tools) tools.refresh(img);
    return state;
  }

  function refreshTools(img) {
    if (tools) tools.refresh(img);
  }

  function showStatus(img, state) {
    if (!statusLayer) return;
    if (state === "queued") statusLayer.show(img, { text: t("imageStateQueued") });
    else if (state === "reading") statusLayer.show(img, { text: t("imageStateReading") });
    else if (state === "recognizing") statusLayer.show(img, { text: t("imageStateRecognizing") });
    else if (state === "translating") statusLayer.show(img, { text: t("imageStateTranslating") });
  }

  async function resolveEngineContext() {
    const providerId = String(config.get("aiProvider") || "").trim();
    const providerConfigs = config.get("providerConfigs") || {};
    const providerConfig = (providerId && providerConfigs[providerId]) || {};
    const legacyKey = LEGACY_MODEL_KEYS[providerId];
    const legacyModel = legacyKey ? config.get(legacyKey) : "";
    const model = String(providerConfig.model || legacyModel || "").trim();
    let providersData = null;
    try {
      providersData = await getProvidersData();
    } catch (_) {
      providersData = null;
    }
    const engine = resolveImageTranslationProvider({
      setting: config.get("imageTranslationProvider"),
      providerId,
      model,
      providersData,
    });
    const vision = checkVisionSupport({ providerId, model, providersData });
    return { engine, providerId, model, vision, providersData };
  }

  async function loadImageBytes(img, srcUrl) {
    if (srcUrl.startsWith("data:")) {
      const parsed = parseDataUrl(srcUrl);
      if (parsed) return { ok: true, ...parsed };
      return { ok: false, error: "unsupported_type" };
    }
    if (srcUrl.startsWith("blob:")) {
      try {
        const local = await readLocalImage({ url: srcUrl });
        return local && local.ok ? local : { ok: false, error: (local && local.error) || "fetch_failed" };
      } catch (_) {
        return { ok: false, error: "fetch_failed" };
      }
    }
    let background;
    try {
      background = await fetchImage({ url: srcUrl });
    } catch (_) {
      background = { ok: false, error: "fetch_failed" };
    }
    if (background && background.ok) return background;
    const error = (background && background.error) || "fetch_failed";
    if (error === "permission_denied" || error === "fetch_failed") {
      try {
        const local = await readLocalImage({ url: srcUrl });
        if (local && local.ok) return local;
      } catch (_) {
        /* cross-origin page fetch fails — fall through */
      }
      if (error === "permission_denied") return { ok: false, error: "permission_denied" };
    }
    return { ok: false, error };
  }

  function parseDataUrl(srcUrl) {
    const comma = srcUrl.indexOf(",");
    if (comma === -1) return null;
    const header = srcUrl.slice(5, comma);
    if (!header.includes(";base64")) return null;
    const mediaType = header.split(";")[0].trim().toLowerCase() || "image/png";
    const base64 = srcUrl.slice(comma + 1).trim();
    if (!base64) return null;
    return { base64, mediaType };
  }

  async function renderAndApply(img, { base64, mediaType, blocks }) {
    let rendered;
    try {
      rendered = await renderImage({ base64, mediaType, blocks });
    } catch (_) {
      rendered = { ok: false, error: "render_failed" };
    }
    if (!rendered || rendered.ok !== true || !rendered.url) return false;
    const state = ensureState(img);
    if (state.imageState && state.imageState.clone) {
      replaceTranslatedImageUrl({ img, state: state.imageState, url: rendered.url, URLImpl });
    } else {
      state.imageState = applyTranslatedImage({ doc: document, img, url: rendered.url });
    }
    return true;
  }

  function failImage(img, error) {
    const described = describeImageError(error, t);
    const state = setStatus(img, "error", {
      errorCode: described.code,
      errorMessage: described.text,
      abort: null,
    });
    if (statusLayer) {
      statusLayer.show(img, {
        text: described.text,
        retry: true,
        onRetry: () => {
          translateImage(img, { force: true });
        },
      });
    }
    refreshTools(img);
    return state;
  }

  async function translateImage(rawImg, { force = false } = {}) {
    const img = resolveOriginalImage(rawImg);
    if (!isEnabled() || !img || img.tagName !== "IMG") return;
    const existing = stateMap.get(img);
    if (existing && PENDING_STATUSES.has(existing.status)) return;
    if (existing && existing.status === "translated" && !force) return;
    const targetLanguage = String(config.get("targetLanguage") || "");
    if (!targetLanguage) {
      showToast(t("alertSpecifyTargetLanguage"));
      return;
    }
    const srcUrl = String(img.currentSrc || img.src || "");
    if (!srcUrl) return;
    tracked.add(img);

    const state = setStatus(img, "queued", {
      srcUrl,
      targetLanguage,
      errorCode: null,
      errorMessage: null,
      aborted: false,
      abort: null,
    });
    showStatus(img, "queued");

    const ctx = await resolveEngineContext();
    if (!isEnabled() || state.aborted) return;
    const engine = ctx.engine;
    state.provider = engine;
    if (engine === "ai") {
      if (!ctx.providerId) {
        failImage(img, createImageTranslationError("provider_required"));
        return;
      }
      if (ctx.vision.configured && ctx.vision.known && !ctx.vision.supported) {
        failImage(img, createImageTranslationError("no_vision"));
        return;
      }
    }

    const cacheKey = `${srcUrl}|${targetLanguage}|${engine}|${engine === "ai" ? ctx.model : "local"}`;
    state.cacheKey = cacheKey;

    if (!force && cache.has(cacheKey)) {
      const entry = cache.get(cacheKey);
      setStatus(img, "translating");
      showStatus(img, "translating");
      const applied = await renderAndApply(img, entry);
      if (state.aborted || stateMap.get(img) !== state) return;
      if (applied) {
        setStatus(img, "translated", { blocks: entry.blocks, errorCode: null, errorMessage: null });
        if (statusLayer) statusLayer.hide(img);
        refreshTools(img);
        return;
      }
      failImage(img, createImageTranslationError("render_failed"));
      return;
    }

    const controller = AbortControllerImpl ? new AbortControllerImpl() : null;
    state.abort = controller;
    const isStale = () =>
      state.aborted === true ||
      stateMap.get(img) !== state ||
      (controller && controller.signal && controller.signal.aborted === true);

    try {
      setStatus(img, "reading");
      showStatus(img, "reading");
      const bytes = await loadImageBytes(img, srcUrl);
      if (isStale()) return;
      if (!bytes || bytes.ok !== true) {
        throw createImageTranslationError(
          bytes && bytes.error === "permission_denied" ? "permission_needed" : (bytes && bytes.error) || "fetch_failed"
        );
      }

      let blocks;
      if (engine === "ai") {
        setStatus(img, "translating");
        showStatus(img, "translating");
        const result = await translateVision({
          base64: bytes.base64,
          mediaType: bytes.mediaType,
          signal: controller ? controller.signal : undefined,
        });
        if (isStale()) return;
        blocks = normalizeVisionResult(result);
        if (!Array.isArray(blocks) || blocks.length === 0) {
          throw createImageTranslationError("vision_parse_failed");
        }
      } else {
        setStatus(img, "recognizing");
        showStatus(img, "recognizing");
        const ocr = await recognizeLocal({ base64: bytes.base64, mediaType: bytes.mediaType });
        if (isStale()) return;
        if (!ocr || ocr.ok !== true) {
          const ocrError = createImageTranslationError(
            ocr && ocr.error === "ocr_unavailable" ? "ocr_unavailable" : "ocr_failed"
          );
          if (ocr && ocr.message) ocrError.message = String(ocr.message).slice(0, 300);
          throw ocrError;
        }
        const rawBlocks = ocrLinesToBlocks(ocr.lines, ocr.width, ocr.height);
        const filtered = filterLocalOcrBlocks(rawBlocks);
        if (filtered.length === 0) throw createImageTranslationError("no_text");
        if (!isLocalOcrTextSupported(filtered.map((b) => b.original).join(" "))) {
          throw createImageTranslationError("local_lang_unsupported");
        }
        setStatus(img, "translating");
        showStatus(img, "translating");
        const texts = filtered.map((b) => b.original);
        const translations = await translateTexts({
          texts,
          targetLanguage,
          signal: controller ? controller.signal : undefined,
        });
        if (isStale()) return;
        const translatedTexts = Array.isArray(translations) ? translations : [];
        blocks = filtered
          .map((block, index) => ({
            ...block,
            translation: String(translatedTexts[index] || "").trim(),
          }))
          .filter((block) => block.translation);
        if (blocks.length === 0) throw createImageTranslationError("translate_failed");
      }

      if (isStale()) return;
      const cacheEntry = { blocks, base64: bytes.base64, mediaType: bytes.mediaType };
      cache.set(cacheKey, cacheEntry);
      const applied = await renderAndApply(img, cacheEntry);
      if (isStale()) return;
      if (!applied) throw createImageTranslationError("render_failed");
      setStatus(img, "translated", { blocks, errorCode: null, errorMessage: null, abort: null });
      if (statusLayer) statusLayer.hide(img);
      refreshTools(img);
    } catch (error) {
      if (isStale()) return;
      failImage(img, error);
    }
  }

  function restoreImage(rawImg) {
    const img = resolveOriginalImage(rawImg);
    const state = stateMap.get(img);
    if (!state) return;
    state.aborted = true;
    if (state.abort && typeof state.abort.abort === "function") {
      try {
        state.abort.abort();
      } catch (_) {
        /* ignore */
      }
    }
    if (state.imageState) {
      restoreTranslatedImage({ img, state: state.imageState, URLImpl });
      state.imageState = null;
    }
    state.abort = null;
    state.status = "original";
    state.errorCode = null;
    state.errorMessage = null;
    if (statusLayer) statusLayer.hide(img);
    refreshTools(img);
  }

  function retranslateImage(img) {
    return translateImage(img, { force: true });
  }

  // ── Page-level manga mode ────────────────────────────────────────────────

  function isPageCandidate(img) {
    if (!img || img.tagName !== "IMG") return false;
    if (img.classList && img.classList.contains("dualtran-img-translated")) return false;
    if (img.hasAttribute && img.hasAttribute("data-dualtran-image-translation")) return false;
    if (typeof img.closest === "function" && img.closest(".notranslate")) return false;
    const width = Number(img.naturalWidth || 0);
    const height = Number(img.naturalHeight || 0);
    if (width < options.mangaMinSize || height < options.mangaMinSize) return false;
    const src = String(img.currentSrc || img.src || "");
    if (!src) return false;
    if (/\.gif(\?|#|$)/i.test(src) || src.startsWith("data:image/gif")) return false;
    const state = stateMap.get(img);
    if (state && state.status === "translated") return false;
    return true;
  }

  function collectPageImageCandidates() {
    const images = document.images ? Array.from(document.images) : [];
    return images.filter((img) => isPageCandidate(img));
  }

  function updateEntryButtonState() {
    if (!entryButton) return;
    entryButton.setState(pageState, { done: pageDone, total: pageTotal });
    entryButton.refresh();
  }

  function enqueuePageImage(img) {
    if (!img || pageQueue.includes(img)) return;
    pageQueue.push(img);
    pageTotal += 1;
    if (pageState === PAGE_STATES.translated) pageState = PAGE_STATES.translating;
    updateEntryButtonState();
  }

  function finishPageTranslation() {
    if (pageState !== PAGE_STATES.translating) return;
    if (pageActive > 0 || pageQueue.length > 0) return;
    pageState = PAGE_STATES.translated;
    updateEntryButtonState();
  }

  function pumpPageQueue() {
    if (pageState === PAGE_STATES.original) return;
    while (pageActive < options.concurrency && pageQueue.length > 0) {
      const img = pageQueue.shift();
      pageActive += 1;
      Promise.resolve()
        .then(() => translateImage(img))
        .catch(() => {})
        .then(() => {
          pageActive -= 1;
          pageDone += 1;
          const state = stateMap.get(img);
          if (state && state.status === "error") pageErrors += 1;
          if (pageState === PAGE_STATES.translating) {
            updateEntryButtonState();
          }
          if (pageActive === 0 && pageQueue.length === 0) finishPageTranslation();
          else pumpPageQueue();
        });
    }
    if (pageActive === 0 && pageQueue.length === 0) finishPageTranslation();
  }

  function startPageObserver() {
    if (pageObserver || !MutationObserverImpl) return;
    pageObserver = new MutationObserverImpl((mutations) => {
      if (!isEnabled() || pageState === PAGE_STATES.original) return;
      let added = false;
      for (const mutation of mutations || []) {
        if (mutation.type === "attributes") {
          const target = mutation.target;
          if (target && isPageCandidate(target) && !pageQueue.includes(target)) {
            enqueuePageImage(target);
            added = true;
          }
          continue;
        }
        for (const node of mutation.addedNodes || []) {
          if (!node || node.nodeType !== 1) continue;
          if (node.tagName === "IMG") {
            if (isPageCandidate(node)) {
              enqueuePageImage(node);
              added = true;
            }
          } else if (typeof node.querySelectorAll === "function") {
            for (const img of Array.from(node.querySelectorAll("img"))) {
              if (isPageCandidate(img)) {
                enqueuePageImage(img);
                added = true;
              }
            }
          }
        }
      }
      if (added) pumpPageQueue();
    });
    const root = document.documentElement || document.body || document;
    pageObserver.observe(root, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["src", "srcset", "data-src", "style"],
    });
  }

  function stopPageObserver() {
    if (!pageObserver) return;
    try {
      pageObserver.disconnect();
    } catch (_) {
      /* ignore */
    }
    pageObserver = null;
  }

  function translatePageImages() {
    if (!isEnabled()) return;
    if (pageState === PAGE_STATES.translating) return;
    pageQueue = [];
    pageActive = 0;
    pageDone = 0;
    pageTotal = 0;
    pageErrors = 0;
    pageState = PAGE_STATES.translating;
    const candidates = collectPageImageCandidates();
    for (const img of candidates) enqueuePageImage(img);
    updateEntryButtonState();
    startPageObserver();
    pumpPageQueue();
  }

  function restorePageImages() {
    stopPageObserver();
    pageQueue = [];
    pageActive = 0;
    pageDone = 0;
    pageTotal = 0;
    pageErrors = 0;
    for (const img of Array.from(tracked)) restoreImage(img);
    tracked.clear();
    pageState = PAGE_STATES.original;
    updateEntryButtonState();
  }

  // ── Interactions ────────────────────────────────────────────────────────

  function handleHoverElements(elements) {
    if (!isEnabled()) return false;
    if (config.get("imageHoverTranslate") !== true) return false;
    const img = findHoveredImage(elements, options.hoverMinSize);
    if (!img) return false;
    const original = resolveOriginalImage(img);
    const state = stateMap.get(original);
    if (state && state.status === "translated") restoreImage(original);
    else translateImage(original);
    return true;
  }

  function findImageBySrc(srcUrl) {
    if (!srcUrl || !document.images) return null;
    for (const img of Array.from(document.images)) {
      const src = String(img.currentSrc || img.src || img.getAttribute("src") || "");
      if (src === srcUrl) return img;
    }
    return null;
  }

  function handleRuntimeCommand(message) {
    if (!message || message.action !== "dualtranImageCommand") return;
    if (!isEnabled()) return;
    if (message.cmd === "translatePage") {
      if (pageState === PAGE_STATES.original) translatePageImages();
      else restorePageImages();
      return;
    }
    if (message.cmd === "translate") {
      const img = findImageBySrc(String(message.srcUrl || ""));
      if (!img) return;
      const state = stateMap.get(img);
      if (state && state.status === "translated") restoreImage(img);
      else translateImage(img);
    }
  }

  function updateEntryButtonVisibility() {
    if (!entryButton) return;
    const shouldShow =
      isEnabled() && config.get("imageMangaEntry") !== false && isMangaSite();
    if (shouldShow) {
      updateEntryButtonState();
      entryButton.show();
    } else {
      entryButton.hide();
    }
  }

  function syncFromConfig() {
    if (!active) return;
    if (!isEnabled()) return;
    if (tools) {
      const blocked = isImageToolsBlockedHost(hostname, config.get("imageToolsBlockedSites"));
      if (config.get("imageToolsEnabled") === true && !blocked) tools.enable();
      else tools.disable();
    }
    updateEntryButtonVisibility();
    if (
      pageState !== PAGE_STATES.original &&
      !(config.get("imageMangaEntry") !== false && isMangaSite())
    ) {
      restorePageImages();
    }
  }

  function start() {
    if (active) return;
    if (!isEnabled()) return;
    active = true;
    statusLayer = createImageStatusLayer({ document, t });
    tools = createImageTools({
      document,
      win,
      t,
      getDelayMs: () => Number(config.get("imageToolsDelayTime")) || 0,
      isBlockedHost: () =>
        isImageToolsBlockedHost(hostname, config.get("imageToolsBlockedSites")),
      minSize: options.toolsMinSize,
      getState: (img) => getState(img),
      onTranslate: (img) => {
        translateImage(img);
      },
      onRestore: (img) => {
        restoreImage(img);
      },
      onRetranslate: (img) => {
        retranslateImage(img);
      },
      setTimeoutFn,
      clearTimeoutFn,
    });
    entryButton = createImageEntryButton({
      document,
      t,
      onToggle: () => {
        if (pageState === PAGE_STATES.original) translatePageImages();
        else restorePageImages();
      },
    });
    setImageHoverHandler(handleHoverElements);
    syncFromConfig();
  }

  function destroy() {
    if (!active) return;
    active = false;
    restorePageImages();
    for (const img of Array.from(tracked)) restoreImage(img);
    tracked.clear();
    setImageHoverHandler(null);
    if (tools) {
      tools.disable();
      tools = null;
    }
    if (statusLayer) {
      statusLayer.destroy();
      statusLayer = null;
    }
    if (entryButton) {
      entryButton.destroy();
      entryButton = null;
    }
    pageState = PAGE_STATES.original;
  }

  return {
    start,
    destroy,
    syncFromConfig,
    isActive: () => active,
    translateImage,
    restoreImage,
    retranslateImage,
    translatePageImages,
    restorePageImages,
    handleRuntimeCommand,
    handleHoverElements,
    getState,
    getPageState: () => pageState,
    getPageStats: () => ({ done: pageDone, total: pageTotal, errors: pageErrors }),
    getTools: () => tools,
    getEntryButton: () => entryButton,
    getStatusLayer: () => statusLayer,
    openOptions,
  };
}
