/**
 * Subtitle document adapter (SRT / VTT / ASS / LRC) — plan 180 P1.
 */

import { decodeText, exportedFileName, escapeHtml, wrapHtmlDocument } from "./util.js";
import { createSegment, shouldSkipSegment } from "../../core/document/segments.js";

function pad(n, len = 2) {
  return String(Math.floor(n)).padStart(len, "0");
}

function parseClockToMs(hours, minutes, seconds, ms = 0) {
  return ((Number(hours) * 60 + Number(minutes)) * 60 + Number(seconds)) * 1000 + Number(ms);
}

function parseTimeToMs(value) {
  const raw = String(value || "").trim();
  let m = /^(\d+):(\d{2}):(\d{2})[.,](\d{1,3})$/.exec(raw);
  if (m) {
    const ms = Number(String(m[4]).padEnd(3, "0"));
    return parseClockToMs(m[1], m[2], m[3], ms);
  }
  m = /^(\d{1,2}):(\d{2})[.,](\d{1,3})$/.exec(raw);
  if (m) return parseClockToMs(0, m[1], m[2], Number(String(m[3]).padEnd(3, "0")));
  return NaN;
}

function formatSrtTime(ms) {
  const total = Math.max(0, Math.round(ms));
  const h = Math.floor(total / 3600000);
  const m = Math.floor((total % 3600000) / 60000);
  const s = Math.floor((total % 60000) / 1000);
  const milli = total % 1000;
  return `${pad(h)}:${pad(m)}:${pad(s)},${pad(milli, 3)}`;
}

function formatVttTime(ms) {
  return formatSrtTime(ms).replace(",", ".");
}

function formatAssTime(ms) {
  const total = Math.max(0, Math.round(ms));
  const h = Math.floor(total / 3600000);
  const m = Math.floor((total % 3600000) / 60000);
  const s = Math.floor((total % 60000) / 1000);
  const cs = Math.floor((total % 1000) / 10);
  return `${h}:${pad(m)}:${pad(s)}.${pad(cs)}`;
}

function formatLrcTime(ms) {
  const total = Math.max(0, Math.round(ms));
  const m = Math.floor(total / 60000);
  const s = Math.floor((total % 60000) / 1000);
  const cs = Math.floor((total % 1000) / 10);
  return `${pad(m)}:${pad(s)}.${pad(cs)}`;
}

export function subtitleExtension(fileName) {
  const name = String(fileName || "");
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "srt";
}

export function parseSubtitleText(rawText, format) {
  const text = String(rawText ?? "").replace(/\r\n?/g, "\n");
  if (format === "vtt") return parseVtt(text);
  if (format === "ass") return parseAss(text);
  if (format === "lrc") return parseLrc(text);
  return parseSrt(text);
}

function parseSrt(text) {
  const blocks = text.split(/\n{2,}/);
  const cues = [];
  for (const block of blocks) {
    const lines = block.split("\n").filter((l) => l.length > 0);
    if (!lines.length) continue;
    let timeIdx = lines.findIndex((l) => l.includes("-->"));
    if (timeIdx === -1) continue;
    let index = null;
    if (timeIdx === 1 && /^\d+$/.test(lines[0].trim())) index = lines[0].trim();
    const m = /^(.+?)\s*-->\s*(\S+)/.exec(lines[timeIdx]);
    if (!m) continue;
    const start = parseTimeToMs(m[1]);
    const end = parseTimeToMs(m[2]);
    if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
    const body = lines.slice(timeIdx + 1).join("\n");
    cues.push({ index, start, end, text: body, settings: "" });
  }
  return { cues, header: "" };
}

function parseVtt(text) {
  const lines = text.split("\n");
  let i = 0;
  if (/^WEBVTT/i.test(lines[0] || "")) {
    i = 1;
    while (i < lines.length && lines[i].trim() !== "") i += 1;
  }
  const blocks = lines.slice(i).join("\n").split(/\n{2,}/);
  const cues = [];
  for (const block of blocks) {
    const blockLines = block.split("\n").filter((l) => l.length > 0);
    if (!blockLines.length) continue;
    let timeIdx = blockLines.findIndex((l) => l.includes("-->"));
    if (timeIdx === -1) continue;
    let id = null;
    if (timeIdx === 1) id = blockLines[0].trim();
    const m = /^(.+?)\s*-->\s*(\S+)(.*)$/.exec(blockLines[timeIdx]);
    if (!m) continue;
    const start = parseTimeToMs(m[1]);
    const end = parseTimeToMs(m[2]);
    if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
    cues.push({ id, start, end, settings: (m[3] || "").trim(), text: blockLines.slice(timeIdx + 1).join("\n") });
  }
  return { cues, header: "WEBVTT" };
}

