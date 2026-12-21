/**
 * Image / manga translation content-script bootstrap (plan 152 P1).
 *
 * Eagerly imported by src/contentScript/contentScript.js (single classic
 * content-script bundle). All work is gated on `imageTranslationEnabled`
 * (default false): when off this module only registers a config observer and a
 * cheap runtime-message listener — no DOM hosts, no observers, no requests.
 */

import twpConfig from "../../lib/config.js";
import { createImageTranslationController } from "./controller.js";
import { translateImageWithAiVision } from "./aiVision.js";
import { translateImageWithAiInpaint } from "./aiInpaint.js";
import { translateGoogleTexts } from "./localOcr.js";
import {
  renderImageFromBase64,
  renderInpaintedImageFromBase64,
} from "./renderDom.js";
import { createPageHookBridge } from "./pageBridge.js";
import {
  collectAutoAdaptInput,
  createAutoAdaptBanner,
  createAutoAdaptIgnoreStore,
} from "./autoAdaptUi.js";
import { showToast } from "../toast.js";

export const IMAGE_TRANSLATION_CONFIG_KEYS = Object.freeze([
  "imageTranslationEnabled",
  "imageMangaEntry",
  "imageToolsEnabled",
  "imageToolsBlockedSites",
  "imageHoverTranslate",
  "imageToolsDelayTime",
  "imageTranslationProvider",
  "imageAutoAdapt",
  "imageAutoAdaptRules",
  "imageTouchGesture",
  "imageInpaintEnabled",
  "imageInpaintModel",
  "imageInpaintTimeoutMs",
  "imageGlossary",
  "imageCustomPrompt",
]);

const MAX_LOCAL_IMAGE_BYTES = 12 * 1024 * 1024;

function getMessage(key, substitutions) {
  try {
    return chrome.i18n.getMessage(key, substitutions) || key;
  } catch (_) {
    return key;
  }
}

function sendRuntimeMessage(message) {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage(message, (response) => {
        if (chrome.runtime.lastError) {
          resolve({ ok: false, error: "failed" });
          return;
        }
        resolve(response || { ok: false, error: "failed" });
      });
    } catch (_) {
      resolve({ ok: false, error: "failed" });
    }
  });
}

export function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

/** Page-side fetch for blob: / data-URLs / same-origin images (no host permission). */
async function readLocalImageAsBase64({ url }) {
  try {
    const response = await fetch(url, { credentials: "include" });
    if (!response || response.ok === false) return { ok: false, error: "fetch_failed" };
    const contentType = String(
      (response.headers && response.headers.get("content-type")) || ""
    )
      .split(";")[0]
      .trim()
      .toLowerCase();
    if (contentType === "image/gif") return { ok: false, error: "gif_not_supported" };
    if (contentType === "image/svg+xml") return { ok: false, error: "unsupported_type" };
    if (contentType && !contentType.startsWith("image/")) {
      return { ok: false, error: "unsupported_type" };
    }
    const buffer = await response.arrayBuffer();
    if (!buffer || buffer.byteLength === 0) return { ok: false, error: "empty" };
    if (buffer.byteLength > MAX_LOCAL_IMAGE_BYTES) return { ok: false, error: "too_large" };
    return {
      ok: true,
      base64: arrayBufferToBase64(buffer),
      mediaType: contentType || "image/jpeg",
    };
  } catch (_) {
    return { ok: false, error: "fetch_failed" };
  }
}

function readModelsDevProvidersData() {
  return new Promise((resolve) => {
    try {
      chrome.storage.local.get("modelsdev:providers", (cache) => {
        const entry = cache && cache["modelsdev:providers"];
        resolve((entry && entry.data) || null);
      });
    } catch (_) {
      resolve(null);
    }
  });
}

function getSessionStorageSafe() {
  try {
    return typeof sessionStorage !== "undefined" ? sessionStorage : null;
  } catch (_) {
    return null;
  }
}

function isTouchCapable() {
  try {
    if (typeof window !== "undefined") {
      if ("ontouchstart" in window) return true;
      if (typeof navigator !== "undefined" && Number(navigator.maxTouchPoints) > 0) return true;
      if (typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches) {
        return true;
      }
    }
  } catch (_) {
    /* ignore */
  }
  return false;
}

function readAutoAdaptRetry() {
  return new Promise((resolve) => {
    try {
      chrome.storage.local.get("imageAutoAdaptRetry", (cache) => {
        const value = cache && cache.imageAutoAdaptRetry;
        if (
          !value ||
          typeof value !== "object" ||
          typeof value.host !== "string" ||
          !Number.isFinite(Number(value.at))
        ) {
          resolve(null);
          return;
        }
        resolve({ host: value.host, at: Number(value.at) });
      });
    } catch (_) {
      resolve(null);
    }
  });
}

function clearAutoAdaptRetry() {
  return new Promise((resolve) => {
    try {
      chrome.storage.local.remove("imageAutoAdaptRetry", () => resolve());
    } catch (_) {
      resolve();
    }
  });
}

