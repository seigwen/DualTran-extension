import { describe, expect, it } from "vitest";
import {
  AUTO_ADAPT_RULE_ID_PREFIX,
  AUTO_ADAPT_RULE_TTL_MS,
  createAutoAdaptRule,
  detectMangaReader,
  findAutoAdaptRule,
  isAutoAdaptRuleExpired,
  normalizeAutoAdaptRules,
  removeAutoAdaptRule,
  upsertAutoAdaptRule,
} from "../../src/core/imageTranslation/autoAdapt.js";

function largeImages(count, width = 800, height = 1200) {
  return Array.from({ length: count }, () => ({ width, height }));
}

describe("autoAdapt manga reader detection", () => {
  it("detects a paginated chapter page with several large images", () => {
    const result = detectMangaReader({
      url: "https://reader.example.com/manga/one-piece/chapter-12",
      images: largeImages(3),
      hasPaginationControls: true,
      textLength: 120,
      containerSelector: "main img",
    });
    expect(result.detected).toBe(true);
    expect(result.kind).toBe("manga");
    expect(result.confidence).toBeGreaterThan(0.5);
    expect(result.containerSelector).toBe("main img");
  });

  it("detects a long-strip webtoon page", () => {
    const result = detectMangaReader({
      url: "https://reader.example.com/webtoon/123",
      images: largeImages(2, 800, 4000),
      hasPaginationControls: false,
      textLength: 80,
    });
    expect(result.detected).toBe(true);
    expect(result.kind).toBe("webtoon");
    expect(result.confidence).toBeGreaterThan(0);
    expect(result.containerSelector).toBe("img");
  });

  it("detects a canvas-based reader", () => {
    const result = detectMangaReader({
      url: "https://reader.example.com/comic/777/1",
      images: [],
      canvasCount: 1,
      canvasWidth: 900,
      canvasHeight: 1200,
      hasPaginationControls: false,
      textLength: 40,
    });
    expect(result.detected).toBe(true);
    expect(result.kind).toBe("reader");
    expect(result.containerSelector).toBe("canvas");
  });

  it("does not flag an ordinary article with large inline images", () => {
    const result = detectMangaReader({
      url: "https://blog.example.com/posts/2026/hello-world",
      images: [
        { width: 600, height: 400 },
        { width: 500, height: 300 },
      ],
      hasPaginationControls: false,
      textLength: 3200,
    });
    expect(result.detected).toBe(false);
    expect(result.kind).toBeNull();
    expect(result.confidence).toBe(0);
  });

  it("does not flag a text-heavy article with one hero image", () => {
    const result = detectMangaReader({
      url: "https://news.example.com/article/welcome",
      images: [
        { width: 800, height: 600 },
        { width: 200, height: 200 },
        { width: 240, height: 160 },
        { width: 180, height: 180 },
      ],
      hasPaginationControls: false,
      textLength: 4200,
    });
    expect(result.detected).toBe(false);
  });

  it("tolerates empty or malformed input", () => {
    for (const input of [null, undefined, "x", 42, {}, []]) {
      const result = detectMangaReader(input);
      expect(result.detected).toBe(false);
      expect(result.kind).toBeNull();
      expect(result.confidence).toBe(0);
      expect(result.containerSelector).toBe("");
    }
  });
});