function parseAss(text) {
  const lines = text.split("\n");
  const eventsIdx = lines.findIndex((l) => /^\[Events\]/i.test(l.trim()));
  if (eventsIdx === -1) return { cues: [], header: text, formatLine: null, prefix: text, eventLines: [] };
  let formatFields = null;
  const cues = [];
  const events = [];
  for (let i = eventsIdx + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^\[/.test(line.trim())) {
      // Preserve trailing sections after [Events].
      events.push(line);
      continue;
    }
    const formatMatch = /^Format:\s*(.*)$/i.exec(line.trim());
    if (formatMatch) {
      formatFields = formatMatch[1].split(",").map((f) => f.trim());
      continue;
    }
    if (/^Dialogue:/i.test(line.trim()) && formatFields) {
      const payload = line.slice(line.indexOf(":") + 1);
      const parts = payload.split(",");
      const textStartIndex = parts.length - 1;
      // Dialogue can contain commas inside Text; re-split using field count.
      const fields = [];
      let rest = payload;
      for (let f = 0; f < formatFields.length - 1; f += 1) {
        const comma = rest.indexOf(",");
        if (comma === -1) break;
        fields.push(rest.slice(0, comma).trim());
        rest = rest.slice(comma + 1);
      }
      fields.push(rest);
      const textIdx = formatFields.findIndex((f) => f.toLowerCase() === "text");
      const startIdx = formatFields.findIndex((f) => f.toLowerCase() === "start");
      const endIdx = formatFields.findIndex((f) => f.toLowerCase() === "end");
      const start = parseTimeToMs(fields[startIdx]);
      const end = parseTimeToMs(fields[endIdx]);
      const dialogueText = fields[textIdx] ?? "";
      cues.push({
        start,
        end,
        text: dialogueText,
        assFields: fields.slice(),
        assStartRaw: fields[startIdx],
        assEndRaw: fields[endIdx],
        rawLine: line,
      });
      continue;
    }
    events.push(line);
  }
  return { cues, header: "", formatFields, formatLine: null, prefix: lines.slice(0, eventsIdx + 1).join("\n"), trailing: [] };
}

function parseLrc(text) {
  const cues = [];
  for (const line of text.split("\n")) {
    const match = /^((?:\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\])+)(.*)$/.exec(line.trim());
    if (!match) continue;
    const stamps = match[1].match(/\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\]/g) || [];
    const body = match[2] || "";
    for (const stamp of stamps) {
      const inner = stamp.slice(1, -1);
      const [mm, ssPart] = inner.split(":");
      const [ss, frac = "0"] = ssPart.split(/[.:]/);
      const ms = parseClockToMs(0, mm, ss, Number(String(frac).padEnd(3, "0")));
      cues.push({ start: ms, end: ms + 3000, text: body, lrcTimestamp: stamp });
    }
  }
  cues.sort((a, b) => a.start - b.start);
  for (let i = 0; i < cues.length - 1; i += 1) {
    if (cues[i].end > cues[i + 1].start) cues[i].end = cues[i + 1].start;
  }
  return { cues, header: "" };
}

export function parseSubtitle(buffer, { fileName = "subtitle.srt", options = {} } = {}) {
  void options;
  const format = subtitleExtension(fileName);
  if (!["srt", "vtt", "ass", "lrc"].includes(format)) {
    const err = new Error("unsupported_subtitle_format");
    err.code = "unsupported_subtitle_format";
    throw err;
  }
  const raw = decodeText(buffer);
  const parsed = parseSubtitleText(raw, format);
  const segments = [];
  parsed.cues.forEach((cue, index) => {
    const displayText = format === "ass" ? assVisibleText(cue.text) : String(cue.text || "").replace(/\s+/g, " ").trim();
    const seg = createSegment(`s${segments.length}`, displayText, {
      kind: "cue",
      cueIndex: index,
      sourceText: displayText,
    });
    if (shouldSkipSegment(displayText)) seg.status = "skipped";
    segments.push(seg);
    cue.segmentId = seg.id;
  });
  return {
    format: "subtitle",
    segments,
    doc: { raw, subtitleFormat: format, parsed },
    meta: { format, cueCount: parsed.cues.length },
    warnings: [],
  };
}

