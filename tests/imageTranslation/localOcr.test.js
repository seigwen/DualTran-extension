import { describe, expect, it, vi } from "vitest";

vi.mock("../../src/lib/config.js", () => ({
  default: { get: () => "zh-CN" },
}));
vi.mock("../../src/contentScript/toast.js", () => ({
  showToast: vi.fn(),
}));

import {
  assertLocalOcrLanguageSupported,
  buildLocalOcrTranslatedBlocks,
  planLocalOcrTranslationBatches,
  translateLocalOcrTexts,
} from "../../src/contentScript/imageTranslation/localOcr.js";

describe("imageTranslation localOcr helpers", () => {
  it("plans Google batches by item count and char budget", () => {
    const texts = Array.from({ length: 30 }, (_, i) => `text ${i}`);
    const batches = planLocalOcrTranslationBatches(texts);
    expect(batches).toHaveLength(2);
    expect(batches[0].indexes).toHaveLength(24);
    expect(batches[1].indexes).toHaveLength(6);
    expect(batches[0].texts[0]).toBe("text 0");

    const long = ["a".repeat(2500), "b".repeat(2500)];
    const charBatches = planLocalOcrTranslationBatches(long);
    expect(charBatches).toHaveLength(2);
    expect(charBatches[0].texts).toEqual([long[0]]);
  });

  it("converts OCR lines into normalized blocks and fills translations", () => {
    const blocks = buildLocalOcrTranslatedBlocks({
      lines: [
        { text: "Hello world", bbox: { x0: 100, y0: 200, x1: 400, y1: 260 } },
        { text: "Bye", bbox: { x0: 100, y0: 400, x1: 300, y1: 460 } },
      ],
      width: 1000,
      height: 1000,
      translations: ["你好世界", "再见"],
    });
    expect(blocks).toEqual([
      { box: [100, 200, 400, 260], original: "Hello world", translation: "你好世界" },
      { box: [100, 400, 300, 460], original: "Bye", translation: "再见" },
    ]);
  });

  it("drops OCR blocks without a translation", () => {
    const blocks = buildLocalOcrTranslatedBlocks({
      lines: [
        { text: "Hello world", bbox: { x0: 100, y0: 200, x1: 400, y1: 260 } },
        { text: "Second", bbox: { x0: 100, y0: 400, x1: 300, y1: 460 } },
      ],
      width: 1000,
      height: 1000,
      translations: ["你好世界", "  "],
    });
    expect(blocks).toHaveLength(1);
    expect(blocks[0].translation).toBe("你好世界");
  });

  it("rejects non-Latin OCR text for the English recognition model", () => {
    expect(() =>
      assertLocalOcrLanguageSupported([{ original: "Bonjour tout le monde" }])
    ).not.toThrow();
    expect(() =>
      assertLocalOcrLanguageSupported([{ original: "こんにちは世界" }])
    ).toThrowError("local_lang_unsupported");
  });

  it("batches Google translate calls and flattens the results", async () => {
    const translateImpl = vi.fn(async ({ texts }) => texts.map((text) => `T:${text}`));
    const texts = Array.from({ length: 26 }, (_, i) => `s${i}`);
    const results = await translateLocalOcrTexts({
      texts,
      targetLanguage: "zh-CN",
      translateImpl,
    });
    expect(translateImpl).toHaveBeenCalledTimes(2);
    expect(results).toHaveLength(26);
    expect(results[0]).toBe("T:s0");
    expect(results[25]).toBe("T:s25");
  });

  it("throws translate_failed when the translator returns a non-array", async () => {
    await expect(
      translateLocalOcrTexts({
        texts: ["a"],
        targetLanguage: "zh-CN",
        translateImpl: async () => null,
      })
    ).rejects.toMatchObject({ code: "translate_failed" });
  });
});
