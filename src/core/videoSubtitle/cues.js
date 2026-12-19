/**
 * Subtitle cue timeline helpers (plan 148 P1) — pure functions.
 *
 * Cue shape: `{ id, start, end, text, asr? }` (seconds). No host APIs.
 */

const CJK_CHAR = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/;
const CJK_PUNCTUATION = /[\u3000-\u303f\uff00-\uffef]/;

export function isCjkChar(ch) {
  return typeof ch === "string" && ch.length > 0 && (CJK_CHAR.test(ch) || CJK_PUNCTUATION.test(ch));
}

/** Count words; CJK characters count individually, others split on whitespace. */
export function countWords(text) {
  const source = String(text ?? "").trim();
  if (!source) return 0;
  let words = 0;
  let inWord = false;
  for (const ch of source) {
    if (CJK_CHAR.test(ch)) {
      if (inWord) {
        words++;
        inWord = false;
      }
      words++;
    } else if (/\s/.test(ch)) {
      if (inWord) {
        words++;
        inWord = false;
      }
    } else {
      inWord = true;
    }
  }
  if (inWord) words++;
  return words;
}

/** Join two cue fragments; no space is inserted next to CJK text. */
export function joinCueText(left, right) {
  const a = String(left ?? "").trim();
  const b = String(right ?? "").trim();
  if (!a) return b;
  if (!b) return a;
  if (isCjkChar(a[a.length - 1]) || isCjkChar(b[0])) return a + b;
  return `${a} ${b}`;
}

/** Active cues at `time` (start inclusive, end exclusive). */
export function findActiveCues(cues, time) {
  const t = Number(time);
  if (!Array.isArray(cues) || !Number.isFinite(t)) return [];
  return cues.filter((cue) => cue && t >= cue.start && t < cue.end);
}

/**
 * Remove ambient-sound annotations: `(...)`, `[...]`, full-width `（...）`
 * and `【...】`. Returns the folded remainder ("" when the cue was purely
 * ambient — callers drop those cues).
 */
export function filterAmbientSounds(text) {
  let out = String(text ?? "");
  out = out.replace(/\([^()]*\)/g, "");
  out = out.replace(/\[[^[\]]*\]/g, "");
  out = out.replace(/（[^（）]*）/g, "");
  out = out.replace(/【[^【】]*】/g, "");
  out = out.replace(/\s+/g, " ").trim();
  return out;
}

/**
 * Merge YouTube ASR fragments into full sentences.
 * Merge when the gap is <= maxGapSeconds, the accumulated text is under
 * maxWords words, and it does not already end with sentence punctuation.
 */
export function mergeAsrCues(cues, options = {}) {
  const maxGapSeconds = options.maxGapSeconds ?? 1.5;
  const maxWords = options.maxWords ?? 20;
  if (!Array.isArray(cues) || cues.length === 0) return [];
  const endsSentence = (text) => /[.!?。！？…]$/.test(String(text ?? "").trim());
  const merged = [];
  let current = null;
  for (const cue of cues) {
    if (!cue) continue;
    if (!current) {
      current = { ...cue };
      continue;
    }
    const gap = cue.start - current.end;
    const canMerge =
      gap <= maxGapSeconds &&
      countWords(current.text) < maxWords &&
      !endsSentence(current.text);
    if (canMerge) {
      current = {
        ...current,
        end: Math.max(current.end, cue.end),
        text: joinCueText(current.text, cue.text),
      };
    } else {
      merged.push(current);
      current = { ...cue };
    }
  }
  if (current) merged.push(current);
  return merged;
}

function zhVariant(code) {
  const raw = String(code || "").toLowerCase();
  if (raw.includes("hans") || /(^|-)cn($|-)/.test(raw)) return "zh-cn";
  if (raw.includes("hant") || /(^|-)(tw|hk|mo)($|-)/.test(raw)) return "zh-tw";
  return "zh";
}

/** Normalize a language code for comparison (`en-US` → `en`). */
export function normalizeLanguageCode(code) {
  const raw = String(code || "").trim().toLowerCase().replace(/_/g, "-");
  if (!raw) return "";
  const base = raw.split("-")[0];
  if (base === "zh") return zhVariant(raw);
  return base;
}

/** Whether a subtitle track language equals the translation target. */
export function isSameLanguage(trackLanguage, targetLanguage) {
  const a = normalizeLanguageCode(trackLanguage);
  const b = normalizeLanguageCode(targetLanguage);
  if (!a || !b) return false;
  if (a.startsWith("zh") && b.startsWith("zh")) return a === b;
  return a === b;
}

/**
 * Pick the subtitle track to display (plan 148 §3.5.4).
 * - A track matching the target language ⇒ use it without translation.
 * - `humanPreferred` picks a manual track (no `kind`) over ASR when both exist.
 */
