/**
 * Language comparison helpers (plan 180 P2) — pure, host-free.
 */

export function normalizeLanguageCode(code) {
  const raw = String(code || "").trim().toLowerCase();
  if (!raw) return "";
  if (raw === "zh" || raw.startsWith("zh-") || raw.startsWith("zh_")) return "zh";
  return raw.split(/[-_]/)[0];
}

/** True when two language codes describe the same base language (zh variants collapse). */
export function sameLanguage(a, b) {
  const na = normalizeLanguageCode(a);
  const nb = normalizeLanguageCode(b);
  if (!na || !nb) return false;
  return na === nb;
}
