"use strict";

/**
 * Persistent image-translation cache store (plan 152 P2).
 *
 * Lives in the extension-origin service worker so cached translations are
 * shared across sites (content-script IndexedDB is page-origin scoped) and can
 * be cleared from the options page. Backed by IndexedDB with an in-memory LRU
 * fallback when IndexedDB is unavailable or a write fails; failures never
 * block translation.
 */

import {
  IMAGE_CACHE_DB_NAME,
  IMAGE_CACHE_DEFAULTS,
  IMAGE_CACHE_STORE_NAME,
  estimateCacheEntryBytes,
  isCacheEntryExpired,
  selectCacheEvictions,
} from "../core/imageTranslation/cachePolicy.js";

const MAX_CACHE_KEY_LENGTH = 512;
const MAX_BASE64_LENGTH = 32 * 1024 * 1024;
const MAX_BLOCKS = 500;
const MAX_TEXT_LENGTH = 4000;

function normalizeCacheOptions(options = {}) {
  return {
    maxEntries: Math.max(1, Number(options.maxEntries) || IMAGE_CACHE_DEFAULTS.maxEntries),
    maxBytes: Math.max(1, Number(options.maxBytes) || IMAGE_CACHE_DEFAULTS.maxBytes),
    maxAgeMs: Number.isFinite(Number(options.maxAgeMs))
      ? Math.max(0, Number(options.maxAgeMs))
      : IMAGE_CACHE_DEFAULTS.maxAgeMs,
  };
}

function cloneEntry(entry) {
  if (!entry || typeof entry !== "object") return entry;
  return { ...entry, blocks: Array.isArray(entry.blocks) ? entry.blocks.map((block) => ({ ...block })) : entry.blocks };
}

/** In-memory LRU store with the same async contract as the IndexedDB store. */
export function createMemoryImageCacheStore({ now = () => Date.now(), options = {} } = {}) {
  const opts = normalizeCacheOptions(options);
  const entries = new Map();

  async function get(key) {
    if (typeof key !== "string" || !key) return null;
    const entry = entries.get(key);
    if (!entry) return null;
    const t = now();
    if (isCacheEntryExpired(entry, t, opts.maxAgeMs)) {
      entries.delete(key);
      return null;
    }
    const updated = { ...entry, lastUsedAt: t };
    entries.set(key, updated);
    return cloneEntry(updated);
  }

  async function set(key, entry) {
    if (typeof key !== "string" || !key || !entry || typeof entry !== "object") return false;
    const t = now();
    const normalized = {
      ...cloneEntry(entry),
      key,
      createdAt: Number.isFinite(Number(entry.createdAt)) && Number(entry.createdAt) > 0 ? Number(entry.createdAt) : t,
      lastUsedAt: t,
    };
    if (estimateCacheEntryBytes(normalized) > opts.maxBytes) return false;
    const evictions = selectCacheEvictions(Array.from(entries.values()), normalized, opts, t);
    for (const victim of evictions) entries.delete(victim);
    entries.set(key, normalized);
    return true;
  }

  async function clear() {
    entries.clear();
  }

  async function stats() {
    let bytes = 0;
    for (const entry of entries.values()) bytes += estimateCacheEntryBytes(entry);
    return { count: entries.size, bytes };
  }

  return { get, set, clear, stats, _options: opts };
}

/**
 * IndexedDB-backed store with an in-memory fallback. Database/store names are
 * stable across versions; entries are keyed by the content-hash cache key.
 */
export function createImageCacheStore({
  indexedDBImpl = typeof indexedDB !== "undefined" ? indexedDB : null,
  now = () => Date.now(),
  options = {},
  dbName = IMAGE_CACHE_DB_NAME,
  storeName = IMAGE_CACHE_STORE_NAME,
} = {}) {
  const opts = normalizeCacheOptions(options);
  const fallback = createMemoryImageCacheStore({ now, options: opts });
  let dbPromise = null;
  let useFallback = !indexedDBImpl || typeof indexedDBImpl.open !== "function";

  function openDb() {
    if (useFallback) return Promise.reject(new Error("indexeddb_unavailable"));
    if (!dbPromise) {
      dbPromise = new Promise((resolve, reject) => {
        let request;
        try {
          request = indexedDBImpl.open(dbName, 1);
        } catch (error) {
          reject(error);
          return;
        }
        if (!request) {
          reject(new Error("indexeddb_open_failed"));
          return;
        }
        request.onupgradeneeded = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains(storeName)) {
            db.createObjectStore(storeName, { keyPath: "key" });
          }
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error || new Error("indexeddb_open_error"));
        request.onblocked = () => reject(new Error("indexeddb_blocked"));
      }).catch((error) => {
        useFallback = true;
        dbPromise = null;
        throw error;
      });
    }
    return dbPromise;
  }

  function withStore(mode, fn) {
    return openDb().then(
      (db) =>
        new Promise((resolve, reject) => {
          let tx;
          try {
            tx = db.transaction(storeName, mode);
          } catch (error) {
            reject(error);
            return;
          }
          const store = tx.objectStore(storeName);
          let request;
          try {
            request = fn(store);
          } catch (error) {
            reject(error);
            return;
          }
          tx.oncomplete = () => resolve(request ? request.result : undefined);
          tx.onerror = () => reject(tx.error || new Error("indexeddb_tx_error"));
          tx.onabort = () => reject(tx.error || new Error("indexeddb_tx_abort"));
        })
    );
  }

  async function idbGet(key) {
    const entry = await withStore("readwrite", (store) => store.get(key));
    if (!entry) return null;
    const t = now();
    if (isCacheEntryExpired(entry, t, opts.maxAgeMs)) {
      await withStore("readwrite", (store) => store.delete(key));
      return null;
    }
    const updated = { ...entry, lastUsedAt: t };
    await withStore("readwrite", (store) => store.put(updated));
    return cloneEntry(updated);
  }

  async function idbSet(key, entry) {
    const t = now();
    const normalized = {
      ...cloneEntry(entry),
      key,
      createdAt: Number.isFinite(Number(entry.createdAt)) && Number(entry.createdAt) > 0 ? Number(entry.createdAt) : t,
      lastUsedAt: t,
    };
    if (estimateCacheEntryBytes(normalized) > opts.maxBytes) return false;
    const existing = await withStore("readonly", (store) => store.getAll());
    const evictions = selectCacheEvictions(Array.isArray(existing) ? existing : [], normalized, opts, t);
    await withStore("readwrite", (store) => {
      for (const victim of evictions) store.delete(victim);
      return store.put(normalized);
    });
    return true;
  }

  async function idbStats() {
    const existing = await withStore("readonly", (store) => store.getAll());
    const list = Array.isArray(existing) ? existing : [];
    let bytes = 0;
    for (const entry of list) bytes += estimateCacheEntryBytes(entry);
    return { count: list.length, bytes };
  }

  async function run(idbFn, memoryFn) {
    if (useFallback) return memoryFn();
    try {
      return await idbFn();
    } catch (_) {
      useFallback = true;
      return memoryFn();
    }
  }

  return {
    async get(key) {
      if (typeof key !== "string" || !key) return null;
      return run(() => idbGet(key), () => fallback.get(key));
    },
    async set(key, entry) {
      if (typeof key !== "string" || !key || !entry || typeof entry !== "object") return false;
      return run(() => idbSet(key, entry), () => fallback.set(key, entry));
    },
    async clear() {
      await fallback.clear();
      if (useFallback) return;
      try {
        await withStore("readwrite", (store) => store.clear());
      } catch (_) {
        useFallback = true;
      }
    },
    async stats() {
      return run(() => idbStats(), () => fallback.stats());
    },
  };
}

