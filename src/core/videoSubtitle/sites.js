/**
 * Video subtitle site adapter registry (plan 148 P1/P2).
 *
 * Pure data + host matching. No host APIs (lint:core-boundary).
 * Every site entry carries everything the content controller needs:
 *   - hosts: exact hostnames the manifest content script matches
 *   - playerSelector: element that owns the overlay (fullscreen target); may be
 *     null for the generic <track> adapter, which mounts on the video's parent
 *   - nativeCaptionSelectors: platform caption selectors hidden while active
 *   - strategy: "youtube" (pageHook metadata + timedtext bridge) |
 *     "hook" (pageHook capture rules + captured responses) |
 *     "textTracks" (HTML5 <video>.textTracks, no pageHook)
 *   - capture: hook capture rule ({ urls, format, contentTypes }) or null
 *   - siteType / regions / labelKey / descriptionKey: options display metadata
 *   - matchPatterns: manifest matches derived from `hosts`
 */

export const VIDEO_SUBTITLE_SITE_TYPE_KEYS = Object.freeze({
  video: "videoSubtitleSiteTypeVideo",
  meeting: "videoSubtitleSiteTypeMeeting",
});

export const VIDEO_SUBTITLE_REGION_KEYS = Object.freeze({
  global: "videoSubtitleRegionGlobal",
  us: "videoSubtitleRegionUs",
  cn: "videoSubtitleRegionCn",
});

