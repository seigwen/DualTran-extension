import { describe, expect, it } from "vitest";
import {
  alignTranslatedCues,
  applyReadingSpeed,
  countWords,
  filterAmbientSounds,
  findActiveCues,
  getReadingSpeedForLanguage,
  isSameLanguage,
  joinCueText,
  mergeAsrCues,
  normalizeLanguageCode,
  normalizeReadingSpeedMap,
  pickTextTrackIndex,
  selectTrack,
  toYouTubeLanguageCode,
} from "../../src/core/videoSubtitle/cues.js";

describe("videoSubtitle cues — timeline lookup", () => {
  const cues = [
    { id: "cue-0", start: 0, end: 2, text: "a" },
    { id: "cue-1", start: 2, end: 4, text: "b" },
    { id: "cue-2", start: 1.5, end: 3, text: "c" },
  ];

  it("treats start as inclusive and end as exclusive", () => {
    expect(findActiveCues(cues, 0).map((c) => c.id)).toEqual(["cue-0"]);
    expect(findActiveCues(cues, 2).map((c) => c.id)).toEqual(["cue-1", "cue-2"]);
    expect(findActiveCues(cues, 4)).toEqual([]);
  });

  it("returns multiple overlapping cues", () => {
    expect(findActiveCues(cues, 2.5).map((c) => c.id)).toEqual(["cue-1", "cue-2"]);
  });

  it("returns [] for invalid time or cue list", () => {
    expect(findActiveCues(cues, NaN)).toEqual([]);
    expect(findActiveCues(null, 1)).toEqual([]);
  });
});

describe("videoSubtitle cues — ambient sound filtering", () => {
  it("removes round, square and full-width annotations", () => {
    expect(filterAmbientSounds("(laughs) Hello [music] world")).toBe("Hello world");
    expect(filterAmbientSounds("（笑声）你好【掌声】世界")).toBe("你好世界");
  });

  it("returns an empty string when the cue is purely ambient", () => {
    expect(filterAmbientSounds("[Music]")).toBe("");
    expect(filterAmbientSounds("(呼噜声)")).toBe("");
  });

  it("keeps dialogue untouched", () => {
    expect(filterAmbientSounds("Just a normal line.")).toBe("Just a normal line.");
  });
});

