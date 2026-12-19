import { describe, expect, it } from "vitest";
import {
  cleanCueText,
  decodeHtmlEntities,
  detectSubtitleFormat,
  parseJson3,
  parseSubtitleResponse,
  parseVtt,
  parseVttTimestamp,
  parseXml,
} from "../../src/core/videoSubtitle/parsers.js";

describe("videoSubtitle parsers — cleanCueText / entities", () => {
  it("strips markup and ASS override blocks, decodes entities, folds whitespace", () => {
    const raw = "{\\an8}<c.colorE5E5E5>Hello</c> &amp; <i>world</i>\n again&#39;";
    expect(cleanCueText(raw)).toBe("Hello & world again'");
  });

  it("decodes numeric entities and non-breaking spaces", () => {
    expect(decodeHtmlEntities("A&#x42;&#67;&nbsp;D")).toBe("ABC D");
  });

  it("caps cue text at 1000 characters", () => {
    const text = "x".repeat(1500);
    expect(cleanCueText(text)).toHaveLength(1000);
  });
});

describe("videoSubtitle parsers — JSON3", () => {
  it("parses YouTube timedtext JSON3 segments and keeps segment text order", () => {
    const body = JSON.stringify({
      events: [
        { tStartMs: 0, dDurationMs: 10000, id: 1 },
        { tStartMs: 1000, dDurationMs: 2000, segs: [{ utf8: "Hello " }, { utf8: "world" }] },
        { tStartMs: 3500, dDurationMs: 1500, segs: [{ utf8: "Second line" }] },
      ],
    });
    const cues = parseJson3(body);
    expect(cues).toEqual([
      { id: "cue-0", start: 1, end: 3, text: "Hello world" },
      { id: "cue-1", start: 3.5, end: 5, text: "Second line" },
    ]);
  });

  it("skips events without segs or text and applies a default duration", () => {
    const body = JSON.stringify({
      events: [
        { tStartMs: 100, segs: [{ utf8: "  " }] },
        { tStartMs: 500, segs: [{ utf8: "No duration" }] },
      ],
    });
    const cues = parseJson3(body);
    expect(cues).toHaveLength(1);
    expect(cues[0]).toMatchObject({ id: "cue-0", start: 0.5, end: 2.5, text: "No duration" });
  });

  it("returns [] on malformed JSON", () => {
    expect(parseJson3("{not json")).toEqual([]);
  });
});

describe("videoSubtitle parsers — XML", () => {
  it("parses <text start dur> entries with double and single quoted attributes", () => {
    const body = `<transcript>
      <text start="0.5" dur="2.25">First &amp; one</text>
      <text start='3' dur='1'>Second</text>
    </transcript>`;
    const cues = parseXml(body);
    expect(cues).toEqual([
      { id: "cue-0", start: 0.5, end: 2.75, text: "First & one" },
      { id: "cue-1", start: 3, end: 4, text: "Second" },
    ]);
  });

  it("defaults missing duration to 2 seconds and drops entries without start", () => {
    const cues = parseXml('<text start="1">Only start</text><text dur="2">No start</text>');
    expect(cues).toEqual([{ id: "cue-0", start: 1, end: 3, text: "Only start" }]);
  });
});

describe("videoSubtitle parsers — WebVTT", () => {
  const VTT = `WEBVTT

NOTE comment block

cue-1
00:00:01.000 --> 00:00:03.000 align:start position:0%
Line <c>one</c>
line two

00:03.500 --> 00:04.500
Second &amp; last
`;

  it("parses timestamps (hh:mm:ss and mm:ss forms)", () => {
    expect(parseVttTimestamp("00:01:02.500")).toBe(62.5);
    expect(parseVttTimestamp("01:02.500")).toBe(62.5);
    expect(parseVttTimestamp("02,500")).toBe(2.5);
    expect(Number.isNaN(parseVttTimestamp("bad"))).toBe(true);
  });

  it("parses cue blocks, joins multi-line text, ignores settings", () => {
    const cues = parseVtt(VTT);
    expect(cues).toEqual([
      { id: "cue-0", start: 1, end: 3, text: "Line one line two" },
      { id: "cue-1", start: 3.5, end: 4.5, text: "Second & last" },
    ]);
  });
});

describe("videoSubtitle parsers — format detection + auto parse", () => {
  it("detects json3 / vtt / xml payloads", () => {
    expect(detectSubtitleFormat('{"events":[]}')).toBe("json3");
    expect(detectSubtitleFormat("WEBVTT\n")).toBe("vtt");
    expect(detectSubtitleFormat("<transcript>")).toBe("xml");
    expect(detectSubtitleFormat("   ")).toBe("unknown");
  });

  it("parseSubtitleResponse picks the right parser for each body", () => {
    const json = JSON.stringify({ events: [{ tStartMs: 0, dDurationMs: 1000, segs: [{ utf8: "hi" }] }] });
    const vtt = "WEBVTT\n\n00:01.000 --> 00:02.000\nvtt text\n";
    const xml = '<transcript><text start="0" dur="1">xml text</text></transcript>';
    expect(parseSubtitleResponse(json)[0].text).toBe("hi");
    expect(parseSubtitleResponse(vtt)[0].text).toBe("vtt text");
    expect(parseSubtitleResponse(xml)[0].text).toBe("xml text");
    expect(parseSubtitleResponse("not a subtitle payload")).toEqual([]);
    expect(parseSubtitleResponse("")).toEqual([]);
  });
});
