/**
 * AI-vision image translation client (plan 152 P1).
 *
 * Sends one image + text prompt to the user's configured BYOK provider/model
 * through the existing ai-sse port (`fetchSSE`) and parses the JSON text-block
 * response. One retry with a stricter instruction when parsing fails.
 */

import twpConfig from "../../lib/config.js";
import twpLang from "../../lib/languages.js";
import { fetchSSE } from "../../lib/ai/sseClient.js";
import { _resolveProviderSettings } from "../fetchSSE.js";
import {
  buildImageTranslationMessages,
  buildVisionRetryMessages,
  parseVisionBlocks,
} from "../../core/imageTranslation/prompt.js";
import { LEGACY_MODEL_KEYS } from "../../core/imageTranslation/provider.js";

/** Non-interactive API-key lookup: reads config only (never prompts). */
export function ensureImageAiConfigString(configKey) {
  const value = twpConfig.get(configKey);
  const trimmed = typeof value === "string" ? value.trim() : "";
  return trimmed || null;
}

/** Read the currently configured AI provider + model (providerConfigs first, legacy fallback). */
export function readConfiguredAiModel() {
  const providerId = String(twpConfig.get("aiProvider") || "").trim();
  const providerConfigs = twpConfig.get("providerConfigs") || {};
  const providerConfig = (providerId && providerConfigs[providerId]) || {};
  const legacyKey = LEGACY_MODEL_KEYS[providerId];
  const legacyModel = legacyKey ? twpConfig.get(legacyKey) : "";
  const model = String(providerConfig.model || legacyModel || "").trim();
  return { providerId, model };
}

export function createImageAiError(code, message) {
  const error = new Error(message || code);
  error.code = code;
  return error;
}

/**
 * Resolve provider + apiKey + model + extra for the current AI settings.
 * Returns null when no provider is configured or its API key is missing.
 */
export function resolveImageAiSettings() {
  const provider = String(twpConfig.get("aiProvider") || "").trim();
  if (!provider) return null;
  const settings = _resolveProviderSettings(provider, ensureImageAiConfigString, twpConfig);
  if (!settings) return null;
  return { provider, ...settings };
}

/**
 * Stream one AI request through fetchSSE and accumulate the plain-text output.
 * `fetchSSEImpl` is injectable for tests.
 */
export function streamAiVisionText({
  provider,
  apiKey,
  model,
  extra,
  reasoningDepth,
  messages,
  signal,
  fetchSSEImpl = fetchSSE,
}) {
  return new Promise((resolve, reject) => {
    let text = "";
    let settled = false;
    const finish = (error) => {
      if (settled) return;
      settled = true;
      if (error) reject(error);
      else resolve(text);
    };
    try {
      const maybePromise = fetchSSEImpl({
        provider,
        apiKey,
        model,
        messages,
        temperature: 0.1,
        topP: 0.1,
        reasoningDepth,
        onMessage: (chunk) => {
          if (typeof chunk === "string") text += chunk;
        },
        onError: (err) => {
          const message = (err && err.error && err.error.message) || (err && err.message) || "";
          const error = createImageAiError("ai_request_failed", message);
          finish(error);
        },
        onFinished: () => finish(),
        signal,
        inactivityTimeoutMs: 60_000,
        extra,
      });
      if (maybePromise && typeof maybePromise.catch === "function") {
        maybePromise.catch((err) => finish(err));
      }
    } catch (error) {
      finish(error);
    }
  });
}

/**
 * Translate one image with AI vision.
 *
 * @param {object} params
 * @param {string} params.base64 — image bytes (no data: prefix)
 * @param {string} [params.mediaType]
 * @param {AbortSignal} [params.signal]
 * @param {object} [params.deps] — test injection: { fetchSSEImpl, settings }
 * @returns {Promise<{blocks: Array}>}
 */
export async function translateImageWithAiVision({ base64, mediaType = "image/jpeg", signal, deps = {} }) {
  const targetLanguageCode = twpConfig.get("targetLanguage");
  if (!targetLanguageCode) {
    throw createImageAiError("no_target_language", "Please specify target language first.");
  }
  const settings = deps.settings !== undefined ? deps.settings : resolveImageAiSettings();
  if (!settings) {
    throw createImageAiError("provider_required", "Choose an AI provider in settings before translating.");
  }
  const targetLanguageName = twpLang.codeToLanguageNameInEnglish(targetLanguageCode);
  const messages = buildImageTranslationMessages({
    base64,
    mediaType,
    targetLanguageName,
    glossary: twpConfig.get("imageGlossary"),
    customPrompt: twpConfig.get("imageCustomPrompt"),
  });
  const streamText = (msgs) =>
    streamAiVisionText({
      provider: settings.provider,
      apiKey: settings.apiKey,
      model: settings.model,
      extra: settings.extra,
      reasoningDepth: settings.reasoningDepth,
      messages: msgs,
      signal,
      fetchSSEImpl: deps.fetchSSEImpl,
    });

  const firstText = await streamText(messages);
  const firstParsed = parseVisionBlocks(firstText);
  if (firstParsed.ok) return { blocks: firstParsed.blocks };

  const secondText = await streamText(buildVisionRetryMessages(messages));
  const secondParsed = parseVisionBlocks(secondText);
  if (secondParsed.ok) return { blocks: secondParsed.blocks };
  throw createImageAiError("vision_parse_failed", secondParsed.error || "invalid vision response");
}