describe("videoSubtitle cues — ASR merging", () => {
  const cue = (id, start, end, text) => ({ id, start, end, text });

  it("merges short ASR fragments within the gap, word and punctuation limits", () => {
    const merged = mergeAsrCues([
      cue("cue-0", 0, 1, "hello"),
      cue("cue-1", 1.2, 2, "world"),
      cue("cue-2", 2.4, 3, "again"),
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({ id: "cue-0", start: 0, end: 3, text: "hello world again" });
  });

  it("splits on a gap larger than 1.5 seconds", () => {
    const merged = mergeAsrCues([
      cue("cue-0", 0, 1, "hello"),
      cue("cue-1", 2.6, 3, "world"),
    ]);
    expect(merged.map((c) => c.text)).toEqual(["hello", "world"]);
  });

  it("splits after sentence-ending punctuation", () => {
    const merged = mergeAsrCues([
      cue("cue-0", 0, 1, "Hello."),
      cue("cue-1", 1.1, 2, "world"),
    ]);
    expect(merged.map((c) => c.text)).toEqual(["Hello.", "world"]);
  });

  it("splits when the accumulated text reaches 20 words", () => {
    const first = "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty";
    const merged = mergeAsrCues([
      cue("cue-0", 0, 1, first),
      cue("cue-1", 1.1, 2, "more"),
    ]);
    expect(merged).toHaveLength(2);
  });

  it("joins CJK fragments without inserting a space", () => {
    const merged = mergeAsrCues([
      cue("cue-0", 0, 1, "你好"),
      cue("cue-1", 1.1, 2, "世界"),
    ]);
    expect(merged[0].text).toBe("你好世界");
  });

  it("counts CJK characters as words", () => {
    expect(countWords("你好世界")).toBe(4);
    expect(countWords("hello world")).toBe(2);
    expect(countWords("  ")).toBe(0);
  });

  it("joinCueText handles CJK punctuation and Latin spacing", () => {
    expect(joinCueText("你好，", "世界")).toBe("你好，世界");
    expect(joinCueText("hello", "world")).toBe("hello world");
  });
});

describe("videoSubtitle cues — language matching", () => {
  it("normalizes region and script variants", () => {
    expect(normalizeLanguageCode("en-US")).toBe("en");
    expect(normalizeLanguageCode("zh-Hans")).toBe("zh-cn");
    expect(normalizeLanguageCode("zh-Hant")).toBe("zh-tw");
    expect(normalizeLanguageCode("pt_BR")).toBe("pt");
  });

  it("matches same languages and distinguishes Chinese scripts", () => {
    expect(isSameLanguage("en-US", "en")).toBe(true);
    expect(isSameLanguage("zh-Hans", "zh-CN")).toBe(true);
    expect(isSameLanguage("zh-Hant", "zh-CN")).toBe(false);
    expect(isSameLanguage("zh-TW", "zh-Hant")).toBe(true);
    expect(isSameLanguage("", "en")).toBe(false);
  });

  it("maps DualTran Chinese codes to YouTube tlang values", () => {
    expect(toYouTubeLanguageCode("zh-CN")).toBe("zh-Hans");
    expect(toYouTubeLanguageCode("zh-TW")).toBe("zh-Hant");
    expect(toYouTubeLanguageCode("ja")).toBe("ja");
  });
});

describe("videoSubtitle cues — track selection", () => {
  const tracks = [
    { languageCode: "en", kind: "asr", baseUrl: "https://x/en-asr" },
    { languageCode: "en", kind: "", baseUrl: "https://x/en-manual" },
    { languageCode: "zh-CN", kind: "asr", baseUrl: "https://x/zh-asr" },
  ];

  it("prefers the target-language track without translation", () => {
    const chosen = selectTrack(tracks, { targetLanguage: "zh-CN", humanPreferred: true });
    expect(chosen.baseUrl).toBe("https://x/zh-asr");
    expect(chosen.skipTranslation).toBe(true);
  });

  it("prefers the manual source track over ASR when translating", () => {
    const chosen = selectTrack(tracks, { targetLanguage: "fr", humanPreferred: true });
    expect(chosen.baseUrl).toBe("https://x/en-manual");
    expect(chosen.skipTranslation).toBe(false);
  });

  it("uses the first track when humanPreferred is off", () => {
    const chosen = selectTrack(tracks, { targetLanguage: "fr", humanPreferred: false });
    expect(chosen.baseUrl).toBe("https://x/en-asr");
  });

  it("returns null when no track carries a baseUrl", () => {
    expect(selectTrack([{ languageCode: "en" }], { targetLanguage: "fr" })).toBeNull();
  });
});

describe("videoSubtitle cues — platform translation alignment", () => {
  it("maps each source cue to the translated cue with the largest overlap", () => {
    const source = [
      { id: "cue-0", start: 0, end: 2, text: "a" },
      { id: "cue-1", start: 2, end: 4, text: "b" },
    ];
    const translated = [
      { id: "t0", start: 0, end: 1.9, text: "甲" },
      { id: "t1", start: 2.1, end: 4, text: "乙" },
    ];
    const map = alignTranslatedCues(source, translated);
    expect(map.get("cue-0")).toBe("甲");
    expect(map.get("cue-1")).toBe("乙");
  });

  it("skips source cues with no overlap", () => {
    const map = alignTranslatedCues(
      [{ id: "cue-0", start: 10, end: 11, text: "a" }],
      [{ id: "t0", start: 0, end: 1, text: "甲" }]
    );
    expect(map.size).toBe(0);
  });
});

describe("videoSubtitle cues — HTML5 text track selection", () => {
  const track = (kind, extra = {}) => ({
    kind,
    language: "en",
    label: "",
    mode: "disabled",
    default: false,
    ...extra,
  });

  it("prefers subtitles tracks over captions and ignores metadata/chapters", () => {
    expect(pickTextTrackIndex([track("metadata"), track("chapters"), track("captions"), track("subtitles")])).toBe(3);
    expect(pickTextTrackIndex([track("metadata"), track("captions"), track("subtitles")])).toBe(2);
  });

  it("prefers the default track inside the preferred kind, then the first usable", () => {
    expect(pickTextTrackIndex([track("subtitles"), track("subtitles", { default: true, language: "fr" })])).toBe(1);
    expect(pickTextTrackIndex([track("captions"), track("captions", { default: true })])).toBe(1);
    expect(pickTextTrackIndex([track("subtitles", { default: true }), track("captions")])).toBe(0);
    expect(pickTextTrackIndex([track("subtitles"), track("subtitles")])).toBe(0);
  });

  it("falls back to captions when no subtitles track exists, and returns -1 when unusable", () => {
    expect(pickTextTrackIndex([track("captions"), track("captions")])).toBe(0);
    expect(pickTextTrackIndex([track(""), track("subtitles")])).toBe(1);
    expect(pickTextTrackIndex([])).toBe(-1);
    expect(pickTextTrackIndex([track("metadata"), track("chapters")])).toBe(-1);
    expect(pickTextTrackIndex(null)).toBe(-1);
  });
});

describe("videoSubtitle cues — per-language reading speed (P3)", () => {
  it("normalizes stored reading-speed maps", () => {
    expect(normalizeReadingSpeedMap(null)).toEqual({});
    expect(normalizeReadingSpeedMap({ ja: 7, "zh-CN": "3", en: 0, bad: "x", de: 99, fr: -2 })).toEqual({
      ja: 7,
      "zh-cn": 3,
      de: 30,
    });
  });

  it("resolves the extra seconds by language code (base + zh variants)", () => {
    const map = { ja: 7, "zh-cn": 4, en: 2 };
    expect(getReadingSpeedForLanguage(map, "ja-JP")).toBe(7);
    expect(getReadingSpeedForLanguage(map, "zh-CN")).toBe(4);
    expect(getReadingSpeedForLanguage(map, "zh-TW")).toBe(0);
    expect(getReadingSpeedForLanguage(map, "en")).toBe(2);
    expect(getReadingSpeedForLanguage(map, "fr")).toBe(0);
    expect(getReadingSpeedForLanguage(map, "")).toBe(0);
  });

  it("extends cue end times and clamps at the next cue start", () => {
    const cues = [
      { id: "cue-0", start: 0, end: 1, text: "a" },
      { id: "cue-1", start: 1.05, end: 2, text: "b" },
      { id: "cue-2", start: 5, end: 6, text: "c" },
    ];
    const out = applyReadingSpeed(cues, "ja", { ja: 7 });
    expect(out[0].end).toBe(1.05);
    expect(out[1].end).toBe(5);
    expect(out[2].end).toBe(13);
    expect(cues[0].end).toBe(1);
  });

  it("leaves cues unchanged when no extra reading time applies", () => {
    const cues = [{ id: "cue-0", start: 0, end: 1, text: "a" }];
    expect(applyReadingSpeed(cues, "en", { ja: 7 })).toEqual(cues);
    expect(applyReadingSpeed(cues, "ja", { ja: 0 })).toEqual(cues);
    expect(applyReadingSpeed(null, "ja", { ja: 7 })).toEqual([]);
  });
});
