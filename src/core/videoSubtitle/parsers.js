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

/** Detect the payload format from its leading characters. */
export function detectSubtitleFormat(raw) {
  const text = String(raw ?? "").trimStart();
  if (!text) return "unknown";
  if (text.startsWith("{") || text.startsWith("[")) return "json3";
  if (text.startsWith("WEBVTT")) return "vtt";
  if (/^<(\?xml|transcript|text|tt)\b/i.test(text)) return "xml";
  return "unknown";
}

/**
 * Parse a subtitle response body regardless of format. Tries the detected
 * format first, then every other format as a fallback. Returns `Cue[]`.
 */
export function parseSubtitleResponse(raw) {
  const text = String(raw ?? "");
  if (!text.trim()) return [];
  const detected = detectSubtitleFormat(text);
  const order = {
    json3: [parseJson3, parseVtt, parseXml],
    vtt: [parseVtt, parseXml, parseJson3],
    xml: [parseXml, parseVtt, parseJson3],
    unknown: [parseJson3, parseVtt, parseXml],
  }[detected];
  for (const parse of order) {
    const cues = parse(text);
    if (cues.length) return cues;
  }
  return [];
}
