import { describe, expect, it } from "vitest";
import {
  captureBodyMatches,
  captureUrlMatches,
  getPageHookMatchPatterns,
  getSiteAdapter,
  getSpecializedSiteAdapter,
  hostMatchesSite,
  inferLanguageFromUrl,
  listSupportedSites,
  listSupportedSitesDetailed,
  normalizeHostname,
  resolveAutoEnable,
  VIDEO_SUBTITLE_REGION_KEYS,
  VIDEO_SUBTITLE_SITES,
  VIDEO_SUBTITLE_SITE_TYPE_KEYS,
} from "../../src/core/videoSubtitle/sites.js";

const SPECIALIZED_IDS = [
  "youtube",
  "netflix",
  "disneyplus",
  "udemy",
  "coursera",
  "bilibili",
  "hulu",
  "ted",
  "khanacademy",
  "teams",
  "zoom",
  "googlemeet",
];

describe("videoSubtitle sites — host matching", () => {
  it("matches YouTube www and mobile hosts", () => {
    expect(getSiteAdapter("www.youtube.com").id).toBe("youtube");
    expect(getSiteAdapter("m.youtube.com").id).toBe("youtube");
    expect(getSiteAdapter("WWW.YouTube.com.").id).toBe("youtube");
  });

  it("matches every specialized P2 host to its adapter", () => {
    expect(getSiteAdapter("www.netflix.com").id).toBe("netflix");
    expect(getSiteAdapter("www.disneyplus.com").id).toBe("disneyplus");
    expect(getSiteAdapter("www.udemy.com").id).toBe("udemy");
    expect(getSiteAdapter("www.coursera.org").id).toBe("coursera");
    expect(getSiteAdapter("www.bilibili.com").id).toBe("bilibili");
    expect(getSiteAdapter("www.hulu.com").id).toBe("hulu");
    expect(getSiteAdapter("www.ted.com").id).toBe("ted");
    expect(getSiteAdapter("www.khanacademy.org").id).toBe("khanacademy");
  });

  it("falls back to the generic HTML5 <track> adapter for any other host", () => {
    const adapter = getSiteAdapter("video.example.com");
    expect(adapter).toMatchObject({
      id: "generic-track",
      strategy: "textTracks",
      playerSelector: null,
      videoSelector: "video",
    });
    expect(adapter.nativeCaptionSelectors).toEqual([]);
    expect(getSpecializedSiteAdapter("video.example.com")).toBeNull();
    expect(getSpecializedSiteAdapter("music.youtube.com")).toBeNull();
    expect(getSpecializedSiteAdapter("evil-youtube.com")).toBeNull();
    expect(getSiteAdapter("evil-youtube.com").id).toBe("generic-track");
  });

  it("returns null only for empty hostnames", () => {
    expect(getSiteAdapter("")).toBeNull();
    expect(getSiteAdapter("   ")).toBeNull();
    expect(getSiteAdapter(null)).toBeNull();
    expect(getSiteAdapter(undefined)).toBeNull();
  });

  it("normalizes hostnames and checks exact host membership", () => {
    expect(normalizeHostname("  www.Example.com. ")).toBe("www.example.com");
    expect(hostMatchesSite("www.youtube.com", VIDEO_SUBTITLE_SITES[0])).toBe(true);
    expect(hostMatchesSite("youtube.com", VIDEO_SUBTITLE_SITES[0])).toBe(false);
  });
});

