/**
 * Built-in manga/comic site list (plan 152 P1).
 *
 * Static, curated list of ~50 common manga/comic readers where the page-level
 * manga entry button is shown. It only decides WHERE the entry button appears;
 * every other site still has the image quick button, context menu and hover
 * shortcut. Pure, host-free (lint:core-boundary).
 */

import { findAutoAdaptRule, normalizeAutoAdaptRules } from "./autoAdapt.js";
import { normalizeSiteReferer } from "./refererRules.js";

export const MANGA_SITE_TYPES = Object.freeze(["manga", "manhwa", "manhua", "comic", "webtoon"]);
export const MANGA_SITE_REGIONS = Object.freeze(["jp", "kr", "cn", "en", "global"]);

export const MANGA_SITE_TYPE_KEYS = Object.freeze({
  manga: "imageSiteTypeManga",
  manhwa: "imageSiteTypeManhwa",
  manhua: "imageSiteTypeManhua",
  comic: "imageSiteTypeComic",
  webtoon: "imageSiteTypeWebtoon",
});

export const MANGA_SITE_REGION_KEYS = Object.freeze({
  jp: "imageSiteRegionJp",
  kr: "imageSiteRegionKr",
  cn: "imageSiteRegionCn",
  en: "imageSiteRegionEn",
  global: "imageSiteRegionGlobal",
});

/**
 * Curated manga/comic sites. `hosts` are matched exactly or as a parent
 * domain (see `matchesMangaSiteHost`).
 *
 * @type {ReadonlyArray<{id:string,name:string,hosts:ReadonlyArray<string>,type:string,region:string}>}
 */
