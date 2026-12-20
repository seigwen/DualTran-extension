import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  generateImage: vi.fn(),
  imageModel: { id: "fake-image-model" },
  createImageModelClient: vi.fn(),
}));

vi.mock("ai", () => ({
  generateImage: (...args) => state.generateImage(...args),
}));

vi.mock("../../src/core/chat/createModelClient.js", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    createImageModelClient: (...args) => state.createImageModelClient(...args),
  };
});

import {
  extractGeneratedImage,
  generateImageChat,
} from "../../src/core/chat/generateImage.js";

beforeEach(() => {
  state.generateImage.mockReset();
  state.createImageModelClient.mockReset().mockResolvedValue(state.imageModel);
});

describe("core/chat generateImage", () => {
  it("extracts base64 + media type from the AI SDK generated file", () => {
    expect(
      extractGeneratedImage({ image: { base64: "QUJD", mediaType: "image/png" } })
    ).toEqual({ base64: "QUJD", mediaType: "image/png" });
    expect(extractGeneratedImage({ images: [{ base64: "QUJD", mediaType: "image/jpeg" }] })).toEqual({
      base64: "QUJD",
      mediaType: "image/jpeg",
    });
    expect(extractGeneratedImage({ image: { base64: "" } })).toBeNull();
    expect(extractGeneratedImage(null)).toBeNull();
  });

  it("calls generateImage with the image model, image part and no retries", async () => {
    state.generateImage.mockResolvedValue({
      image: { base64: "T1VU", mediaType: "image/png" },
    });
    const store = { getProvidersData: vi.fn(async () => ({ openai: {} })) };
    const signal = { aborted: false };
    const result = await generateImageChat({
      provider: "openai",
      apiKey: "sk-test",
      model: "gpt-image-2",
      prompt: "Translate this image",
      image: { base64: "QUJD", mediaType: "image/jpeg" },
      extra: { baseURL: "https://api.example/v1" },
      store,
      signal,
    });
    expect(result).toEqual({ base64: "T1VU", mediaType: "image/png" });
    expect(state.createImageModelClient).toHaveBeenCalledWith({
      provider: "openai",
      apiKey: "sk-test",
      model: "gpt-image-2",
      extra: { baseURL: "https://api.example/v1" },
      getProvidersData: expect.any(Function),
      fetch: undefined,
    });
    expect(state.generateImage).toHaveBeenCalledWith({
      model: state.imageModel,
      prompt: {
        text: "Translate this image",
        images: ["data:image/jpeg;base64,QUJD"],
      },
      maxRetries: 0,
      abortSignal: signal,
    });
  });

  it("throws when the provider returns no image data", async () => {
    state.generateImage.mockResolvedValue({ image: undefined });
    await expect(
      generateImageChat({
        provider: "openai",
        apiKey: "sk-test",
        model: "gpt-image-2",
        prompt: "Translate",
        image: { base64: "QUJD", mediaType: "image/png" },
      })
    ).rejects.toThrow(/image/i);
  });
});