describe("videoSubtitle sites — registry metadata", () => {
  it("declares the P2 adapter fields on every specialized site", () => {
    for (const site of VIDEO_SUBTITLE_SITES) {
      expect(typeof site.id).toBe("string");
      expect(typeof site.labelKey).toBe("string");
      expect(typeof site.descriptionKey).toBe("string");
      expect(["video", "meeting"]).toContain(site.siteType);
      expect(Array.isArray(site.regions)).toBe(true);
      expect(site.regions.length).toBeGreaterThan(0);
      expect(["youtube", "hook", "textTracks", "meeting"]).toContain(site.strategy);
      expect(Array.isArray(site.matchPatterns)).toBe(true);
      expect(site.matchPatterns).toEqual(site.hosts.map((host) => `https://${host}/*`));
      expect(Array.isArray(site.nativeCaptionSelectors)).toBe(true);
      expect(Array.isArray(site.hosts)).toBe(true);
      for (const region of site.regions) {
        expect(Object.prototype.hasOwnProperty.call(VIDEO_SUBTITLE_REGION_KEYS, region)).toBe(true);
      }
      expect(Object.prototype.hasOwnProperty.call(VIDEO_SUBTITLE_SITE_TYPE_KEYS, site.siteType)).toBe(true);
    }
  });

  it("gives every hook site a capture rule with URL regexes and a format", () => {
    const hookSites = VIDEO_SUBTITLE_SITES.filter((site) => site.strategy === "hook");
    expect(hookSites.map((site) => site.id).sort()).toEqual(
      ["bilibili", "coursera", "disneyplus", "hulu", "netflix", "ted", "udemy"].sort()
    );
    for (const site of hookSites) {
      expect(site.capture && typeof site.capture === "object").toBe(true);
      expect(Array.isArray(site.capture.urls)).toBe(true);
      expect(site.capture.urls.length).toBeGreaterThan(0);
      expect(typeof site.capture.format).toBe("string");
      for (const source of site.capture.urls) {
        expect(() => new RegExp(source, "i")).not.toThrow();
      }
    }
  });

  it("keeps the YouTube capture path untouched (no generic capture rule)", () => {
    const youtube = getSpecializedSiteAdapter("www.youtube.com");
    expect(youtube.strategy).toBe("youtube");
    expect(youtube.capture).toBeNull();
  });

  it("keeps Khan Academy on textTracks and puts TED on hook VTT capture", () => {
    expect(getSiteAdapter("www.khanacademy.org").strategy).toBe("textTracks");
    expect(getSiteAdapter("www.khanacademy.org").capture).toBeNull();
    expect(getSiteAdapter("www.ted.com").strategy).toBe("hook");
    expect(getSiteAdapter("www.ted.com").capture.format).toBe("vtt");
    expect(captureUrlMatches(getSiteAdapter("www.ted.com"), "https://hls.ted.com/project_masters/698/subtitles/en/full.vtt?intro_master_id=9294")).toBe(true);
  });

  it("derives pageHook manifest matches from YouTube + hook sites only", () => {
    expect(getPageHookMatchPatterns()).toEqual([
      "https://www.youtube.com/*",
      "https://m.youtube.com/*",
      "https://www.netflix.com/*",
      "https://www.disneyplus.com/*",
      "https://www.udemy.com/*",
      "https://www.coursera.org/*",
      "https://www.bilibili.com/*",
      "https://www.hulu.com/*",
      "https://www.ted.com/*",
    ]);
    expect(getPageHookMatchPatterns()).not.toContain("<all_urls>");
  });

  it("lists every specialized site plus the generic track fallback for the options table", () => {
    const detailed = listSupportedSitesDetailed();
    expect(detailed.map((site) => site.id)).toEqual([...SPECIALIZED_IDS, "generic-track"]);
    for (const entry of detailed) {
      expect(typeof entry.labelKey).toBe("string");
      const isMeeting = entry.id === "teams" || entry.id === "zoom" || entry.id === "googlemeet";
      expect(entry.siteType).toBe(isMeeting ? "meeting" : "video");
      expect(Array.isArray(entry.regions)).toBe(true);
      expect(typeof entry.descriptionKey).toBe("string");
    }
    expect(detailed[detailed.length - 1]).toMatchObject({ id: "generic-track", generic: true, hosts: [] });
    expect(listSupportedSites()).toEqual(detailed.map(({ id, labelKey }) => ({ id, labelKey })));
  });
});