describe("autoAdapt rule storage helpers", () => {
  const now = 1_800_000_000_000;

  it("creates a 90-day rule with a stable id and sanitized reopen URL", () => {
    const rule = createAutoAdaptRule({
      host: "www.Reader.Example.com",
      kind: "manga",
      selectors: { images: "  main img  ", refresh: "a.next", background: "" },
      url: "https://reader.example.com/manga/1/chapter-2?token=secret#page=3",
      now,
    });
    expect(rule.id).toBe(`${AUTO_ADAPT_RULE_ID_PREFIX}reader.example.com`);
    expect(rule.host).toBe("reader.example.com");
    expect(rule.kind).toBe("manga");
    expect(rule.selectors).toEqual({ images: "main img", refresh: "a.next" });
    expect(rule.reopenUrl).toBe("https://reader.example.com/manga/1/chapter-2");
    expect(rule.referer).toBe("https://reader.example.com/");
    expect(rule.createdAt).toBe(now);
    expect(rule.expiresAt).toBe(now + AUTO_ADAPT_RULE_TTL_MS);
    expect(AUTO_ADAPT_RULE_TTL_MS).toBe(90 * 24 * 60 * 60 * 1000);
  });

  it("normalizes rules, drops bad entries and dedupes by host (newest wins)", () => {
    const rules = normalizeAutoAdaptRules([
      null,
      "junk",
      { host: "", kind: "manga", createdAt: now, expiresAt: now + 1000 },
      { host: "a.example.com", kind: "manga", createdAt: now - 5000, expiresAt: now + 10 },
      { host: "A.example.com", kind: "webtoon", createdAt: now, expiresAt: now + 20, selectors: { images: "img" } },
      { host: "b.example.com", kind: "bogus", createdAt: now, expiresAt: now + 30 },
    ]);
    expect(rules).toHaveLength(2);
    expect(rules[0].host).toBe("a.example.com");
    expect(rules[0].kind).toBe("webtoon");
    expect(rules[0].createdAt).toBe(now);
    expect(rules[1].host).toBe("b.example.com");
    expect(rules[1].kind).toBe("manga");
    expect(normalizeAutoAdaptRules("not-an-array")).toEqual([]);
  });

  it("expires rules at expiresAt and ignores them when matching", () => {
    const rule = createAutoAdaptRule({ host: "reader.example.com", kind: "manga", now });
    expect(isAutoAdaptRuleExpired(rule, now)).toBe(false);
    expect(isAutoAdaptRuleExpired(rule, now + AUTO_ADAPT_RULE_TTL_MS - 1)).toBe(false);
    expect(isAutoAdaptRuleExpired(rule, now + AUTO_ADAPT_RULE_TTL_MS)).toBe(true);
    expect(isAutoAdaptRuleExpired(null, now)).toBe(true);

    expect(findAutoAdaptRule([rule], "www.reader.example.com", now)).toMatchObject({
      host: "reader.example.com",
    });
    expect(findAutoAdaptRule([rule], "reader.example.com", now)).toBeTruthy();
    expect(findAutoAdaptRule([rule], "reader.example.com", now + AUTO_ADAPT_RULE_TTL_MS + 1)).toBeNull();
    expect(findAutoAdaptRule([rule], "other.example.com", now)).toBeNull();
    expect(findAutoAdaptRule("bad", "reader.example.com", now)).toBeNull();
  });

  it("upserts by host preserving id/createdAt while refreshing selectors and expiry", () => {
    const first = createAutoAdaptRule({
      host: "reader.example.com",
      kind: "manga",
      selectors: { images: "img" },
      now,
    });
    const second = createAutoAdaptRule({
      host: "reader.example.com",
      kind: "webtoon",
      selectors: { images: "main img", refresh: "a.next" },
      now: now + 1000,
    });
    const merged = upsertAutoAdaptRule([first], second, now + 1000);
    expect(merged).toHaveLength(1);
    expect(merged[0].id).toBe(first.id);
    expect(merged[0].createdAt).toBe(now);
    expect(merged[0].expiresAt).toBe(second.expiresAt);
    expect(merged[0].kind).toBe("webtoon");
    expect(merged[0].selectors).toEqual({ images: "main img", refresh: "a.next" });

    const appended = upsertAutoAdaptRule([first], createAutoAdaptRule({ host: "other.example.com", now }));
    expect(appended).toHaveLength(2);
  });

  it("normalizes the site referer on saved rules and falls back to the reopen URL origin", () => {
    const explicit = createAutoAdaptRule({
      host: "reader.example.com",
      url: "https://reader.example.com/manga/1/chapter-2",
      referer: "https://www.reader.example.com/some/path?q=1",
      now,
    });
    expect(explicit.referer).toBe("https://www.reader.example.com/");

    const normalized = normalizeAutoAdaptRules([
      {
        host: "legacy.example.com",
        kind: "manga",
        createdAt: now,
        reopenUrl: "https://legacy.example.com/chapter/1",
        referer: "javascript:alert(1)",
      },
    ]);
    expect(normalized[0].referer).toBe("https://legacy.example.com/");
  });

  it("removes rules by host or id", () => {
    const a = createAutoAdaptRule({ host: "a.example.com", now });
    const b = createAutoAdaptRule({ host: "b.example.com", now });
    expect(removeAutoAdaptRule([a, b], "www.a.example.com").map((r) => r.host)).toEqual(["b.example.com"]);
    expect(removeAutoAdaptRule([a, b], b.id).map((r) => r.host)).toEqual(["a.example.com"]);
    expect(removeAutoAdaptRule(null, "a.example.com")).toEqual([]);
  });
});
