/**
 * Video subtitle site adapter registry (plan 148 P1).
 *
 * Pure data + host matching. No host APIs (lint:core-boundary).
 * Every site entry carries everything the content controller needs:
 *   - hosts: exact hostnames the manifest content script matches
 *   - playerSelector: element that owns the overlay (fullscreen target)
 *   - nativeCaptionSelectors: platform caption selectors hidden while active
 */

export const VIDEO_SUBTITLE_SITES = Object.freeze([
  {
    id: "youtube",
    labelKey: "videoSubtitleSiteYouTube",
    hosts: ["www.youtube.com", "m.youtube.com"],
    playerSelector: "#movie_player",
    videoSelector: "video",
    nativeCaptionSelectors: [
      ".ytp-caption-window-container",
      ".ytp-caption-window-container *",
    ],
    defaultLanguage: "en",
  },
]);

/** Normalize a location.hostname for adapter lookup. */
export function normalizeHostname(hostname) {
  return String(hostname || "").trim().toLowerCase().replace(/\.$/, "");
}

/** Exact hostname match against a site adapter. */
export function hostMatchesSite(hostname, site) {
  const host = normalizeHostname(hostname);
  if (!host || !site || !Array.isArray(site.hosts)) return false;
  return site.hosts.includes(host);
}

/** Resolve the site adapter for a hostname, or null when unsupported. */
export function getSiteAdapter(hostname) {
  return VIDEO_SUBTITLE_SITES.find((site) => hostMatchesSite(hostname, site)) || null;
}

/** Static display list for the options "supported sites" section. */
export function listSupportedSites() {
  return VIDEO_SUBTITLE_SITES.map((site) => ({ id: site.id, labelKey: site.labelKey }));
}
