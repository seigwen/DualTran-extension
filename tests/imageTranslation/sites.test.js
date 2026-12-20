import { describe, expect, it } from "vitest";
import {
  MANGA_SITES,
  MANGA_SITE_REGIONS,
  MANGA_SITE_REGION_KEYS,
  MANGA_SITE_TYPES,
  MANGA_SITE_TYPE_KEYS,
  getMangaSite,
  isMangaSiteHost,
} from "../../src/core/imageTranslation/sites.js";

describe("imageTranslation manga sites", () => {
  it("ships a curated list of ~50 sites with complete fields", () => {
    expect(MANGA_SITES.length).toBeGreaterThanOrEqual(45);
    expect(MANGA_SITES.length).toBeLessThanOrEqual(70);
    const ids = new Set();
    for (const site of MANGA_SITES) {
      expect(typeof site.id).toBe("string");
      expect(site.id.length).toBeGreaterThan(0);
      expect(ids.has(site.id)).toBe(false);
      ids.add(site.id);
      expect(typeof site.name).toBe("string");
      expect(site.name.length).toBeGreaterThan(0);
      expect(Array.isArray(site.hosts)).toBe(true);
      expect(site.hosts.length).toBeGreaterThan(0);
      expect(MANGA_SITE_TYPES).toContain(site.type);
      expect(MANGA_SITE_REGIONS).toContain(site.region);
    }
  });

  it("maps every type and region to an i18n key", () => {
    for (const type of MANGA_SITE_TYPES) {
      expect(typeof MANGA_SITE_TYPE_KEYS[type]).toBe("string");
    }
    for (const region of MANGA_SITE_REGIONS) {
      expect(typeof MANGA_SITE_REGION_KEYS[region]).toBe("string");
    }
  });

  it("matches hosts exactly, with subdomains and with a leading www.", () => {
    expect(getMangaSite("www.pixiv.net").id).toBe("pixiv");
    expect(getMangaSite("pixiv.net").id).toBe("pixiv");
    expect(getMangaSite("comic.pixiv.net").id).toBe("pixiv");
    expect(getMangaSite("mangadex.org").id).toBe("mangadex");
    expect(getMangaSite("www.webtoons.com").id).toBe("webtoons");
    expect(isMangaSiteHost("manga.bilibili.com")).toBe(true);
  });

  it("does not match unrelated hosts or suffix lookalikes", () => {
    expect(getMangaSite("example.com")).toBeNull();
    expect(getMangaSite("notpixiv.net")).toBeNull();
    expect(getMangaSite("")).toBeNull();
    expect(getMangaSite(null)).toBeNull();
    expect(isMangaSiteHost("google.com")).toBe(false);
  });
});
