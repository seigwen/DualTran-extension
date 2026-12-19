import { describe, expect, it } from "vitest";
import {
  getSiteAdapter,
  hostMatchesSite,
  listSupportedSites,
  normalizeHostname,
  VIDEO_SUBTITLE_SITES,
} from "../../src/core/videoSubtitle/sites.js";

describe("videoSubtitle sites — host matching", () => {
  it("matches YouTube www and mobile hosts only", () => {
    expect(getSiteAdapter("www.youtube.com").id).toBe("youtube");
    expect(getSiteAdapter("m.youtube.com").id).toBe("youtube");
    expect(getSiteAdapter("WWW.YouTube.com.").id).toBe("youtube");
  });

  it("rejects unsupported hosts including lookalikes", () => {
    expect(getSiteAdapter("music.youtube.com")).toBeNull();
    expect(getSiteAdapter("evil-youtube.com")).toBeNull();
    expect(getSiteAdapter("youtube.com")).toBeNull();
    expect(getSiteAdapter("")).toBeNull();
    expect(getSiteAdapter(null)).toBeNull();
  });

  it("normalizes hostnames and exposes the static support list", () => {
    expect(normalizeHostname("  www.Example.com. ")).toBe("www.example.com");
    expect(hostMatchesSite("www.youtube.com", VIDEO_SUBTITLE_SITES[0])).toBe(true);
    expect(listSupportedSites()).toEqual([{ id: "youtube", labelKey: "videoSubtitleSiteYouTube" }]);
  });
});