function assOverridePrefix(text) {
  const matches = String(text || "").match(/^(?:\{[^}]*\})+/) || [];
  return matches.join("");
}

function assVisibleText(text) {
  return String(text || "")
    .replace(/\{[^}]*\}/g, "")
    .replace(/\\N/g, " ")
    .replace(/\\n/g, " ")
    .trim();
}

function translationsByCue(segments) {
  const map = new Map();
  for (const seg of segments) map.set(seg.meta?.cueIndex, seg);
  return map;
}

function cueTextFor(cue, seg, mode, order, { ass = false } = {}) {
  const original = ass ? assVisibleText(cue.text) : String(cue.text || "").trim();
  const trans = seg && seg.status !== "failed" ? String(seg.translation || "").trim() : "";
  if (mode === "translation") return trans || original;
  if (!trans) return original;
  return order === "translation" ? `${trans}\n${original}` : `${original}\n${trans}`;
}

function renderSrt(cues, segMap, { mode, order, track }) {
  const blocks = [];
  let seq = 1;
  const pushCue = (start, end, text) => {
    blocks.push(`${seq}\n${formatSrtTime(start)} --> ${formatSrtTime(end)}\n${text}`);
    seq += 1;
  };
  for (const cue of cues) {
    const seg = segMap.get(cue.index);
    if (track === "dual" && mode !== "translation") {
      const trans = String(seg?.translation || "").trim();
      if (trans) pushCue(cue.start, cue.end, trans);
      pushCue(cue.start, cue.end, String(cue.text || "").trim());
    } else {
      const text = cueTextFor(cue, seg, mode, order);
      pushCue(cue.start, cue.end, text);
    }
  }
  return blocks.join("\n\n") + "\n";
}

function renderVtt(cues, segMap, { mode, order, track }) {
  const blocks = ["WEBVTT"];
  for (const cue of cues) {
    const seg = segMap.get(cue.index);
    const settings = cue.settings ? ` ${cue.settings}` : "";
    if (track === "dual" && mode !== "translation") {
      const trans = String(seg?.translation || "").trim();
      if (trans) blocks.push(`${formatVttTime(cue.start)} --> ${formatVttTime(cue.end)}${settings}\n${trans}`);
      blocks.push(`${formatVttTime(cue.start)} --> ${formatVttTime(cue.end)}${settings}\n${String(cue.text || "").trim()}`);
    } else {
      blocks.push(`${formatVttTime(cue.start)} --> ${formatVttTime(cue.end)}${settings}\n${cueTextFor(cue, seg, mode, order)}`);
    }
  }
  return blocks.join("\n\n") + "\n";
}

function renderAss(parsed, segMap, { mode, order, track }) {
  const formatFields = parsed.doc.parsed.formatFields || ["Layer", "Start", "End", "Style", "Name", "MarginL", "MarginR", "MarginV", "Effect", "Text"];
  const textIdx = formatFields.findIndex((f) => f.toLowerCase() === "text");
  const prefix = parsed.doc.parsed.prefix || "[Events]";
  const lines = [prefix];
  if (!parsed.doc.parsed.formatFields) lines.push(`Format: ${formatFields.join(", ")}`);
  const makeDialogue = (cue, text) => {
    const fields = cue.assFields.slice();
    fields[textIdx] = text;
    return `Dialogue: ${fields.join(",")}`;
  };
  for (const cue of parsed.doc.parsed.cues) {
    const seg = segMap.get(cue.index);
    const prefixTags = assOverridePrefix(cue.text);
    const original = assVisibleText(cue.text);
    const trans = String(seg?.translation || "").trim();
    if (track === "dual" && mode !== "translation") {
      if (trans) lines.push(makeDialogue(cue, `${prefixTags}${trans}`));
      lines.push(makeDialogue(cue, `${prefixTags}${original}`));
    } else if (mode === "translation") {
      lines.push(makeDialogue(cue, `${prefixTags}${trans || original}`));
    } else {
      const combined = trans
        ? order === "translation" ? `${trans}\\N${original}` : `${original}\\N${trans}`
        : original;
      lines.push(makeDialogue(cue, `${prefixTags}${combined}`));
    }
  }
  return lines.join("\n") + "\n";
}