export const MANGA_SITES = Object.freeze([
  {
    id: "pixiv",
    name: "Pixiv",
    hosts: ["pixiv.net"],
    type: "manga",
    region: "jp",
    kind: "manga",
    imageSelectors: "img, canvas[data-dualtran-canvas]",
    refreshSelectors: "a[rel='next'], a[href*='/artworks/']",
    // i.pximg.net rejects hot-link requests without a pixiv.net Referer.
    referer: "https://www.pixiv.net/",
  },
  { id: "mangaplus", name: "MANGA Plus", hosts: ["mangaplus.shueisha.co.jp"], type: "manga", region: "jp" },
  { id: "shonenjumpplus", name: "Shonen Jump+", hosts: ["shonenjumpplus.com"], type: "manga", region: "jp" },
  { id: "comicwalker", name: "ComicWalker", hosts: ["comic-walker.com"], type: "manga", region: "jp" },
  { id: "bookwalker", name: "BOOK☆WALKER", hosts: ["bookwalker.jp"], type: "manga", region: "jp" },
  { id: "piccoma", name: "Piccoma", hosts: ["piccoma.com"], type: "manga", region: "jp" },
  { id: "ganma", name: "GANMA!", hosts: ["ganma.jp"], type: "manga", region: "jp" },
  { id: "comicdays", name: "Comic Days", hosts: ["comic-days.com"], type: "manga", region: "jp" },
  { id: "cmoa", name: "Comic CMOA", hosts: ["cmoa.jp"], type: "manga", region: "jp" },
  { id: "comicfuz", name: "COMIC FUZ", hosts: ["comic-fuz.com"], type: "manga", region: "jp" },
  { id: "comicgardo", name: "Comic Gardo", hosts: ["comic-gardo.com"], type: "manga", region: "jp" },
  { id: "ganganonline", name: "GANGAN ONLINE", hosts: ["ganganonline.com"], type: "manga", region: "jp" },
  { id: "herosweb", name: "MAG COMI", hosts: ["heros-web.com"], type: "manga", region: "jp" },
  { id: "webace", name: "Web Ace", hosts: ["web-ace.jp"], type: "manga", region: "jp" },
  { id: "yanmaga", name: "Yanmaga", hosts: ["yanmaga.jp"], type: "manga", region: "jp" },
  { id: "sundaywebry", name: "Sunday Webry", hosts: ["sunday-webry.com"], type: "manga", region: "jp" },
  { id: "ynjn", name: "Young Jump", hosts: ["ynjn.jp"], type: "manga", region: "jp" },
  { id: "tonarinoyj", name: "Tonari no Young Jump", hosts: ["tonarinoyj.jp"], type: "manga", region: "jp" },
  { id: "comiczenon", name: "Comic Zenon", hosts: ["comic-zenon.com"], type: "manga", region: "jp" },
  { id: "comictrail", name: "Comic Trail", hosts: ["comic-trail.com"], type: "manga", region: "jp" },
  { id: "comicaction", name: "Comic Action", hosts: ["comic-action.com"], type: "manga", region: "jp" },
  { id: "younganimal", name: "Young Animal", hosts: ["younganimal.com"], type: "manga", region: "jp" },
  { id: "booklive", name: "BookLive", hosts: ["booklive.jp"], type: "manga", region: "jp" },
  { id: "palcy", name: "Palcy", hosts: ["palcy.jp"], type: "manga", region: "jp" },
  { id: "kuragebunch", name: "Kurage Bunch", hosts: ["kuragebunch.com"], type: "manga", region: "jp" },
  { id: "comico", name: "Comico", hosts: ["comico.jp"], type: "manga", region: "jp" },
  {
    id: "mangadex",
    name: "MangaDex",
    hosts: ["mangadex.org"],
    type: "manga",
    region: "global",
    kind: "manga",
    imageSelectors:
      ".md--reader-chapter img, .md--reader-pages img, img[src*='uploads.mangadex.org'], .reader img, canvas[data-dualtran-canvas]",
    refreshSelectors: "a[rel='next'], select[aria-label*='chapter'], .chapter-list a",
  },
  { id: "mangafire", name: "MangaFire", hosts: ["mangafire.to"], type: "manga", region: "en" },
  { id: "mangapark", name: "MangaPark", hosts: ["mangapark.net"], type: "manga", region: "en" },
  { id: "weebcentral", name: "WeebCentral", hosts: ["weebcentral.com"], type: "manga", region: "en" },
  { id: "comick", name: "Comick", hosts: ["comick.dev", "comick.art"], type: "manga", region: "en" },
  { id: "allmanga", name: "All Manga", hosts: ["allmanga.to"], type: "manga", region: "en" },
  { id: "dynastyscans", name: "Dynasty Scans", hosts: ["dynasty-scans.com"], type: "manga", region: "en" },
  { id: "tencentcomic", name: "Tencent Comic", hosts: ["ac.qq.com"], type: "manhua", region: "cn" },
  { id: "bilibilicomic", name: "Bilibili Comics", hosts: ["manga.bilibili.com"], type: "manhua", region: "cn" },
  { id: "kuaikan", name: "Kuaikan Manhua", hosts: ["kuaikanmanhua.com"], type: "manhua", region: "cn" },
  { id: "dmzj", name: "DMZJ", hosts: ["idmzj.com"], type: "manhua", region: "cn" },
  { id: "colamanga", name: "COLAMANGA", hosts: ["colamanga.com"], type: "manhua", region: "cn" },
  { id: "baozimh", name: "Baozimh", hosts: ["baozimh.com"], type: "manhua", region: "cn" },
  { id: "manhuaplus", name: "ManhuaPlus", hosts: ["manhuaplus.org"], type: "manhua", region: "en" },
  { id: "manhuatop", name: "ManhuaTop", hosts: ["manhuatop.com"], type: "manhua", region: "en" },
  { id: "comicnaver", name: "Naver Webtoon", hosts: ["comic.naver.com"], type: "webtoon", region: "kr" },
  { id: "kakaopage", name: "Kakao Page", hosts: ["page.kakao.com"], type: "webtoon", region: "kr" },
  { id: "webtoons", name: "WEBTOON", hosts: ["webtoons.com"], type: "webtoon", region: "kr" },
  { id: "lezhin", name: "Lezhin Comics", hosts: ["lezhin.com"], type: "webtoon", region: "kr" },
  { id: "bomtoon", name: "Bomtoon", hosts: ["bomtoon.com"], type: "webtoon", region: "kr" },
  { id: "ridibooks", name: "Ridibooks", hosts: ["ridibooks.com"], type: "webtoon", region: "kr" },
  { id: "mrblue", name: "Mr.Blue", hosts: ["mrblue.com"], type: "webtoon", region: "kr" },
  { id: "tapas", name: "Tapas", hosts: ["tapas.io"], type: "webtoon", region: "en" },
  { id: "toonily", name: "Toonily", hosts: ["toonily.com"], type: "manhwa", region: "en" },
  { id: "asurascans", name: "Asura Scans", hosts: ["asuracomic.net", "asurascanz.com"], type: "manhwa", region: "en" },
  { id: "reaperscans", name: "Reaper Scans", hosts: ["reaperscans.com"], type: "manhwa", region: "en" },
  { id: "mangaflame", name: "Flame Scans", hosts: ["mangaflame.org"], type: "manhwa", region: "en" },
  { id: "globalcomix", name: "GlobalComix", hosts: ["globalcomix.com"], type: "comic", region: "en" },
]);

