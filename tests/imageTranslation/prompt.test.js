import { describe, expect, it } from "vitest";
import {
  IMAGE_TRANSLATION_RETRY_PROMPT,
  IMAGE_TRANSLATION_USER_PROMPT,
  VISION_RESPONSE_ERRORS,
  buildImageTranslationMessages,
  buildImageTranslationSystemPrompt,
  buildVisionRetryMessages,
  extractJsonObject,
  parseVisionBlocks,
  shouldRetryVisionResponse,
} from "../../src/core/imageTranslation/prompt.js";

describe("imageTranslation prompt", () => {
  it("builds a system prompt with the English target language name and JSON-only instructions", () => {
    const prompt = buildImageTranslationSystemPrompt("Simplified Chinese");
    expect(prompt).toContain("Translate every piece of text in the image into Simplified Chinese.");
    expect(prompt).toContain('"blocks"');
    expect(prompt).toContain("[left, top, right, bottom]");
    expect(prompt).toContain("0-1000");
    expect(prompt).toContain("Return ONLY a single JSON object");
  });

  it("builds messages with a text part and an AI SDK image part", () => {
    const messages = buildImageTranslationMessages({
      base64: "QUJD",
      mediaType: "image/jpeg",
      targetLanguageName: "Japanese",
    });
    expect(messages).toHaveLength(3);
    expect(messages[0].role).toBe("system");
    expect(messages[0].content).toContain("Japanese");
    expect(messages[2].role).toBe("user");
    expect(messages[2].content).toEqual([
      { type: "text", text: IMAGE_TRANSLATION_USER_PROMPT },
      { type: "image", image: "QUJD", mediaType: "image/jpeg" },
    ]);
  });

  it("appends the retry instruction to the last user content", () => {
    const messages = buildImageTranslationMessages({
      base64: "QUJD",
      mediaType: "image/png",
      targetLanguageName: "English",
    });
    const retried = buildVisionRetryMessages(messages);
    expect(retried).toHaveLength(3);
    expect(retried[2].content).toHaveLength(3);
    expect(retried[2].content[2]).toEqual({
      type: "text",
      text: IMAGE_TRANSLATION_RETRY_PROMPT,
    });
    // original messages are not mutated
    expect(messages[2].content).toHaveLength(2);
  });

  it("extracts JSON from fenced or noisy model output", () => {
    expect(extractJsonObject('```json\n{"blocks":[]}\n```')).toBe('{"blocks":[]}');
    expect(extractJsonObject('Here you go: {"blocks":[]} done')).toBe('{"blocks":[]}');
    expect(extractJsonObject("no json here")).toBe("");
    expect(extractJsonObject("")).toBe("");
  });

  it("parses valid blocks and clamps / drops bad ones", () => {
    const text = JSON.stringify({
      blocks: [
        { box: [-10, 0, 1100, 500], original: "Hello", translation: "Bonjour" },
        { box: [100, 100, 100, 200], original: "bad", translation: "bad" },
        { box: [100, 600, 500, 800], original: "Bye", translation: "Au revoir" },
        { box: [0, 0, 100, 100], original: "x", translation: "   " },
      ],
    });
    const result = parseVisionBlocks(text);
    expect(result.ok).toBe(true);
    expect(result.error).toBeNull();
    expect(result.blocks).toHaveLength(2);
    expect(result.blocks[0]).toEqual({
      box: [0, 0, 1000, 500],
      original: "Hello",
      translation: "Bonjour",
    });
    expect(result.blocks[1].translation).toBe("Au revoir");
  });

  it("reports empty / no-json / parse / no-blocks errors", () => {
    expect(parseVisionBlocks("")).toEqual({
      ok: false,
      blocks: [],
      error: VISION_RESPONSE_ERRORS.empty,
    });
    expect(parseVisionBlocks("I cannot help").error).toBe(VISION_RESPONSE_ERRORS.noJson);
    expect(parseVisionBlocks('{"blocks": [{"box": [0,0,]}]}').error).toBe(
      VISION_RESPONSE_ERRORS.parse
    );
    expect(parseVisionBlocks('{"blocks": [{"box": [0,0,').error).toBe(
      VISION_RESPONSE_ERRORS.noJson
    );
    expect(parseVisionBlocks('{"blocks":[]}').error).toBe(VISION_RESPONSE_ERRORS.noBlocks);
    expect(
      parseVisionBlocks('{"blocks":[{"box":[0,0,100,100],"original":"a"}]}').error
    ).toBe(VISION_RESPONSE_ERRORS.noBlocks);
  });

  it("caps the number of blocks at 200", () => {
    const blocks = Array.from({ length: 250 }, (_, index) => ({
      box: [0, (index % 100) * 5, 50, (index % 100) * 5 + 4],
      original: `o${index}`,
      translation: `t${index}`,
    }));
    const result = parseVisionBlocks(JSON.stringify({ blocks }));
    expect(result.ok).toBe(true);
    expect(result.blocks).toHaveLength(200);
  });

  it("retries exactly when parsing failed", () => {
    expect(shouldRetryVisionResponse(parseVisionBlocks("nope"))).toBe(true);
    expect(
      shouldRetryVisionResponse(
        parseVisionBlocks('{"blocks":[{"box":[0,0,100,100],"original":"a","translation":"b"}]}')
      )
    ).toBe(false);
  });
});