describe("videoSubtitle sites — capture rules", () => {
  it("matches Netflix timedtext / TTML URLs and accepts TTML bodies only", () => {
    const netflix = getSiteAdapter("www.netflix.com");
    expect(captureUrlMatches(netflix, "https://www.netflix.com/api/timedtext?v=1&t=abc")).toBe(true);
    expect(captureUrlMatches(netflix, "https://www.netflix.com/range/0-123.ttml")).toBe(true);
    expect(captureUrlMatches(netflix, "https://www.netflix.com/media/123.mpd")).toBe(false);
    expect(
      captureBodyMatches(netflix, '<?xml version="1.0"?><tt xmlns="http://www.w3.org/ns/ttml"><body></body></tt>', "")
    ).toBe(true);
    expect(captureBodyMatches(netflix, "WEBVTT\n\n00:00.000 --> 00:01.000\nhi", "")).toBe(false);
  });

  it("matches Bilibili hdslb subtitle JSON URLs and body[] payloads", () => {
    const bilibili = getSiteAdapter("www.bilibili.com");
    expect(captureUrlMatches(bilibili, "https://aisubtitle.hdslb.com/bfs/ai_subtitle/prod/123.json")).toBe(true);
    expect(captureUrlMatches(bilibili, "https://i0.hdslb.com/bfs/subtitle/abc.json")).toBe(true);
    expect(captureUrlMatches(bilibili, "https://api.bilibili.com/x/web-interface/view?bvid=1")).toBe(false);
    expect(captureBodyMatches(bilibili, '{"body":[{"from":0,"to":1,"content":"hi"}]}', "application/json")).toBe(true);
    expect(captureBodyMatches(bilibili, '{"code":0,"data":{}}', "application/json")).toBe(false);
  });

  it("accepts VTT payloads for Coursera/Hulu and cue JSON for Disney+/Udemy", () => {
    const vttBody = "WEBVTT\n\n00:00.000 --> 00:01.000\nhi";
    for (const host of ["www.coursera.org", "www.hulu.com"]) {
      const site = getSiteAdapter(host);
      expect(captureUrlMatches(site, "https://cdn.example.com/subs/en.vtt?token=1")).toBe(true);
      expect(captureBodyMatches(site, vttBody, "text/vtt")).toBe(true);
      expect(captureBodyMatches(site, "<html>nope</html>", "text/html")).toBe(false);
    }
    for (const host of ["www.disneyplus.com", "www.udemy.com"]) {
      const site = getSiteAdapter(host);
      const body = JSON.stringify({ cues: [{ start: 0, end: 1, text: "hi" }] });
      expect(captureBodyMatches(site, body, "application/json")).toBe(true);
      expect(captureBodyMatches(site, '{"status":"ok"}', "application/json")).toBe(false);
    }
  });

  it("never matches captured responses for adapters without a capture rule", () => {
    expect(captureUrlMatches(getSiteAdapter("www.youtube.com"), "https://www.youtube.com/api/timedtext?v=1")).toBe(false);
    expect(captureUrlMatches(getSiteAdapter("www.khanacademy.org"), "https://example.com/en.vtt")).toBe(false);
    expect(captureUrlMatches(getSiteAdapter("video.example.com"), "https://example.com/en.vtt")).toBe(false);
    expect(captureBodyMatches(null, "WEBVTT", "text/vtt")).toBe(false);
  });
});

describe("videoSubtitle sites — language inference from captured URLs", () => {
  it("reads common language query parameters", () => {
    expect(inferLanguageFromUrl("https://www.netflix.com/api/timedtext?lang=zh-CN&t=1")).toBe("zh-CN");
    expect(inferLanguageFromUrl("https://example.com/subs.json?language=fr")).toBe("fr");
    expect(inferLanguageFromUrl("https://example.com/subs.vtt?lan=en&other=1")).toBe("en");
    expect(inferLanguageFromUrl("https://example.com/subs.vtt?loc=de-DE")).toBe("de-DE");
    expect(inferLanguageFromUrl("https://example.com/subs.vtt")).toBe("");
    expect(inferLanguageFromUrl("not a url")).toBe("");
    expect(inferLanguageFromUrl(null)).toBe("");
  });

  it("survives malformed percent-encoding", () => {
    expect(inferLanguageFromUrl("https://example.com/subs.vtt?lang=%E0%A4%A")).toBe("%E0%A4%A");
  });
});

