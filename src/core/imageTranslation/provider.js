/**
 * Image translation engine resolution (plan 152 P1).
 *
 * Decides between the two DualTran engines (BYOK AI vision vs free local OCR)
 * and checks the configured model's image-input capability against the cached
 * models.dev data. Pure, host-free (lint:core-boundary).
 */

import { resolveModelsDevId } from "../providers/registry.js";
import {
  normalizeImageTranslationProvider,
} from "./options.js";

/** P1 local OCR ships only the English (Latin-script) model. */
export const LOCAL_OCR_LANGS = Object.freeze(["en"]);

/** Legacy per-provider model config keys (fallback when providerConfigs has no model). */
export const LEGACY_MODEL_KEYS = Object.freeze({
  openai: "openAiModel",
  openrouter: "openRouterModel",
  deepseek: "deepSeekModel",
  grok: "grokModel",
  "azure-openai": "azureOpenAIModel",
  anthropic: "anthropicModel",
  "google-gemini": "googleGeminiModel",
});

export const LOCAL_OCR_SCRIPT_KEYS = Object.freeze([
  "\u3040-\u30ff", // Hiragana + Katakana
  "\u3400-\u4dbf", // CJK Extension A
  "\u4e00-\u9fff", // CJK Unified Ideographs
  "\uac00-\ud7af", // Hangul syllables
  "\u0590-\u05ff", // Hebrew
  "\u0600-\u06ff", // Arabic
  "\u0e00-\u0e7f", // Thai
  "\u0400-\u04ff", // Cyrillic
  "\u0900-\u097f", // Devanagari
]);

export function isLocalOcrLanguageSupported(languageCode) {
  const code = String(languageCode || "").toLowerCase();
  if (!code) return false;
  return code === "en" || code.startsWith("en-") || code === "eng";
}

function countLetters(text) {
  let latin = 0;
  let nonLatin = 0;
  const nonLatinRe = new RegExp(`[${LOCAL_OCR_SCRIPT_KEYS.join("")}]`, "u");
  for (const ch of String(text || "")) {
    if (/[A-Za-z]/.test(ch)) latin += 1;
    else if (nonLatinRe.test(ch)) nonLatin += 1;
  }
  return { latin, nonLatin };
}

/**
 * Tesseract's English model can only read Latin script. When the recognized
 * text is dominated by non-Latin letters, tell the user to switch to AI vision.
 */
export function isLocalOcrTextSupported(text) {
  const { latin, nonLatin } = countLetters(text);
  const total = latin + nonLatin;
  if (total === 0) return true;
  return nonLatin / total <= 0.2;
}

/** Look up one model entry in the cached models.dev provider data. */
export function getModelInfo(providersData, providerId, model) {
  if (!providersData || !providerId || !model) return null;
  const provider = providersData[resolveModelsDevId(providerId)];
  if (!provider || !provider.models) return null;
  return provider.models[model] || null;
}

/**
 * Whether a models.dev model entry supports image input.
 * @returns {true|false|null} null when the catalog has no capability data.
 */
export function modelSupportsImageInput(modelInfo) {
  if (!modelInfo || typeof modelInfo !== "object") return null;
  const modalities = modelInfo.modalities;
  if (modalities && Array.isArray(modalities.input)) {
    return modalities.input.includes("image");
  }
  if (modelInfo.attachment === true) return true;
  if (modelInfo.attachment === false) return false;
  return null;
}

/**
 * Whether a models.dev model entry supports image output (P3 inpainting).
 * Only `modalities.output` is trusted; returns null when the catalog has no
 * capability data, false when known to be text-only.
 */
export function modelSupportsImageOutput(modelInfo) {
  if (!modelInfo || typeof modelInfo !== "object") return null;
  const modalities = modelInfo.modalities;
  if (modalities && Array.isArray(modalities.output)) {
    return modalities.output.includes("image");
  }
  return null;
}

/**
 * Image-output capability summary for inpainting. Unlike vision support this
 * requires an explicitly known capable model: an unknown model is not offered
 * for inpainting because the request would fail or silently return text.
 */
export function checkImageOutputSupport({ providerId, model, providersData }) {
  const provider = String(providerId || "").trim();
  const modelId = String(model || "").trim();
  if (!provider || !modelId) {
    return { configured: false, supported: false, known: false, reason: "not_configured" };
  }
  const info = getModelInfo(providersData, provider, modelId);
  const supported = modelSupportsImageOutput(info);
  if (supported === true) {
    return { configured: true, supported: true, known: true, reason: "image_output" };
  }
  if (supported === false) {
    return { configured: true, supported: false, known: true, reason: "no_image_output" };
  }
  return { configured: true, supported: false, known: false, reason: "unknown" };
}

/**
 * Vision capability summary for the configured AI provider/model.
 * @returns {{configured: boolean, supported: boolean, known: boolean, reason: string}}
 */
export function checkVisionSupport({ providerId, model, providersData }) {
  const provider = String(providerId || "").trim();
  const modelId = String(model || "").trim();
  if (!provider || !modelId) {
    return { configured: false, supported: false, known: false, reason: "not_configured" };
  }
  const info = getModelInfo(providersData, provider, modelId);
  const supported = modelSupportsImageInput(info);
  if (supported === true) {
    return { configured: true, supported: true, known: true, reason: "vision" };
  }
  if (supported === false) {
    return { configured: true, supported: false, known: true, reason: "no_vision" };
  }
  return { configured: true, supported: true, known: false, reason: "unknown" };
}

/**
 * Resolve the engine for this request:
 *   - explicit "ai" / "local" stays as-is
 *   - "auto": configured provider+model with image support (or unknown) → "ai",
 *     otherwise → "local".
 * @returns {"ai"|"local"}
 */
export function resolveImageTranslationProvider({
  setting,
  providerId,
  model,
  providersData,
}) {
  const normalized = normalizeImageTranslationProvider(setting);
  if (normalized === "ai") return "ai";
  if (normalized === "local") return "local";
  const vision = checkVisionSupport({ providerId, model, providersData });
  if (!vision.configured) return "local";
  return vision.supported ? "ai" : "local";
}
