/**
 * Subtitle response parsers (plan 148 P1) — pure functions.
 *
 * Supported formats:
 *   - YouTube timedtext JSON3 (`events[].tStartMs/dDurationMs/segs[].utf8`)
 *   - timedtext XML (`<text start dur>`)
 *   - WebVTT (`00:00:01.000 --> 00:00:03.000`)
 *
 * Cue shape: `{ id, start, end, text }` with start/end in seconds and ids
 * assigned by position (`cue-0`, `cue-1`, ...). All markup stripping,
 * entity decoding and whitespace folding happens here so every consumer sees
 * plain text; the content script writes cue text with `textContent` only.
 */

const MAX_CUE_TEXT_LENGTH = 1000;
const DEFAULT_CUE_DURATION_SECONDS = 2;

const NAMED_ENTITIES = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: "\"",
  apos: "'",
  nbsp: " ",
  ndash: "-",
  mdash: "-",
  hellip: "...",
  lsquo: "'",
  rsquo: "'",
  ldquo: "\"",
  rdquo: "\"",
  laquo: "\"",
  raquo: "\"",
};

/** Decode the small HTML entity set subtitle payloads use (named + numeric). */
export function decodeHtmlEntities(text) {
  return String(text ?? "").replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, code) => {
    const key = String(code).toLowerCase();
    if (key.startsWith("#x")) {
      const value = parseInt(key.slice(2), 16);
      return Number.isFinite(value) && value > 0 ? String.fromCodePoint(value) : match;
    }
    if (key.startsWith("#")) {
      const value = parseInt(key.slice(1), 10);
      return Number.isFinite(value) && value > 0 ? String.fromCodePoint(value) : match;
    }
    return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, key)
      ? NAMED_ENTITIES[key]
      : match;
  });
}

/** Strip tags and ASS override blocks, decode entities, fold whitespace. */
export function cleanCueText(raw) {
  let text = String(raw ?? "");
  text = text.replace(/\{\\[^}]*\}/g, " ");
  text = text.replace(/<[^>]*>/g, "");
  text = decodeHtmlEntities(text);
  text = text.replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
  if (text.length > MAX_CUE_TEXT_LENGTH) text = text.slice(0, MAX_CUE_TEXT_LENGTH);
  return text;
}

function buildCue(startSec, endSec, rawText) {
  const text = cleanCueText(rawText);
  if (!text) return null;
  const start = Math.max(0, Number(startSec) || 0);
  let end = Number(endSec);
  if (!Number.isFinite(end) || end <= start) end = start + DEFAULT_CUE_DURATION_SECONDS;
  return { start, end, text };
}

function finalizeCues(entries) {
  const cues = entries.filter(Boolean).sort((a, b) => a.start - b.start || a.end - b.end);
  return cues.map((cue, index) => ({ id: `cue-${index}`, ...cue }));
}

/** Parse YouTube timedtext JSON3. */
export function parseJson3(raw) {
  let data;
  try {
    data = JSON.parse(String(raw ?? ""));
  } catch (_) {
    return [];
  }
  const events = Array.isArray(data && data.events) ? data.events : [];
  const out = [];
  for (const event of events) {
    if (!event || typeof event !== "object") continue;
    const segs = Array.isArray(event.segs) ? event.segs : null;
    if (!segs || segs.length === 0) continue;
    const startMs = Number(event.tStartMs);
    if (!Number.isFinite(startMs)) continue;
    const rawText = segs
      .map((seg) => (seg && typeof seg.utf8 === "string" ? seg.utf8 : ""))
      .join("");
    if (!rawText.trim()) continue;
    const durationMs = Number(event.dDurationMs);
    const start = startMs / 1000;
    const end = start + (Number.isFinite(durationMs) && durationMs > 0 ? durationMs / 1000 : DEFAULT_CUE_DURATION_SECONDS);
    out.push(buildCue(start, end, rawText));
  }
  return finalizeCues(out);
}

