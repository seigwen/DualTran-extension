import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  config: {},
  settings: undefined,
}));

vi.mock("../../src/lib/config.js", () => ({
  default: { get: (key) => state.config[key] },
}));
vi.mock("../../src/lib/languages.js", () => ({
  default: {
    codeToLanguageNameInEnglish: (code) =>
      ({ "zh-CN": "Chinese (Simplified)", ja: "Japanese", en: "English" }[code] || code),
  },
}));
// mock-fidelity-allow: _resolveProviderSettings is stubbed so this unit test can drive the inpainting request/error mapping with fixed settings; provider resolution itself is covered by fetchSSE tests.
vi.mock("../../src/contentScript/fetchSSE.js", () => ({
  _resolveProviderSettings: () => state.settings,
}));

import {
  sendImageInpaintRequest,
  translateImageWithAiInpaint,
} from "../../src/contentScript/imageTranslation/aiInpaint.js";

beforeEach(() => {
  state.config = {
    targetLanguage: "zh-CN",
    aiProvider: "openai",
    providerConfigs: { openai: { model: "gpt-4o" } },
    imageInpaintModel: "gpt-image-2",
    imageGlossary: [{ from: "Luffy", to: "路飞" }],
    imageCustomPrompt: "Formal tone",
    imageInpaintTimeoutMs: 30000,
  };
  state.settings = {
    provider: "openai",
    apiKey: "sk-test",
    model: "gpt-4o",
    extra: { baseURL: "https://api.example/v1" },
  };
});

describe("imageTranslation aiInpaint client", () => {
  it("builds the inpaint request with model override, prompt extras and timeout", async () => {
    const generateImage = vi.fn(async () => ({
      ok: true,
      base64: "T1VU",
      mediaType: "image/png",
    }));
    const signal = { aborted: false };
    const result = await translateImageWithAiInpaint({
      base64: "QUJD",
      mediaType: "image/png",
      signal,
      deps: { generateImage },
    });
    expect(result).toEqual({
      base64: "T1VU",
      mediaType: "image/png",
      model: "gpt-image-2",
    });
    expect(generateImage).toHaveBeenCalledTimes(1);
    const payload = generateImage.mock.calls[0][0];
    expect(payload).toEqual(
      expect.objectContaining({
        provider: "openai",
        apiKey: "sk-test",
        model: "gpt-image-2",
        image: { base64: "QUJD", mediaType: "image/png" },
        extra: { baseURL: "https://api.example/v1" },
        signal,
        timeoutMs: 30000,
      })
    );
    expect(payload.prompt).toContain("Chinese (Simplified)");
    expect(payload.prompt).toContain('"Luffy" => "路飞"');
    expect(payload.prompt).toContain("Formal tone");
  });

  it("wires the default runtime message with imageBase64, media type, model and extra", async () => {
    const sent = [];
    const sendMessageImpl = (message, callback) => {
      sent.push(message);
      callback({ ok: true, base64: "T1VU", mediaType: "image/png" });
    };
    const result = await translateImageWithAiInpaint({
      base64: "QUJD",
      mediaType: "image/png",
      deps: { sendMessageImpl, setTimeoutFn: vi.fn(), clearTimeoutFn: vi.fn() },
    });
    expect(result).toEqual({ base64: "T1VU", mediaType: "image/png", model: "gpt-image-2" });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toEqual(
      expect.objectContaining({
        action: "imageInpaint",
        provider: "openai",
        apiKey: "sk-test",
        model: "gpt-image-2",
        imageBase64: "QUJD",
        imageMediaType: "image/png",
        extra: { baseURL: "https://api.example/v1" },
      })
    );
    expect(sent[0].image).toBeUndefined();
  });

  it("falls back to the current AI model when no image model override is set", async () => {
    state.config.imageInpaintModel = "";
    const generateImage = vi.fn(async () => ({
      ok: true,
      base64: "T1VU",
      mediaType: "image/png",
    }));
    await translateImageWithAiInpaint({
      base64: "QUJD",
      mediaType: "image/png",
      deps: { generateImage },
    });
    expect(generateImage.mock.calls[0][0].model).toBe("gpt-4o");
  });

  it("requires a target language and provider settings", async () => {
    const generateImage = vi.fn();
    state.config.targetLanguage = "";
    await expect(
      translateImageWithAiInpaint({ base64: "QUJD", deps: { generateImage } })
    ).rejects.toMatchObject({ code: "no_target_language" });
    state.config.targetLanguage = "zh-CN";
    state.settings = null;
    await expect(
      translateImageWithAiInpaint({ base64: "QUJD", deps: { generateImage } })
    ).rejects.toMatchObject({ code: "provider_required" });
    expect(generateImage).not.toHaveBeenCalled();
  });

  it("maps provider failure, timeout and invalid payloads to error codes", async () => {
    await expect(
      translateImageWithAiInpaint({
        base64: "QUJD",
        deps: { generateImage: vi.fn(async () => ({ ok: false, error: "inpaint_timeout" })) },
      })
    ).rejects.toMatchObject({ code: "inpaint_timeout" });
    await expect(
      translateImageWithAiInpaint({
        base64: "QUJD",
        deps: { generateImage: vi.fn(async () => ({ ok: false, error: "inpaint_failed" })) },
      })
    ).rejects.toMatchObject({ code: "inpaint_failed" });
    await expect(
      translateImageWithAiInpaint({
        base64: "QUJD",
        deps: {
          generateImage: vi.fn(async () => {
            throw new Error("network");
          }),
        },
      })
    ).rejects.toMatchObject({ code: "inpaint_failed" });
    await expect(
      translateImageWithAiInpaint({
        base64: "QUJD",
        deps: { generateImage: vi.fn(async () => ({ ok: true, base64: "", mediaType: "image/png" })) },
      })
    ).rejects.toMatchObject({ code: "inpaint_invalid" });
  });

  it("times out a pending runtime request and resolves normal responses", async () => {
    let timerCallback = null;
    const clearTimeoutFn = vi.fn();
    const pending = sendImageInpaintRequest({
      provider: "openai",
      apiKey: "sk-test",
      model: "gpt-image-2",
      prompt: "p",
      imageBase64: "QUJD",
      imageMediaType: "image/png",
      timeoutMs: 500,
      sendMessageImpl: vi.fn(),
      setTimeoutFn: (fn) => {
        timerCallback = fn;
        return 42;
      },
      clearTimeoutFn,
    });
    expect(typeof timerCallback).toBe("function");
    timerCallback();
    await expect(pending).resolves.toEqual({ ok: false, error: "inpaint_timeout" });
    expect(clearTimeoutFn).toHaveBeenCalled();

    const responded = await sendImageInpaintRequest({
      provider: "openai",
      apiKey: "sk-test",
      model: "gpt-image-2",
      prompt: "p",
      imageBase64: "QUJD",
      imageMediaType: "image/png",
      timeoutMs: 0,
      sendMessageImpl: (_message, callback) =>
        callback({ ok: true, base64: "T1VU", mediaType: "image/png" }),
      setTimeoutFn: vi.fn(),
      clearTimeoutFn: vi.fn(),
    });
    expect(responded).toEqual({ ok: true, base64: "T1VU", mediaType: "image/png" });
  });
});