const RAW_SITES = [
  {
    id: "youtube",
    labelKey: "videoSubtitleSiteYouTube",
    descriptionKey: "videoSubtitleSiteDescYouTube",
    siteType: "video",
    regions: ["global"],
    hosts: ["www.youtube.com", "m.youtube.com"],
    playerSelector: "#movie_player",
    videoSelector: "video",
    nativeCaptionSelectors: [
      ".ytp-caption-window-container",
      ".ytp-caption-window-container *",
    ],
    defaultLanguage: "en",
    strategy: "youtube",
    capture: null,
  },
  {
    id: "netflix",
    labelKey: "videoSubtitleSiteNetflix",
    descriptionKey: "videoSubtitleSiteDescNetflix",
    siteType: "video",
    regions: ["global"],
    hosts: ["www.netflix.com"],
    playerSelector: ".watch-video, .VideoContainer",
    videoSelector: "video",
    nativeCaptionSelectors: [
      ".player-timedtext",
      ".player-timedtext-text-container",
      ".player-timedtext-text-container span",
    ],
    defaultLanguage: "en",
    strategy: "hook",
    capture: {
      urls: ["/api/timedtext", "/timedtext(?:[/?#]|$)", "\\.(?:ttml|dfxp|xml)(?:[?#]|$)"],
      format: "ttml",
      contentTypes: ["application/ttml+xml", "application/dfxp+xml", "application/xml", "text/xml"],
    },
  },
  {
    id: "disneyplus",
    labelKey: "videoSubtitleSiteDisneyPlus",
    descriptionKey: "videoSubtitleSiteDescDisneyPlus",
    siteType: "video",
    regions: ["global"],
    hosts: ["www.disneyplus.com"],
    playerSelector: ".btm-media-player, .dss-media-player-container, #hudson-wrapper",
    videoSelector: "video",
    nativeCaptionSelectors: [
      ".dss-subtitle-renderer-cue-text",
      ".dss-subtitle-renderer-wrapper",
      ".dss-subtitle-renderer",
    ],
    defaultLanguage: "en",
    strategy: "hook",
    capture: {
      urls: ["/subtitles?(?:[/?#]|$)", "subtitle[^/]*\\.json(?:[?#]|$)", "\\.vtt(?:[?#]|$)"],
      format: "cue-json",
      contentTypes: ["application/json", "text/vtt"],
    },
  },
  {
    id: "udemy",
    labelKey: "videoSubtitleSiteUdemy",
    descriptionKey: "videoSubtitleSiteDescUdemy",
    siteType: "video",
    regions: ["global"],
    hosts: ["www.udemy.com"],
    playerSelector: ".video-player--container, [data-purpose='video-player']",
    videoSelector: "video",
    nativeCaptionSelectors: [
      ".vjs-text-track-display",
      ".captions-display--captions-container",
    ],
    defaultLanguage: "en",
    strategy: "hook",
    capture: {
      urls: ["/captions?(?:[/?#]|$)", "/transcript(?:[/?#]|$)", "/api-2\\.0/[^?#]*caption"],
      format: "cue-json",
      contentTypes: ["application/json"],
    },
  },
  {
    id: "coursera",
    labelKey: "videoSubtitleSiteCoursera",
    descriptionKey: "videoSubtitleSiteDescCoursera",
    siteType: "video",
    regions: ["global"],
    hosts: ["www.coursera.org"],
    playerSelector: ".rc-VideoPlayer, .video-main-player-container, .c-video-player",
    videoSelector: "video",
    nativeCaptionSelectors: [
      ".rc-VideoCaptions",
      ".rc-VideoPlayer-captions",
      ".video-captions",
    ],
    defaultLanguage: "en",
    strategy: "hook",
    capture: {
      urls: ["\\.vtt(?:[?#]|$)", "/subtitles?(?:[/?#]|$)", "/captions?(?:[/?#]|$)"],
      format: "vtt",
      contentTypes: ["text/vtt"],
    },
  },
  {
    id: "bilibili",
    labelKey: "videoSubtitleSiteBilibili",
    descriptionKey: "videoSubtitleSiteDescBilibili",
    siteType: "video",
    regions: ["cn"],
    hosts: ["www.bilibili.com"],
    playerSelector: "#bilibili-player, .bpx-player-container, .bpx-player-video-wrap",
    videoSelector: "video",
    nativeCaptionSelectors: [
      ".bpx-player-subtitle-panel-text",
      ".bpx-player-subtitle-panel",
      ".bilibili-player-subtitle",
    ],
    defaultLanguage: "zh-CN",
    strategy: "hook",
    capture: {
      urls: ["aisubtitle\\.hdslb\\.com", "/bfs/(?:ai_)?subtitle/"],
      format: "bilibili",
      contentTypes: ["application/json"],
    },
  },
  {
    id: "hulu",
    labelKey: "videoSubtitleSiteHulu",
    descriptionKey: "videoSubtitleSiteDescHulu",
    siteType: "video",
    regions: ["us"],
    hosts: ["www.hulu.com"],
    playerSelector: "#video-player, .hulu-player, [data-testid='video-player']",
    videoSelector: "video",
    nativeCaptionSelectors: [
      ".hulu-player-captions",
      ".player-captions",
      ".hulu-captions",
    ],
    defaultLanguage: "en",
    strategy: "hook",
    capture: {
      urls: ["\\.vtt(?:[?#]|$)", "/subtitles?(?:[/?#]|$)", "/captions?(?:[/?#]|$)"],
      format: "vtt",
      contentTypes: ["text/vtt"],
    },
  },
  {
    id: "ted",
    labelKey: "videoSubtitleSiteTed",
    descriptionKey: "videoSubtitleSiteDescTed",
    siteType: "video",
    regions: ["global"],
    hosts: ["www.ted.com"],
    playerSelector: ".video-player, .video-container, .player-wrapper",
    videoSelector: "video",
    nativeCaptionSelectors: [],
    defaultLanguage: "en",
    strategy: "hook",
    capture: {
      urls: ["hls\\.ted\\.com/[^?#]*\\.vtt(?:[?#]|$)", "\\.vtt(?:[?#]|$)"],
      format: "vtt",
      contentTypes: ["text/vtt"],
    },
  },
  {
    id: "khanacademy",
    labelKey: "videoSubtitleSiteKhanAcademy",
    descriptionKey: "videoSubtitleSiteDescKhanAcademy",
    siteType: "video",
    regions: ["global"],
    hosts: ["www.khanacademy.org"],
    playerSelector: ".video-player, .ka-video-player, #video-player",
    videoSelector: "video",
    nativeCaptionSelectors: [],
    defaultLanguage: "en",
    strategy: "textTracks",
    capture: null,
  },
  {
    id: "teams",
    labelKey: "videoSubtitleSiteTeams",
    descriptionKey: "videoSubtitleSiteDescTeams",
    siteType: "meeting",
    regions: ["global"],
    hosts: ["teams.microsoft.com", "teams.live.com"],
    playerSelector: null,
    videoSelector: "",
    nativeCaptionSelectors: [
      '[data-tid="closed-caption-text"]',
      '[data-tid="closed-caption-renderer"]',
      ".fui-Captions",
    ],
    captionSelectors: [
      '[data-tid="closed-caption-text"]',
      '[data-tid="closed-caption-renderer"]',
      ".fui-Captions",
    ],
    defaultLanguage: "en",
    strategy: "meeting",
    capture: null,
  },
  {
    id: "zoom",
    labelKey: "videoSubtitleSiteZoom",
    descriptionKey: "videoSubtitleSiteDescZoom",
    siteType: "meeting",
    regions: ["global"],
    hosts: ["app.zoom.us", "zoom.us", "www.zoom.us"],
    playerSelector: null,
    videoSelector: "",
    nativeCaptionSelectors: [
      ".live-transcription-subtitle",
      ".live-transcription-subtitle__box",
      ".live-transcription-subtitle__content",
    ],
    captionSelectors: [
      ".live-transcription-subtitle",
      ".live-transcription-subtitle__box",
      ".live-transcription-subtitle__content",
    ],
    defaultLanguage: "en",
    strategy: "meeting",
    capture: null,
  },
  {
    id: "googlemeet",
    labelKey: "videoSubtitleSiteGoogleMeet",
    descriptionKey: "videoSubtitleSiteDescGoogleMeet",
    siteType: "meeting",
    regions: ["global"],
    hosts: ["meet.google.com"],
    playerSelector: null,
    videoSelector: "",
    nativeCaptionSelectors: ['[jsname="tgaKEf"]', '[jsname="zNcFUd"]', ".aG9OQb"],
    captionSelectors: ['[jsname="tgaKEf"]', '[jsname="zNcFUd"]', ".aG9OQb"],
    defaultLanguage: "en",
    strategy: "meeting",
    capture: null,
  },
];

