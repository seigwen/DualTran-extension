import { describe, expect, it } from "vitest";
import {
  buildExportCues,
  buildExportFilename,
  formatSrtTime,
  formatVttTime,
  sanitizeExportBaseName,
  toSrt,
  toVtt,
} from "../../src/core/videoSubtitle/export.js";

const CUES = [
  { id: "cue-0", start: 0, end: 1.5, text: "Hello" },
  { id: "cue-1", start: 2, end: 4, text: "World" },
];

describe("video subtitle export — time formatting", () => {
  it("formats SRT timestamps as HH:MM:SS,mmm", () => {
    expect(formatSrtTime(0)).toBe("00:00:00,000");
    expect(formatSrtTime(1.5)).toBe("00:00:01,500");
    expect(formatSrtTime(65.25)).toBe("00:01:05,250");
    expect(formatSrtTime(3661.007)).toBe("01:01:01,007");
    expect(formatSrtTime(36000)).toBe("10:00:00,000");
  });

  it("formats VTT timestamps as HH:MM:SS.mmm", () => {
    expect(formatVttTime(0)).toBe("00:00:00.000");
    expect(formatVttTime(1.5)).toBe("00:00:01.500");
    expect(formatVttTime(65.25)).toBe("00:01:05.250");
    expect(formatVttTime(3661.007)).toBe("01:01:01.007");
  });

  it("rounds fractional milliseconds and clamps negative input to zero", () => {
    expect(formatSrtTime(0.0006)).toBe("00:00:00,001");
    expect(formatSrtTime(-3)).toBe("00:00:00,000");
    expect(formatVttTime(Number.NaN)).toBe("00:00:00.000");
  });
});

describe("video subtitle export — filenames", () => {
  it("sanitizes illegal filename characters and collapses whitespace", () => {
    expect(sanitizeExportBaseName('a/b\\c:d*e?"f"<g>h|i')).toBe("a_b_c_d_e_f_g_h_i");
    expect(sanitizeExportBaseName("  My   Video: Part 1  ")).toBe("My Video_ Part 1");
    expect(sanitizeExportBaseName("")).toBe("subtitles");
    expect(sanitizeExportBaseName("...")).toBe("subtitles");
    expect(sanitizeExportBaseName("x".repeat(200)).length).toBeLessThanOrEqual(80);
  });

  it("builds a filename with sanitized title, language and extension", () => {
    expect(buildExportFilename({ title: "My Video - YouTube", targetLanguage: "zh-CN", format: "srt" })).toBe(
      "My Video - YouTube.zh-CN.srt"
    );
    expect(buildExportFilename({ title: "a/b", targetLanguage: "ja", format: "vtt" })).toBe("a_b.ja.vtt");
    expect(buildExportFilename({ title: "", targetLanguage: "", format: "vtt" })).toBe("subtitles.vtt");
    expect(buildExportFilename({ title: "t", targetLanguage: "zh-CN", format: "bogus" })).toBe("t.zh-CN.srt");
  });
});

describe("video subtitle export — cue normalization", () => {
  it("sorts by start time, drops empty/invalid cues and clamps overlaps to the next cue", () => {
    const out = buildExportCues(
      [
        { id: "b", start: 2, end: 6, text: "Second" },
        { id: "a", start: 0, end: 2, text: "First" },
        { id: "empty", start: 7, end: 8, text: "   " },
        { id: "zero", start: 9, end: 9, text: "Zero" },
        { id: "neg", start: -1, end: 1, text: "bad" },
      ],
      {}
    );
    expect(out.map((cue) => cue.id)).toEqual(["a", "b"]);
    expect(out[1].end).toBe(6);
  });

  it("clamps an overlapping cue end to the start of the next cue", () => {
    const out = buildExportCues(
      [
        { id: "a", start: 0, end: 5, text: "First" },
        { id: "b", start: 3, end: 6, text: "Second" },
      ],
      {}
    );
    expect(out).toHaveLength(2);
    expect(out[0].end).toBe(3);
    expect(out[1].end).toBe(6);
  });

  it("drops a cue that starts at the same time as the previous one", () => {
    const out = buildExportCues(
      [
        { id: "a", start: 1, end: 2, text: "First" },
        { id: "b", start: 1, end: 3, text: "Duplicate start" },
      ],
      {}
    );
    expect(out.map((cue) => cue.id)).toEqual(["a"]);
  });

  it("builds dual lines, translation-first and fallback-to-source when untranslated", () => {
    const translations = new Map([
      ["cue-0", "你好"],
      // cue-1 intentionally missing
    ]);
    expect(buildExportCues(CUES, { translations }).map((cue) => cue.lines)).toEqual([
      ["Hello", "你好"],
      ["World"],
    ]);
    expect(
      buildExportCues(CUES, { translations, translationFirst: true }).map((cue) => cue.lines)
    ).toEqual([
      ["你好", "Hello"],
      ["World"],
    ]);
  });

  it("supports translation-only export with source fallback, and source-only export", () => {
    const translations = new Map([["cue-0", "你好"]]);
    expect(
      buildExportCues(CUES, { translations, includeSource: false }).map((cue) => cue.lines)
    ).toEqual([["你好"], ["World"]]);
    expect(
      buildExportCues(CUES, { translations, includeTranslation: false }).map((cue) => cue.lines)
    ).toEqual([["Hello"], ["World"]]);
  });

  it("normalizes multi-line text and line endings", () => {
    const out = buildExportCues([{ id: "a", start: 0, end: 1, text: " line 1 \r\n\r\n line 2 \n " }], {});
    expect(out[0].lines).toEqual(["line 1\nline 2"]);
  });
});

describe("video subtitle export — SRT output", () => {
  it("writes numbered blocks separated by blank lines", () => {
    const translations = new Map([
      ["cue-0", "你好"],
      ["cue-1", "世界"],
    ]);
    expect(toSrt(CUES, { translations })).toBe(
      [
        "1",
        "00:00:00,000 --> 00:00:01,500",
        "Hello",
        "你好",
        "",
        "2",
        "00:00:02,000 --> 00:00:04,000",
        "World",
        "世界",
        "",
      ].join("\n")
    );
  });

  it("keeps untranslated cues as source text and returns empty output for no cues", () => {
    expect(toSrt(CUES, {})).toContain("1\n00:00:00,000 --> 00:00:01,500\nHello\n\n2");
    expect(toSrt([], {})).toBe("");
    expect(toSrt(null, {})).toBe("");
  });

  it("does not escape markup characters in SRT text", () => {
    const out = toSrt([{ id: "a", start: 0, end: 1, text: "A <b> & C" }], {});
    expect(out).toContain("A <b> & C");
  });
});

describe("video subtitle export — WebVTT output", () => {
  it("starts with WEBVTT, uses dots in timestamps and escapes markup", () => {
    const translations = new Map([["cue-0", "你好 & <世界>"]]);
    expect(toVtt(CUES, { translations })).toBe(
      [
        "WEBVTT",
        "",
        "00:00:00.000 --> 00:00:01.500",
        "Hello",
        "你好 &amp; &lt;世界&gt;",
        "",
        "00:00:02.000 --> 00:00:04.000",
        "World",
        "",
      ].join("\n")
    );
  });

  it("returns a header-only document for empty input", () => {
    expect(toVtt([], {})).toBe("WEBVTT\n");
    expect(toVtt(undefined, {})).toBe("WEBVTT\n");
  });
});