function parseFloatAttr(attrs, name) {
  const re = new RegExp(`\\b${name}\\s*=\\s*["']?(-?\\d+(?:\\.\\d+)?)["']?`, "i");
  const match = re.exec(attrs || "");
  return match ? Number(match[1]) : NaN;
}

/** Parse timedtext XML (`<transcript><text start dur>`). */
export function parseXml(raw) {
  const text = String(raw ?? "");
  const re = /<text\b([^>]*)>([\s\S]*?)<\/text>/gi;
  const out = [];
  let match;
  while ((match = re.exec(text))) {
    const attrs = match[1] || "";
    const start = parseFloatAttr(attrs, "start");
    if (!Number.isFinite(start)) continue;
    const dur = parseFloatAttr(attrs, "dur");
    const end = Number.isFinite(dur) ? start + dur : start + DEFAULT_CUE_DURATION_SECONDS;
    out.push(buildCue(start, end, match[2]));
  }
  return finalizeCues(out);
}

/** Parse a WebVTT timestamp (`hh:mm:ss.mmm`, `mm:ss.mmm`, `ss.mmm`). */
export function parseVttTimestamp(value) {
  const cleaned = String(value ?? "").trim().replace(",", ".");
  if (!cleaned) return NaN;
  const parts = cleaned.split(":");
  if (parts.length > 3) return NaN;
  let seconds = 0;
  for (const part of parts) {
    const num = Number(part);
    if (!Number.isFinite(num)) return NaN;
    seconds = seconds * 60 + num;
  }
  return seconds;
}

function readStringAttr(attrs, name) {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, "i");
  const match = re.exec(attrs || "");
  if (!match) return "";
  if (match[1] !== undefined) return match[1];
  if (match[2] !== undefined) return match[2];
  return match[3] || "";
}

/** Parse a TTML timestamp: clock form, offset (`1.5s`/`500ms`) or ticks (`10000000t`). */
export function parseTtmlTimestamp(value) {
  const cleaned = String(value ?? "").trim().replace(",", ".");
  if (!cleaned) return NaN;
  const offset = /^(-?\d+(?:\.\d+)?)(ms|s|t|h|m)$/i.exec(cleaned);
  if (offset) {
    const num = Number(offset[1]);
    if (!Number.isFinite(num)) return NaN;
    switch (offset[2].toLowerCase()) {
      case "ms":
        return num / 1000;
      case "t":
        return num / 10000000;
      case "h":
        return num * 3600;
      case "m":
        return num * 60;
      default:
        return num;
    }
  }
  if (/^-?\d+(?:\.\d+)?$/.test(cleaned)) return Number(cleaned);
  return parseVttTimestamp(cleaned);
}

/** Parse TTML/DFXP (`<tt><body><div><p begin end|dur>`). */
export function parseTtml(raw) {
  const text = String(raw ?? "").replace(/<br\s*\/?>/gi, " ");
  const re = /<p\b([^>]*)>([\s\S]*?)<\/p>/gi;
  const out = [];
  let match;
  while ((match = re.exec(text))) {
    const attrs = match[1] || "";
    const start = parseTtmlTimestamp(readStringAttr(attrs, "begin"));
    if (!Number.isFinite(start)) continue;
    const end = parseTtmlTimestamp(readStringAttr(attrs, "end"));
    const dur = parseTtmlTimestamp(readStringAttr(attrs, "dur"));
    const endSec = Number.isFinite(end)
      ? end
      : Number.isFinite(dur)
        ? start + dur
        : start + DEFAULT_CUE_DURATION_SECONDS;
    out.push(buildCue(start, endSec, match[2]));
  }
  return finalizeCues(out);
}

