/**
 * Batch queue state machine (plan 180 P2) — pure, host-free.
 */

import { documentQueueLimits } from "./queueLimits.js";

export function createQueueItem({ id, file, format, name, size }) {
  return {
    id,
    file,
    name: name || file?.name || "",
    size: Number(size) || Number(file?.size) || 0,
    format,
    status: "queued",
    progress: { done: 0, total: 0 },
    error: null,
    jobId: null,
    optionsOverride: null,
  };
}

/**
 * Add files to a queue state, applying caps.
 * `entries` is [{ id, file, format, name, size }] already format-checked.
 * Returns { state, rejected } where rejected items carry a `reason`.
 */
export function addQueueItems(state, entries, limits = documentQueueLimits()) {
  const next = { ...state, items: (state.items || []).slice() };
  const rejected = [];
  for (const entry of Array.isArray(entries) ? entries : []) {
    if (next.items.length >= limits.maxFiles) {
      rejected.push({ ...entry, reason: "too_many_files" });
      continue;
    }
    if (entry.size > limits.maxFileBytes) {
      rejected.push({ ...entry, reason: "file_too_large" });
      continue;
    }
    const total = next.items.reduce((sum, item) => sum + item.size, 0) + entry.size;
    if (total > limits.maxTotalBytes) {
      rejected.push({ ...entry, reason: "total_too_large" });
      continue;
    }
    next.items.push(createQueueItem(entry));
  }
  return { state: next, rejected };
}

export function nextQueueItem(state) {
  return (state.items || []).find((item) => item.status === "queued") || null;
}

export function applyItemUpdate(state, id, patch) {
  return {
    ...state,
    items: (state.items || []).map((item) => (item.id === id ? { ...item, ...patch } : item)),
  };
}

/** Stop the queue: the caller finishes the current item; queued items stay queued. */
export function stopQueue(state) {
  return { ...state, stopRequested: true };
}

export function resumeQueue(state) {
  return { ...state, stopRequested: false };
}

export function removeQueueItem(state, id) {
  return { ...state, items: (state.items || []).filter((item) => item.id !== id) };
}

export function clearFinishedQueueItems(state) {
  return {
    ...state,
    items: (state.items || []).filter((item) => !["done", "partial", "failed", "cancelled"].includes(item.status)),
  };
}

export function queueSummary(state) {
  const summary = { total: 0, queued: 0, done: 0, partial: 0, failed: 0, cancelled: 0, active: 0, doneCount: 0 };
  for (const item of state.items || []) {
    summary.total += 1;
    if (item.status === "queued") summary.queued += 1;
    else if (item.status === "done") {
      summary.done += 1;
      summary.doneCount += 1;
    } else if (item.status === "partial") {
      summary.partial += 1;
      summary.doneCount += 1;
    } else if (item.status === "failed") summary.failed += 1;
    else if (item.status === "cancelled") summary.cancelled += 1;
    else summary.active += 1;
  }
  return summary;
}
