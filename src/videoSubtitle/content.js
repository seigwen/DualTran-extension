/**
 * Video subtitle content-script bootstrap (plan 148 P1).
 *
 * Imported eagerly by src/contentScript/contentScript.js so the bundle stays a
 * single classic content script (no async chunks). All work is gated on an
 * adapter host match plus the persisted `videoSubtitleEnabled` switch: on
 * every other page this module only runs a hostname check.
 */

import twpConfig from "../lib/config.js";
import { getSiteAdapter } from "../core/videoSubtitle/sites.js";
import { createVideoSubtitleController } from "./controller.js";
import { translateWithAI } from "../contentScript/fetchSSE.js";
import { parseOpenAiStyleStreamMessage } from "../contentScript/aiStreamMessage.js";

function getMessage(key) {
  try {
    return chrome.i18n.getMessage(key) || key;
  } catch (_) {
    return key;
  }
}

function translateGoogleTexts({ texts, targetLanguage }) {
  return new Promise((resolve, reject) => {
    try {
      chrome.runtime.sendMessage(
        {
          action: "translateTextDetailed",
          translationService: "google",
          targetLanguage,
          sourceArray: texts,
        },
        (response) => {
          if (chrome.runtime.lastError) {
            reject(new Error(chrome.runtime.lastError.message));
            return;
          }
          if (!response) {
            resolve({ results: null, outcomes: null });
            return;
          }
          resolve({
            results: Array.isArray(response.results) ? response.results : null,
            outcomes: Array.isArray(response.outcomes) ? response.outcomes : null,
          });
        }
      );
    } catch (error) {
      reject(error);
    }
  });
}

function translateAiContent({ content, targetLanguage, signal }) {
  return new Promise((resolve, reject) => {
    let accumulated = "";
    let settled = false;
    const finish = (error) => {
      if (settled) return;
      settled = true;
      if (error) reject(error);
      else resolve(accumulated);
    };
    let promise;
    try {
      promise = translateWithAI(
        content,
        (message) => {
          const parsed = parseOpenAiStyleStreamMessage(message);
          if (parsed && parsed.kind === "delta" && typeof parsed.text === "string") {
            accumulated += parsed.text;
          }
        },
        (errorPayload) => {
          const message = errorPayload && errorPayload.error && errorPayload.error.message
            ? errorPayload.error.message
            : getMessage("videoSubtitleAiProviderMissing");
          finish(new Error(message));
        },
        () => finish(),
        signal,
        false,
        targetLanguage
      );
    } catch (error) {
      finish(error);
      return;
    }
    if (promise && typeof promise.then === "function") {
      promise.then(() => {
        if (!settled) finish();
      }).catch((error) => finish(error));
    }
  });
}

function install() {
  const adapter = getSiteAdapter(location.hostname);
  if (!adapter) return;
  const pendingRequests = new Map();
  let requestSeq = 0;

  function handleSubtitleResponseMessage(event) {
    try {
      if (event.source !== window) return;
      const data = event.data;
      if (!data || typeof data !== "object" || data.__dualtranVideoSubtitle !== 1) return;
      if (data.type !== "subtitleResponse") return;
      const payload = data.payload;
      if (!payload || typeof payload !== "object" || typeof payload.requestId !== "string") return;
      const pending = pendingRequests.get(payload.requestId);
      if (!pending) return;
      pendingRequests.delete(payload.requestId);
      if (pending.timer) clearTimeout(pending.timer);
      if (payload.ok === false) {
        pending.reject(new Error(typeof payload.error === "string" ? payload.error : "subtitle request failed"));
        return;
      }
      pending.resolve(typeof payload.body === "string" ? payload.body : "");
    } catch (_) {
      /* ignore malformed messages */
    }
  }
  window.addEventListener("message", handleSubtitleResponseMessage);

  function requestTrack(url) {
    return new Promise((resolve, reject) => {
      const requestId = `r${++requestSeq}`;
      const timer = setTimeout(() => {
        pendingRequests.delete(requestId);
        reject(new Error("subtitle request timed out"));
      }, 8000);
      pendingRequests.set(requestId, { resolve, reject, timer });
      window.postMessage(
        { __dualtranVideoSubtitle: 1, type: "fetchTrack", requestId, url },
        "*"
      );
    });
  }

  twpConfig.onReady(() => {
    const controller = createVideoSubtitleController({
      document,
      win: window,
      config: twpConfig,
      hostname: location.hostname,
      adapter,
      t: getMessage,
      translateGoogle: translateGoogleTexts,
      translateAi: translateAiContent,
      requestTrack,
      openOptions: () => {
        try {
          chrome.runtime.sendMessage({ action: "openOptionsPage", hash: "#videoSubtitles" });
        } catch (_) {
          /* ignore */
        }
      },
      getTargetLanguage: () => twpConfig.get("targetLanguage"),
      AbortControllerImpl: typeof AbortController !== "undefined" ? AbortController : null,
    });
    controller.start();
  });
}

try {
  install();
} catch (_) {
  /* the video subtitle module must never break page translation */
}
