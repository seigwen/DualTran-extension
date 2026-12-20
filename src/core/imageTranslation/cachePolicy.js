/**
 * Persistent image-translation cache policy (plan 152 P2).
 *
 * Pure, host-free (lint:core-boundary). Shared by the background IndexedDB
 * store and its in-memory fallback: key format, size accounting, age expiry and
 * LRU eviction selection.
 */

export const IMAGE_CACHE_DEFAULTS = Object.freeze({
  maxEntries: 200,
  maxBytes: 50 * 1024 * 1024,
  maxAgeMs: 30 * 24 * 60 * 60 * 1000,
});

export const IMAGE_CACHE_DB_NAME = "dualtran-image-translation";
export const IMAGE_CACHE_STORE_NAME = "imageTranslationCache";

/**
 * Cache key = sha256(image bytes) + target language + engine + provider/model.
 * The source URL (and any query string) is intentionally never part of the key.
 */
export function computeImageCacheKey({ contentHash, targetLanguage, engine, model, mode }) {
  const hash = String(contentHash || "").trim().toLowerCase();
  if (!hash) return "";
  const lang = String(targetLanguage || "").trim();
  const engineId = String(engine || "ai").trim() || "ai";
  const modelId = String(model || (engineId === "ai" ? "" : "local")).trim() || "local";
  const modeId = String(mode || "").trim();
  const base = `${hash}|${lang}|${engineId}|${modelId}`;
  return modeId ? `${base}|${modeId}` : base;
}

/** Rough byte size of a cache entry (base64 payload + blocks JSON + metadata). */
export function estimateCacheEntryBytes(entry) {
  if (!entry || typeof entry !== "object") return 0;
  const base64 = typeof entry.base64 === "string" ? entry.base64 : "";
  let blocksBytes = 0;
  try {
    blocksBytes = JSON.stringify(entry.blocks || []).length;
  } catch (_) {
    blocksBytes = 0;
  }
  return Math.ceil(base64.length * 0.75) + blocksBytes + 256;
}

/** True when an entry is malformed or older than maxAgeMs since last use. */
export function isCacheEntryExpired(entry, now = Date.now(), maxAgeMs = IMAGE_CACHE_DEFAULTS.maxAgeMs) {
  if (!entry || typeof entry !== "object") return true;
  const lastUsed = Number(entry.lastUsedAt || entry.createdAt || 0);
  if (!Number.isFinite(lastUsed) || lastUsed <= 0) return true;
  return now - lastUsed > maxAgeMs;
}

function entryTimestamp(entry) {
  const value = Number(entry && (entry.lastUsedAt || entry.createdAt));
  return Number.isFinite(value) ? value : 0;
}

/**
 * Keys of existing entries that must be deleted before storing `incoming`.
 * Expired entries go first, then the least recently used entries until the
 * entry-count and byte budgets are satisfied. `incoming` itself is never
 * selected (the store refuses entries that alone exceed maxBytes).
 */
export function selectCacheEvictions(entries, incoming, options = {}, now = Date.now()) {
  const maxEntries = Math.max(1, Number(options.maxEntries) || IMAGE_CACHE_DEFAULTS.maxEntries);
  const maxBytes = Math.max(1, Number(options.maxBytes) || IMAGE_CACHE_DEFAULTS.maxBytes);
  const maxAgeMs = Number.isFinite(Number(options.maxAgeMs))
    ? Number(options.maxAgeMs)
    : IMAGE_CACHE_DEFAULTS.maxAgeMs;
  const incomingKey = incoming && incoming.key;
  const list = Array.isArray(entries) ? entries.filter((entry) => entry && typeof entry.key === "string") : [];
  const selected = new Set();

  for (const entry of list) {
    if (entry.key === incomingKey) continue;
    if (isCacheEntryExpired(entry, now, maxAgeMs)) selected.add(entry.key);
  }

  const surviving = list
    .filter((entry) => !selected.has(entry.key))
    .sort((a, b) => entryTimestamp(a) - entryTimestamp(b));
  // Treat an existing entry with the incoming key as replaced, not doubled.
  const nextEntries = surviving.filter((entry) => entry.key !== incomingKey);
  let totalCount = nextEntries.length + (incoming ? 1 : 0);
  let totalBytes =
    nextEntries.reduce((sum, entry) => sum + estimateCacheEntryBytes(entry), 0) +
    (incoming ? estimateCacheEntryBytes(incoming) : 0);

  for (const entry of surviving) {
    if (totalCount <= maxEntries && totalBytes <= maxBytes) break;
    if (entry.key === incomingKey) continue;
    selected.add(entry.key);
    totalCount -= 1;
    totalBytes -= estimateCacheEntryBytes(entry);
  }
  return Array.from(selected);
}