export function buildImageTranslationDeps() {
  const ignoreStore = createAutoAdaptIgnoreStore({ storage: getSessionStorageSafe() });
  const pageHook = createPageHookBridge({ win: window });
  const cacheStore = {
    get: async (key) => {
      const response = await sendRuntimeMessage({ action: "imageCacheGet", key });
      return response && response.ok && response.entry ? response.entry : null;
    },
    set: async (key, entry) => {
      const response = await sendRuntimeMessage({ action: "imageCacheSet", key, entry });
      return Boolean(response && response.ok && response.saved);
    },
    clear: async () => {
      const response = await sendRuntimeMessage({ action: "imageCacheClear" });
      return Boolean(response && response.ok);
    },
  };
  return {
    document,
    win: window,
    config: twpConfig,
    hostname: location.hostname,
    pageUrl: location.href,
    t: getMessage,
    fetchImage: (payload) =>
      sendRuntimeMessage(
        payload && payload.referer
          ? { action: "imageFetch", url: payload.url, referer: payload.referer }
          : { action: "imageFetch", url: payload.url }
      ),
    recognizeLocal: (payload) =>
      sendRuntimeMessage({
        action: "imageOcrRecognize",
        base64: payload.base64,
        mediaType: payload.mediaType,
      }),
    readLocalImage: readLocalImageAsBase64,
    getProvidersData: readModelsDevProvidersData,
    translateVision: ({ base64, mediaType, signal }) =>
      translateImageWithAiVision({ base64, mediaType, signal }),
    inpaintImage: ({ base64, mediaType, signal }) =>
      translateImageWithAiInpaint({ base64, mediaType, signal }),
    translateTexts: ({ texts, targetLanguage }) =>
      translateGoogleTexts({ texts, targetLanguage }),
    renderImage: ({ base64, mediaType, blocks }) =>
      renderImageFromBase64({ doc: document, base64, mediaType, blocks }),
    renderInpaintedImage: ({ base64, mediaType }) =>
      renderInpaintedImageFromBase64({ doc: document, base64, mediaType }),
    readTranslatedBytes: async ({ url }) => readLocalImageAsBase64({ url }),
    downloadFile: ({ fileName, blob, zipBytes }) => {
      try {
        const zipBlob =
          blob instanceof Blob
            ? blob
            : new Blob([zipBytes], { type: "application/zip" });
        const objectUrl = URL.createObjectURL(zipBlob);
        const anchor = document.createElement("a");
        anchor.href = objectUrl;
        anchor.download = fileName;
        anchor.style.display = "none";
        (document.body || document.documentElement).appendChild(anchor);
        anchor.click();
        anchor.remove();
        setTimeout(() => {
          try {
            URL.revokeObjectURL(objectUrl);
          } catch (_) {
            /* ignore */
          }
        }, 1000);
      } catch (_) {
        /* ignore */
      }
    },
    openOptions: () => {
      try {
        chrome.runtime.sendMessage({ action: "openOptionsPage", hash: "#mangaImage" });
      } catch (_) {
        /* ignore */
      }
    },
    showToast: (text) => showToast({ text }),
    AbortControllerImpl: typeof AbortController !== "undefined" ? AbortController : null,
    URLImpl: typeof URL !== "undefined" ? URL : null,
    isTouchDevice: isTouchCapable,
    cacheStore,
    pageHook,
    collectAutoAdaptInput: () => collectAutoAdaptInput({ document, url: location.href }),
    createAutoAdaptPrompt: (options) =>
      createAutoAdaptBanner({ document, t: getMessage, ...options }),
    isAutoAdaptIgnored: (host) => ignoreStore.isIgnored(host),
    markAutoAdaptIgnored: (host) => ignoreStore.markIgnored(host),
    getAutoAdaptRetry: readAutoAdaptRetry,
    clearAutoAdaptRetry,
  };
}

export function installImageTranslationController({ getConfig = () => twpConfig } = {}) {
  const config = getConfig();
  let controller = null;

  function ensureStarted() {
    if (controller) return;
    controller = createImageTranslationController(buildImageTranslationDeps());
    controller.start();
  }

  function stop() {
    if (!controller) return;
    controller.destroy();
    controller = null;
  }

  config.onReady(() => {
    if (config.get("imageTranslationEnabled") === true) ensureStarted();
    config.onChanged((name) => {
      if (name === "imageTranslationEnabled") {
        if (config.get("imageTranslationEnabled") === true) ensureStarted();
        else stop();
        return;
      }
      if (controller && IMAGE_TRANSLATION_CONFIG_KEYS.includes(name)) {
        controller.syncFromConfig();
      }
    });
    try {
      chrome.runtime.onMessage.addListener((message) => {
        if (!message || message.action !== "dualtranImageCommand") return;
        if (controller) controller.handleRuntimeCommand(message);
      });
    } catch (_) {
      /* ignore */
    }
  });

  return {
    getController: () => controller,
    stop,
  };
}

try {
  installImageTranslationController();
} catch (_) {
  /* the image translation module must never break page translation */
}