function buildMatchPatterns(hosts) {
  return hosts.map((host) => `https://${host}/*`);
}

export const VIDEO_SUBTITLE_SITES = Object.freeze(
  RAW_SITES.map((site) =>
    Object.freeze({
      ...site,
      hosts: Object.freeze(site.hosts.slice()),
      regions: Object.freeze(site.regions.slice()),
      nativeCaptionSelectors: Object.freeze(site.nativeCaptionSelectors.slice()),
      captionSelectors: Object.freeze(Array.isArray(site.captionSelectors) ? site.captionSelectors.slice() : []),
      matchPatterns: Object.freeze(buildMatchPatterns(site.hosts)),
      capture: site.capture ? Object.freeze({ ...site.capture, urls: Object.freeze(site.capture.urls.slice()) }) : null,
    })
  )
);

/** Generic HTML5 <track> fallback adapter (matches any other non-empty hostname). */
export const GENERIC_TRACK_ADAPTER = Object.freeze({
  id: "generic-track",
  labelKey: "videoSubtitleSiteGeneric",
  descriptionKey: "videoSubtitleSiteDescGeneric",
  siteType: "video",
  regions: Object.freeze(["global"]),
  hosts: Object.freeze([]),
  playerSelector: null,
  videoSelector: "video",
  nativeCaptionSelectors: Object.freeze([]),
  defaultLanguage: "",
  strategy: "textTracks",
  capture: null,
  matchPatterns: Object.freeze([]),
  generic: true,
});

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

