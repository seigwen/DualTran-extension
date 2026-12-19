import { describe, expect, it } from "vitest";
import {
  MEETING_CAPTION_DURATION_SECONDS,
  MEETING_CUE_KEEP_SECONDS,
  MEETING_MAX_CUES,
  appendMeetingCue,
  normalizeMeetingCaptionText,
} from "../../src/core/videoSubtitle/meeting.js";

describe("video subtitle meeting captions — normalization", () => {
  it("collapses whitespace, trims and limits the caption length", () => {
    expect(normalizeMeetingCaptionText("  Hello \n  world\t ")).toBe("Hello world");
    expect(normalizeMeetingCaptionText("")).toBe("");
    expect(normalizeMeetingCaptionText(null)).toBe("");
    expect(normalizeMeetingCaptionText(123)).toBe("");
    expect(normalizeMeetingCaptionText("x".repeat(800)).length).toBe(500);
  });
});

describe("video subtitle meeting captions — cue timeline", () => {
  it("appends a live caption cue at nowSeconds with a default duration", () => {
    const result = appendMeetingCue([], "Hello world", 10);
    expect(result.added).toBe(true);
    expect(result.cue).toMatchObject({
      id: "meeting-10000",
      start: 10,
      end: 10 + MEETING_CAPTION_DURATION_SECONDS,
      text: "Hello world",
    });
    expect(result.cues).toHaveLength(1);
  });

  it("ignores empty and repeated captions (DOM observer firing again)", () => {
    const first = appendMeetingCue([], "Hello", 10);
    const repeat = appendMeetingCue(first.cues, "Hello", 11);
    expect(repeat.added).toBe(false);
    expect(repeat.cues).toBe(first.cues);

    const empty = appendMeetingCue(first.cues, "   ", 12);
    expect(empty.added).toBe(false);
    expect(empty.cues).toBe(first.cues);
  });

  it("clamps the previous cue's end to now when a new caption arrives", () => {
    const first = appendMeetingCue([], "First", 10);
    expect(first.cue.end).toBe(10 + MEETING_CAPTION_DURATION_SECONDS);
    const second = appendMeetingCue(first.cues, "Second", 12);
    expect(second.added).toBe(true);
    expect(second.cues[0].end).toBe(12);
    expect(second.cues[1].text).toBe("Second");
    expect(second.cues[1].start).toBe(12);
  });

  it("does not move the previous cue's end backwards before its start", () => {
    const first = appendMeetingCue([], "First", 10);
    const second = appendMeetingCue(first.cues, "Second", 10.2);
    expect(second.cues[0].end).toBe(10.2);
    expect(second.cues[1].start).toBe(10.2);
  });

  it("prunes cues older than the keep window and caps the cue list", () => {
    let cues = appendMeetingCue([], "Old", 0).cues;
    cues = appendMeetingCue(cues, "Recent", 100).cues;
    expect(cues.map((cue) => cue.text)).toEqual(["Recent"]);
    expect(MEETING_CUE_KEEP_SECONDS).toBeGreaterThan(0);

    let many = [];
    for (let i = 0; i < MEETING_MAX_CUES + 5; i++) {
      many = appendMeetingCue(many, `Line ${i}`, i * 0.5).cues;
    }
    expect(many).toHaveLength(MEETING_MAX_CUES);
    expect(many[many.length - 1].text).toBe(`Line ${MEETING_MAX_CUES + 4}`);
  });

  it("uses collision-free ids when two captions start in the same millisecond", () => {
    const first = appendMeetingCue([], "A", 10);
    const second = appendMeetingCue(first.cues, "B", 10);
    expect(second.cue.id).not.toBe(first.cue.id);
    expect(new Set(second.cues.map((cue) => cue.id)).size).toBe(2);
  });
});
