import { describe, expect, it } from "vitest";
import {
  checkImageOutputSupport,
  checkVisionSupport,
  getModelInfo,
  isLocalOcrLanguageSupported,
  isLocalOcrTextSupported,
  modelSupportsImageInput,
  modelSupportsImageOutput,
  resolveImageTranslationProvider,
} from "../../src/core/imageTranslation/provider.js";

const PROVIDERS_DATA = {
  openai: {
    models: {
      "gpt-4o": { modalities: { input: ["text", "image"], output: ["text"] } },
      "gpt-3.5": { modalities: { input: ["text"], output: ["text"] } },
      legacy: { attachment: true },
      unknown: {},
    },
  },
  google: {
    models: {
      "gemini-2.5-flash": { modalities: { input: ["text", "image"] } },
      "gemini-2.5-flash-image": {
        modalities: { input: ["text", "image"], output: ["text", "image"] },
      },
    },
  },
};

describe("imageTranslation provider resolution", () => {
  it("resolves model info through the models.dev provider alias", () => {
    expect(getModelInfo(PROVIDERS_DATA, "google-gemini", "gemini-2.5-flash")).toEqual({
      modalities: { input: ["text", "image"] },
    });
    expect(getModelInfo(PROVIDERS_DATA, "openai", "missing")).toBeNull();
    expect(getModelInfo(null, "openai", "gpt-4o")).toBeNull();
  });

  it("detects image input support from modalities or the attachment flag", () => {
    expect(modelSupportsImageInput({ modalities: { input: ["text", "image"] } })).toBe(true);
    expect(modelSupportsImageInput({ modalities: { input: ["text"] } })).toBe(false);
    expect(modelSupportsImageInput({ attachment: true })).toBe(true);
    expect(modelSupportsImageInput({ attachment: false })).toBe(false);
    expect(modelSupportsImageInput({})).toBeNull();
    expect(modelSupportsImageInput(null)).toBeNull();
  });

  it("detects image output support from modalities.output only", () => {
    expect(modelSupportsImageOutput({ modalities: { output: ["text", "image"] } })).toBe(true);
    expect(modelSupportsImageOutput({ modalities: { output: ["text"] } })).toBe(false);
    expect(modelSupportsImageOutput({ attachment: true })).toBeNull();
    expect(modelSupportsImageOutput({})).toBeNull();
    expect(modelSupportsImageOutput(null)).toBeNull();
  });

  it("requires a known image-output-capable model for inpainting", () => {
    expect(
      checkImageOutputSupport({ providerId: "", model: "", providersData: PROVIDERS_DATA })
    ).toEqual({ configured: false, supported: false, known: false, reason: "not_configured" });
    expect(
      checkImageOutputSupport({
        providerId: "google-gemini",
        model: "gemini-2.5-flash-image",
        providersData: PROVIDERS_DATA,
      })
    ).toEqual({ configured: true, supported: true, known: true, reason: "image_output" });
    expect(
      checkImageOutputSupport({
        providerId: "openai",
        model: "gpt-4o",
        providersData: PROVIDERS_DATA,
      })
    ).toEqual({ configured: true, supported: false, known: true, reason: "no_image_output" });
    expect(
      checkImageOutputSupport({
        providerId: "openai",
        model: "unknown",
        providersData: PROVIDERS_DATA,
      })
    ).toEqual({ configured: true, supported: false, known: false, reason: "unknown" });
  });

  it("summarizes vision capability for the configured provider/model", () => {
    expect(
      checkVisionSupport({ providerId: "", model: "", providersData: PROVIDERS_DATA })
    ).toEqual({ configured: false, supported: false, known: false, reason: "not_configured" });
    expect(
      checkVisionSupport({ providerId: "openai", model: "gpt-4o", providersData: PROVIDERS_DATA })
    ).toEqual({ configured: true, supported: true, known: true, reason: "vision" });
    expect(
      checkVisionSupport({ providerId: "openai", model: "gpt-3.5", providersData: PROVIDERS_DATA })
    ).toEqual({ configured: true, supported: false, known: true, reason: "no_vision" });
    expect(
      checkVisionSupport({ providerId: "openai", model: "unknown", providersData: PROVIDERS_DATA })
    ).toEqual({ configured: true, supported: true, known: false, reason: "unknown" });
  });

  it("resolves auto to AI when a vision-capable (or unknown) model is configured, else local", () => {
    expect(
      resolveImageTranslationProvider({
        setting: "auto",
        providerId: "openai",
        model: "gpt-4o",
        providersData: PROVIDERS_DATA,
      })
    ).toBe("ai");
    expect(
      resolveImageTranslationProvider({
        setting: "auto",
        providerId: "openai",
        model: "unknown",
        providersData: PROVIDERS_DATA,
      })
    ).toBe("ai");
    expect(
      resolveImageTranslationProvider({
        setting: "auto",
        providerId: "openai",
        model: "gpt-3.5",
        providersData: PROVIDERS_DATA,
      })
    ).toBe("local");
    expect(
      resolveImageTranslationProvider({
        setting: "auto",
        providerId: "",
        model: "",
        providersData: PROVIDERS_DATA,
      })
    ).toBe("local");
    expect(
      resolveImageTranslationProvider({
        setting: "ai",
        providerId: "",
        model: "",
        providersData: PROVIDERS_DATA,
      })
    ).toBe("ai");
    expect(
      resolveImageTranslationProvider({
        setting: "local",
        providerId: "openai",
        model: "gpt-4o",
        providersData: PROVIDERS_DATA,
      })
    ).toBe("local");
    expect(
      resolveImageTranslationProvider({ setting: "bogus", providerId: "", model: "" })
    ).toBe("local");
  });

  it("limits local OCR to English and Latin-script text", () => {
    expect(isLocalOcrLanguageSupported("en")).toBe(true);
    expect(isLocalOcrLanguageSupported("en-US")).toBe(true);
    expect(isLocalOcrLanguageSupported("ja")).toBe(false);
    expect(isLocalOcrLanguageSupported("")).toBe(false);
    expect(isLocalOcrTextSupported("Hello world")).toBe(true);
    expect(isLocalOcrTextSupported("Bonjour, comment allez-vous ?")).toBe(true);
    expect(isLocalOcrTextSupported("你好世界")).toBe(false);
    expect(isLocalOcrTextSupported("こんにちは")).toBe(false);
    expect(isLocalOcrTextSupported("123 456")).toBe(true);
    expect(isLocalOcrTextSupported("Hello 你好世界")).toBe(false);
  });
});