/** Resolve only specialized (non-generic) adapters, or null when unsupported. */
export function getSpecializedSiteAdapter(hostname) {
  const host = normalizeHostname(hostname);
  if (!host) return null;
  return VIDEO_SUBTITLE_SITES.find((site) => hostMatchesSite(host, site)) || null;
}

/**
 * Resolve the site adapter for a hostname. Specialized adapters win; any
 * other non-empty hostname falls back to the generic HTML5 <track> adapter.
 * Empty hostnames return null.
 */
export function getSiteAdapter(hostname) {
  const host = normalizeHostname(hostname);
  if (!host) return null;
  return getSpecializedSiteAdapter(host) || GENERIC_TRACK_ADAPTER;
}

/** Static display list (id + labelKey) for backwards compatibility. */
export function listSupportedSites() {
  return listSupportedSitesDetailed().map(({ id, labelKey }) => ({ id, labelKey }));
}

/**
 * Detailed display list for the options supported-sites table and the
 * per-site auto-enable override list. Includes the generic track fallback as
 * the last entry (`generic: true`, no hosts).
 */
export function listSupportedSitesDetailed() {
  return [
    ...VIDEO_SUBTITLE_SITES.map((site) => ({
      id: site.id,
      labelKey: site.labelKey,
      descriptionKey: site.descriptionKey,
      siteType: site.siteType,
      regions: site.regions.slice(),
      strategy: site.strategy,
      hosts: site.hosts.slice(),
      generic: false,
    })),
    {
      id: GENERIC_TRACK_ADAPTER.id,
      labelKey: GENERIC_TRACK_ADAPTER.labelKey,
      descriptionKey: GENERIC_TRACK_ADAPTER.descriptionKey,
      siteType: GENERIC_TRACK_ADAPTER.siteType,
      regions: GENERIC_TRACK_ADAPTER.regions.slice(),
      strategy: GENERIC_TRACK_ADAPTER.strategy,
      hosts: [],
      generic: true,
    },
  ];
}

/** Manifest matches for the MAIN-world page hook (YouTube + hook sites only). */
export function getPageHookMatchPatterns() {
  const out = [];
  for (const site of VIDEO_SUBTITLE_SITES) {
    if (site.strategy !== "youtube" && site.strategy !== "hook") continue;
    for (const pattern of site.matchPatterns) {
      if (!out.includes(pattern)) out.push(pattern);
    }
  }
  return out;
}

function readConfigValue(config, key) {
  if (config && typeof config.get === "function") return config.get(key);
  if (config && typeof config === "object") return config[key];
  return undefined;
}

/**
 * Decide whether subtitles should auto-enable for this page (plan 148 P2).
 *
 * Priority:
 *   1. `videoSubtitleEnabled` must be true (master switch; overrides cannot
 *      turn subtitles on while the master switch is off).
 *   2. An explicit per-host boolean in `videoSubtitleSiteOverrides` wins over
 *      the global auto-enable policy (true = on, false = off; unset = follow
 *      the global switch).
 *   3. YouTube keeps honouring `videoSubtitleYoutubeAutoEnable` when no
 *      per-host override is set.
 *   4. Otherwise `videoSubtitleAutoEnable` decides (default true).
 */
