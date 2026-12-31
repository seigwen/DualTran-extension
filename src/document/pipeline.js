/**
 * Document translation pipeline (plan 180 P1) — host layer.
 * Dedupe texts, batch them, call an injected translator, retry failed batches by
 * splitting, and publish progress. Cancellable via AbortSignal.
 */

import {
  dedupeSegments,
  planBatches,
  segmentStats,
  shouldSkipSegment,
  splitBatchInHalf,
} from "../core/document/segments.js";

function isAbortError(error) {
  return error && (error.name === "AbortError" || error.code === "aborted");
}

function normalizeOutcomes(result, size) {
  const list = Array.isArray(result) ? result : result?.outcomes;
  if (!Array.isArray(list)) return Array.from({ length: size }, () => ({ ok: false, error: "empty_response" }));
  return Array.from({ length: size }, (_, index) => {
    const item = list[index];
    if (item && item.ok && typeof item.text === "string" && item.text.trim()) return item;
    return { ok: false, error: item?.error || "empty_response" };
  });
}

function applySuccess(entry, text) {
  for (const segment of entry.segments) {
    if (!segment || segment.edited) continue;
    if (segment.status === "skipped") continue;
    segment.translation = text;
    segment.status = "done";
    segment.error = null;
  }
}

function applyFailure(entry, error) {
  for (const segment of entry.segments) {
    if (!segment || segment.edited) continue;
    if (segment.status === "skipped") continue;
    segment.status = "failed";
    segment.error = error || "translation_failed";
  }
}

function markTranslating(entry) {
  for (const segment of entry.segments) {
    if (!segment || segment.edited || segment.status === "skipped") continue;
    segment.status = "translating";
  }
}

function entriesFromBatch(batch) {
  return batch;
}

async function executeBatch(batch, translator, context, depth = 0) {
  const { signal, onBatchDone, contextBuilder } = context;
  if (!batch.length) return;
  if (signal?.aborted) {
    const abortError = new DOMException("Aborted", "AbortError");
    throw abortError;
  }
  for (const entry of entriesFromBatch(batch)) markTranslating(entry);
  context.onProgress?.(segmentStats(context.segments));

  let result;
  try {
    const contextText = contextBuilder ? contextBuilder(batch) : "";
    result = await translator.translateBatch(batch.map((entry) => entry.text), {
      signal,
      context: contextText,
      meta: batch.map((entry) => ({ meta: entry.segments?.[0]?.meta || {} })),
    });
  } catch (error) {
    if (isAbortError(error) || signal?.aborted) throw error;
    result = { outcomes: batch.map(() => ({ ok: false, error: error?.message || "request_failed" })) };
  }

  const outcomes = normalizeOutcomes(result, batch.length);
  const failed = [];
  outcomes.forEach((outcome, index) => {
    const entry = batch[index];
    if (outcome.ok) {
      applySuccess(entry, outcome.text.trim());
    } else {
      failed.push({ entry, error: outcome.error });
    }
  });

  if (failed.length) {
    const failedEntries = failed.map((f) => f.entry);
    const canRetry = depth < 2;
    if (batch.length > 1) {
      const [left, right] = splitBatchInHalf(failedEntries);
      if (left.length) await executeBatch(left, translator, context, depth + 1);
      if (right.length) await executeBatch(right, translator, context, depth + 1);
    } else if (canRetry) {
      await executeBatch(failedEntries, translator, context, depth + 1);
    } else {
      for (const f of failed) applyFailure(f.entry, f.error);
    }
  }

  if (failed.length === 0) onBatchDone?.(batch);
  context.onProgress?.(segmentStats(context.segments));
}

/**
 * Run translation over `segments` (mutates segment status/translation).
 * @param {object} options
 * @param {Array} options.segments
 * @param {{batchLimits: object, translateBatch: Function}} options.translator
 * @param {AbortSignal} [options.signal]
 * @param {(stats: object) => void} [options.onProgress]
 * @param {(batch: Array) => void} [options.onBatchDone]
 * @param {(batch: Array) => string} [options.contextBuilder]
 */
export async function runTranslationPipeline({
  segments,
  translator,
  signal,
  onProgress,
  onBatchDone,
  contextBuilder,
}) {
  for (const segment of segments) {
    if (segment.status === "pending" && shouldSkipSegment(segment.text)) segment.status = "skipped";
  }
  onProgress?.(segmentStats(segments));

  const uniqueEntries = dedupeSegments(segments);
  const batches = planBatches(uniqueEntries, translator.batchLimits);
  const context = { segments, signal, onProgress, onBatchDone, contextBuilder };

  for (const batch of batches) {
    if (signal?.aborted) {
      const abortError = new DOMException("Aborted", "AbortError");
      throw abortError;
    }
    await executeBatch(batch, translator, context, 0);
  }

  const stats = segmentStats(segments);
  onProgress?.(stats);
  return stats;
}

export function hasAbortSignal(signal) {
  return Boolean(signal && typeof signal.aborted === "boolean");
}
