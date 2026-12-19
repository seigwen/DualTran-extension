import { describe, expect, it } from "vitest";
import {
  LIVE_CUE_WINDOW_SECONDS,
  assignLiveCueIds,
  mergeLiveCues,
} from "../../src/core/videoSubtitle/live.js";

describe("video subtitle live captions — stable ids", () => {
  it("assigns stable time-based ids and keeps cue fields", () => {
    const out = assignLiveCueIds([
      { start: 0, end: 1, text: "Hello", asr: true },
      { start: 1.5, end: 2.5, text: "World" },
    ]);
    expect(out.map((cue) => cue.id)).toEqual(["live-0", "live-1500"]);
    expect(out[0]).toMatchObject({ start: 0, end: 1, text: "Hello", asr: true });
  });

  it("disambiguates cues sharing the same start time and drops invalid cues", () => {
    const out = assignLiveCueIds([
      { start: 2, end: 3, text: "A" },
      { start: 2, end: 4, text: "B" },
      { start: Number.NaN, end: 5, text: "bad" },
      null,
    ]);
    expect(out).toHaveLength(2);
    expect(out[0].id).toBe("live-2000");
    expect(out[1].id).toBe("live-2000-2");
  });
});

describe("video subtitle live captions — rolling window merge", () => {
  it("merges incoming cues by id, replacing stale text and appending new ones", () => {
    const existing = [
      { id: "live-0", start: 0, end: 1, text: "Hello" },
      { id: "live-1000", start: 1, end: 2, text: "Wor" },
    ];
    const incoming = [
      { id: "live-1000", start: 1, end: 2, text: "World" },
      { id: "live-2000", start: 2, end: 3, text: "Next" },
    ];
    const merged = mergeLiveCues(existing, incoming, { nowSeconds: 2.5 });
    expect(merged.map((cue) => cue.text)).toEqual(["Hello", "World", "Next"]);
    expect(merged.map((cue) => cue.id)).toEqual(["live-0", "live-1000", "live-2000"]);
  });

  it("prunes cues older than the rolling window", () => {
    const existing = [{ id: "live-0", start: 0, end: 1, text: "Old" }];
    const incoming = [{ id: "live-100000", start: 100, end: 101, text: "New" }];
    const merged = mergeLiveCues(existing, incoming, {
      nowSeconds: 101,
      windowSeconds: LIVE_CUE_WINDOW_SECONDS,
    });
    expect(merged.map((cue) => cue.text)).toEqual(["New"]);
  });

  it("sorts by start, dedupes ids and tolerates empty inputs", () => {
    const merged = mergeLiveCues(
      [{ id: "live-5000", start: 5, end: 6, text: "Later" }],
      [
        { id: "live-1000", start: 1, end: 2, text: "Early" },
        { id: "live-5000", start: 5, end: 6, text: "Later updated" },
        { id: "live-1000", start: 1, end: 2, text: "Early" },
      ],
      { nowSeconds: 6 }
    );
    expect(merged.map((cue) => cue.id)).toEqual(["live-1000", "live-5000"]);
    expect(merged[1].text).toBe("Later updated");
    expect(mergeLiveCues([], [], {})).toEqual([]);
    expect(mergeLiveCues(null, null, {})).toEqual([]);
  });
});
