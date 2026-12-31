/**
 * Shared provider resolution for AI requests (plan 180 P1).
 * Extracted from src/contentScript/fetchSSE.js so the document translator page
 * can resolve the same provider/model/apiKey config without content-script code.
 */

import { createProviderRegistry, BUILT_IN_PROVIDERS } from "./providerRegistry.js";
import { resolveConfigValues, computeEffectiveBaseURL, computeExtraBaseURL, resolveOpenRouterOverrides } from "../../core/providers/settings.js";

const _providerRegistry = createProviderRegistry(BUILT_IN_PROVIDERS);

export const LEGACY_PROVIDER_CONFIG_KEYS = Object.freeze({
  openai: { apiKey: "apiKeyOpenAI", model: "openAiModel", promptKey: "promptInputOpenAIKey", promptFallback: "Please input your OpenAI API Key:" },
  openrouter: { apiKey: "apiKeyOpenRouter", model: "openRouterModel", promptKey: "promptInputOpenRouterKey", promptFallback: "Please input your OpenRouter API Key:" },
  deepseek: { apiKey: "apiKeyDeepSeek", model: "deepSeekModel", promptKey: "promptInputDeepSeekKey", promptFallback: "Please input your DeepSeek API Key:" },
  grok: { apiKey: "apiKeyGrok", model: "grokModel", promptKey: "promptInputGrokKey", promptFallback: "Please input your Grok API Key:" },
  "azure-openai": { apiKey: "apiKeyAzureOpenAI", model: "azureOpenAIModel", promptKey: "promptInputAzureOpenAIKey", promptFallback: "Please input your Azure OpenAI API Key:", endpoint: "azureOpenAIEndpoint" },
  anthropic: { apiKey: "apiKeyAnthropic", model: "anthropicModel", promptKey: "promptInputAnthropicKey", promptFallback: "Please input your Anthropic API Key:" },
  "google-gemini": { apiKey: "apiKeyGoogleGemini", model: "googleGeminiModel", promptKey: "promptInputGoogleGeminiKey", promptFallback: "Please input your Google Gemini API Key:" },
});

export function resolveProviderSettings(providerId, ensureConfigString, config) {
  const providerDef = _providerRegistry.getProvider(providerId);
  const keys = LEGACY_PROVIDER_CONFIG_KEYS[providerId] || {};

  const providerConfigs = config.get("providerConfigs") || {};
  const legacyModel = keys.model ? config.get(keys.model) : undefined;
  const {
    apiKeyFromConfig,
    model: configModel,
    userApiBase,
    isUserCustom,
    reasoningDepth,
  } = resolveConfigValues({ providerId, providerConfigs, legacyModel });

  let apiKey = apiKeyFromConfig;

  if (!apiKey && keys.apiKey) {
    apiKey = ensureConfigString(keys.apiKey, keys.promptKey || "promptInputApiKey",
      keys.promptFallback || "Please input your API Key:", { confirmAuto: true });
    if (!apiKey) return null;
  }

  if (!apiKey) {
    apiKey = ensureConfigString(`apiKey_${providerId}`, "promptInputApiKey",
      `Please input your ${providerDef?.name || providerId} API Key:`, { confirmAuto: true });
    if (!apiKey) return null;
  }

  let model = configModel;
  const extra = {};
  const effectiveBaseURL = computeEffectiveBaseURL({ providerId, providerDef, userApiBase });
  const extraBaseURL = computeExtraBaseURL({ providerId, providerDef, isUserCustom, effectiveBaseURL });
  if (extraBaseURL) extra.baseURL = extraBaseURL;

  if (providerId === "openrouter") {
    const openRouterApiBase = String(config.get("openRouterApiBase") || "").trim();
    const overrides = resolveOpenRouterOverrides({
      model,
      openRouterApiBase,
      extraBaseURL: extra.baseURL,
      providerDefApiBase: providerDef?.apiBase,
    });
    if (overrides.baseURL) extra.baseURL = overrides.baseURL;
    model = overrides.model;
  }

  if (providerId === "azure-openai") {
    const endpoint = String(config.get("azureOpenAIEndpoint") || "").trim();
    if (endpoint) extra.resourceName = new URL(endpoint).hostname.split(".")[0];
  }

  return { apiKey, model, extra, reasoningDepth };
}