/** Parse WebVTT. */
export function parseVtt(raw) {
  const lines = String(raw ?? "").replace(/\r\n?/g, "\n").split("\n");
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i].trim();
    if (!line) {
      i++;
      continue;
    }
    if (line.startsWith("WEBVTT") || line.startsWith("NOTE") || line.startsWith("STYLE")) {
      i++;
      continue;
    }
    let timingLine = null;
    let textStart = i;
    if (line.includes("-->")) {
      timingLine = line;
      textStart = i + 1;
    } else if (i + 1 < lines.length && lines[i + 1].includes("-->")) {
      timingLine = lines[i + 1].trim();
      textStart = i + 2;
    }
    if (!timingLine) {
      i++;
      continue;
    }
    const [left, right] = timingLine.split("-->");
    const start = parseVttTimestamp(left);
    const rightToken = String(right || "").trim().split(/\s+/)[0] || "";
    const end = parseVttTimestamp(rightToken);
    let j = textStart;
    const textLines = [];
    while (j < lines.length && lines[j].trim() !== "") {
      textLines.push(lines[j]);
      j++;
    }
    if (Number.isFinite(start)) {
      out.push(buildCue(start, Number.isFinite(end) ? end : start + DEFAULT_CUE_DURATION_SECONDS, textLines.join(" ")));
    }
    i = j;
  }
  return finalizeCues(out);
}

/** Parse Bilibili subtitle JSON (`body[].from/to/content`). */
export function parseBilibiliJson(raw) {
  let data;
  try {
    data = JSON.parse(String(raw ?? ""));
  } catch (_) {
    return [];
  }
  const body = Array.isArray(data)
    ? data
    : data && Array.isArray(data.body)
      ? data.body
      : data && data.data && Array.isArray(data.data.body)
        ? data.data.body
        : null;
  if (!Array.isArray(body)) return [];
  const out = [];
  for (const item of body) {
    if (!item || typeof item !== "object") continue;
    const start = Number(item.from);
    if (!Number.isFinite(start)) continue;
    const end = Number(item.to);
    out.push(buildCue(start, Number.isFinite(end) ? end : start + DEFAULT_CUE_DURATION_SECONDS, item.content ?? item.text ?? ""));
  }
  return finalizeCues(out);
}

function cueArrayFromJson(data) {
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== "object") return null;
  for (const key of ["cues", "subtitles", "captions", "results", "segments", "items"]) {
    if (Array.isArray(data[key])) return data[key];
  }
  if (data.data && typeof data.data === "object" && !Array.isArray(data.data)) {
    return cueArrayFromJson(data.data);
  }
  return null;
}

function firstNumberField(item, keys) {
  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(item, key) && item[key] !== null && item[key] !== "") {
      const value = Number(item[key]);
      if (Number.isFinite(value)) return value;
    }
  }
  return NaN;
}

function firstStringField(item, keys) {
  for (const key of keys) {
    if (typeof item[key] === "string") return item[key];
  }
  return "";
}

/** Parse generic cue JSON lists (Disney+/Udemy shapes: cues/captions/results arrays). */
export function parseCueJson(raw) {
  let data;
  try {
    data = JSON.parse(String(raw ?? ""));
  } catch (_) {
    return [];
  }
  const list = cueArrayFromJson(data);
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const startMs = firstNumberField(item, ["startMs", "start_ms"]);
    const endMs = firstNumberField(item, ["endMs", "end_ms"]);
    let start = firstNumberField(item, ["start", "startTime", "start_time", "from", "begin"]);
    let end = firstNumberField(item, ["end", "endTime", "end_time", "to"]);
    if (!Number.isFinite(start) && Number.isFinite(startMs)) start = startMs / 1000;
    if (!Number.isFinite(end) && Number.isFinite(endMs)) end = endMs / 1000;
    if (!Number.isFinite(start)) continue;
    if (!Number.isFinite(end)) {
      const durMs = firstNumberField(item, ["durationMs", "duration_ms"]);
      const dur = firstNumberField(item, ["duration", "dur"]);
      if (Number.isFinite(durMs)) end = start + durMs / 1000;
      else if (Number.isFinite(dur)) end = start + dur;
      else end = start + DEFAULT_CUE_DURATION_SECONDS;
    }
    const text = firstStringField(item, ["text", "content", "caption", "value", "plainText"]);
    out.push(buildCue(start, end, text));
  }
  return finalizeCues(out);
}

