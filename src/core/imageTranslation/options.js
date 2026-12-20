/**
 * Image / manga translation constants (plan 152 P1).
 *
 * Single source of truth for every threshold and enum used by the image
 * translation pipeline. Pure, host-free (lint:core-boundary).
 */

export const DEFAULT_IMAGE_TRANSLATION_OPTIONS = Object.freeze({
  maxImageEdge: 1600, // longest edge after downscaling before AI vision
  jpegQuality: 0.85,
  concurrency: 2, // page queue concurrency
  toolsMinSize: 280, // floating quick button minimum image (IT toolsMinWidth/Height)
  hoverMinSize: 100, // hover shortcut minimum image (IT hoverMinWidth/Height)
  mangaMinSize: 300, // manga entry candidate minimum image
  maxFetchBytes: 12 * 1024 * 1024,
  aiTimeoutMs: 120000,
  maxBlocks: 200,
  localOcrLang: "eng",
  inpaintTimeoutMs: 120000,
});

/** Glossary limits for user-configured term mappings (plan 152 P3). */
export const IMAGE_GLOSSARY_LIMITS = Object.freeze({
  maxEntries: 200,
  maxFromLength: 120,
  maxToLength: 240,
});

export const IMAGE_CUSTOM_PROMPT_MAX_LENGTH = 2000;

export const IMAGE_INPAINT_TIMEOUT_LIMITS = Object.freeze({
  minMs: 10000,
  maxMs: 300000,
});

/** Trim + clamp one glossary entry; returns null for invalid entries. */
function normalizeGlossaryEntry(raw) {
  if (!raw || typeof raw !== "object") return null;
  if (typeof raw.from !== "string" || typeof raw.to !== "string") return null;
  const from = raw.from.trim().slice(0, IMAGE_GLOSSARY_LIMITS.maxFromLength);
  const to = raw.to.trim().slice(0, IMAGE_GLOSSARY_LIMITS.maxToLength);
  if (!from || !to) return null;
  return { from, to };
}

/** Normalize a glossary array: trim, drop bad entries, dedupe (case-insensitive source), cap. */
export function normalizeImageGlossary(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  const out = [];
  for (const raw of value) {
    const entry = normalizeGlossaryEntry(raw);
    if (!entry) continue;
    const key = entry.from.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(entry);
    if (out.length >= IMAGE_GLOSSARY_LIMITS.maxEntries) break;
  }
  return out;
}

/**
 * Parse the settings textarea format: one "source = translation" per line.
 * Accepts "=>", "=" or a tab as separator; blank lines and "#" comments are skipped.
 */
export function parseImageGlossaryText(text) {
  if (typeof text !== "string") return [];
  const out = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    let separatorIndex = line.indexOf("=>");
    let separatorLength = 2;
    if (separatorIndex === -1) {
      separatorIndex = line.indexOf("=");
      separatorLength = 1;
    }
    if (separatorIndex === -1) {
      separatorIndex = line.indexOf("\t");
      separatorLength = 1;
    }
    if (separatorIndex === -1) continue;
    const from = line.slice(0, separatorIndex).trim();
    const to = line.slice(separatorIndex + separatorLength).trim();
    if (!from || !to) continue;
    out.push({ from, to });
  }
  return normalizeImageGlossary(out);
}

/** Serialize a glossary back into the textarea format. */
export function formatImageGlossaryText(value) {
  return normalizeImageGlossary(value)
    .map((entry) => `${entry.from} => ${entry.to}`)
    .join("\n");
}

/** Normalize the custom prompt string: trim and cap length. */
export function normalizeImageCustomPrompt(value) {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, IMAGE_CUSTOM_PROMPT_MAX_LENGTH);
}

/** Clamp the inpainting timeout to a sane integer range (ms). */
export function normalizeImageInpaintTimeout(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return DEFAULT_IMAGE_TRANSLATION_OPTIONS.inpaintTimeoutMs;
  return Math.min(
    IMAGE_INPAINT_TIMEOUT_LIMITS.maxMs,
    Math.max(IMAGE_INPAINT_TIMEOUT_LIMITS.minMs, Math.round(n))
  );
}

export const IMAGE_TRANSLATION_PROVIDERS = Object.freeze(["auto", "ai", "local"]);
export const DEFAULT_IMAGE_TRANSLATION_PROVIDER = "auto";

export const IMAGE_TOOLS_DELAY_MIN_MS = 0;
export const IMAGE_TOOLS_DELAY_MAX_MS = 5000;
export const DEFAULT_IMAGE_TOOLS_DELAY_MS = 200;

/** Local OCR (Tesseract eng) batch limits for Google translation. */
export const LOCAL_OCR_TRANSLATE_LIMITS = Object.freeze({
  maxItems: 24,
  maxChars: 4000,
});

/** Coerce the provider setting to one of auto | ai | local. */
export function normalizeImageTranslationProvider(value) {
  return IMAGE_TRANSLATION_PROVIDERS.includes(value)
    ? value
    : DEFAULT_IMAGE_TRANSLATION_PROVIDER;
}

/** Clamp the tool-button delay (ms) to a sane integer range. */
export function normalizeImageToolsDelayTime(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return DEFAULT_IMAGE_TOOLS_DELAY_MS;
  return Math.min(
    IMAGE_TOOLS_DELAY_MAX_MS,
    Math.max(IMAGE_TOOLS_DELAY_MIN_MS, Math.round(n))
  );
}

/**
 * Normalize the "disable image quick-translate button on these sites" list.
 * Accepts hostnames or pasted URLs; stores bare lowercase hosts without a
 * leading "www." and deduplicates.
 */
export function normalizeImageToolsBlockedSites(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  const out = [];
  for (const raw of value) {
    const host = normalizeSiteHost(raw);
    if (!host || seen.has(host)) continue;
    seen.add(host);
    out.push(host);
  }
  return out;
}

/** Normalize one hostname (strip scheme/path, lowercase, strip leading www.). */
export function normalizeSiteHost(raw) {
  if (typeof raw !== "string") return "";
  let host = raw.trim().toLowerCase();
  if (!host) return "";
  host = host.replace(/^[a-z][a-z0-9+.-]*:\/\//, "");
  host = host.replace(/[/?#].*$/, "");
  host = host.replace(/:\d+$/, "");
  if (host.startsWith("www.")) host = host.slice(4);
  return host;
}

/** True when `hostname` matches the blocked-sites list (exact or subdomain). */
export function isImageToolsBlockedHost(hostname, blockedSites) {
  const host = normalizeSiteHost(hostname);
  if (!host) return false;
  const list = normalizeImageToolsBlockedSites(blockedSites);
  return list.some((blocked) => host === blocked || host.endsWith(`.${blocked}`));
}

/** Resolve the effective hostname list used by the blocked-sites UI. */
export function addImageToolsBlockedSite(list, hostname) {
  const host = normalizeSiteHost(hostname);
  const current = normalizeImageToolsBlockedSites(list);
  if (!host || current.includes(host)) return current;
  return [...current, host];
}

/** Remove one hostname from the blocked-sites list. */
export function removeImageToolsBlockedSite(list, hostname) {
  const host = normalizeSiteHost(hostname);
  return normalizeImageToolsBlockedSites(list).filter((item) => item !== host);
}
