/**
 * Auto-adapt manga reader detection + saved site rules (plan 152 P2).
 *
 * Pure, host-free (lint:core-boundary): the content script collects plain DOM
 * facts (image sizes, canvas size, pagination controls, text length) and this
 * module decides whether the page looks like an unadapted manga reader. Rules
 * live in `imageAutoAdaptRules` with a 90-day expiry.
 */

import { normalizeSiteHost } from "./options.js";
import { normalizeSiteReferer } from "./refererRules.js";

export const AUTO_ADAPT_RULE_TTL_MS = 90 * 24 * 60 * 60 * 1000;
export const AUTO_ADAPT_RULE_ID_PREFIX = "image-auto-adapt:v1:";
export const AUTO_ADAPT_KINDS = Object.freeze(["manga", "webtoon", "reader"]);

const MIN_LARGE_EDGE = 300;
const CHAPTER_URL_PATTERN =
  /(?:[/?#_-])(?:chapter|chapters|ch|episode|ep|read|manga|comic|webtoon|manhwa|manhua|reader)(?:[-_/0-9?#]|$)/i;

function clampConfidence(score) {
  const value = Math.max(0, Math.min(1, score / 10));
  return Math.round(value * 100) / 100;
}

/**
 * Decide whether a page is an unadapted manga/comic reader.
 *
 * @param {object} input
 * @param {string} [input.url]
 * @param {Array<{width:number,height:number}>} [input.images]
 * @param {number} [input.canvasCount]
 * @param {number} [input.canvasWidth]
 * @param {number} [input.canvasHeight]
 * @param {boolean} [input.hasPaginationControls]
 * @param {number} [input.textLength]
 * @param {string} [input.containerSelector]
 * @returns {{detected:boolean, kind:string|null, confidence:number, containerSelector:string}}
 */
export function detectMangaReader(input) {
  const empty = { detected: false, kind: null, confidence: 0, containerSelector: "" };
  if (!input || typeof input !== "object" || Array.isArray(input)) return empty;

  const images = Array.isArray(input.images) ? input.images : [];
  let largeCount = 0;
  let tallCount = 0;
  for (const image of images) {
    if (!image || typeof image !== "object") continue;
    const width = Number(image.width);
    const height = Number(image.height);
    if (!Number.isFinite(width) || !Number.isFinite(height)) continue;
    if (width >= MIN_LARGE_EDGE && height >= MIN_LARGE_EDGE) {
      largeCount += 1;
      if (height >= width * 1.5) tallCount += 1;
    }
  }
  const canvasCount = Number(input.canvasCount) || 0;
  const canvasWidth = Number(input.canvasWidth) || 0;
  const canvasHeight = Number(input.canvasHeight) || 0;
  const canvasLarge = canvasCount > 0 && canvasWidth >= MIN_LARGE_EDGE && canvasHeight >= MIN_LARGE_EDGE;
  const anchor = largeCount >= 1 || canvasLarge;
  if (!anchor) return empty;

  const url = typeof input.url === "string" ? input.url : "";
  const chapterUrl = CHAPTER_URL_PATTERN.test(url);
  const hasPaginationControls = input.hasPaginationControls === true;
  const textLength = Math.max(0, Number(input.textLength) || 0);
  const textHeavy = textLength >= 2000;

  let score = 0;
  if (largeCount >= 3) score += 4;
  else if (largeCount === 2) score += 3;
  else if (largeCount === 1) score += 2;
  if (chapterUrl) score += 2;
  if (hasPaginationControls) score += 2;
  if (tallCount >= 1) score += 2;
  if (canvasLarge) score += 3;
  if (textHeavy) score -= 3;
  if (textHeavy && largeCount <= 1 && !canvasLarge) score -= 2;

  if (score < 4) return { ...empty, containerSelector: "" };

  let kind;
  if (canvasLarge) kind = "reader";
  else if (tallCount >= 1 && !hasPaginationControls) kind = "webtoon";
  else kind = "manga";

  const hint =
    typeof input.containerSelector === "string" && input.containerSelector.trim()
      ? input.containerSelector.trim().slice(0, 500)
      : canvasLarge
        ? "canvas"
        : "img";
  return {
    detected: true,
    kind,
    confidence: clampConfidence(score),
    containerSelector: hint,
  };
}

/** Normalize `{ images, refresh, background }` selector strings. */
export function normalizeAutoAdaptSelectors(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out = {};
  for (const key of ["images", "refresh", "background"]) {
    const raw = value[key];
    if (typeof raw !== "string") continue;
    const trimmed = raw.trim();
    if (trimmed) out[key] = trimmed.slice(0, 500);
  }
  return out;
}

function sanitizeReopenUrl(value) {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (!trimmed || !/^https?:\/\//i.test(trimmed)) return "";
  return trimmed.replace(/[?#].*$/, "").slice(0, 2048);
}

function normalizeAutoAdaptKind(value) {
  return AUTO_ADAPT_KINDS.includes(value) ? value : "manga";
}

/** Validate + normalize one saved rule; returns null for unusable rows. */
export function normalizeAutoAdaptRule(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const host = normalizeSiteHost(raw.host);
  if (!host) return null;
  const createdAt = Number(raw.createdAt);
  if (!Number.isFinite(createdAt) || createdAt <= 0) return null;
  const expiresAtRaw = Number(raw.expiresAt);
  const expiresAt = Number.isFinite(expiresAtRaw) && expiresAtRaw > 0
    ? expiresAtRaw
    : createdAt + AUTO_ADAPT_RULE_TTL_MS;
  return {
    id: `${AUTO_ADAPT_RULE_ID_PREFIX}${host}`,
    host,
    kind: normalizeAutoAdaptKind(raw.kind),
    selectors: normalizeAutoAdaptSelectors(raw.selectors),
    reopenUrl: sanitizeReopenUrl(raw.reopenUrl),
    referer: normalizeSiteReferer(raw.referer) || normalizeSiteReferer(raw.reopenUrl),
    createdAt,
    expiresAt,
  };
}

/** Normalize, drop bad rows and dedupe by host (newest createdAt wins). Sorted newest first. */
export function normalizeAutoAdaptRules(value) {
  if (!Array.isArray(value)) return [];
  const byHost = new Map();
  for (const raw of value) {
    const rule = normalizeAutoAdaptRule(raw);
    if (!rule) continue;
    const existing = byHost.get(rule.host);
    if (!existing || rule.createdAt >= existing.createdAt) byHost.set(rule.host, rule);
  }
  return Array.from(byHost.values()).sort((a, b) => b.createdAt - a.createdAt);
}

export function isAutoAdaptRuleExpired(rule, now = Date.now()) {
  if (!rule || typeof rule !== "object") return true;
  const expiresAt = Number(rule.expiresAt);
  if (!Number.isFinite(expiresAt)) return true;
  return expiresAt <= Number(now);
}

/** Create a fresh 90-day rule for an auto-detected site. */
export function createAutoAdaptRule({
  host,
  kind = "manga",
  selectors,
  url = "",
  referer = "",
  now = Date.now(),
  ttlMs = AUTO_ADAPT_RULE_TTL_MS,
} = {}) {
  const normalizedHost = normalizeSiteHost(host);
  if (!normalizedHost) return null;
  const createdAt = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  return {
    id: `${AUTO_ADAPT_RULE_ID_PREFIX}${normalizedHost}`,
    host: normalizedHost,
    kind: normalizeAutoAdaptKind(kind),
    selectors: normalizeAutoAdaptSelectors(selectors),
    reopenUrl: sanitizeReopenUrl(url),
    referer: normalizeSiteReferer(referer) || normalizeSiteReferer(url),
    createdAt,
    expiresAt: createdAt + (Number.isFinite(Number(ttlMs)) ? Number(ttlMs) : AUTO_ADAPT_RULE_TTL_MS),
  };
}

/** Insert or update a rule by host (keeps the original id + createdAt). */
export function upsertAutoAdaptRule(rules, rule, now = Date.now()) {
  const list = normalizeAutoAdaptRules(rules);
  const incoming = normalizeAutoAdaptRule(rule);
  if (!incoming) return list;
  const index = list.findIndex((entry) => entry.host === incoming.host);
  if (index === -1) {
    return normalizeAutoAdaptRules([...list, incoming]);
  }
  const existing = list[index];
  const merged = {
    ...incoming,
    id: existing.id,
    host: existing.host,
    createdAt: existing.createdAt,
    expiresAt: incoming.expiresAt > existing.createdAt ? incoming.expiresAt : existing.expiresAt,
  };
  const next = list.slice();
  next[index] = merged;
  return normalizeAutoAdaptRules(next);
}

/** Remove a rule by id or hostname (accepts pasted URLs / www.). */
export function removeAutoAdaptRule(rules, key) {
  const list = normalizeAutoAdaptRules(rules);
  const target = String(key || "").trim();
  if (!target) return list;
  const host = normalizeSiteHost(target);
  return list.filter((rule) => rule.id !== target && rule.host !== host);
}

/** Find the active (unexpired) auto-adapted rule for a hostname (exact or subdomain). */
export function findAutoAdaptRule(rules, hostname, now = Date.now()) {
  const host = normalizeSiteHost(hostname);
  if (!host) return null;
  const list = normalizeAutoAdaptRules(rules);
  for (const rule of list) {
    if (isAutoAdaptRuleExpired(rule, now)) continue;
    if (host === rule.host || host.endsWith(`.${rule.host}`)) return rule;
  }
  return null;
}