export function resolveAutoEnable({ siteId, hostname, config, isYouTube } = {}) {
  if (readConfigValue(config, "videoSubtitleEnabled") !== true) return false;
  const host = normalizeHostname(hostname);
  const overrides = readConfigValue(config, "videoSubtitleSiteOverrides");
  if (
    host &&
    overrides &&
    typeof overrides === "object" &&
    Object.prototype.hasOwnProperty.call(overrides, host) &&
    typeof overrides[host] === "boolean"
  ) {
    return overrides[host];
  }
  const youtube = isYouTube === true || siteId === "youtube";
  if (youtube && readConfigValue(config, "videoSubtitleYoutubeAutoEnable") === false) return false;
  const site =
    (siteId && VIDEO_SUBTITLE_SITES.find((entry) => entry.id === siteId)) ||
    (host ? getSpecializedSiteAdapter(host) : null);
  if (site && site.strategy === "meeting") {
    return readConfigValue(config, "videoSubtitleMeetingAutoEnable") !== false;
  }
  if (readConfigValue(config, "videoSubtitleAutoEnable") === false) return false;
  return true;
}

/** Whether a request URL matches the adapter's capture rule. */
export function captureUrlMatches(adapter, url) {
  if (!adapter || !adapter.capture || !Array.isArray(adapter.capture.urls)) return false;
  const target = String(url || "");
  if (!target) return false;
  for (const source of adapter.capture.urls) {
    try {
      if (new RegExp(source, "i").test(target)) return true;
    } catch (_) {
      /* invalid rule pattern — never break the hook */
    }
  }
  return false;
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function cueArrayFromJson(data) {
  if (Array.isArray(data)) return data;
  if (!isPlainObject(data)) return null;
  for (const key of ["body", "cues", "subtitles", "captions", "results", "segments", "items"]) {
    if (Array.isArray(data[key])) return data[key];
  }
  if (isPlainObject(data.data)) {
    for (const key of ["body", "cues", "subtitles", "captions", "results", "segments", "items"]) {
      if (Array.isArray(data.data[key])) return data.data[key];
    }
  }
  return null;
}

function looksLikeCueJson(body) {
  let data;
  try {
    data = JSON.parse(String(body || ""));
  } catch (_) {
    return false;
  }
  const list = cueArrayFromJson(data);
  if (!list || list.length === 0) return false;
  return list.some(
    (item) =>
      item &&
      typeof item === "object" &&
      (typeof item.text === "string" ||
        typeof item.content === "string" ||
        typeof item.caption === "string" ||
        typeof item.value === "string")
  );
}

/**
 * Whether a captured response body matches the adapter's expected format
 * (URL regex + Content-Type / magic bytes). Keeps the pageHook thin and
 * prevents unrelated JSON/XML responses from being forwarded as subtitles.
 */
export function captureBodyMatches(adapter, body, contentType) {
  if (!adapter || !adapter.capture) return false;
  const rule = adapter.capture;
  const text = String(body || "");
  if (!text) return false;
  const trimmed = text.trimStart();
  if (rule.format === "ttml") return /<tt(?:\s|:|>)/i.test(trimmed) || /<p\b[^>]*\bbegin\s*=/i.test(trimmed);
  if (rule.format === "vtt") return /^WEBVTT/.test(trimmed) || trimmed.includes("-->");
  if (rule.format === "bilibili") return trimmed.startsWith("{") && /"body"\s*:/.test(trimmed) && looksLikeCueJson(trimmed);
  if (rule.format === "cue-json") return looksLikeCueJson(trimmed);
  if (rule.format === "json3") return trimmed.startsWith("{") || trimmed.startsWith("[");
  return Boolean(contentType) && Array.isArray(rule.contentTypes) && rule.contentTypes.length > 0;
}

/**
 * Infer a subtitle language code from common query parameters in a captured
 * subtitle URL (`lang`, `language`, `lan`, `loc`, `culture`). Returns "" when
 * none is present.
 */
export function inferLanguageFromUrl(url) {
  const target = String(url || "");
  if (!target) return "";
  const match = /[?&](?:lang|language|lan|loc|culture)=([^&#]*)/i.exec(target);
  if (!match) return "";
  const raw = match[1] || "";
  if (!raw) return "";
  try {
    return decodeURIComponent(raw.replace(/\+/g, " ")).trim();
  } catch (_) {
    return raw.trim();
  }
}
