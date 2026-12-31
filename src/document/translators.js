/**
 * Document translation service adapters (plan 180 P1/P3).
 * Google reuses the background translateTextDetailed channel (free, 30-day cache).
 * AI reuses the ai-sse port + the user's BYOK provider settings.
 */

import twpConfig from "../lib/config.js";
import twpLang from "../lib/languages.js";
import { fetchSSE } from "../lib/ai/sseClient.js";
import { resolveProviderSettings } from "../lib/ai/providerResolve.js";
import {
  AI_DOC_BATCH_LIMITS,
  GOOGLE_DOC_BATCH_LIMITS,
} from "../core/document/segments.js";
import { buildDocAiMessages, parseDocAiResponse } from "../core/document/prompt.js";
import { normalizeDocumentGlossary, normalizeDocumentCustomPrompt } from "../core/document/glossary.js";

export function buildServiceKey(settings = {}, providerInfo = {}) {
  if (settings.documentTranslationService !== "ai") return "google";
  return `ai:${providerInfo.provider || ""}:${providerInfo.model || ""}:${providerInfo.reasoningDepth || ""}`;
}

function sendRuntimeMessage(message) {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage(message, (response) => resolve(response));
    } catch (_) {
      resolve(undefined);
    }
  });
}

/** Google translateTextDetailed adapter (batch limits align with the engine). */
export function createGoogleDocumentTranslator({ targetLanguage }) {
  return {
    batchLimits: GOOGLE_DOC_BATCH_LIMITS,
    async translateBatch(texts, { signal } = {}) {
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      const response = await sendRuntimeMessage({
        action: "translateTextDetailed",
        translationService: "google",
        targetLanguage,
        sourceArray: texts,
      });
      if (!response || !Array.isArray(response.results)) {
        return { outcomes: texts.map(() => ({ ok: false, error: "google_unavailable" })) };
      }
      const results = response.results || [];
      const outcomes = Array.isArray(response.outcomes) ? response.outcomes : [];
      return {
        outcomes: texts.map((_, index) => {
          const outcome = outcomes[index];
          const text = results[index];
          const ok = (outcome ? outcome.status === "complete" : typeof text === "string") && typeof text === "string" && text.trim() !== "";
          return ok ? { ok: true, text } : { ok: false, error: outcome?.error?.message || "google_failed" };
        }),
      };
    },
  };
}

function aiCacheUrlKey() {
  try {
    return `${location.origin}${location.pathname}`;
  } catch (_) {
    return "dualtran-document";
  }
}

async function aiCacheGet({ targetLanguage, providerId, modelId, reasoningDepth, originalText }) {
  if (twpConfig.get("enableAiTranslationCache") !== "yes") return null;
  const response = await sendRuntimeMessage({
    action: "aiTranslationCacheGet",
    sourceLanguage: "auto",
    targetLanguage,
    providerId,
    modelId,
    reasoningDepth,
    urlWithoutParams: aiCacheUrlKey(),
    originalText,
  });
  return response?.translated || null;
}

function aiCacheSet({ targetLanguage, providerId, modelId, reasoningDepth, originalText, translatedText }) {
  if (twpConfig.get("enableAiTranslationCache") !== "yes") return;
  try {
    chrome.runtime.sendMessage({
      action: "aiTranslationCacheSet",
      sourceLanguage: "auto",
      targetLanguage,
      providerId,
      modelId,
      reasoningDepth,
      urlWithoutParams: aiCacheUrlKey(),
      originalText,
      translatedText,
    });
  } catch (_) {
    // best-effort cache write
  }
}

export function resolveDocumentAiSettings() {
  const provider = String(twpConfig.get("aiProvider") || "").trim();
  if (!provider) return null;
  const ensureConfigString = (key) => {
    const value = twpConfig.get(key);
    const trimmed = typeof value === "string" ? value.trim() : "";
    return trimmed || null;
  };
  const settings = resolveProviderSettings(provider, ensureConfigString, twpConfig);
  if (!settings) return null;
  return { provider, ...settings };
}

/** AI translator using `<译泽>` XML batch protocol + document prompt extras. */
export function createAiDocumentTranslator({
  targetLanguage,
  documentTitle = "",
  glossary = [],
  customPrompt = "",
  useContext = true,
  fetchSSEImpl = fetchSSE,
} = {}) {
  return {
    batchLimits: AI_DOC_BATCH_LIMITS,
    async translateBatch(texts, { signal, context = "", meta = [] } = {}) {
      const settings = resolveDocumentAiSettings();
      if (!settings) {
        const err = new Error("provider_required");
        err.code = "provider_required";
        throw err;
      }
      const { provider, apiKey, model, extra, reasoningDepth } = settings;
      const targetLanguageName = twpLang.codeToLanguageNameInEnglish(targetLanguage) || "English";
      const outcomes = new Array(texts.length).fill(null);

      // 1) Per-segment AI cache lookup.
      if (twpConfig.get("enableAiTranslationCache") === "yes") {
        for (let i = 0; i < texts.length; i += 1) {
          const cached = await aiCacheGet({
            targetLanguage,
            providerId: provider,
            modelId: model,
            reasoningDepth,
            originalText: texts[i],
          });
          if (cached) outcomes[i] = { ok: true, text: cached };
        }
      }

      const pendingIndexes = outcomes.map((o, i) => (o ? -1 : i)).filter((i) => i !== -1);
      if (!pendingIndexes.length) return { outcomes };

      const batchSegments = pendingIndexes.map((index, n) => ({ id: `b${n}`, text: texts[index] }));
      const ctx = useContext ? context : "";
      const { messages } = buildDocAiMessages({
        targetLanguageName,
        documentTitle,
        glossary: normalizeDocumentGlossary(glossary),
        customPrompt: normalizeDocumentCustomPrompt(customPrompt),
        context: ctx,
        segments: batchSegments,
      });
      // attach chapter titles from meta when available (P3 context)
      void meta;

      let accumulated = "";
      await new Promise((resolve, reject) => {
        let settled = false;
        const finish = (error) => {
          if (settled) return;
          settled = true;
          if (error) reject(error);
          else resolve();
        };
        try {
          fetchSSEImpl({
            provider,
            apiKey,
            model,
            messages,
            temperature: 0.1,
            topP: 0.1,
            reasoningDepth,
            onMessage: (chunk) => {
              if (typeof chunk === "string") accumulated += chunk;
            },
            onError: (err) => {
              const errObj = err?.error || err || {};
              const error = new Error(errObj.message || "ai_request_failed");
              error.code = "ai_request_failed";
              finish(error);
            },
            onFinished: () => finish(),
            signal,
            inactivityTimeoutMs: 60_000,
            extra,
          });
        } catch (error) {
          finish(error);
        }
      });

      const allowed = new Set(batchSegments.map((s) => s.id));
      const parsed = parseDocAiResponse(accumulated, allowed);
      pendingIndexes.forEach((index, n) => {
        const id = `b${n}`;
        const translated = parsed.get(id);
        if (translated) {
          outcomes[index] = { ok: true, text: translated };
          aiCacheSet({
            targetLanguage,
            providerId: provider,
            modelId: model,
            reasoningDepth,
            originalText: texts[index],
            translatedText: translated,
          });
        } else {
          outcomes[index] = { ok: false, error: accumulated.trim() ? "missing_id" : "empty_response" };
        }
      });

      return { outcomes };
    },
  };
}

export function aiProviderStatus() {
  const settings = resolveDocumentAiSettings();
  if (!settings) return null;
  return { provider: settings.provider, model: settings.model };
}
