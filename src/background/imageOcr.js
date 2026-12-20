"use strict";

/**
 * Background bridge for local OCR (`imageOcrRecognize`) — plan 152 P1.
 *
 * Content script → background → Chrome offscreen document (Tesseract.js worker
 * shipped in background/offscreen-ocr.js). Firefox has no chrome.offscreen, so
 * the bridge answers `ocr_unavailable` and the content script tells the user to
 * switch to AI vision.
 */

import { DEFAULT_IMAGE_TRANSLATION_OPTIONS } from "../core/imageTranslation/options.js";

/** base64 length cap for the 12MB binary limit (4/3 expansion + margin). */
export const MAX_OCR_BASE64_CHARS = Math.ceil(
  (DEFAULT_IMAGE_TRANSLATION_OPTIONS.maxFetchBytes * 4) / 3
) + 1024;

export const IMAGE_OCR_RETRY_DELAY_MS = 100;
export const IMAGE_OCR_MAX_ATTEMPTS = 50;

export const IMAGE_OCR_ERRORS = Object.freeze({
  invalid_request: "invalid_request",
  too_large: "too_large",
  ocr_unavailable: "ocr_unavailable",
  ocr_failed: "ocr_failed",
});

/**
 * Ensure the Chrome offscreen document exists (created with WORKERS +
 * AUDIO_PLAYBACK reasons so the shared offscreen page serves both the OCR
 * worker and TTS playback).
 *
 * @param {object} deps
 * @param {object} [deps.offscreen] — chrome.offscreen
 * @param {string} deps.documentUrl
 * @returns {Promise<boolean>}
 */
export async function ensureOcrOffscreenDocument({ offscreen, documentUrl }) {
  if (!offscreen || typeof offscreen.createDocument !== "function") return false;
  try {
    if (typeof offscreen.hasDocument === "function") {
      const has = await offscreen.hasDocument();
      if (has) return true;
    }
  } catch (_) {
    /* fall through to create */
  }
  const reasons = [];
  if (offscreen.Reason && offscreen.Reason.WORKERS) reasons.push(offscreen.Reason.WORKERS);
  if (offscreen.Reason && offscreen.Reason.AUDIO_PLAYBACK) {
    reasons.push(offscreen.Reason.AUDIO_PLAYBACK);
  }
  try {
    await offscreen.createDocument({
      url: documentUrl,
      reasons: reasons.length ? reasons : ["WORKERS"],
      justification: "Run local OCR for image translation and play TTS audio",
    });
    return true;
  } catch (_) {
    try {
      if (typeof offscreen.hasDocument === "function") return (await offscreen.hasDocument()) === true;
    } catch (_) {
      /* ignore */
    }
    return false;
  }
}

/**
 * Build the runtime-message handler for `{action: "imageOcrRecognize"}`.
 * Returns null for unrelated messages.
 *
 * @param {object} deps
 * @param {() => Promise<boolean>} deps.ensureOffscreen
 * @param {(message: object) => Promise<object>} deps.sendToOffscreen
 */
export function createImageOcrBridge({
  ensureOffscreen,
  sendToOffscreen,
  retryDelayMs = IMAGE_OCR_RETRY_DELAY_MS,
  maxAttempts = IMAGE_OCR_MAX_ATTEMPTS,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}) {
  return async function handleImageOcrRecognize(request) {
    if (!request || request.action !== "imageOcrRecognize") return null;
    const base64 = typeof request.base64 === "string" ? request.base64 : "";
    if (!base64) return { ok: false, error: IMAGE_OCR_ERRORS.invalid_request };
    if (base64.length > MAX_OCR_BASE64_CHARS) {
      return { ok: false, error: IMAGE_OCR_ERRORS.too_large };
    }
    const mediaType =
      typeof request.mediaType === "string" && request.mediaType
        ? request.mediaType
        : "image/png";
    let ready = false;
    try {
      ready = (await ensureOffscreen()) === true;
    } catch (_) {
      ready = false;
    }
    if (!ready) return { ok: false, error: IMAGE_OCR_ERRORS.ocr_unavailable };
    // The offscreen document is created asynchronously: right after
    // createDocument resolves its script may not have registered its listener
    // yet ("Receiving end does not exist"). Retry until the listener answers;
    // once it answers (even with an OCR error) return its response as-is.
    let lastThrown = null;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        const response = await sendToOffscreen({
          action: "imageOcrRecognizeOffscreen",
          base64,
          mediaType,
        });
        if (response && typeof response === "object") return response;
        lastThrown = new Error("empty offscreen response");
      } catch (error) {
        lastThrown = error;
      }
      if (attempt < maxAttempts - 1) await sleep(retryDelayMs);
    }
    return {
      ok: false,
      error: IMAGE_OCR_ERRORS.ocr_failed,
      message: lastThrown ? String(lastThrown.message || lastThrown) : "",
    };
  };
}
