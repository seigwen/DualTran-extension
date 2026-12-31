export function i18nOrDefault(key, fallback = "", substitutions) {
  try {
    const message = chrome.i18n.getMessage(key, substitutions);
    if (message) return message;
  } catch (_) {
    // fall through to the English fallback
  }
  return fallback || key;
}
