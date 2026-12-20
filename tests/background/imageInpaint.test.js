import { describe, expect, it, vi } from "vitest";
import { createImageInpaintHandler } from "../../src/background/imageInpaint.js";

function validRequest(overrides = {}) {
  return {
    action: "imageInpaint",
    provider: "openai",
    apiKey: "sk-test",
    model: "gpt-image-2",
    prompt: "Translate this image",
    imageBase64: "QUJD",
    imageMediaType: "image/jpeg",
    extra: { baseURL: "https://api.example/v1" },
    ...overrides,
  };
}

describe("background imageInpaint handler", () => {
  it("ignores unrelated actions", async () => {
    const generateImage = vi.fn();
    const handler = createImageInpaintHandler({ generateImage });
    expect(await handler({ action: "somethingElse" })).toBeNull();
    expect(await handler(null)).toBeNull();
    expect(generateImage).not.toHaveBeenCalled();
  });

  it("rejects invalid requests without calling the provider", async () => {
    const generateImage = vi.fn();
    const handler = createImageInpaintHandler({ generateImage });
    for (const field of ["provider", "apiKey", "model", "prompt", "imageBase64"]) {
      const result = await handler(validRequest({ [field]: "" }));
      expect(result).toEqual({ ok: false, error: "invalid_request" });
    }
    expect(generateImage).not.toHaveBeenCalled();
  });

  it("returns the generated image on success", async () => {
    const generateImage = vi.fn(async () => ({
      ok: true,
      base64: "T1VU",
      mediaType: "image/png",
    }));
    const handler = createImageInpaintHandler({ generateImage });
    const request = validRequest();
    const result = await handler(request);
    expect(result).toEqual({ ok: true, base64: "T1VU", mediaType: "image/png" });
    expect(generateImage).toHaveBeenCalledWith({
      provider: "openai",
      apiKey: "sk-test",
      model: "gpt-image-2",
      prompt: "Translate this image",
      extra: { baseURL: "https://api.example/v1" },
      image: { base64: "QUJD", mediaType: "image/jpeg" },
    });
  });

  it("maps provider failures and bad payloads to inpaint_failed", async () => {
    const handlerOk = createImageInpaintHandler({
      generateImage: vi.fn(async () => ({ ok: false, error: "inpaint_failed" })),
    });
    expect(await handlerOk(validRequest())).toEqual({ ok: false, error: "inpaint_failed" });

    const handlerThrows = createImageInpaintHandler({
      generateImage: vi.fn(async () => {
        throw new Error("boom");
      }),
    });
    expect(await handlerThrows(validRequest())).toEqual({ ok: false, error: "inpaint_failed" });

    const handlerEmpty = createImageInpaintHandler({
      generateImage: vi.fn(async () => ({ ok: true, base64: "", mediaType: "image/png" })),
    });
    expect(await handlerEmpty(validRequest())).toEqual({ ok: false, error: "inpaint_failed" });
  });

  it("rejects an oversized image payload", async () => {
    const generateImage = vi.fn();
    const handler = createImageInpaintHandler({ generateImage, maxImageBytes: 4 });
    expect(await handler(validRequest({ imageBase64: "QUJDREVGRw==" }))).toEqual({
      ok: false,
      error: "too_large",
    });
    expect(generateImage).not.toHaveBeenCalled();
  });
});
