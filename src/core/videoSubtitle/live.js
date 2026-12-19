/**
 * YouTube live subtitle rolling window (plan 148 P3) — pure functions.
 *
 * Live timedtext responses are re-fetched every few seconds and contain a
 * rolling window of events. Cue ids are derived from the start time so the
 * same event keeps its id (and its cached translation) across refreshes.
 */

export const LIVE_CUE_WINDOW_SECONDS = 90;

/** Give every cue a stable time-based id (`live-<startMs>`); invalid cues drop. */
export function assignLiveCueIds(cues) {
  const out = [];
  const seen = new Map();
  for (const cue of Array.isArray(cues) ? cues : []) {
    if (!cue || typeof cue !== "object") continue;
    const start = Number(cue.start);
    if (!Number.isFinite(start) || start < 0) continue;
    const base = `live-${Math.round(start * 1000)}`;
    const count = (seen.get(base) || 0) + 1;
    seen.set(base, count);
    out.push({ ...cue, id: count === 1 ? base : `${base}-${count}` });
  }
  return out;
}

/**
 * Merge refreshed live cues into the existing rolling window:
 *   - incoming cues replace existing cues with the same id, new ones append
 *   - cues ending before `nowSeconds - windowSeconds` are dropped
 *   - result is sorted by start time
 */
export function mergeLiveCues(existingCues, incomingCues, options = {}) {
  const map = new Map();
  for (const cue of Array.isArray(existingCues) ? existingCues : []) {
    if (!cue || typeof cue.id !== "string" || !cue.id) continue;
    map.set(cue.id, cue);
  }
  for (const raw of Array.isArray(incomingCues) ? incomingCues : []) {
    if (!raw || typeof raw !== "object") continue;
    const cue = typeof raw.id === "string" && raw.id ? raw : assignLiveCueIds([raw])[0];
    if (!cue) continue;
    map.set(cue.id, cue);
  }
  const list = [...map.values()].filter((cue) => {
    const start = Number(cue.start);
    const end = Number(cue.end);
    return Number.isFinite(start) && Number.isFinite(end) && end > start;
  });
  if (list.length === 0) return [];
  const windowSeconds = Number.isFinite(Number(options.windowSeconds))
    ? Number(options.windowSeconds)
    : LIVE_CUE_WINDOW_SECONDS;
  let now = Number(options.nowSeconds);
  if (!Number.isFinite(now)) now = Math.max(...list.map((cue) => Number(cue.end)));
  const cutoff = now - windowSeconds;
  const kept = list.filter((cue) => Number(cue.end) >= cutoff);
  kept.sort((a, b) => a.start - b.start || a.end - b.end || String(a.id).localeCompare(String(b.id)));
  return kept;
}
