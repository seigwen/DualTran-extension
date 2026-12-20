/**
 * BYOK image-output inpainting client (plan 152 P3).
 *
 * Sends the compressed source image + an image-editing instruction to the
 * user's own image-output model through the background `imageInpaint` runtime
 * message, and returns the generated image as base64. All host capabilities
 * are injectable for tests.
 */

import twpConfig from "../../lib/config.js";
import twpLang from "../../lib/languages.js";
import { buildImageInpaintPrompt } from "../../core/imageTranslation/prompt.js";
import {
  DEFAULT_IMAGE_TRANSLATION_OPTIONS,
  normalizeImageInpaintTimeout,
} from "../../core/imageTranslation/options.js";
import {
  createImageAiError,
  resolveImageAiSettings,
} from "./aiVision.js";

/**
 * Send one `imageInpaint` request to the background service worker with a
 * hard timeout and optional AbortSignal. Resolves with the response object
 * (`{ok:true, base64, mediaType}` or `{ok:false, error}`) — never rejects.
 */
export function sendImageInpaintRequest({
  provider,
  apiKey,
  model,
  prompt,
  imageBase64,
  imageMediaType,
  extra = {},
  timeoutMs = DEFAULT_IMAGE_TRANSLATION_OPTIONS.inpaintTimeoutMs,
  signal,
  sendMessageImpl,
  setTimeoutFn = (fn, ms) => setTimeout(fn, ms),
  clearTimeoutFn = (id) => clearTimeout(id),
}) {
  return new Promise((resolve) => {
    let settled = false;
    let timerId = null;
    let abortCleanup = null;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      if (timerId !== null) {
        try {
          clearTimeoutFn(timerId);
        } catch (_) {
          /* ignore */
        }
      }
      if (abortCleanup) {
        try {
          abortCleanup();
        } catch (_) {
          /* ignore */
        }
      }
      resolve(result || { ok: false, error: "inpaint_failed" });
    };
    if (signal) {
      if (signal.aborted) {
        finish({ ok: false, error: "inpaint_cancelled" });
        return;
      }
      if (typeof signal.addEventListener === "function") {
        const onAbort = () => finish({ ok: false, error: "inpaint_cancelled" });
        signal.addEventListener("abort", onAbort, { once: true });
        abortCleanup = () => {
          if (typeof signal.removeEventListener === "function") {
            signal.removeEventListener("abort", onAbort);
          }
        };
      }
    }
    const timeout = Number(timeoutMs);
    if (Number.isFinite(timeout) && timeout > 0) {
      timerId = setTimeoutFn(() => {
        finish({ ok: false, error: "inpaint_timeout" });
      }, timeout);
    }
    try {
      const send =
        sendMessageImpl ||
        ((message, callback) => {
          chrome.runtime.sendMessage(message, callback);
        });
      const maybe = send(
        {
          action: "imageInpaint",
          provider,
          apiKey,
          model,
          prompt,
          imageBase64,
          imageMediaType,
          extra,
        },
        (response) => {
          let lastError = null;
          try {
            lastError = chrome.runtime && chrome.runtime.lastError;
          } catch (_) {
            lastError = null;
          }
          if (lastError) {
            finish({ ok: false, error: "inpaint_failed" });
            return;
          }
          finish(response || { ok: false, error: "inpaint_failed" });
        }
      );
      if (maybe && typeof maybe.then === "function") {
        maybe.then(
          (response) => finish(response || { ok: false, error: "inpaint_failed" }),
          () => finish({ ok: false, error: "inpaint_failed" })
        );
      }
    } catch (_) {
      finish({ ok: false, error: "inpaint_failed" });
    }
  });
}

/**
 * Redraw one image with the configured BYOK image-output model.
 * @returns {Promise<{base64: string, mediaType: string, model: string}>}
 */
export async function translateImageWithAiInpaint({
  base64,
  mediaType = "image/jpeg",
  signal,
  deps = {},
}) {
  const targetLanguageCode = twpConfig.get("targetLanguage");
  if (!targetLanguageCode) {
    throw createImageAiError("no_target_language", "Please specify target language first.");
  }
  const settings = deps.settings !== undefined ? deps.settings : resolveImageAiSettings();
  if (!settings) {
    throw createImageAiError("provider_required", "Choose an AI provider in settings before translating.");
  }
  const overrideModel = String(twpConfig.get("imageInpaintModel") || "").trim();
  const model = overrideModel || settings.model;
  const targetLanguageName = twpLang.codeToLanguageNameInEnglish(targetLanguageCode);
  const prompt = buildImageInpaintPrompt({
    targetLanguageName,
    glossary: twpConfig.get("imageGlossary"),
    customPrompt: twpConfig.get("imageCustomPrompt"),
  });
  const timeoutMs = normalizeImageInpaintTimeout(twpConfig.get("imageInpaintTimeoutMs"));
  const generateImage =
    deps.generateImage ||
    ((payload) =>
      sendImageInpaintRequest({
        provider: payload.provider,
        apiKey: payload.apiKey,
        model: payload.model,
        prompt: payload.prompt,
        imageBase64: payload.image ? payload.image.base64 : "",
        imageMediaType: payload.image ? payload.image.mediaType : "image/jpeg",
        extra: payload.extra,
        timeoutMs: payload.timeoutMs,
        signal: payload.signal,
        sendMessageImpl: deps.sendMessageImpl,
        setTimeoutFn: deps.setTimeoutFn,
        clearTimeoutFn: deps.clearTimeoutFn,
      }));

  let result;
  try {
    result = await generateImage({
      provider: settings.provider,
      apiKey: settings.apiKey,
      model,
      prompt,
      image: { base64, mediaType },
      extra: settings.extra || {},
      signal,
      timeoutMs,
    });
  } catch (_) {
    throw createImageAiError("inpaint_failed", "Image redraw request failed");
  }
  if (!result || result.ok !== true) {
    if (result && result.error === "inpaint_timeout") {
      throw createImageAiError("inpaint_timeout", "Image redraw timed out");
    }
    throw createImageAiError("inpaint_failed", "Image redraw failed");
  }
  if (typeof result.base64 !== "string" || !result.base64) {
    throw createImageAiError("inpaint_invalid", "The image model returned an invalid image");
  }
  return {
    base64: result.base64,
    mediaType: result.mediaType || "image/png",
    model,
  };
}
