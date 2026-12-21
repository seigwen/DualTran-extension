import { describe, expect, it } from "vitest";
import { createAutoAdaptRule } from "../../src/core/imageTranslation/autoAdapt.js";
import {
  MANGA_SITES,
  collectSiteReferers,
  getMangaSite,
  getMangaSiteRules,
  resolveSiteRules,
} from "../../src/core/imageTranslation/sites.js";

describe("imageTranslation built-in site rules (P2)", () => {
  it("ships optional selector rules on representative built-in sites", () => {
    const pixiv = MANGA_SITES.find((site) => site.id === "pixiv");
    const mangadex = MANGA_SITES.find((site) => site.id === "mangadex");
    expect(typeof pixiv.imageSelectors).toBe("string");
    expect(pixiv.imageSelectors.length).toBeGreaterThan(0);
    expect(typeof pixiv.refreshSelectors).toBe("string");
    expect(pixiv.refreshSelectors.length).toBeGreaterThan(0);
    expect(typeof mangadex.imageSelectors).toBe("string");
    expect(mangadex.imageSelectors.length).toBeGreaterThan(0);
    // MangaDex serves chapter pages as blob: URLs inside the current reader
    // (DUAA-45): the selector must cover that DOM, not just uploads URLs.
    expect(mangadex.imageSelectors).toContain(".md--reader-chapter img");
    expect(mangadex.imageSelectors).toContain(".md--reader-pages img");

    const rules = getMangaSiteRules("www.pixiv.net");
    expect(rules).toMatchObject({
      source: "builtin",
      siteId: "pixiv",
      kind: "manga",
      imageSelectors: pixiv.imageSelectors,
      refreshSelectors: pixiv.refreshSelectors,
      referer: "https://www.pixiv.net/",
    });
    expect(typeof rules.backgroundSelectors).toBe("string");
    expect(pixiv.referer).toBe("https://www.pixiv.net/");
    expect(getMangaSiteRules("mangadex.org").referer).toBe("");

    const plain = getMangaSiteRules("www.webtoons.com");
    expect(plain).toMatchObject({ source: "builtin", siteId: "webtoons", kind: "webtoon" });
    expect(plain.imageSelectors).toBe("");
    expect(plain.referer).toBe("");

    expect(getMangaSiteRules("example.com")).toBeNull();
    expect(getMangaSiteRules("")).toBeNull();
    expect(getMangaSite("mangadex.org").id).toBe("mangadex");
  });

  it("resolves built-in rules over auto-adapted rules", () => {
    const now = 1_800_000_000_000;
    const autoRule = createAutoAdaptRule({
      host: "pixiv.net",
      kind: "webtoon",
      selectors: { images: "figure img" },
      now,
    });
    const resolved = resolveSiteRules("www.pixiv.net", [autoRule], now);
    expect(resolved.source).toBe("builtin");
    expect(resolved.siteId).toBe("pixiv");
    expect(resolved.imageSelectors).not.toBe("figure img");
  });

  it("collects the referers of built-in and auto-adapted site rules", () => {
    const now = 1_800_000_000_000;
    const autoRule = createAutoAdaptRule({
      host: "reader.example.com",
      kind: "manga",
      url: "https://reader.example.com/chapter/1",
      now,
    });
    expect(collectSiteReferers([autoRule]).sort()).toEqual(
      ["https://reader.example.com/", "https://www.pixiv.net/"].sort()
    );
    expect(collectSiteReferers([])).toEqual(["https://www.pixiv.net/"]);
    expect(collectSiteReferers(null)).toEqual(["https://www.pixiv.net/"]);
  });

  it("falls back to an unexpired auto-adapted rule for unknown hosts", () => {
    const now = 1_800_000_000_000;
    const rule = createAutoAdaptRule({
      host: "reader.example.com",
      kind: "reader",
      selectors: { images: "canvas.reader", refresh: "a.next-page", background: ".page-bg" },
      url: "https://reader.example.com/manga/1/chapter-2",
      now,
    });
    const resolved = resolveSiteRules("www.reader.example.com", [rule], now);
    expect(resolved).toMatchObject({
      source: "auto",
      kind: "reader",
      imageSelectors: "canvas.reader",
      refreshSelectors: "a.next-page",
      backgroundSelectors: ".page-bg",
      host: "reader.example.com",
      referer: "https://reader.example.com/",
      expiresAt: rule.expiresAt,
    });

    expect(resolveSiteRules("reader.example.com", [rule], rule.expiresAt + 1)).toBeNull();
    expect(resolveSiteRules("reader.example.com", [], now)).toBeNull();
    expect(resolveSiteRules("other.example.com", [rule], now)).toBeNull();
  });
});