describe("videoSubtitle sites — resolveAutoEnable", () => {
  const base = {
    videoSubtitleEnabled: true,
    videoSubtitleAutoEnable: true,
    videoSubtitleYoutubeAutoEnable: true,
    videoSubtitleSiteOverrides: {},
  };

  it("requires the master switch even when a site override is on", () => {
    expect(
      resolveAutoEnable({
        siteId: "netflix",
        hostname: "www.netflix.com",
        config: { ...base, videoSubtitleEnabled: false, videoSubtitleSiteOverrides: { "www.netflix.com": true } },
      })
    ).toBe(false);
  });

  it("follows the global auto-enable switch when no override is set", () => {
    expect(resolveAutoEnable({ siteId: "netflix", hostname: "www.netflix.com", config: base })).toBe(true);
    expect(
      resolveAutoEnable({ siteId: "netflix", hostname: "www.netflix.com", config: { ...base, videoSubtitleAutoEnable: false } })
    ).toBe(false);
  });

  it("lets an explicit per-host override win over the global auto-enable policy", () => {
    expect(
      resolveAutoEnable({
        siteId: "netflix",
        hostname: "www.netflix.com",
        config: { ...base, videoSubtitleAutoEnable: false, videoSubtitleSiteOverrides: { "www.netflix.com": true } },
      })
    ).toBe(true);
    expect(
      resolveAutoEnable({
        siteId: "netflix",
        hostname: "www.netflix.com",
        config: { ...base, videoSubtitleAutoEnable: true, videoSubtitleSiteOverrides: { "www.netflix.com": false } },
      })
    ).toBe(false);
  });

  it("ignores non-boolean or unrelated override entries and normalizes the hostname", () => {
    expect(
      resolveAutoEnable({
        siteId: "netflix",
        hostname: "WWW.Netflix.com.",
        config: { ...base, videoSubtitleAutoEnable: false, videoSubtitleSiteOverrides: { "www.netflix.com": "yes" } },
      })
    ).toBe(false);
    expect(
      resolveAutoEnable({
        siteId: "netflix",
        hostname: "www.netflix.com",
        config: { ...base, videoSubtitleAutoEnable: false, videoSubtitleSiteOverrides: { "www.other.com": true } },
      })
    ).toBe(false);
  });

  it("keeps the YouTube-specific switch working only for YouTube without an override", () => {
    const config = { ...base, videoSubtitleYoutubeAutoEnable: false };
    expect(resolveAutoEnable({ siteId: "youtube", hostname: "www.youtube.com", config, isYouTube: true })).toBe(false);
    expect(resolveAutoEnable({ siteId: "youtube", hostname: "m.youtube.com", config, isYouTube: true })).toBe(false);
    expect(resolveAutoEnable({ siteId: "netflix", hostname: "www.netflix.com", config, isYouTube: false })).toBe(true);
    expect(
      resolveAutoEnable({
        siteId: "youtube",
        hostname: "www.youtube.com",
        config: { ...config, videoSubtitleSiteOverrides: { "www.youtube.com": true } },
        isYouTube: true,
      })
    ).toBe(true);
  });

  it("accepts a config object exposing get()", () => {
    const config = { get: (key) => base[key] };
    expect(resolveAutoEnable({ siteId: "netflix", hostname: "www.netflix.com", config })).toBe(true);
  });

  it("auto-enables meeting sites by default, gated by videoSubtitleMeetingAutoEnable", () => {
    expect(getSiteAdapter("meet.google.com").id).toBe("googlemeet");
    expect(resolveAutoEnable({ siteId: "googlemeet", hostname: "meet.google.com", config: base })).toBe(true);
    expect(
      resolveAutoEnable({
        siteId: "googlemeet",
        hostname: "meet.google.com",
        config: { ...base, videoSubtitleMeetingAutoEnable: false },
      })
    ).toBe(false);
    expect(
      resolveAutoEnable({
        siteId: "teams",
        hostname: "teams.microsoft.com",
        config: { ...base, videoSubtitleMeetingAutoEnable: false },
      })
    ).toBe(false);
    expect(
      resolveAutoEnable({
        siteId: "zoom",
        hostname: "app.zoom.us",
        config: { ...base, videoSubtitleAutoEnable: false },
      })
    ).toBe(true);
    expect(
      resolveAutoEnable({
        siteId: "teams",
        hostname: "teams.microsoft.com",
        config: { ...base, videoSubtitleEnabled: false },
      })
    ).toBe(false);
  });

  it("lets a per-host override win over the meeting auto-enable switch", () => {
    expect(
      resolveAutoEnable({
        siteId: "googlemeet",
        hostname: "meet.google.com",
        config: {
          ...base,
          videoSubtitleMeetingAutoEnable: false,
          videoSubtitleSiteOverrides: { "meet.google.com": true },
        },
      })
    ).toBe(true);
    expect(
      resolveAutoEnable({
        siteId: "googlemeet",
        hostname: "meet.google.com",
        config: {
          ...base,
          videoSubtitleMeetingAutoEnable: true,
          videoSubtitleSiteOverrides: { "meet.google.com": false },
        },
      })
    ).toBe(false);
  });
});

describe("videoSubtitle sites — meeting adapters (P3)", () => {
  it("registers Teams, Zoom and Google Meet with DOM caption selectors and no pageHook capture", () => {
    const expectations = [
      ["teams.microsoft.com", "teams"],
      ["teams.live.com", "teams"],
      ["app.zoom.us", "zoom"],
      ["zoom.us", "zoom"],
      ["meet.google.com", "googlemeet"],
    ];
    for (const [hostname, id] of expectations) {
      const adapter = getSiteAdapter(hostname);
      expect(adapter.id, hostname).toBe(id);
      expect(adapter.strategy).toBe("meeting");
      expect(adapter.capture).toBeNull();
      expect(adapter.captionSelectors.length).toBeGreaterThan(0);
      expect(adapter.nativeCaptionSelectors.length).toBeGreaterThan(0);
      expect(adapter.labelKey).toMatch(/^videoSubtitleSite/);
      expect(adapter.descriptionKey).toMatch(/^videoSubtitleSiteDesc/);
    }
    expect(VIDEO_SUBTITLE_SITE_TYPE_KEYS.meeting).toBe("videoSubtitleSiteTypeMeeting");
  });

  it("keeps meeting hosts out of the MAIN-world pageHook manifest matches", () => {
    const patterns = getPageHookMatchPatterns();
    expect(patterns).not.toContain("https://meet.google.com/*");
    expect(patterns).not.toContain("https://teams.microsoft.com/*");
    expect(patterns).not.toContain("https://app.zoom.us/*");
  });
});
