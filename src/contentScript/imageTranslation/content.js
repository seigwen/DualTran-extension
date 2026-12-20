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
import { translateGoogleTexts } from "./localOcr.js";
import { renderImageFromBase64 } from "./renderDom.js";
import { showToast } from "../toast.js";

export const IMAGE_TRANSLATION_CONFIG_KEYS = Object.freeze([
  "imageTranslationEnabled",
  "imageMangaEntry",
  "imageToolsEnabled",
  "imageToolsBlockedSites",
  "imageHoverTranslate",
  "imageToolsDelayTime",
  "imageTranslationProvider",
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

export function buildImageTranslationDeps() {
  return {
    document,
    win: window,
    config: twpConfig,
    hostname: location.hostname,
    t: getMessage,
    fetchImage: (payload) => sendRuntimeMessage({ action: "imageFetch", url: payload.url }),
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
    translateTexts: ({ texts, targetLanguage }) =>
      translateGoogleTexts({ texts, targetLanguage }),
    renderImage: ({ base64, mediaType, blocks }) =>
      renderImageFromBase64({ doc: document, base64, mediaType, blocks }),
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