function renderLrc(parsed, segMap, { mode, order }) {
  const lines = [];
  for (const cue of parsed.doc.parsed.cues) {
    const seg = segMap.get(cue.index);
    const stamp = cue.lrcTimestamp;
    const original = String(cue.text || "").trim();
    const trans = String(seg?.translation || "").trim();
    if (mode === "translation") {
      lines.push(`${stamp}${trans || original}`);
    } else if (trans) {
      if (order === "translation") lines.push(`${stamp}${trans}`, `${stamp}${original}`);
      else lines.push(`${stamp}${original}`, `${stamp}${trans}`);
    } else {
      lines.push(`${stamp}${original}`);
    }
  }
  return lines.join("\n") + "\n";
}

function plainText(cues, segMap, { mode, order }) {
  const lines = [];
  for (const cue of cues) {
    const seg = segMap.get(cue.index);
    const original = String(cue.text || "").replace(/\{[^}]*\}/g, "").trim();
    const trans = String(seg?.translation || "").trim();
    if (mode === "translation") lines.push(trans || original);
    else if (trans) {
      if (order === "translation") lines.push(trans, original);
      else lines.push(original, trans);
    } else lines.push(original);
  }
  return lines.join("\n") + "\n";
}

export function renderSubtitle(parsed, segments, options = {}) {
  const mode = options.mode || "bilingual";
  const order = options.order || "original";
  const track = options.track || "single";
  const includeTimestamp = options.includeTimestamp !== false;
  const segMap = translationsByCue(segments);
  parsed.doc.parsed.cues.forEach((cue, index) => {
    const seg = segMap.get(index);
    cue.index = index;
    if (!seg && cue.segmentId) segMap.set(index, { translation: "", status: "pending" });
    void seg;
  });
  // Re-key segMap by cue index explicitly (segments carry meta.cueIndex).
  const byIndex = new Map();
  for (const seg of segments) {
    if (seg.meta?.cueIndex !== undefined) byIndex.set(seg.meta.cueIndex, seg);
  }
  if (!includeTimestamp) return plainText(parsed.doc.parsed.cues, byIndex, { mode, order });
  switch (parsed.doc.subtitleFormat) {
    case "vtt":
      return renderVtt(parsed.doc.parsed.cues, byIndex, { mode, order, track });
    case "ass":
      return renderAss(parsed, byIndex, { mode, order, track });
    case "lrc":
      return renderLrc(parsed, byIndex, { mode, order });
    default:
      return renderSrt(parsed.doc.parsed.cues, byIndex, { mode, order, track });
  }
}

export function exportSubtitle(parsed, segments, { mode = "bilingual", fileName = "subtitle.srt", subtitleOrder = "original", subtitleTrack = "single", includeTimestamp = true } = {}) {
  const text = renderSubtitle(parsed, segments, { mode, order: subtitleOrder, track: subtitleTrack, includeTimestamp });
  const ext = parsed.doc.subtitleFormat || "srt";
  const mime = ext === "vtt" ? "text/vtt" : ext === "ass" ? "text/x-ssa" : "text/plain";
  return {
    blob: new Blob([text], { type: `${mime};charset=utf-8` }),
    fileName: exportedFileName(fileName, mode, ext),
    mime,
  };
}

export function exportSubtitlePlainText(parsed, segments, { mode = "bilingual", fileName = "subtitle.srt", subtitleOrder = "original" } = {}) {
  const text = plainText(parsed.doc.parsed.cues, translationsByCue(segments), { mode, order: subtitleOrder });
  return {
    blob: new Blob([text], { type: "text/plain;charset=utf-8" }),
    fileName: `${fileName.replace(/\.[^.]+$/, "")}.txt`,
    mime: "text/plain",
  };
}

export function previewSubtitleHtml(parsed, segments, { title = "Subtitles" } = {}) {
  const byIndex = new Map();
  for (const seg of segments) if (seg.meta?.cueIndex !== undefined) byIndex.set(seg.meta.cueIndex, seg);
  const rows = parsed.doc.parsed.cues.map((cue, index) => {
    const seg = byIndex.get(index);
    return `<tr><td>${escapeHtml(formatSrtTime(cue.start).replace(",", "."))}</td><td>${escapeHtml(formatSrtTime(cue.end).replace(",", "."))}</td><td>${escapeHtml(cue.text)}</td><td>${escapeHtml(seg?.translation || "")}</td></tr>`;
  }).join("\n");
  return wrapHtmlDocument(
    title,
    `<table><thead><tr><th>Start</th><th>End</th><th>Source</th><th>Translation</th></tr></thead><tbody>${rows}</tbody></table>`
  );
}
