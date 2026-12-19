/**
 * BYOK AI smart sentence splitting for YouTube ASR cues (plan 148 P3) — pure.
 *
 * Input: rule-merged ASR cues. The AI is asked to only re-split each cue into
 * natural sentences (never translate or rewrite). Output is a strict JSON
 * array `<split id>` → sentences; everything invalid is dropped so the caller
 * falls back to the rule-merged cue. Timing is distributed proportionally to
 * sentence length.
 */

import { planBatches } from "./batch.js";

export const AI_SPLIT_LIMITS = Object.freeze({ maxCues: 8, maxChars: 1200 });
export const AI_SPLIT_MAX_SENTENCES = 12;
const MAX_SENTENCE_LENGTH = 500;

export const AI_SPLIT_SYSTEM_PROMPT =
  `You are a subtitle sentence segmentation engine. You split auto-generated subtitle text into natural, complete sentences.\n` +
  `Do not translate, rewrite, summarize, add or omit any words. Keep the original language.\n` +
  `The user sends items in the form <split id="cue-1">text</split>.\n` +
  `Reply with ONLY a JSON array (no markdown, no explanation) in this exact shape:\n` +
  `[{"id":"cue-1","sentences":["first sentence.","second sentence."]}]\n` +
  `Rules:\n` +
  `- One entry per input id, in the same order.\n` +
  `- Concatenating the sentences of an entry must reproduce the original text exactly (only whitespace may differ).\n` +
  `- Split only at sentence boundaries; keep the original punctuation.\n` +
  `- If an item is already a single sentence, return it as a single-element array.`;

export const AI_SPLIT_ASSISTANT_PROMPT = "I understand. Please give me the JSON.";

function escapeXmlText(text) {
  return String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Build the `<split id="...">…</split>` block list requested by the prompt. */
export function buildAiSplitContent(cues) {
  const parts = [];
  for (const cue of Array.isArray(cues) ? cues : []) {
    const text = String(cue && cue.text != null ? cue.text : "").trim();
    if (!cue || !text) continue;
    parts.push(`<split id="${cue.id}">${escapeXmlText(text)}</split>`);
  }
  return parts.join("\n");
}

/** Adjacent cue batches respecting the AI request limits. */
export function planAiSplitBatches(cues) {
  return planBatches(cues, AI_SPLIT_LIMITS);
}

function stripWhitespace(text) {
  return String(text ?? "").replace(/\s+/g, "");
}

function extractJsonCandidates(text) {
  const raw = String(text ?? "").trim();
  if (!raw) return [];
  const candidates = [];
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(raw);
  if (fence) candidates.push(fence[1].trim());
  candidates.push(raw);
  for (const [open, close] of [["[", "]"], ["{", "}"]]) {
    const start = raw.indexOf(open);
    const end = raw.lastIndexOf(close);
    if (start >= 0 && end > start) candidates.push(raw.slice(start, end + 1));
  }
  return candidates;
}

function entriesFromParsed(parsed) {
  if (Array.isArray(parsed)) return parsed;
  if (!parsed || typeof parsed !== "object") return null;
  if (Array.isArray(parsed.items)) return parsed.items;
  if (Array.isArray(parsed.sentences)) return null;
  const entries = [];
  for (const [id, sentences] of Object.entries(parsed)) {
    entries.push({ id, sentences });
  }
  return entries;
}

/**
 * Parse and strictly validate the AI response.
 * Returns `Map<id, sentences[]>` containing only entries that:
 *   - reference an input cue id
 *   - have 1..12 non-empty single-line sentence strings
 *   - reproduce the original cue text once whitespace is ignored
 */
export function parseAiSplitResponse(accumulatedText, cues) {
  const out = new Map();
  const cueMap = new Map();
  for (const cue of Array.isArray(cues) ? cues : []) {
    if (cue && typeof cue.id === "string") cueMap.set(cue.id, cue);
  }
  if (cueMap.size === 0) return out;
  let parsed = null;
  for (const candidate of extractJsonCandidates(accumulatedText)) {
    try {
      const value = JSON.parse(candidate);
      const entries = entriesFromParsed(value);
      if (entries) {
        parsed = entries;
        break;
      }
    } catch (_) {
      /* try the next candidate */
    }
  }
  if (!Array.isArray(parsed)) return out;
  for (const entry of parsed) {
    if (!entry || typeof entry !== "object") continue;
    const id = typeof entry.id === "string" ? entry.id : "";
    const cue = cueMap.get(id);
    if (!cue) continue;
    const rawSentences = entry.sentences;
    if (!Array.isArray(rawSentences)) continue;
    if (rawSentences.length < 1 || rawSentences.length > AI_SPLIT_MAX_SENTENCES) continue;
    const sentences = [];
    let valid = true;
    for (const item of rawSentences) {
      if (typeof item !== "string") {
        valid = false;
        break;
      }
      const sentence = item.trim();
      if (!sentence || sentence.length > MAX_SENTENCE_LENGTH || /[\r\n]/.test(sentence)) {
        valid = false;
        break;
      }
      sentences.push(sentence);
    }
    if (!valid) continue;
    const original = stripWhitespace(cue.text);
    if (!original) continue;
    if (stripWhitespace(sentences.join(" ")) !== original) continue;
    out.set(id, sentences);
  }
  return out;
}

function roundMs(value) {
  return Math.round(value * 1000) / 1000;
}

/**
 * Split one cue's `[start, end]` window across sentences proportionally to
 * their visible character count. Returns new cues with ids `${id}-s1`…
 */
export function splitCueBySentences(cue, sentences) {
  if (!cue) return [];
  const clean = (Array.isArray(sentences) ? sentences : [])
    .map((sentence) => String(sentence ?? "").trim())
    .filter((sentence) => sentence.length > 0);
  if (clean.length === 0) return [{ ...cue }];
  if (clean.length === 1) return [{ ...cue, text: clean[0] }];
  const start = Number(cue.start);
  const end = Number(cue.end);
  const duration = end - start;
  const weights = clean.map((sentence) => Math.max(1, stripWhitespace(sentence).length));
  const total = weights.reduce((sum, weight) => sum + weight, 0) || 1;
  const out = [];
  let acc = 0;
  let cursor = start;
  for (let i = 0; i < clean.length; i++) {
    acc += weights[i];
    const nextBoundary = i === clean.length - 1 ? end : roundMs(start + (duration * acc) / total);
    const cueEnd = Math.max(cursor, nextBoundary);
    out.push({
      ...cue,
      id: `${cue.id}-s${i + 1}`,
      start: cursor,
      end: cueEnd,
      text: clean[i],
    });
    cursor = cueEnd;
  }
  return out;
}

/**
 * Apply validated split results onto the cue list. Cues with a single
 * sentence (or no result) stay untouched; multi-sentence results replace the
 * original cue with proportionally timed sub-cues.
 */
export function applyAiSplitResults(cues, splitMap) {
  const map = splitMap instanceof Map ? splitMap : new Map();
  const out = [];
  for (const cue of Array.isArray(cues) ? cues : []) {
    if (!cue) continue;
    const sentences = map.get(cue.id);
    if (Array.isArray(sentences) && sentences.length > 1) {
      const parts = splitCueBySentences(cue, sentences);
      if (parts.length > 1) {
        out.push(...parts);
        continue;
      }
    }
    out.push({ ...cue });
  }
  return out;
}
