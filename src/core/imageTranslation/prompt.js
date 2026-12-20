/**
 * AI-vision prompt builder + response parser for image translation (plan 152 P1).
 *
 * The prompt is an English code constant (not a locale string): it instructs
 * the user's own BYOK model and is never displayed in the UI. Pure, host-free.
 */

import { normalizeBlocks, IMAGE_BLOCK_LIMITS } from "./blocks.js";

export const IMAGE_TRANSLATION_USER_PROMPT = "Translate all text in this image.";
export const IMAGE_TRANSLATION_RETRY_PROMPT = "Return only the JSON object.";
export const IMAGE_TRANSLATION_ASSISTANT_ACK = "I understand.";

export const VISION_RESPONSE_ERRORS = Object.freeze({
  empty: "empty",
  noJson: "no_json",
  parse: "parse",
  noBlocks: "no_blocks",
});

/** Build the system prompt for the given target language (English name). */
export function buildImageTranslationSystemPrompt(targetLanguageName) {
  const language = String(targetLanguageName || "English").trim() || "English";
  return [
    "You are an image translation engine for comics, manga and web images.",
    `Translate every piece of text in the image into ${language}.`,
    "Return ONLY a single JSON object, with no markdown fences and no commentary, in this exact shape:",
    '{"blocks":[{"box":[x1,y1,x2,y2],"original":"...","translation":"..."}]}',
    "Rules:",
    "- box is [left, top, right, bottom] in normalized 0-1000 coordinates relative to the image width and height.",
    "- Emit one block per speech bubble or text group; never merge separate bubbles into one block.",
    "- original must copy the source text exactly as it appears.",
    "- translation must be a natural translation; keep personal names; no explanations.",
    "- Skip decorative lettering, meaningless sound effects and text already in the target language.",
    "- Order blocks top-to-bottom, left-to-right.",
  ].join("\n");
}

/** Build a user message content array with a text instruction + image part. */
export function buildImageUserContent({ base64, mediaType = "image/jpeg", prompt = IMAGE_TRANSLATION_USER_PROMPT }) {
  return [
    { type: "text", text: prompt },
    { type: "image", image: String(base64 || ""), mediaType },
  ];
}

/**
 * Build the full chat messages array sent through the ai-sse port.
 * `messages` uses the AI SDK ModelMessage shape; the user content is an array
 * of parts (text + image).
 */
export function buildImageTranslationMessages({
  base64,
  mediaType = "image/jpeg",
  targetLanguageName,
}) {
  return [
    { role: "system", content: buildImageTranslationSystemPrompt(targetLanguageName) },
    { role: "assistant", content: IMAGE_TRANSLATION_ASSISTANT_ACK },
    {
      role: "user",
      content: buildImageUserContent({ base64, mediaType }),
    },
  ];
}

/** Append the retry instruction after a failed parse (1 retry allowed). */
export function buildVisionRetryMessages(messages) {
  const base = Array.isArray(messages) ? messages.slice() : [];
  const last = base[base.length - 1];
  const extra = { type: "text", text: IMAGE_TRANSLATION_RETRY_PROMPT };
  if (last && last.role === "user" && Array.isArray(last.content)) {
    base[base.length - 1] = { ...last, content: [...last.content, extra] };
    return base;
  }
  base.push({ role: "user", content: [extra] });
  return base;
}

/**
 * Extract the first balanced-looking JSON object from arbitrary model text:
 * removes markdown code fences, then slices from the first "{" to the last "}".
 * Returns the raw JSON string or "" when none exists.
 */
export function extractJsonObject(text) {
  if (typeof text !== "string") return "";
  let cleaned = text.trim();
  if (!cleaned) return "";
  // Strip ``` / ```json fences (keep everything inside the outer fence when present).
  const fence = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence && fence[1]) cleaned = fence[1].trim();
  const first = cleaned.indexOf("{");
  const last = cleaned.lastIndexOf("}");
  if (first === -1 || last === -1 || last <= first) return "";
  return cleaned.slice(first, last + 1);
}

/**
 * Parse + validate the model's vision response.
 * @returns {{ok: boolean, blocks: Array, error: string|null}}
 */
export function parseVisionBlocks(text, { maxBlocks = IMAGE_BLOCK_LIMITS.maxBlocks } = {}) {
  if (typeof text !== "string" || !text.trim()) {
    return { ok: false, blocks: [], error: VISION_RESPONSE_ERRORS.empty };
  }
  const jsonText = extractJsonObject(text);
  if (!jsonText) {
    return { ok: false, blocks: [], error: VISION_RESPONSE_ERRORS.noJson };
  }
  let parsed;
  try {
    parsed = JSON.parse(jsonText);
  } catch (_) {
    return { ok: false, blocks: [], error: VISION_RESPONSE_ERRORS.parse };
  }
  const rawBlocks = Array.isArray(parsed)
    ? parsed
    : parsed && Array.isArray(parsed.blocks)
      ? parsed.blocks
      : null;
  if (!rawBlocks) {
    return { ok: false, blocks: [], error: VISION_RESPONSE_ERRORS.parse };
  }
  const blocks = normalizeBlocks(rawBlocks, { maxBlocks });
  if (blocks.length === 0) {
    return { ok: false, blocks: [], error: VISION_RESPONSE_ERRORS.noBlocks };
  }
  return { ok: true, blocks, error: null };
}

/** A response that failed validation is retried exactly once. */
export function shouldRetryVisionResponse(result) {
  return !result || result.ok !== true;
}
