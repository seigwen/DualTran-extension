import { describe, expect, it } from "vitest";
import {
  AI_BATCH_LIMITS,
  GOOGLE_BATCH_LIMITS,
  buildAiSubtitleContent,
  missingTranslatedCues,
  mergeTranslationsInto,
  parseAiSubtitleResponse,
  planBatches,
  selectPrefetchCues,
  splitCuesInHalf,
} from "../../src/core/videoSubtitle/batch.js";

const cue = (id, start, end, text) => ({ id, start, end, text });

describe("videoSubtitle batch — planBatches", () => {
  it("splits by cue count", () => {
    const cues = Array.from({ length: 5 }, (_, i) => cue(`cue-${i}`, i, i + 1, `line ${i}`));
    const batches = planBatches(cues, { maxCues: 2 });
    expect(batches.map((b) => b.length)).toEqual([2, 2, 1]);
  });

  it("splits by character budget and keeps an oversized cue alone", () => {
    const cues = [
      cue("cue-0", 0, 1, "aaaa"),
      cue("cue-1", 1, 2, "bbbb"),
      cue("cue-2", 2, 3, "ccccccccc"),
    ];
    const batches = planBatches(cues, { maxCues: 10, maxChars: 8 });
    expect(batches.map((b) => b.map((c) => c.id))).toEqual([["cue-0", "cue-1"], ["cue-2"]]);
  });

  it("skips empty-text cues and returns [] for empty input", () => {
    expect(planBatches([], {})).toEqual([]);
    expect(planBatches([cue("a", 0, 1, " "), cue("b", 1, 2, "ok")], { maxCues: 5 })).toEqual([[{ id: "b", start: 1, end: 2, text: "ok" }]]);
  });

  it("exposes the plan limits", () => {
    expect(GOOGLE_BATCH_LIMITS).toEqual({ maxCues: 12, maxChars: 1500 });
    expect(AI_BATCH_LIMITS).toEqual({ maxCues: 6, maxChars: 0 });
  });
});

describe("videoSubtitle batch — selectPrefetchCues", () => {
  const cues = [
    cue("cue-0", 0, 2, "zero"),
    cue("cue-1", 2, 4, "one"),
    cue("cue-2", 4, 6, "two"),
    cue("cue-3", 12, 14, "three"),
    cue("cue-4", 60, 62, "far"),
  ];

  it("puts active cues first, then upcoming cues inside the time window", () => {
    const windowed = selectPrefetchCues(cues, 1, { windowCues: 20, windowSeconds: 15 });
    expect(windowed.map((c) => c.id)).toEqual(["cue-0", "cue-1", "cue-2", "cue-3"]);
  });

  it("caps the number of prefetched cues", () => {
    const windowed = selectPrefetchCues(cues, 1, { windowCues: 2, windowSeconds: 15 });
    expect(windowed.map((c) => c.id)).toEqual(["cue-0", "cue-1"]);
  });

  it("excludes cues that already ended", () => {
    const windowed = selectPrefetchCues(cues, 5, { windowCues: 20, windowSeconds: 15 });
    expect(windowed.map((c) => c.id)).toEqual(["cue-2", "cue-3"]);
  });
});

describe("videoSubtitle batch — AI XML protocol", () => {
  it("builds <译泽 id> blocks with escaped text", () => {
    const content = buildAiSubtitleContent([
      cue("cue-0", 0, 2, "A & B"),
      cue("cue-1", 2, 4, "<b>tag</b>"),
      cue("cue-2", 4, 6, "   "),
    ]);
    expect(content).toBe('<译泽 id="cue-0">A &amp; B</译泽>\n<译泽 id="cue-1">&lt;b&gt;tag&lt;/b&gt;</译泽>');
  });

  it("parses the accumulated AI response into an id map", () => {
    const raw = 'prefix <译泽 id="cue-0">第一句</译泽> noise <译泽 id="cue-1"><b>第二</b> &amp; 句</译泽> trailing';
    const parsed = parseAiSubtitleResponse(raw);
    expect(parsed.get("cue-0")).toBe("第一句");
    expect(parsed.get("cue-1")).toBe("第二 & 句");
    expect(parsed.size).toBe(2);
  });

  it("ignores malformed and blank blocks", () => {
    expect(parseAiSubtitleResponse('<译泽 id="cue-0">   </译泽><译泽 id="x">').size).toBe(0);
    expect(parseAiSubtitleResponse("").size).toBe(0);
  });

  it("splits batches in half and reports missing cues", () => {
    const batch = [cue("a", 0, 1, "1"), cue("b", 1, 2, "2"), cue("c", 2, 3, "3")];
    const [left, right] = splitCuesInHalf(batch);
    expect(left.map((c) => c.id)).toEqual(["a", "b"]);
    expect(right.map((c) => c.id)).toEqual(["c"]);
    const map = new Map([["a", "译1"], ["b", " "]]);
    expect(missingTranslatedCues(batch, map).map((c) => c.id)).toEqual(["b", "c"]);
  });

  it("merges translations into a map ignoring blank values", () => {
    const target = new Map();
    mergeTranslationsInto(target, new Map([["a", "译"], ["b", "  "]]));
    expect([...target.entries()]).toEqual([["a", "译"]]);
  });
});
