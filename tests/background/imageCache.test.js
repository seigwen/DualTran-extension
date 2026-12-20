import { beforeEach, describe, expect, it, vi } from "vitest";
import { IDBFactory } from "fake-indexeddb";
import {
  createImageCacheHandler,
  createImageCacheStore,
  createMemoryImageCacheStore,
} from "../../src/background/imageCache.js";

function makeEntry(base64Length = 400, extra = {}) {
  return {
    blocks: [{ box: [10, 10, 500, 300], original: "Hello", translation: "你好" }],
    base64: "A".repeat(base64Length),
    mediaType: "image/png",
    targetLanguage: "zh-CN",
    engine: "ai",
    model: "openai/gpt-4o-mini",
    ...extra,
  };
}

describe("imageCache memory store", () => {
  it("evicts the least recently used entry over the entry limit", async () => {
    let now = 1000;
    const store = createMemoryImageCacheStore({
      now: () => now,
      options: { maxEntries: 2, maxBytes: 10_000_000, maxAgeMs: 1_000_000 },
    });
    await store.set("a", makeEntry());
    now = 2000;
    await store.set("b", makeEntry());
    now = 3000;
    expect(await store.get("a")).not.toBeNull();
    now = 4000;
    await store.set("c", makeEntry());
    expect(await store.get("b")).toBeNull();
    expect(await store.get("a")).not.toBeNull();
    expect(await store.get("c")).not.toBeNull();
  });

  it("evicts by byte budget and refuses entries larger than the budget", async () => {
    let now = 1000;
    const store = createMemoryImageCacheStore({
      now: () => now,
      options: { maxEntries: 100, maxBytes: 1000, maxAgeMs: 1_000_000 },
    });
    await store.set("a", makeEntry(400));
    now = 2000;
    expect(await store.set("b", makeEntry(400))).toBe(true);
    expect(await store.get("a")).toBeNull();
    expect(await store.get("b")).not.toBeNull();
    expect(await store.set("huge", makeEntry(4000))).toBe(false);
    expect(await store.get("huge")).toBeNull();
    expect(await store.get("b")).not.toBeNull();
  });

  it("expires entries by lastUsedAt and updates lastUsedAt on read", async () => {
    let now = 1000;
    const store = createMemoryImageCacheStore({
      now: () => now,
      options: { maxEntries: 10, maxBytes: 10_000_000, maxAgeMs: 1000 },
    });
    await store.set("k", makeEntry());
    now = 1500;
    const hit = await store.get("k");
    expect(hit).not.toBeNull();
    expect(hit.lastUsedAt).toBe(1500);
    now = 2400;
    expect(await store.get("k")).not.toBeNull();
    now = 3401;
    expect(await store.get("k")).toBeNull();
  });

  it("reports stats and clears", async () => {
    const store = createMemoryImageCacheStore();
    await store.set("a", makeEntry());
    await store.set("b", makeEntry());
    const stats = await store.stats();
    expect(stats.count).toBe(2);
    expect(stats.bytes).toBeGreaterThan(0);
    await store.clear();
    expect(await store.stats()).toMatchObject({ count: 0, bytes: 0 });
    expect(await store.get("a")).toBeNull();
  });
});

