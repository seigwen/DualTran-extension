import { describe, expect, it } from "vitest";
import {
  AI_SPLIT_ASSISTANT_PROMPT,
  AI_SPLIT_LIMITS,
  AI_SPLIT_SYSTEM_PROMPT,
  applyAiSplitResults,
  buildAiSplitContent,
  parseAiSplitResponse,
  planAiSplitBatches,
  splitCueBySentences,
} from "../../src/core/videoSubtitle/asrSplit.js";

const CUES = [
  { id: "cue-0", start: 0, end: 2, text: "Hello world. How are you?" },
  { id: "cue-1", start: 2, end: 4, text: "Fine" },
];

describe("video subtitle AI split — prompts and request builder", () => {
  it("exposes a segmentation-only prompt that requests a JSON array", () => {
    expect(AI_SPLIT_SYSTEM_PROMPT).toContain("Do not translate");
    expect(AI_SPLIT_SYSTEM_PROMPT).toContain("JSON");
    expect(AI_SPLIT_SYSTEM_PROMPT).toContain("<split");
    expect(AI_SPLIT_ASSISTANT_PROMPT.length).toBeGreaterThan(0);
  });

  it("builds the <split> content block and escapes markup", () => {
    const content = buildAiSplitContent([
      { id: "cue-0", text: "A & B <c>" },
      { id: "cue-1", text: "  " },
      { id: "cue-2", text: "Second" },
    ]);
    expect(content).toBe(
      '<split id="cue-0">A &amp; B &lt;c&gt;</split>\n<split id="cue-2">Second</split>'
    );
  });

  it("plans adjacent batches within cue-count and character limits", () => {
    const cues = Array.from({ length: AI_SPLIT_LIMITS.maxCues + 3 }, (_, i) => ({
      id: `cue-${i}`,
      start: i,
      end: i + 1,
      text: "Some words here.",
    }));
    const batches = planAiSplitBatches(cues);
    expect(batches.length).toBe(2);
    expect(batches[0].length).toBe(AI_SPLIT_LIMITS.maxCues);
    expect(batches[1].map((cue) => cue.id)).toEqual(["cue-8", "cue-9", "cue-10"]);

    const longCues = [
      { id: "a", start: 0, end: 1, text: "x".repeat(AI_SPLIT_LIMITS.maxChars) },
      { id: "b", start: 1, end: 2, text: "y" },
    ];
    const longBatches = planAiSplitBatches(longCues);
    expect(longBatches.length).toBe(2);
    expect(longBatches[0].map((cue) => cue.id)).toEqual(["a"]);
  });
});

describe("video subtitle AI split — response parsing and validation", () => {
  it("parses a plain JSON array and a fenced JSON array", () => {
    const plain = JSON.stringify([
      { id: "cue-0", sentences: ["Hello world.", "How are you?"] },
      { id: "cue-1", sentences: ["Fine"] },
    ]);
    const parsed = parseAiSplitResponse(plain, CUES);
    expect(parsed.get("cue-0")).toEqual(["Hello world.", "How are you?"]);
    expect(parsed.get("cue-1")).toEqual(["Fine"]);

    const fenced = "```json\n" + plain + "\n```";
    expect(parseAiSplitResponse(fenced, CUES).get("cue-0")).toEqual(["Hello world.", "How are you?"]);
  });

  it("accepts an object wrapper and an id→sentences mapping", () => {
    const wrapped = JSON.stringify({
      items: [{ id: "cue-0", sentences: ["Hello world.", "How are you?"] }],
    });
    expect(parseAiSplitResponse(wrapped, CUES).get("cue-0")).toHaveLength(2);

    const mapping = JSON.stringify({ "cue-0": ["Hello world.", "How are you?"] });
    expect(parseAiSplitResponse(mapping, CUES).get("cue-0")).toEqual(["Hello world.", "How are you?"]);
  });

  it("rejects malformed JSON, unknown ids and rewritten text", () => {
    expect(parseAiSplitResponse("not json at all", CUES).size).toBe(0);
    expect(parseAiSplitResponse("", CUES).size).toBe(0);
    const unknown = JSON.stringify([{ id: "cue-99", sentences: ["Hello world.", "How are you?"] }]);
    expect(parseAiSplitResponse(unknown, CUES).size).toBe(0);

    const rewritten = JSON.stringify([
      { id: "cue-0", sentences: ["Hello world.", "How are you doing?"] },
    ]);
    expect(parseAiSplitResponse(rewritten, CUES).size).toBe(0);

    const dropped = JSON.stringify([{ id: "cue-0", sentences: ["Hello world."] }]);
    expect(parseAiSplitResponse(dropped, CUES).size).toBe(0);
  });

  it("rejects wrong shapes, excessive sentence counts and blank sentences", () => {
    const badCount = JSON.stringify([
      { id: "cue-0", sentences: Array.from({ length: 30 }, () => "Hello world. How are you?") },
    ]);
    expect(parseAiSplitResponse(badCount, CUES).size).toBe(0);

    const blankSentence = JSON.stringify([
      { id: "cue-0", sentences: ["Hello world.", " ", "How are you?"] },
    ]);
    expect(parseAiSplitResponse(blankSentence, CUES).size).toBe(0);

    const notArray = JSON.stringify([{ id: "cue-0", sentences: "Hello world. How are you?" }]);
    expect(parseAiSplitResponse(notArray, CUES).size).toBe(0);
  });

  it("accepts whitespace reflow but never changed words", () => {
    const reflow = JSON.stringify([{ id: "cue-0", sentences: ["Hello world.", "How are you?"] }]);
    expect(parseAiSplitResponse(reflow, CUES).get("cue-0")).toHaveLength(2);

    const cjkCues = [{ id: "cue-0", start: 0, end: 4, text: "今天天气很好我们去公园吧" }];
    const cjk = JSON.stringify([{ id: "cue-0", sentences: ["今天天气很好", "我们去公园吧"] }]);
    expect(parseAiSplitResponse(cjk, cjkCues).get("cue-0")).toEqual(["今天天气很好", "我们去公园吧"]);
  });
});

