/**
 * Image-output chat call for BYOK inpainting (plan 152 P3).
 *
 * Host-free core (lint:core-boundary): uses the AI SDK `generateImage` with an
 * ImageModel built from the same provider selection as chat requests. The
 * background aiProxy binds the models.dev store and exposes it to the SW.
 */
import { generateImage } from "ai";
import { createImageModelClient } from "./createModelClient.js";

/** Extract `{base64, mediaType}` from a generateImage() result, or null. */
export function extractGeneratedImage(result) {
  const file =
    (result && result.image) ||
    (result && Array.isArray(result.images) ? result.images[0] : null) ||
    null;
  if (!file || typeof file !== "object") return null;
  const base64 = typeof file.base64 === "string" ? file.base64 : "";
  if (!base64) return null;
  const mediaType =
    typeof file.mediaType === "string" && file.mediaType ? file.mediaType : "image/png";
  return { base64, mediaType };
}

/**
 * Generate one image (image-to-image edit when `image` is provided).
 * @returns {Promise<{base64: string, mediaType: string}>}
 */
export async function generateImageChat({
  provider,
  apiKey,
  model,
  prompt,
  image = null,
  extra = {},
  store = null,
  fetch: fetchImpl = undefined,
  signal = undefined,
}) {
  const getProvidersData = store ? () => store.getProvidersData() : null;
  const imageModel = await createImageModelClient({
    provider,
    apiKey,
    model,
    extra,
    getProvidersData,
    fetch: fetchImpl,
  });
  const promptArg =
    image && typeof image.base64 === "string" && image.base64
      ? {
          text: String(prompt || ""),
          images: [
            `data:${image.mediaType || "image/png"};base64,${image.base64}`,
          ],
        }
      : String(prompt || "");
  const result = await generateImage({
    model: imageModel,
    prompt: promptArg,
    maxRetries: 0,
    abortSignal: signal,
  });
  const extracted = extractGeneratedImage(result);
  if (!extracted) throw new Error("The image model returned no image data");
  return extracted;
}