function sanitizeBlock(block) {
  if (!block || typeof block !== "object") return null;
  const box = Array.isArray(block.box) && block.box.length === 4 ? block.box.map(Number) : null;
  if (!box || box.some((value) => !Number.isFinite(value))) return null;
  const original = typeof block.original === "string" ? block.original.slice(0, MAX_TEXT_LENGTH) : "";
  const translation = typeof block.translation === "string" ? block.translation.slice(0, MAX_TEXT_LENGTH) : "";
  if (!translation) return null;
  return { box, original, translation };
}

function sanitizeCacheEntry(entry) {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
  const base64 = typeof entry.base64 === "string" ? entry.base64 : "";
  if (!base64 || base64.length > MAX_BASE64_LENGTH) return null;
  if (!Array.isArray(entry.blocks) || entry.blocks.length === 0 || entry.blocks.length > MAX_BLOCKS) return null;
  const blocks = entry.blocks.map(sanitizeBlock);
  if (blocks.some((block) => !block) || blocks.length === 0) return null;
  const mediaType = typeof entry.mediaType === "string" && entry.mediaType
    ? entry.mediaType.slice(0, 100)
    : "image/png";
  const engine = entry.engine === "local" ? "local" : entry.engine === "ai" ? "ai" : null;
  if (!engine) return null;
  const model = typeof entry.model === "string" ? entry.model.slice(0, 200) : "";
  const targetLanguage = typeof entry.targetLanguage === "string" ? entry.targetLanguage.slice(0, 32) : "";
  const sanitized = {
    blocks,
    base64,
    mediaType,
    targetLanguage,
    engine,
    model,
  };
  if (Number.isFinite(Number(entry.createdAt))) sanitized.createdAt = Number(entry.createdAt);
  if (Number.isFinite(Number(entry.lastUsedAt))) sanitized.lastUsedAt = Number(entry.lastUsedAt);
  return sanitized;
}

function isValidCacheKey(key) {
  return typeof key === "string" && key.length > 0 && key.length <= MAX_CACHE_KEY_LENGTH;
}

/**
 * Build the runtime-message handler for the image cache actions.
 * Returns null for unrelated messages so sw.js can chain it safely.
 */
export function createImageCacheHandler({ store } = {}) {
  const cache = store || createImageCacheStore();
  return async function handleImageCacheRequest(request) {
    if (!request || typeof request !== "object") return null;
    if (request.action === "imageCacheGet") {
      if (!isValidCacheKey(request.key)) return { ok: false, error: "invalid_key" };
      try {
        const entry = await cache.get(request.key);
        return { ok: true, entry: entry || null };
      } catch (_) {
        return { ok: true, entry: null };
      }
    }
    if (request.action === "imageCacheSet") {
      if (!isValidCacheKey(request.key)) return { ok: false, error: "invalid_key" };
      const entry = sanitizeCacheEntry(request.entry);
      if (!entry) return { ok: false, error: "invalid_entry" };
      try {
        const saved = await cache.set(request.key, entry);
        return { ok: true, saved: saved === true };
      } catch (_) {
        return { ok: true, saved: false };
      }
    }
    if (request.action === "imageCacheClear") {
      try {
        await cache.clear();
        return { ok: true, cleared: true };
      } catch (_) {
        return { ok: false, error: "clear_failed" };
      }
    }
    if (request.action === "imageCacheStats") {
      try {
        const stats = await cache.stats();
        return { ok: true, count: Number(stats && stats.count) || 0, bytes: Number(stats && stats.bytes) || 0 };
      } catch (_) {
        return { ok: true, count: 0, bytes: 0 };
      }
    }
    return null;
  };
}
