/**
 * Meeting-site live caption timeline (plan 148 P3) — pure functions.
 *
 * Meeting platforms (Teams / Zoom / Google Meet web) expose the current
 * caption as a DOM text node rather than timed cues. The controller polls /
 * observes that node and calls `appendMeetingCue`: each new caption becomes a
 * short-lived cue (start = now, end = now + duration); the previous cue is
 * clamped to "now" so only the latest caption stays active.
 */

export const MEETING_CAPTION_DURATION_SECONDS = 5;
export const MEETING_CUE_KEEP_SECONDS = 30;
export const MEETING_MAX_CUES = 40;
const MEETING_MAX_CAPTION_LENGTH = 500;

/** Collapse whitespace/newlines; non-strings and blanks become "". */
export function normalizeMeetingCaptionText(raw) {
  if (typeof raw !== "string") return "";
  const collapsed = raw.replace(/\s+/g, " ").trim();
  if (!collapsed) return "";
  return collapsed.length > MEETING_MAX_CAPTION_LENGTH
    ? collapsed.slice(0, MEETING_MAX_CAPTION_LENGTH).trim()
    : collapsed;
}

function nextMeetingCueId(cues, nowSeconds) {
  const base = `meeting-${Math.round(nowSeconds * 1000)}`;
  const used = new Set(cues.map((cue) => cue && cue.id));
  if (!used.has(base)) return base;
  let suffix = 2;
  while (used.has(`${base}-${suffix}`)) suffix += 1;
  return `${base}-${suffix}`;
}

/**
 * Append a live caption to the cue list.
 *   - empty / repeated captions are ignored (`added: false`, same array)
 *   - the previous cue's end is clamped to `nowSeconds`
 *   - cues older than the keep window are pruned, list capped to maxCues
 * Returns `{ cues, cue, added }`; never mutates the input array.
 */
export function appendMeetingCue(cues, rawText, nowSeconds, options = {}) {
  const list = Array.isArray(cues) ? cues : [];
  const text = normalizeMeetingCaptionText(rawText);
  const now = Number.isFinite(Number(nowSeconds)) ? Number(nowSeconds) : 0;
  if (!text) return { cues: list, cue: null, added: false };
  const last = list.length ? list[list.length - 1] : null;
  if (last && last.text === text) return { cues: list, cue: last, added: false };
  const duration = Number.isFinite(Number(options.duration)) ? Number(options.duration) : MEETING_CAPTION_DURATION_SECONDS;
  const keepSeconds = Number.isFinite(Number(options.keepSeconds)) ? Number(options.keepSeconds) : MEETING_CUE_KEEP_SECONDS;
  const maxCues = Number.isFinite(Number(options.maxCues)) ? Number(options.maxCues) : MEETING_MAX_CUES;

  const next = list.map((cue, index) => {
    if (!cue || index !== list.length - 1) return cue;
    if (Number(cue.end) > now) {
      return { ...cue, end: Math.max(Number(cue.start) || 0, now) };
    }
    return cue;
  });
  const cue = {
    id: nextMeetingCueId(list, now),
    start: now,
    end: now + duration,
    text,
  };
  next.push(cue);

  const cutoff = now - keepSeconds;
  let pruned = next.filter((item) => item && Number(item.end) >= cutoff);
  if (pruned.length > maxCues) pruned = pruned.slice(pruned.length - maxCues);
  return { cues: pruned, cue, added: true };
}