function normalizeHostname(hostname) {
  return String(hostname || "")
    .trim()
    .toLowerCase()
    .replace(/^www\./, "");
}

/**
 * Find the built-in manga site matching a hostname (exact or subdomain).
 * @param {string} hostname
 * @returns {object|null}
 */
export function getMangaSite(hostname) {
  const host = normalizeHostname(hostname);
  if (!host) return null;
  for (const site of MANGA_SITES) {
    for (const candidate of site.hosts) {
      if (host === candidate || host.endsWith(`.${candidate}`)) return site;
    }
  }
  return null;
}

export function isMangaSiteHost(hostname) {
  return getMangaSite(hostname) !== null;
}

/**
 * Built-in selector rules for a host (plan 152 P2). Built-in sites without
 * explicit selectors still return a rule with empty selector strings, so the
 * controller can fall back to the default candidate selectors.
 */
export function getMangaSiteRules(hostname) {
  const site = getMangaSite(hostname);
  if (!site) return null;
  const kind = site.kind || (site.type === "webtoon" ? "webtoon" : "manga");
  return {
    source: "builtin",
    siteId: site.id,
    kind,
    imageSelectors: site.imageSelectors || "",
    refreshSelectors: site.refreshSelectors || "",
    backgroundSelectors: site.backgroundSelectors || "",
    referer: normalizeSiteReferer(site.referer) || "",
  };
}

/**
 * Effective site rules for a host: built-in rules win over auto-adapted rules;
 * unknown hosts fall back to an unexpired auto-adapted rule (null otherwise).
 */
export function resolveSiteRules(hostname, autoAdaptRules, now = Date.now()) {
  const builtin = getMangaSiteRules(hostname);
  if (builtin) return builtin;
  const rule = findAutoAdaptRule(autoAdaptRules, hostname, now);
  if (!rule) return null;
  return {
    source: "auto",
    id: rule.id,
    host: rule.host,
    kind: rule.kind,
    imageSelectors: rule.selectors.images || "",
    refreshSelectors: rule.selectors.refresh || "",
    backgroundSelectors: rule.selectors.background || "",
    referer: normalizeSiteReferer(rule.referer) || "",
    expiresAt: rule.expiresAt,
  };
}

/**
 * Referer values that still have an active site rule: every built-in rule that
 * declares one plus every saved auto-adapt rule. Background pruning uses this
 * to drop session rules whose site rule was deleted.
 */
export function collectSiteReferers(autoAdaptRules) {
  const referers = new Set();
  for (const site of MANGA_SITES) {
    const referer = normalizeSiteReferer(site.referer);
    if (referer) referers.add(referer);
  }
  for (const rule of normalizeAutoAdaptRules(autoAdaptRules)) {
    const referer = normalizeSiteReferer(rule.referer);
    if (referer) referers.add(referer);
  }
  return Array.from(referers);
}
