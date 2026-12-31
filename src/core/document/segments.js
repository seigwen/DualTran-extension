/**
 * Document segment model + batching helpers (plan 180 P1) — pure, host-free.
 */

export const GOOGLE_DOC_BATCH_LIMITS = Object.freeze({ maxSegments: 24, maxChars: 4000 });
export const AI_DOC_BATCH_LIMITS = Object.freeze({ maxSegments: 8, maxChars: 2500 });

const LETTER_RE = /\p{L}/u;
const DIGIT_RE = /\p{N}/u;
const PLACEHOLDER_RE = /⟦\s*\d+\s*⟧/g;
const URL_ONLY_RE = /^(?:https?:\/\/|www\.)\S+$/i;

export function createSegment(id, text, meta = {}) {
  return {
    id,
    text: String(text ?? ""),
    translation: "",
    status: "pending",
    error: null,
    edited: false,
    meta,
  };
}

/** True when a segment has no translatable content. */
export function shouldSkipSegment(text) {
  const raw = String(text ?? "").trim();
  if (!raw) return true;
  const stripped = raw.replace(PLACEHOLDER_RE, " ").trim();
  if (!stripped) return true;
  if (URL_ONLY_RE.test(stripped)) return true;
  if (!LETTER_RE.test(stripped) && !DIGIT_RE.test(stripped)) return true;
  // Pure numbers/punctuation carry no language.
  if (!LETTER_RE.test(stripped)) return true;
  return false;
}

/** Group pending segments by identical text (dedupe before batching). */
export function dedupeSegments(segments) {
  const groups = new Map();
  for (const segment of Array.isArray(segments) ? segments : []) {
    if (!segment || segment.status === "skipped") continue;
    if (segment.status === "done" || segment.status === "failed") continue;
    if (!segment.text) continue;
    const key = segment.text;
    let group = groups.get(key);
    if (!group) {
      group = { key, text: segment.text, segments: [] };
      groups.set(key, group);
    }
    group.segments.push(segment);
  }
  return Array.from(groups.values());
}

/** Split unique entries into character/count bounded batches. */
export function planBatches(entries, { maxSegments = 24, maxChars = 4000 } = {}) {
  const batches = [];
  let current = [];
  let chars = 0;
  const flush = () => {
    if (current.length) batches.push(current);
    current = [];
    chars = 0;
  };
  for (const entry of Array.isArray(entries) ? entries : []) {
    const text = String(entry?.text ?? "");
    if (!text) continue;
    const size = text.length;
    if (current.length > 0 && (current.length >= maxSegments || chars + size > maxChars)) flush();
    current.push(entry);
    chars += size;
    if (current.length >= maxSegments || chars >= maxChars) flush();
  }
  flush();
  return batches;
}

export function segmentStats(segments) {
  const stats = { total: 0, done: 0, failed: 0, pending: 0, skipped: 0, translating: 0 };
  for (const segment of Array.isArray(segments) ? segments : []) {
    stats.total += 1;
    switch (segment.status) {
      case "done":
        stats.done += 1;
        break;
      case "failed":
        stats.failed += 1;
        break;
      case "skipped":
        stats.skipped += 1;
        break;
      case "translating":
        stats.translating += 1;
        break;
      default:
        stats.pending += 1;
    }
  }
  stats.totalActive = stats.total - stats.skipped;
  return stats;
}

export function translationFor(segment) {
  if (!segment) return "";
  return String(segment.translation ?? "");
}

/** Reset failed/pending segments so they can be retried (edited values stay). */
export function resetSegmentsForRetry(segments) {
  for (const segment of Array.isArray(segments) ? segments : []) {
    if (segment.status === "failed" || segment.status === "pending") {
      segment.status = "pending";
      segment.error = null;
    }
  }
}

/** Split a batch in half (used for the single split-retry). */
export function splitBatchInHalf(batch) {
  const list = Array.isArray(batch) ? batch : [];
  if (list.length <= 1) return [list, []];
  const mid = Math.ceil(list.length / 2);
  return [list.slice(0, mid), list.slice(mid)];
}
