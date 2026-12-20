/**
 * Background handler for BYOK image-output inpainting (plan 152 P3).
 *
 * Plain request/response runtime message (`action: "imageInpaint"`): validates
 * the payload, calls the bound image generator (aiProxy → core/chat/generateImage)
 * and returns `{ok:true, base64, mediaType}` or a safe error code. Never throws.
 */

export const IMAGE_INPAINT_DEFAULT_MAX_BYTES = 12 * 1024 * 1024;

function estimateBase64Bytes(base64) {
  const clean = String(base64 || "").replace(/\s+/g, "");
  if (!clean) return 0;
  const padding = clean.endsWith("==") ? 2 : clean.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor((clean.length * 3) / 4) - padding);
}

export function createImageInpaintHandler({
  generateImage,
  maxImageBytes = IMAGE_INPAINT_DEFAULT_MAX_BYTES,
} = {}) {
  return async function handleImageInpaintRequest(request) {
    if (!request || request.action !== "imageInpaint") return null;
    const provider = String(request.provider || "").trim();
    const apiKey = typeof request.apiKey === "string" ? request.apiKey : "";
    const model = String(request.model || "").trim();
    const prompt = String(request.prompt || "").trim();
    const imageBase64 = String(request.imageBase64 || "").trim();
    const imageMediaType = String(request.imageMediaType || "image/jpeg").trim() || "image/jpeg";
    if (!provider || !apiKey || !model || !prompt || !imageBase64) {
      return { ok: false, error: "invalid_request" };
    }
    const limit = Number(maxImageBytes) > 0 ? Number(maxImageBytes) : IMAGE_INPAINT_DEFAULT_MAX_BYTES;
    if (estimateBase64Bytes(imageBase64) > limit) {
      return { ok: false, error: "too_large" };
    }
    const extra =
      request.extra && typeof request.extra === "object" && !Array.isArray(request.extra)
        ? request.extra
        : {};
    let result = null;
    try {
      result = await generateImage({
        provider,
        apiKey,
        model,
        prompt,
        extra,
        image: { base64: imageBase64, mediaType: imageMediaType },
      });
    } catch (_) {
      result = null;
    }
    if (!result || result.ok !== true) {
      return { ok: false, error: "inpaint_failed" };
    }
    if (typeof result.base64 !== "string" || !result.base64) {
      return { ok: false, error: "inpaint_failed" };
    }
    return {
      ok: true,
      base64: result.base64,
      mediaType: result.mediaType || "image/png",
    };
  };
}
