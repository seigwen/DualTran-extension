/**
 * Document rolling context builder (plan 180 P3) — pure, host-free.
 */

export const DOCUMENT_CONTEXT_DEFAULTS = Object.freeze({
  maxPrevSegments: 2,
  maxChars: 600,
  maxCharsPerSide: 200,
});

function trimTo(text, max) {
  const value = String(text ?? "").replace(/\s+/g, " ").trim();
  if (value.length <= max) return value;
  return `${value.slice(0, Math.max(0, max - 1)).trim()}…`;
}

/**
 * Build a small "preceding paragraphs" context block for the batch starting at
 * `batchStartIndex`. Returns "" when no previous translation exists.
 */
export function buildRollingContext(segments, batchStartIndex, options = {}) {
  const list = Array.isArray(segments) ? segments : [];
  const maxPrev = options.maxPrevSegments ?? DOCUMENT_CONTEXT_DEFAULTS.maxPrevSegments;
  const maxChars = options.maxChars ?? DOCUMENT_CONTEXT_DEFAULTS.maxChars;
  const perSide = options.maxCharsPerSide ?? DOCUMENT_CONTEXT_DEFAULTS.maxCharsPerSide;

  const previous = [];
  const startIndex = Math.max(0, Math.floor(Number(batchStartIndex) || 0));
  for (let i = startIndex - 1; i >= 0 && previous.length < maxPrev; i -= 1) {
    const seg = list[i];
    if (!seg) continue;
    if (!seg.translation || seg.status === "skipped") continue;
    previous.unshift({ source: seg.text, translation: seg.translation });
  }
  if (!previous.length) return "";

  let total = 0;
  const lines = [];
  for (const item of previous) {
    const src = trimTo(item.source, perSide);
    const dst = trimTo(item.translation, perSide);
    const block = `SRC: ${src}\nDST: ${dst}`;
    total += block.length;
    if (total > maxChars && lines.length) break;
    lines.push(block);
  }
  if (!lines.length) return "";

  const current = list[batchStartIndex];
  const chapterTitle = current?.meta?.chapterTitle ? String(current.meta.chapterTitle).trim() : "";
  const header = [
    "Context (preceding paragraphs, for consistency only; do NOT translate this section):",
    chapterTitle ? `Chapter: ${chapterTitle}` : "",
  ].filter(Boolean);
  return `${header.join("\n")}\n${lines.join("\n---\n")}`;
}