describe("imageCache IndexedDB store", () => {
  let factory;
  let now;

  beforeEach(() => {
    factory = new IDBFactory();
    now = 1000;
  });

  function createStore(overrides = {}) {
    return createImageCacheStore({
      indexedDBImpl: factory,
      now: () => now,
      options: { maxEntries: 2, maxBytes: 10_000_000, maxAgeMs: 1_000_000 },
      ...overrides,
    });
  }

  it("persists entries across store instances and updates lastUsedAt", async () => {
    const store1 = createStore();
    expect(await store1.set("key1", makeEntry())).toBe(true);
    now = 2000;
    const store2 = createStore();
    const hit = await store2.get("key1");
    expect(hit).toMatchObject({ key: "key1", mediaType: "image/png", targetLanguage: "zh-CN" });
    expect(hit.lastUsedAt).toBe(2000);
    expect(hit.blocks).toHaveLength(1);

    const stats = await store2.stats();
    expect(stats.count).toBe(1);
    expect(stats.bytes).toBeGreaterThan(0);
  });

  it("applies LRU eviction on IDB writes and clears all entries", async () => {
    const store = createStore();
    await store.set("a", makeEntry());
    now = 2000;
    await store.set("b", makeEntry());
    now = 3000;
    await store.set("c", makeEntry());
    expect(await store.get("a")).toBeNull();
    expect(await store.get("b")).not.toBeNull();
    expect(await store.get("c")).not.toBeNull();

    await store.clear();
    expect(await store.get("b")).toBeNull();
    expect((await store.stats()).count).toBe(0);
  });

  it("expires old IDB entries on read", async () => {
    const store = createStore({ options: { maxEntries: 10, maxBytes: 10_000_000, maxAgeMs: 1000 } });
    await store.set("k", makeEntry());
    now = 2001;
    expect(await store.get("k")).toBeNull();
    expect((await store.stats()).count).toBe(0);
  });

  it("falls back to an in-memory store when IndexedDB is unavailable or fails", async () => {
    const broken = { open: vi.fn(() => { throw new Error("no idb"); }) };
    const store = createImageCacheStore({ indexedDBImpl: broken, now: () => now });
    expect(await store.set("k", makeEntry())).toBe(true);
    expect(await store.get("k")).not.toBeNull();
    await store.clear();
    expect(await store.get("k")).toBeNull();

    const memoryOnly = createImageCacheStore({ indexedDBImpl: null, now: () => now });
    expect(await memoryOnly.set("m", makeEntry())).toBe(true);
    expect(await memoryOnly.get("m")).not.toBeNull();
  });
});

describe("imageCache runtime handler", () => {
  function createHandler() {
    return createImageCacheHandler({ store: createMemoryImageCacheStore() });
  }

  it("returns null for unrelated actions", async () => {
    const handler = createHandler();
    expect(await handler({ action: "imageFetch" })).toBeNull();
    expect(await handler(null)).toBeNull();
  });

  it("validates keys and entries", async () => {
    const handler = createHandler();
    expect(await handler({ action: "imageCacheGet" })).toEqual({ ok: false, error: "invalid_key" });
    expect(await handler({ action: "imageCacheGet", key: "x".repeat(600) })).toEqual({
      ok: false,
      error: "invalid_key",
    });
    expect(await handler({ action: "imageCacheSet", key: "k" })).toEqual({
      ok: false,
      error: "invalid_entry",
    });
    expect(
      await handler({ action: "imageCacheSet", key: "k", entry: { base64: "QUJD", blocks: "nope" } })
    ).toEqual({ ok: false, error: "invalid_entry" });
    expect(
      await handler({ action: "imageCacheSet", key: "k", entry: { base64: "", blocks: [] } })
    ).toEqual({ ok: false, error: "invalid_entry" });
  });

  it("round-trips set/get, stats and clear", async () => {
    const handler = createHandler();
    expect(await handler({ action: "imageCacheGet", key: "missing" })).toEqual({ ok: true, entry: null });
    const entry = makeEntry();
    expect(await handler({ action: "imageCacheSet", key: "key1", entry })).toEqual({
      ok: true,
      saved: true,
    });
    const got = await handler({ action: "imageCacheGet", key: "key1" });
    expect(got.ok).toBe(true);
    expect(got.entry).toMatchObject({ key: "key1", targetLanguage: "zh-CN", engine: "ai" });
    expect(got.entry.blocks).toHaveLength(1);
    const stats = await handler({ action: "imageCacheStats" });
    expect(stats).toMatchObject({ ok: true, count: 1 });
    expect(await handler({ action: "imageCacheClear" })).toEqual({ ok: true, cleared: true });
    expect(await handler({ action: "imageCacheGet", key: "key1" })).toEqual({ ok: true, entry: null });
  });
});
