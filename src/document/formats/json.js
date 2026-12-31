/**
 * JSON document adapter (plan 180 P1).
 */

import { decodeText, exportedFileName } from "./util.js";
import { createSegment, shouldSkipSegment } from "../../core/document/segments.js";

function pathKey(path) {
  return path.map((p) => String(p)).join("\u0000");
}

function detectIndent(text) {
  const match = /\n([ \t]+)"/.exec(text);
  if (!match) return 2;
  const ws = match[1];
  if (ws.includes("\t")) return "\t";
  return Math.min(8, Math.max(1, ws.length));
}

function collectJson(value, scope, segments, path = []) {
  const add = (text, target, segPath, extra = {}) => {
    const seg = createSegment(`s${segments.length}`, text, {
      ...extra,
      kind: "json",
      target,
      path: segPath.slice(),
      pathKey: pathKey(segPath),
      sourceText: text,
    });
    if (shouldSkipSegment(text)) seg.status = "skipped";
    segments.push(seg);
  };

  if (typeof value === "string") {
    if (scope !== "key") add(value, "value", path);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => collectJson(item, scope, segments, [...path, index]));
    return;
  }
  if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) {
      if (scope === "all" || scope === "key") add(key, "key", [...path, key]);
      collectJson(child, scope, segments, [...path, key]);
    }
  }
}

export function parseJson(buffer, { options = {} } = {}) {
  const raw = decodeText(buffer);
  let value;
  try {
    value = JSON.parse(raw);
  } catch (error) {
    const err = new Error("json_parse_failed");
    err.code = "json_parse_failed";
    err.detail = error?.message || String(error);
    throw err;
  }
  const scope = ["all", "key", "value"].includes(options.documentTranslationJsonScope)
    ? options.documentTranslationJsonScope
    : "value";
  const segments = [];
  collectJson(value, scope, segments);
  return {
    format: "json",
    segments,
    doc: { raw, value, indent: detectIndent(raw) },
    meta: { scope, charCount: raw.length },
    warnings: [],
  };
}

function translatePathSet() {
  return new Map();
}

function rebuildJson(value, segments, state, path = []) {
  if (typeof value === "string") {
    const seg = state.valueSegs.get(pathKey(path));
    if (seg && seg.translation) return seg.translation;
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item, index) => rebuildJson(item, segments, state, [...path, index]));
  }
  if (value && typeof value === "object") {
    const out = {};
    for (const [key, child] of Object.entries(value)) {
      const keySeg = state.keySegs.get(pathKey([...path, key]));
      let nextKey = key;
      if (keySeg && keySeg.translation) {
        const candidate = keySeg.translation;
        if (candidate && !Object.prototype.hasOwnProperty.call(out, candidate)) nextKey = candidate;
      }
      out[nextKey] = rebuildJson(child, segments, state, [...path, key]);
    }
    return out;
  }
  return value;
}

export function translatedJsonText(parsed, segments) {
  const state = { valueSegs: new Map(), keySegs: new Map() };
  for (const seg of segments) {
    if (!seg.translation) continue;
    if (seg.meta?.target === "key") state.keySegs.set(seg.meta.pathKey, seg);
    else state.valueSegs.set(seg.meta.pathKey, seg);
  }
  const rebuilt = rebuildJson(parsed.doc.value, segments, state);
  return JSON.stringify(rebuilt, null, parsed.doc.indent);
}

export function exportJson(parsed, segments, { mode = "bilingual", fileName = "document.json" } = {}) {
  void mode;
  const text = translatedJsonText(parsed, segments) + "\n";
  return {
    blob: new Blob([text], { type: "application/json;charset=utf-8" }),
    fileName: exportedFileName(fileName, "translation", "json"),
    mime: "application/json",
  };
}

export function originalJsonText(parsed) {
  return JSON.stringify(parsed.doc.value, null, parsed.doc.indent);
}
