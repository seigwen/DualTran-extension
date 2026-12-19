/**
 * Subtitle translation batching helpers (plan 148 P1) — pure functions.
 *
 * Covers:
 *   - prefetch window selection around the current playback position
 *   - per-service batch limits (Google transport / AI XML protocol)
 *   - the `<译泽 id="cue-N">…</译泽>` AI request builder + response parser
 *   - split-in-half retry bookkeeping
 */

import { decodeHtmlEntities } from "./parsers.js";

export const GOOGLE_BATCH_LIMITS = Object.freeze({ maxCues: 12, maxChars: 1500 });
export const AI_BATCH_LIMITS = Object.freeze({ maxCues: 6, maxChars: 0 });
export const PREFETCH_DEFAULTS = Object.freeze({ windowCues: 20, windowSeconds: 15 });

/**
 * Split cues into batches respecting cue-count and character limits.
 * Empty-text cues are skipped; a single oversized cue goes alone.
 */
export function planBatches(cues, { maxCues = 12, maxChars = 0 } = {}) {
  const batches = [];
  let current = [];
  let currentChars = 0;
  const flush = () => {
    if (current.length) batches.push(current);
    current = [];
    currentChars = 0;
  };
  for (const cue of Array.isArray(cues) ? cues : []) {
    const text = String(cue && cue.text != null ? cue.text : "").trim();
    if (!cue || !text) continue;
    const length = text.length;
    if (current.length > 0 && (current.length >= maxCues || (maxChars > 0 && currentChars + length > maxChars))) {
      flush();
    }
    current.push(cue);
    currentChars += length;
    if (current.length >= maxCues || (maxChars > 0 && currentChars >= maxChars)) flush();
  }
  flush();
  return batches;
}

/**
 * Prefetch window around `currentTime`: the active cue(s) first, then future
 * cues starting within `windowSeconds`, capped at `windowCues` cues.
 */
export function selectPrefetchCues(cues, currentTime, options = {}) {
  const windowCues = options.windowCues ?? PREFETCH_DEFAULTS.windowCues;
  const windowSeconds = options.windowSeconds ?? PREFETCH_DEFAULTS.windowSeconds;
  const t = Number(currentTime) || 0;
  const sorted = (Array.isArray(cues) ? cues : []).filter(Boolean).slice().sort((a, b) => a.start - b.start);
  const active = sorted.filter((cue) => t >= cue.start && t < cue.end);
  const future = sorted.filter((cue) => cue.start > t && cue.start <= t + windowSeconds);
  const out = [];
  const seen = new Set();
  const add = (cue) => {
    if (!cue || seen.has(cue.id)) return;
    seen.add(cue.id);
    out.push(cue);
  };
  active.forEach(add);
  for (const cue of future) {
    if (out.length >= windowCues) break;
    add(cue);
  }
  return out;
}

/** Build the XML block list the existing `<译泽>` AI protocol expects. */
export function buildAiSubtitleContent(cues) {
  const parts = [];
  for (const cue of Array.isArray(cues) ? cues : []) {
    const text = String(cue && cue.text != null ? cue.text : "").trim();
    if (!cue || !text) continue;
    const escaped = text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    parts.push(`<译泽 id="${cue.id}">${escaped}</译泽>`);
  }
  return parts.join("\n");
}

/** Parse the accumulated AI response into `id → translatedText`. */
export function parseAiSubtitleResponse(accumulatedText) {
  const out = new Map();
  const text = String(accumulatedText ?? "");
  const re = /<译泽\s+id="([^"]+)">([\s\S]*?)<\/译泽>/g;
  let match;
  while ((match = re.exec(text))) {
    const id = match[1];
    let body = match[2] || "";
    body = body.replace(/<[^>]*>/g, "");
    body = decodeHtmlEntities(body);
    body = body.replace(/\s+/g, " ").trim();
    if (id && body) out.set(id, body);
  }
  return out;
}

/** Split a batch into two halves (used for the single split-retry). */
export function splitCuesInHalf(cues) {
  const list = Array.isArray(cues) ? cues : [];
  if (list.length <= 1) return [list, []];
  const mid = Math.ceil(list.length / 2);
  return [list.slice(0, mid), list.slice(mid)];
}

/** Cues in a batch that have no non-empty translated text yet. */
export function missingTranslatedCues(batch, translatedById) {
  const map = translatedById instanceof Map ? translatedById : new Map();
  return (Array.isArray(batch) ? batch : []).filter((cue) => {
    if (!cue) return false;
    const value = map.get(cue.id);
    return typeof value !== "string" || value.trim() === "";
  });
}

/** Apply a translation map onto an id→text Map, ignoring blank values. */
export function mergeTranslationsInto(target, translations) {
  const map = target instanceof Map ? target : new Map();
  if (!(translations instanceof Map)) return map;
  for (const [id, text] of translations.entries()) {
    if (typeof id === "string" && typeof text === "string" && text.trim()) {
      map.set(id, text.trim());
    }
  }
  return map;
}
