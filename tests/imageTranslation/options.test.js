import { describe, expect, it } from "vitest";
import {
  DEFAULT_IMAGE_TOOLS_DELAY_MS,
  DEFAULT_IMAGE_TRANSLATION_OPTIONS,
  IMAGE_TRANSLATION_PROVIDERS,
  addImageToolsBlockedSite,
  isImageToolsBlockedHost,
  normalizeImageToolsBlockedSites,
  normalizeImageToolsDelayTime,
  normalizeImageTranslationProvider,
  normalizeSiteHost,
  removeImageToolsBlockedSite,
} from "../../src/core/imageTranslation/options.js";

describe("imageTranslation options", () => {
  it("exposes the documented default thresholds", () => {
    expect(DEFAULT_IMAGE_TRANSLATION_OPTIONS).toEqual({
      maxImageEdge: 1600,
      jpegQuality: 0.85,
      concurrency: 2,
      toolsMinSize: 280,
      hoverMinSize: 100,
      mangaMinSize: 300,
      maxFetchBytes: 12 * 1024 * 1024,
      aiTimeoutMs: 120000,
      maxBlocks: 200,
      localOcrLang: "eng",
    });
    expect(IMAGE_TRANSLATION_PROVIDERS).toEqual(["auto", "ai", "local"]);
  });

  it("normalizes the provider setting", () => {
    expect(normalizeImageTranslationProvider("ai")).toBe("ai");
    expect(normalizeImageTranslationProvider("local")).toBe("local");
    expect(normalizeImageTranslationProvider("auto")).toBe("auto");
    expect(normalizeImageTranslationProvider("bogus")).toBe("auto");
    expect(normalizeImageTranslationProvider(undefined)).toBe("auto");
  });

  it("clamps the tools delay to 0-5000 ms", () => {
    expect(normalizeImageToolsDelayTime("350")).toBe(350);
    expect(normalizeImageToolsDelayTime(-10)).toBe(0);
    expect(normalizeImageToolsDelayTime(99999)).toBe(5000);
    expect(normalizeImageToolsDelayTime("abc")).toBe(DEFAULT_IMAGE_TOOLS_DELAY_MS);
    expect(normalizeImageToolsDelayTime(12.6)).toBe(13);
  });

  it("normalizes pasted URLs and hostnames in the blocked-sites list", () => {
    expect(normalizeSiteHost("https://www.Figma.com/file/abc?x=1")).toBe("figma.com");
    expect(normalizeSiteHost("  WWW.Example.COM  ")).toBe("example.com");
    expect(normalizeSiteHost("localhost:3000")).toBe("localhost");
    expect(normalizeSiteHost(null)).toBe("");
    expect(
      normalizeImageToolsBlockedSites(["www.figma.com", "figma.com", "https://dribbble.com/x", 42, ""])
    ).toEqual(["figma.com", "dribbble.com"]);
    expect(normalizeImageToolsBlockedSites("not-an-array")).toEqual([]);
  });

  it("matches blocked hosts exactly and on subdomains", () => {
    expect(isImageToolsBlockedHost("figma.com", ["figma.com"])).toBe(true);
    expect(isImageToolsBlockedHost("www.figma.com", ["figma.com"])).toBe(true);
    expect(isImageToolsBlockedHost("app.figma.com", ["figma.com"])).toBe(true);
    expect(isImageToolsBlockedHost("notfigma.com", ["figma.com"])).toBe(false);
    expect(isImageToolsBlockedHost("example.com", [])).toBe(false);
  });

  it("adds and removes blocked sites without duplicates", () => {
    expect(addImageToolsBlockedSite([], "https://www.figma.com/x")).toEqual(["figma.com"]);
    expect(addImageToolsBlockedSite(["figma.com"], "figma.com")).toEqual(["figma.com"]);
    expect(removeImageToolsBlockedSite(["figma.com", "dribbble.com"], "www.figma.com")).toEqual([
      "dribbble.com",
    ]);
  });
});
