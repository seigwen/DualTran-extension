/**
 * Video subtitle local export (plan 148 P3) — pure functions.
 *
 * Builds SRT / WebVTT documents from the controller's cue list and its
 * translation map. No host APIs, no network: the controller hands the returned
 * string to a Blob download.
 *
 * Cue shape: `{ id, start, end, text }` (seconds). Options:
 *   { translations: Map|object, includeSource, includeTranslation,
 *     translationFirst }
 */

const ILLEGAL_FILENAME_CHARS = /[\\/:*?"<>|\u0000-\u001f]/g;

function pad2(value) {
  return String(value).padStart(2, "0");
}

function splitTime(seconds) {
  const value = Number(seconds);
  const clamped = Number.isFinite(value) && value > 0 ? value : 0;
  const totalMs = Math.round(clamped * 1000);
  const ms = totalMs % 1000;
  const totalSeconds = Math.floor(totalMs / 1000);
  const secs = totalSeconds % 60;
  const totalMinutes = Math.floor(totalSeconds / 60);
  const mins = totalMinutes % 60;
  const hours = Math.floor(totalMinutes / 60);
  return { hours, mins, secs, ms };
}

/** `HH:MM:SS,mmm` (SubRip). */
export function formatSrtTime(seconds) {
  const { hours, mins, secs, ms } = splitTime(seconds);
  return `${pad2(hours)}:${pad2(mins)}:${pad2(secs)},${String(ms).padStart(3, "0")}`;
}

/** `HH:MM:SS.mmm` (WebVTT). */
export function formatVttTime(seconds) {
  const { hours, mins, secs, ms } = splitTime(seconds);
  return `${pad2(hours)}:${pad2(mins)}:${pad2(secs)}.${String(ms).padStart(3, "0")}`;
}

/** Filename-safe base name (no extension). */
export function sanitizeExportBaseName(name) {
  let out = String(name ?? "")
    .replace(ILLEGAL_FILENAME_CHARS, "_")
    .replace(/_+/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+|\.+$/g, "")
    .trim();
  if (out.length > 80) out = out.slice(0, 80).trim();
  return out || "subtitles";
}

function sanitizeLanguageTag(value) {
  const raw = String(value ?? "").trim();
  const cleaned = raw.replace(/[^A-Za-z0-9_-]/g, "");
  return cleaned;
}

/** `<title>.<language>.<srt|vtt>` (language segment omitted when empty). */
export function buildExportFilename({ title, targetLanguage, format } = {}) {
  const base = sanitizeExportBaseName(title);
  const lang = sanitizeLanguageTag(targetLanguage);
  const ext = format === "vtt" ? "vtt" : "srt";
  return lang ? `${base}.${lang}.${ext}` : `${base}.${ext}`;
}

function normalizeLines(text) {
  const raw = String(text ?? "").replace(/\r\n?/g, "\n");
  return raw
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join("\n");
}

function lookupTranslation(translations, id) {
  if (!translations || !id) return "";
  if (typeof translations.get === "function") {
    const value = translations.get(id);
    return typeof value === "string" ? normalizeLines(value) : "";
  }
  if (typeof translations === "object" && Object.prototype.hasOwnProperty.call(translations, id)) {
    const value = translations[id];
    return typeof value === "string" ? normalizeLines(value) : "";
  }
  return "";
}

/**
 * Normalize and sort cues for export:
 *   - drop non-finite / negative / zero-length / empty-text cues
 *   - sort by start (then end)
 *   - drop a cue sharing the previous cue's start
 *   - clamp an overlapping cue's end to the next cue's start
 * Returns `{ id, start, end, lines }`.
 */
export function buildExportCues(cues, options = {}) {
  const {
    translations = null,
    includeSource = true,
    includeTranslation = true,
    translationFirst = false,
  } = options || {};
  if (includeSource === false && includeTranslation === false) return [];
  const list = [];
  const raw = Array.isArray(cues) ? cues : [];
  raw.forEach((cue, index) => {
    if (!cue || typeof cue !== "object") return;
    const start = Number(cue.start);
    const end = Number(cue.end);
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) return;
    const source = normalizeLines(cue.text);
    const translation = lookupTranslation(translations, cue.id);
    const lines = [];
    if (includeSource && includeTranslation) {
      if (translation) {
        if (translationFirst) lines.push(translation, source);
        else lines.push(source, translation);
      } else if (source) {
        lines.push(source);
      }
    } else if (includeSource) {
      if (source) lines.push(source);
    } else if (includeTranslation) {
      const only = translation || source;
      if (only) lines.push(only);
    }
    if (lines.length === 0) return;
    list.push({ id: cue.id, start, end, index, lines });
  });
  list.sort((a, b) => a.start - b.start || a.end - b.end || a.index - b.index);
  const out = [];
  for (const item of list) {
    const prev = out[out.length - 1];
    if (prev) {
      if (item.start <= prev.start) continue;
      if (item.start < prev.end) prev.end = item.start;
    }
    if (item.end <= item.start) continue;
    out.push({ id: item.id, start: item.start, end: item.end, lines: item.lines });
  }
  return out;
}

/** Build a SubRip (.srt) document. Empty input → "". */
export function toSrt(cues, options = {}) {
  const normalized = buildExportCues(cues, options);
  if (normalized.length === 0) return "";
  const blocks = normalized.map((cue, index) =>
    `${index + 1}\n${formatSrtTime(cue.start)} --> ${formatSrtTime(cue.end)}\n${cue.lines.join("\n")}`
  );
  return `${blocks.join("\n\n")}\n`;
}

function escapeVttText(text) {
  return String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Build a WebVTT (.vtt) document. Empty input → "WEBVTT\n". */
export function toVtt(cues, options = {}) {
  const normalized = buildExportCues(cues, options);
  if (normalized.length === 0) return "WEBVTT\n";
  const blocks = normalized.map((cue) => {
    const lines = cue.lines.map((line) => escapeVttText(line)).join("\n");
    return `${formatVttTime(cue.start)} --> ${formatVttTime(cue.end)}\n${lines}`;
  });
  return `WEBVTT\n\n${blocks.join("\n\n")}\n`;
}
