import { describe, expect, it } from "vitest";
import {
  cleanCueText,
  decodeHtmlEntities,
  detectSubtitleFormat,
  parseBilibiliJson,
  parseCueJson,
  parseJson3,
  parseSubtitleResponse,
  parseTextTrackCues,
  parseTtml,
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

describe("videoSubtitle parsers — TTML / DFXP", () => {
  const TTML = `<?xml version="1.0" encoding="utf-8"?>
<tt xmlns="http://www.w3.org/ns/ttml" xmlns:tt="http://www.w3.org/ns/ttml" xml:lang="en">
  <body><div>
    <p begin="00:00:01.000" end="00:00:03.500">Hello <span ttm:role="x-tt">world</span><br/>second line</p>
    <p begin="4.5s" end="6s">Offset <i>cue</i> &amp; more</p>
    <p begin="00:00:07.000" dur="2s">Duration only</p>
  </div></body>
</tt>`;

  it("parses clock, offset and duration timing with nested markup", () => {
    expect(parseTtml(TTML)).toEqual([
      { id: "cue-0", start: 1, end: 3.5, text: "Hello world second line" },
      { id: "cue-1", start: 4.5, end: 6, text: "Offset cue & more" },
      { id: "cue-2", start: 7, end: 9, text: "Duration only" },
    ]);
  });

  it("supports tick timestamps and returns partial cues for truncated XML", () => {
    const ticks = '<tt><body><p begin="100000000t" end="200000000t">Ticks</p></body></tt>';
    expect(parseTtml(ticks)).toEqual([{ id: "cue-0", start: 10, end: 20, text: "Ticks" }]);
    const truncated = "<tt><body><p begin=\"1\" end=\"2\">Kept</p><p begin=\"3\"";
    expect(parseTtml(truncated)).toEqual([{ id: "cue-0", start: 1, end: 2, text: "Kept" }]);
    expect(parseTtml("not xml at all")).toEqual([]);
  });
});

describe("videoSubtitle parsers — Bilibili JSON", () => {
  it("parses body[].from/to/content and drops empty entries", () => {
    const body = JSON.stringify({
      body: [
        { from: 0.5, to: 2, content: "你好 <b>世界</b>" },
        { from: 2, to: 3, content: "  " },
        { from: 3, to: 4.5, content: "Second line" },
      ],
    });
    expect(parseBilibiliJson(body)).toEqual([
      { id: "cue-0", start: 0.5, end: 2, text: "你好 世界" },
      { id: "cue-1", start: 3, end: 4.5, text: "Second line" },
    ]);
  });

  it("returns [] for truncated or unrelated JSON", () => {
    expect(parseBilibiliJson('{"body":[{"from":0,"to":1,"content":"ok"')).toEqual([]);
    expect(parseBilibiliJson('{"code":0,"data":{}}')).toEqual([]);
    expect(parseBilibiliJson("WEBVTT")).toEqual([]);
  });
});

describe("videoSubtitle parsers — generic cue JSON (Disney+/Udemy shapes)", () => {
  it("parses array and keyed cue lists with seconds or millisecond fields", () => {
    expect(parseCueJson(JSON.stringify({ cues: [{ start: 0, end: 1.5, text: "A" }] }))).toEqual([
      { id: "cue-0", start: 0, end: 1.5, text: "A" },
    ]);
    expect(parseCueJson(JSON.stringify({ captions: [{ startTime: 2, endTime: 3, text: "B" }] }))).toEqual([
      { id: "cue-0", start: 2, end: 3, text: "B" },
    ]);
    expect(parseCueJson(JSON.stringify({ results: [{ text: "C", start_time: 4, end_time: 5.5 }] }))).toEqual([
      { id: "cue-0", start: 4, end: 5.5, text: "C" },
    ]);
    expect(parseCueJson(JSON.stringify([{ from: 6, to: 7, content: "D" }]))).toEqual([
      { id: "cue-0", start: 6, end: 7, text: "D" },
    ]);
    expect(parseCueJson(JSON.stringify({ subtitles: [{ startMs: 8000, endMs: 9000, text: "E" }] }))).toEqual([
      { id: "cue-0", start: 8, end: 9, text: "E" },
    ]);
  });

  it("returns [] for malformed, truncated or unrelated JSON", () => {
    expect(parseCueJson('{"cues":[{"start":0,"end":1,"text":"cut')).toEqual([]);
    expect(parseCueJson('{"status":"ok"}')).toEqual([]);
    expect(parseCueJson('{"events":[{"tStartMs":0,"segs":[{"utf8":"x"}]}]}')).toEqual([]);
    expect(parseCueJson("")).toEqual([]);
  });
});

describe("videoSubtitle parsers — HTML5 textTracks", () => {
  it("normalizes track cue objects, strips markup/entities and sorts by start", () => {
    const raw = [
      { startTime: 1.5, endTime: 3, text: "<c.yellow>Hello</c> &amp; <v Bob>world</v>" },
      { startTime: 0, endTime: 1, text: "<i>First</i>" },
      { startTime: NaN, endTime: 2, text: "skip" },
      { startTime: 4, text: "<c>No end</c>" },
    ];
    expect(parseTextTrackCues(raw)).toEqual([
      { id: "cue-0", start: 0, end: 1, text: "First" },
      { id: "cue-1", start: 1.5, end: 3, text: "Hello & world" },
      { id: "cue-2", start: 4, end: 6, text: "No end" },
    ]);
  });

  it("tolerates null or empty cue lists", () => {
    expect(parseTextTrackCues(null)).toEqual([]);
    expect(parseTextTrackCues(undefined)).toEqual([]);
    expect(parseTextTrackCues([])).toEqual([]);
  });
});

describe("videoSubtitle parsers — P2 format detection and hints", () => {
  const TTML = '<?xml version="1.0"?><tt xmlns="http://www.w3.org/ns/ttml"><body><p begin="1" end="2">Hi</p></body></tt>';
  const BILIBILI = JSON.stringify({ body: [{ from: 0, to: 1, content: "Bili" }] });
  const CUE_JSON = JSON.stringify({ cues: [{ start: 0, end: 1, text: "Cue" }] });

  it("detects TTML while keeping transcript XML detection intact", () => {
    expect(detectSubtitleFormat(TTML)).toBe("ttml");
    expect(detectSubtitleFormat("<tt><body></body></tt>")).toBe("ttml");
    expect(detectSubtitleFormat("<transcript>")).toBe("xml");
    expect(detectSubtitleFormat('{"events":[]}')).toBe("json3");
  });

  it("parses TTML/Bilibili/cue-JSON bodies automatically or with a format hint", () => {
    expect(parseSubtitleResponse(TTML)[0].text).toBe("Hi");
    expect(parseSubtitleResponse(BILIBILI, { format: "bilibili" })[0].text).toBe("Bili");
    expect(parseSubtitleResponse(BILIBILI)[0].text).toBe("Bili");
    expect(parseSubtitleResponse(CUE_JSON, { format: "cue-json" })[0].text).toBe("Cue");
    expect(parseSubtitleResponse(CUE_JSON)[0].text).toBe("Cue");
    expect(parseSubtitleResponse(TTML, { format: "ttml" })[0].text).toBe("Hi");
  });
});
