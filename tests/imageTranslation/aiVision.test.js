import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  config: {},
  fetchSSE: vi.fn(),
  settings: undefined,
}));

vi.mock("../../src/lib/config.js", () => ({
  default: { get: (key) => state.config[key] },
}));
vi.mock("../../src/lib/languages.js", () => ({
  default: {
    codeToLanguageNameInEnglish: (code) =>
      ({ "zh-CN": "Simplified Chinese", en: "English" }[code] || code),
  },
}));
vi.mock("../../src/lib/ai/sseClient.js", () => ({
  fetchSSE: (...args) => state.fetchSSE(...args),
}));
// mock-fidelity-allow: _resolveProviderSettings is stubbed so the test drives the AI-vision request/parse/retry orchestration with fixed settings; real provider resolution is covered by fetchSSE/settings tests.
vi.mock("../../src/contentScript/fetchSSE.js", () => ({
  _resolveProviderSettings: () => state.settings,
}));

import {
  readConfiguredAiModel,
  translateImageWithAiVision,
} from "../../src/contentScript/imageTranslation/aiVision.js";
import {
  IMAGE_TRANSLATION_RETRY_PROMPT,
} from "../../src/core/imageTranslation/prompt.js";

function jsonBlocks() {
  return JSON.stringify({
    blocks: [{ box: [10, 10, 500, 300], original: "Hi", translation: "你好" }],
  });
}

function mockStream(text) {
  return (options) => {
    options.onMessage(text.slice(0, 5));
    options.onMessage(text.slice(5));
    options.onFinished();
    return Promise.resolve();
  };
}

beforeEach(() => {
  state.config = {
    aiProvider: "openai",
    providerConfigs: { openai: { model: "gpt-4o" } },
    targetLanguage: "zh-CN",
  };
  state.settings = {
    provider: "openai",
    apiKey: "sk-test",
    model: "gpt-4o",
    extra: { baseURL: "https://api.openai.com/v1" },
    reasoningDepth: "",
  };
  state.fetchSSE.mockReset();
});

describe("imageTranslation aiVision client", () => {
  it("reads the configured provider/model with legacy fallback", () => {
    expect(readConfiguredAiModel()).toEqual({ providerId: "openai", model: "gpt-4o" });
    state.config = { aiProvider: "openai", providerConfigs: {}, openAiModel: "gpt-4o-mini" };
    expect(readConfiguredAiModel()).toEqual({ providerId: "openai", model: "gpt-4o-mini" });
    state.config = { aiProvider: "", providerConfigs: {} };
    expect(readConfiguredAiModel()).toEqual({ providerId: "", model: "" });
  });

  it("throws provider_required when no AI settings resolve", async () => {
    state.settings = null;
    await expect(translateImageWithAiVision({ base64: "QUJD" })).rejects.toMatchObject({
      code: "provider_required",
    });
    expect(state.fetchSSE).not.toHaveBeenCalled();
  });

  it("throws no_target_language when no target language is configured", async () => {
    state.config.targetLanguage = "";
    await expect(translateImageWithAiVision({ base64: "QUJD" })).rejects.toMatchObject({
      code: "no_target_language",
    });
  });

  it("sends system + user(image) messages and parses the JSON blocks", async () => {
    state.fetchSSE.mockImplementation(mockStream(jsonBlocks()));
    const result = await translateImageWithAiVision({
      base64: "QUJD",
      mediaType: "image/jpeg",
      signal: undefined,
    });
    expect(result).toEqual({
      blocks: [{ box: [10, 10, 500, 300], original: "Hi", translation: "你好" }],
    });
    expect(state.fetchSSE).toHaveBeenCalledTimes(1);
    const options = state.fetchSSE.mock.calls[0][0];
    expect(options.provider).toBe("openai");
    expect(options.apiKey).toBe("sk-test");
    expect(options.model).toBe("gpt-4o");
    expect(options.messages[0].role).toBe("system");
    expect(options.messages[0].content).toContain("Simplified Chinese");
    expect(options.messages[2].role).toBe("user");
    expect(options.messages[2].content).toEqual([
      { type: "text", text: "Translate all text in this image." },
      { type: "image", image: "QUJD", mediaType: "image/jpeg" },
    ]);
  });

  it("includes the glossary and custom prompt in the AI vision system prompt", async () => {
    state.config.imageGlossary = [{ from: "Luffy", to: "路飞" }];
    state.config.imageCustomPrompt = "Keep honorifics like -san.";
    state.fetchSSE.mockImplementation(mockStream(jsonBlocks()));
    await translateImageWithAiVision({ base64: "QUJD" });
    const options = state.fetchSSE.mock.calls[0][0];
    expect(options.messages[0].content).toContain('"Luffy" => "路飞"');
    expect(options.messages[0].content).toContain("Keep honorifics like -san.");
    expect(options.messages[0].content).toContain("Return ONLY a single JSON object");
  });

  it("retries once with the strict instruction when the first response is not JSON", async () => {
    state.fetchSSE
      .mockImplementationOnce(mockStream("Sorry, I cannot do that"))
      .mockImplementationOnce(mockStream(jsonBlocks()));
    const result = await translateImageWithAiVision({ base64: "QUJD" });
    expect(result.blocks).toHaveLength(1);
    expect(state.fetchSSE).toHaveBeenCalledTimes(2);
    const retryMessages = state.fetchSSE.mock.calls[1][0].messages;
    const retryUser = retryMessages[retryMessages.length - 1];
    expect(retryUser.content).toHaveLength(3);
    expect(retryUser.content[2]).toEqual({ type: "text", text: IMAGE_TRANSLATION_RETRY_PROMPT });
  });

  it("throws vision_parse_failed after two unparseable responses", async () => {
    state.fetchSSE.mockImplementation(mockStream("still not json"));
    await expect(translateImageWithAiVision({ base64: "QUJD" })).rejects.toMatchObject({
      code: "vision_parse_failed",
    });
    expect(state.fetchSSE).toHaveBeenCalledTimes(2);
  });

  it("maps stream errors to ai_request_failed", async () => {
    state.fetchSSE.mockImplementation((options) => {
      options.onError({ error: { message: "Rate limit exceeded (HTTP 429)" } });
      return Promise.resolve();
    });
    await expect(translateImageWithAiVision({ base64: "QUJD" })).rejects.toMatchObject({
      code: "ai_request_failed",
      message: "Rate limit exceeded (HTTP 429)",
    });
  });
});
