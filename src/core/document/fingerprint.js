/**
 * Translation job cache fingerprint helpers (plan 180 P2) — pure, host-free.
 */

export function stableStringify(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(",")}}`;
}

/**
 * Build the translation-affecting option snapshot for the cache fingerprint.
 * Display mode, subtitle export format/auto-download and PDF style/mode are
 * intentionally excluded — they change rendering/export only.
 */
export function buildOptionsFingerprintInput({
  format,
  targetLanguage,
  serviceKey,
  options = {},
  parserVersion = "doc-v1",
}) {
  return {
    format,
    targetLanguage,
    serviceKey,
    parserVersion,
    txtBlankLines: Boolean(options.documentTranslationTxtBlankLines),
    jsonScope: String(options.documentTranslationJsonScope || "value"),
    subtitleOrder: String(options.documentTranslationSubtitleOrder || "original"),
    subtitleTrack: String(options.documentTranslationSubtitleTrack || "single"),
    subtitleIncludeTimestamp: options.documentTranslationSubtitleIncludeTimestamp !== false,
    pdfPageRange: String(options.pdfPageRange || ""),
    pdfVision: Boolean(options.pdfVision),
  };
}

export function buildServiceKey(settings = {}, providerInfo = {}) {
  const service = settings.documentTranslationService || settings.service;
  if (service !== "ai") return "google";
  const provider = providerInfo.provider ?? settings.provider ?? "";
  const model = providerInfo.model ?? settings.model ?? "";
  const reasoningDepth = providerInfo.reasoningDepth ?? settings.reasoningDepth ?? "";
  return `ai:${provider}:${model}:${reasoningDepth}`;
}
