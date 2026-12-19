import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { getPageHookMatchPatterns, getSiteAdapter, VIDEO_SUBTITLE_SITES } from "../../src/core/videoSubtitle/sites.js";

const ROOT = path.resolve(__dirname, "../..");
const require = createRequire(import.meta.url);
const variant = require(path.join(ROOT, "scripts/manifest-variant.js"));
const raw = readFileSync(path.join(ROOT, "src/manifest.json"), "utf8");

function pageHookEntry(manifest) {
  return manifest.content_scripts.find((entry) => (entry.js || []).some((file) => file.includes("videoSubtitle/pageHook.js")));
}

describe("manifest — video subtitle page hook (plan 148 P2)", () => {
  const chrome = variant.buildManifest(raw, "chrome");
  const firefox = variant.buildManifest(raw, "firefox");
  const entry = pageHookEntry(chrome);

  it("declares exactly one MAIN-world pageHook content script at document_start", () => {
    expect(entry).toBeTruthy();
    expect(entry.world).toBe("MAIN");
    expect(entry.run_at).toBe("document_start");
    expect(entry.all_frames).toBe(true);
    expect(entry.js).toEqual(["/videoSubtitle/pageHook.js"]);
  });

  it("matches exactly the YouTube + hook-site hosts derived from the adapter registry", () => {
    expect(entry.matches).toEqual(getPageHookMatchPatterns());
    expect(entry.matches).not.toContain("<all_urls>");
    for (const site of VIDEO_SUBTITLE_SITES) {
      const hookSite = site.strategy === "youtube" || site.strategy === "hook";
      for (const pattern of site.matchPatterns) {
        expect(entry.matches.includes(pattern)).toBe(hookSite);
      }
    }
    for (const host of ["www.khanacademy.org", "video.example.com"]) {
      const site = getSiteAdapter(host);
      expect(site.strategy).toBe("textTracks");
      expect(entry.matches.some((pattern) => pattern.includes(host))).toBe(false);
    }
    expect(entry.matches).toContain("https://www.ted.com/*");
    expect(getSiteAdapter("www.ted.com").strategy).toBe("hook");
  });

  it("keeps the same matches in the Firefox manifest (world preserved)", () => {
    const ffEntry = pageHookEntry(firefox);
    expect(ffEntry).toBeTruthy();
    expect(ffEntry.matches).toEqual(entry.matches);
    expect(ffEntry.world).toBe("MAIN");
    expect(ffEntry.run_at).toBe("document_start");
  });
});