describe("video subtitle AI split — timing and application", () => {
  it("splits a cue's duration proportionally to sentence length", () => {
    const cue = { id: "cue-0", start: 10, end: 14, text: "aaaa bbbb. cc." };
    const [first, second] = splitCueBySentences(cue, ["aaaa bbbb.", "cc."]);
    expect(first.id).toBe("cue-0-s1");
    expect(first.start).toBe(10);
    expect(first.end).toBeCloseTo(13, 5);
    expect(second.id).toBe("cue-0-s2");
    expect(second.start).toBeCloseTo(first.end, 5);
    expect(second.end).toBe(14);
    expect(first.text).toBe("aaaa bbbb.");
    expect(second.text).toBe("cc.");
  });

  it("applies valid split results and keeps untouched cues intact", () => {
    const cues = [
      { id: "cue-0", start: 0, end: 4, text: "One. Two." },
      { id: "cue-1", start: 4, end: 6, text: "Untouched" },
    ];
    const map = new Map([["cue-0", ["One.", "Two."]]]);
    const next = applyAiSplitResults(cues, map);
    expect(next.map((cue) => cue.text)).toEqual(["One.", "Two.", "Untouched"]);
    expect(next.map((cue) => cue.id)).toEqual(["cue-0-s1", "cue-0-s2", "cue-1"]);
    expect(next[0].start).toBe(0);
    expect(next[1].end).toBe(4);
    expect(next[2].start).toBe(4);
  });

  it("keeps the original cue when the map has a single sentence or nothing", () => {
    const cues = [{ id: "cue-0", start: 0, end: 4, text: "One. Two." }];
    expect(applyAiSplitResults(cues, new Map([["cue-0", ["One. Two."]]]))[0].id).toBe("cue-0");
    expect(applyAiSplitResults(cues, new Map())[0].text).toBe("One. Two.");
  });

  it("never drops text: applying a round-tripped result preserves the full transcript", () => {
    const cues = [
      { id: "cue-0", start: 0, end: 3, text: "Hello world. How are you?" },
      { id: "cue-1", start: 3, end: 5, text: "Fine thanks." },
    ];
    const parsed = parseAiSplitResponse(
      JSON.stringify([
        { id: "cue-0", sentences: ["Hello world.", "How are you?"] },
        { id: "cue-1", sentences: ["Fine thanks."] },
      ]),
      cues
    );
    const next = applyAiSplitResults(cues, parsed);
    expect(next.length).toBe(3);
    expect(next.map((cue) => cue.text).join(" ")).toBe("Hello world. How are you? Fine thanks.");
  });
});