/** Normalize HTML5 TextTrackCue objects (`startTime`/`endTime`/`text`) to `Cue[]`. */
export function parseTextTrackCues(rawCues) {
  let list = [];
  try {
    if (rawCues && typeof rawCues.length === "number") list = Array.from(rawCues);
  } catch (_) {
    list = [];
  }
  const out = [];
  for (const cue of list) {
    if (!cue || typeof cue !== "object") continue;
    const start = Number(cue.startTime);
    if (!Number.isFinite(start)) continue;
    const end = Number(cue.endTime);
    out.push(buildCue(start, Number.isFinite(end) ? end : start + DEFAULT_CUE_DURATION_SECONDS, cue.text));
  }
  return finalizeCues(out);
}

/** Detect the payload format from its leading characters. */
export function detectSubtitleFormat(raw) {
  const text = String(raw ?? "").trimStart();
  if (!text) return "unknown";
  if (text.startsWith("{") || text.startsWith("[")) return "json3";
  if (text.startsWith("WEBVTT")) return "vtt";
  if (/^<\?xml/i.test(text) || /^<tt(?:\s|:|>)/i.test(text)) {
    if (/<tt(?:\s|:|>)/i.test(text)) return "ttml";
    if (/^<transcript\b/i.test(text)) return "xml";
  }
  if (/^<(transcript|text)\b/i.test(text)) return "xml";
  return "unknown";
}

const FORMAT_PARSERS = {
  json3: parseJson3,
  bilibili: parseBilibiliJson,
  "cue-json": parseCueJson,
  vtt: parseVtt,
  xml: parseXml,
  ttml: parseTtml,
};

/**
 * Parse a subtitle response body regardless of format. `options.format` is an
 * optional hint ("ttml" | "bilibili" | "cue-json" | "vtt" | "xml" | "json3");
 * the detected format is tried first, then every other parser as a fallback.
 * Returns `Cue[]`.
 */
export function parseSubtitleResponse(raw, options = {}) {
  const text = String(raw ?? "");
  if (!text.trim()) return [];
  const seen = [];
  const push = (fn) => {
    if (fn && !seen.includes(fn)) seen.push(fn);
  };
  const hint = options && typeof options.format === "string" ? options.format.toLowerCase() : "";
  if (hint && hint !== "auto") {
    push(FORMAT_PARSERS[hint]);
    if (hint === "json" || hint === "cue-json") push(parseCueJson);
    if (hint === "bilibili") push(parseBilibiliJson);
  }
  const detected = detectSubtitleFormat(text);
  const order = {
    json3: [parseJson3, parseBilibiliJson, parseCueJson, parseVtt, parseXml, parseTtml],
    vtt: [parseVtt, parseTtml, parseXml, parseBilibiliJson, parseCueJson, parseJson3],
    xml: [parseXml, parseTtml, parseVtt, parseBilibiliJson, parseCueJson, parseJson3],
    ttml: [parseTtml, parseXml, parseVtt, parseBilibiliJson, parseCueJson, parseJson3],
    unknown: [parseJson3, parseBilibiliJson, parseCueJson, parseVtt, parseXml, parseTtml],
  }[detected] || [parseJson3, parseBilibiliJson, parseCueJson, parseVtt, parseXml, parseTtml];
  for (const parse of order) push(parse);
  push(parseJson3);
  push(parseBilibiliJson);
  push(parseCueJson);
  push(parseVtt);
  push(parseXml);
  push(parseTtml);
  for (const parse of seen) {
    const cues = parse(text);
    if (cues.length) return cues;
  }
  return [];
}
