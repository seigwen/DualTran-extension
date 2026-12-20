import { describe, expect, it } from "vitest";
import {
  IMAGE_CACHE_DEFAULTS,
  computeImageCacheKey,
  estimateCacheEntryBytes,
  isCacheEntryExpired,
  selectCacheEvictions,
} from "../../src/core/imageTranslation/cachePolicy.js";

describe("imageTranslation persistent cache policy", () => {
  it("exposes the documented defaults", () => {
    expect(IMAGE_CACHE_DEFAULTS.maxEntries).toBe(200);
    expect(IMAGE_CACHE_DEFAULTS.maxBytes).toBe(50 * 1024 * 1024);
    expect(IMAGE_CACHE_DEFAULTS.maxAgeMs).toBeGreaterThan(0);
  });

  it("builds keys from content hash + target language + provider/model", () => {
    const key = computeImageCacheKey({
      contentHash: "ABCDEF",
      targetLanguage: "zh-CN",
      engine: "ai",
      model: "openai/gpt-4o-mini",
    });
    expect(key).toBe("abcdef|zh-CN|ai|openai/gpt-4o-mini");
    expect(
      computeImageCacheKey({ contentHash: "ff", targetLanguage: "ja", engine: "local" })
    ).toBe("ff|ja|local|local");
    expect(
      computeImageCacheKey({ contentHash: "", targetLanguage: "ja", engine: "ai", model: "m" })
    ).toBe("");
    // P3: inpainting adds an explicit mode dimension so it never collides with the overlay entry.
    expect(
      computeImageCacheKey({
        contentHash: "ABCDEF",
        targetLanguage: "zh-CN",
        engine: "ai",
        model: "google/gemini-2.5-flash-image",
        mode: "inpaint",
      })
    ).toBe("abcdef|zh-CN|ai|google/gemini-2.5-flash-image|inpaint");
    expect(
      computeImageCacheKey({
        contentHash: "ABCDEF",
        targetLanguage: "zh-CN",
        engine: "ai",
        model: "openai/gpt-4o-mini",
        mode: "",
      })
    ).toBe("abcdef|zh-CN|ai|openai/gpt-4o-mini");
  });

  it("estimates entry bytes from base64 + blocks and treats bad input as zero", () => {
    const small = { base64: "A".repeat(400), blocks: [{ box: [0, 0, 1, 1], original: "a", translation: "b" }] };
    const big = { base64: "A".repeat(4000), blocks: [{ box: [0, 0, 1, 1], original: "a", translation: "b" }] };
    expect(estimateCacheEntryBytes(small)).toBeGreaterThanOrEqual(300);
    expect(estimateCacheEntryBytes(big)).toBeGreaterThan(estimateCacheEntryBytes(small));
    expect(estimateCacheEntryBytes(null)).toBe(0);
  });

  it("expires entries by lastUsedAt age", () => {
    const now = 1_000_000;
    expect(isCacheEntryExpired({ lastUsedAt: now - 10 }, now, 1000)).toBe(false);
    expect(isCacheEntryExpired({ lastUsedAt: now - 2000 }, now, 1000)).toBe(true);
    expect(isCacheEntryExpired({ createdAt: now - 2000 }, now, 1000)).toBe(true);
    expect(isCacheEntryExpired({}, now, 1000)).toBe(true);
    expect(isCacheEntryExpired(null, now, 1000)).toBe(true);
  });

  it("selects expired + least-recently-used evictions under entry and byte limits", () => {
    const now = 10_000;
    const entries = [
      { key: "a", lastUsedAt: now - 5000, base64: "A".repeat(400) },
      { key: "b", lastUsedAt: now - 1000, base64: "A".repeat(400) },
      { key: "c", lastUsedAt: now - 3000, base64: "A".repeat(400) },
      { key: "old", lastUsedAt: now - 50_000, base64: "A".repeat(400) },
    ];
    // maxAgeMs expires "old"; maxEntries=2 forces removing the oldest of a/c/b.
    const evictions = selectCacheEvictions(
      entries,
      { key: "new", lastUsedAt: now, base64: "A".repeat(400) },
      { maxEntries: 2, maxBytes: 10_000_000, maxAgeMs: 20_000 },
      now
    );
    expect(evictions).toContain("old");
    expect(evictions).toContain("a");
    expect(evictions.length).toBe(3);
    expect(evictions).not.toContain("new");
    expect(evictions).not.toContain("b");

    const byBytes = selectCacheEvictions(
      entries.filter((entry) => entry.key !== "old"),
      { key: "new", lastUsedAt: now, base64: "A".repeat(1200) },
      { maxEntries: 200, maxBytes: 1500, maxAgeMs: 1_000_000 },
      now
    );
    expect(byBytes.length).toBeGreaterThan(0);
  });

  it("does not double-count an existing key being overwritten", () => {
    const now = 10_000;
    const entries = [{ key: "existing", lastUsedAt: now - 500, base64: "A".repeat(400) }];
    const evictions = selectCacheEvictions(
      entries,
      { key: "existing", lastUsedAt: now, base64: "A".repeat(400) },
      { maxEntries: 1, maxBytes: 10_000, maxAgeMs: 1_000_000 },
      now
    );
    expect(evictions).toEqual([]);
  });
});