export function selectTrack(tracks, { targetLanguage, humanPreferred = true } = {}) {
  const list = (Array.isArray(tracks) ? tracks : []).filter((track) => track && track.baseUrl);
  if (list.length === 0) return null;
  const isAsr = (track) => track.kind === "asr";
  const matches = targetLanguage
    ? list.filter((track) => isSameLanguage(track.languageCode, targetLanguage))
    : [];
  if (matches.length > 0) {
    const manual = matches.find((track) => !isAsr(track));
    const chosen = humanPreferred ? manual || matches[0] : matches[0];
    return { ...chosen, skipTranslation: true };
  }
  const manualTracks = list.filter((track) => !isAsr(track));
  if (humanPreferred) {
    return manualTracks[0] ? { ...manualTracks[0], skipTranslation: false } : { ...list[0], skipTranslation: false };
  }
  return { ...list[0], skipTranslation: false };
}

/**
 * Pick the HTML5 text track index to use for a generic/specialized
 * <track> site: subtitles kind first, then the `default` track, then the
 * first usable track. Chapters/metadata tracks are never selected.
 */
export function pickTextTrackIndex(tracks) {
  const list = Array.isArray(tracks) ? tracks : [];
  const usable = [];
  list.forEach((track, index) => {
    if (!track) return;
    const kind = String(track.kind || "");
    if (kind === "chapters" || kind === "metadata") return;
    usable.push(index);
  });
  if (usable.length === 0) return -1;
  const subtitles = usable.filter((index) => String(list[index].kind || "") === "subtitles");
  const pool = subtitles.length > 0 ? subtitles : usable;
  const preferred = pool.find((index) => list[index].default === true || list[index]["default"] === true);
  return preferred !== undefined ? preferred : pool[0];
}

/**
 * Align a platform-translated track to the source cues (used when
 * "Use DualTran to translate YouTube subtitles" is off and YouTube offers a
 * platform machine-translated timedtext via `tlang`). Picks the translated
 * cue with the largest time overlap for each source cue.
 */
export function alignTranslatedCues(sourceCues, translatedCues) {
  const map = new Map();
  if (!Array.isArray(sourceCues) || !Array.isArray(translatedCues)) return map;
  for (const source of sourceCues) {
    if (!source) continue;
    let best = null;
    let bestOverlap = 0;
    for (const candidate of translatedCues) {
      if (!candidate || !candidate.text) continue;
      const overlap = Math.min(source.end, candidate.end) - Math.max(source.start, candidate.start);
      if (overlap > bestOverlap) {
        bestOverlap = overlap;
        best = candidate;
      }
    }
    if (best) map.set(source.id, best.text);
  }
  return map;
}

/** Map DualTran language codes to YouTube timedtext `tlang` values. */
export function toYouTubeLanguageCode(code) {
  const raw = String(code || "").trim();
  const lower = raw.toLowerCase();
  if (lower === "zh-cn" || lower === "zh-hans") return "zh-Hans";
  if (lower === "zh-tw" || lower === "zh-hant") return "zh-Hant";
  return raw;
}

/**
 * Per-language reading speed (plan 148 P3) — maps a subtitle language to
 * extra display seconds (e.g. `{ ja: 7 }`). Values are clamped to 0–30 s.
 */
export const READING_SPEED_MAX_SECONDS = 30;

/** Normalize a stored reading-speed map to `{ lang: seconds }` (zeros dropped). */
export function normalizeReadingSpeedMap(input) {
  const out = {};
  if (!input || typeof input !== "object" || Array.isArray(input)) return out;
  for (const [rawKey, rawValue] of Object.entries(input)) {
    const key = String(rawKey || "").trim().toLowerCase();
    if (!key) continue;
    const seconds = Number(rawValue);
    if (!Number.isFinite(seconds) || seconds <= 0) continue;
    out[key] = Math.min(READING_SPEED_MAX_SECONDS, Math.round(seconds * 100) / 100);
  }
  return out;
}

/** Extra seconds for a language code (base code fallback, zh variants exact first). */
export function getReadingSpeedForLanguage(readingSpeedMap, languageCode) {
  const map = normalizeReadingSpeedMap(readingSpeedMap);
  const code = String(languageCode || "").trim().toLowerCase().replace(/_/g, "-");
  if (!code) return 0;
  if (Object.prototype.hasOwnProperty.call(map, code)) return map[code];
  const base = code.split("-")[0];
  if (base && Object.prototype.hasOwnProperty.call(map, base)) return map[base];
  if (base === "zh" && Object.prototype.hasOwnProperty.call(map, "zh")) return map.zh;
  return 0;
}

/**
 * Extend cue end times by the language's extra reading seconds without
 * overlapping the next cue (clamped to next.start; cues keep their order).
 */
export function applyReadingSpeed(cues, languageCode, readingSpeedMap) {
  const list = Array.isArray(cues) ? cues : [];
  const extra = getReadingSpeedForLanguage(readingSpeedMap, languageCode);
  if (!(extra > 0)) return list.map((cue) => (cue ? { ...cue } : cue));
  return list.map((cue, index) => {
    if (!cue) return cue;
    const start = Number(cue.start);
    const end = Number(cue.end);
    if (!Number.isFinite(start) || !Number.isFinite(end)) return { ...cue };
    let extended = end + extra;
    const next = list[index + 1];
    const nextStart = next ? Number(next.start) : Number.NaN;
    if (Number.isFinite(nextStart) && nextStart > start) {
      extended = Math.min(extended, Math.max(end, nextStart));
    }
    if (extended <= end) return { ...cue };
    return { ...cue, end: Math.round(extended * 1000) / 1000 };
  });
}
