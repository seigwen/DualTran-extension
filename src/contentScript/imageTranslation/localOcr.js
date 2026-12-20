/**
 * Local OCR image translation helpers (plan 152 P1).
 *
 * The OCR itself runs in the background/offscreen Tesseract worker; this
 * module converts OCR lines to normalized blocks and batches the Google
 * translation calls (existing web-translation channel).
 */

import twpConfig from "../../lib/config.js";
import {
  filterLocalOcrBlocks,
  ocrLinesToBlocks,
} from "../../core/imageTranslation/blocks.js";
import { LOCAL_OCR_TRANSLATE_LIMITS } from "../../core/imageTranslation/options.js";
import { isLocalOcrTextSupported } from "../../core/imageTranslation/provider.js";
import { showToast } from "../toast.js";

export function createLocalOcrError(code) {
  const error = new Error(code);
  error.code = code;
  return error;
}

/**
 * Plan Google translate batches for the OCR texts (max 24 items / 4000 chars).
 * @param {string[]} texts
 * @returns {Array<{indexes: number[], texts: string[]}>}
 */
export function planLocalOcrTranslationBatches(texts) {
  const batches = [];
  let current = { indexes: [], texts: [] };
  let chars = 0;
  const flush = () => {
    if (current.texts.length) batches.push(current);
    current = { indexes: [], texts: [] };
    chars = 0;
  };
  (Array.isArray(texts) ? texts : []).forEach((raw, index) => {
    const text = String(raw || "");
    if (!text) return;
    const wouldExceedItems = current.texts.length >= LOCAL_OCR_TRANSLATE_LIMITS.maxItems;
    const wouldExceedChars =
      chars + text.length > LOCAL_OCR_TRANSLATE_LIMITS.maxChars && current.texts.length > 0;
    if (wouldExceedItems || wouldExceedChars) flush();
    current.indexes.push(index);
    current.texts.push(text);
    chars += text.length;
  });
  flush();
  return batches;
}

/**
 * Convert raw OCR output (`{lines, width, height}`) to normalized blocks with
 * translations filled in from the Google translation results (aligned to the
 * filtered block list).
 */
export function buildLocalOcrTranslatedBlocks({ lines, width, height, translations }) {
  const blocks = ocrLinesToBlocks(lines, width, height);
  const filtered = filterLocalOcrBlocks(blocks);
  const texts = Array.isArray(translations) ? translations : [];
  const out = [];
  filtered.forEach((block, index) => {
    const translation = String(texts[index] || "").trim();
    if (!translation) return;
    out.push({ ...block, translation });
  });
  return out;
}

/** Combined original text must be Latin-script for the English OCR model. */
export function assertLocalOcrLanguageSupported(blocks) {
  const combined = (Array.isArray(blocks) ? blocks : [])
    .map((block) => block.original)
    .join(" ");
  if (!isLocalOcrTextSupported(combined)) {
    throw createLocalOcrError("local_lang_unsupported");
  }
}

/** Content-script Google translation adapter (background `translateTextDetailed`). */
export function translateGoogleTexts({ texts, targetLanguage }) {
  return new Promise((resolve, reject) => {
    try {
      chrome.runtime.sendMessage(
        {
          action: "translateTextDetailed",
          translationService: "google",
          targetLanguage,
          sourceArray: texts,
        },
        (response) => {
          if (chrome.runtime.lastError) {
            reject(new Error(chrome.runtime.lastError.message));
            return;
          }
          if (!response) {
            resolve([]);
            return;
          }
          resolve(Array.isArray(response.results) ? response.results : []);
        }
      );
    } catch (error) {
      reject(error);
    }
  });
}

/**
 * Translate all OCR texts in batches and return the flat translation array.
 */
export async function translateLocalOcrTexts({ texts, targetLanguage, translateImpl }) {
  const translate =
    translateImpl ||
    ((payload) => translateGoogleTexts({ ...payload, targetLanguage: payload.targetLanguage }));
  const results = new Array(texts.length).fill("");
  for (const batch of planLocalOcrTranslationBatches(texts)) {
    const translated = await translate({ texts: batch.texts, targetLanguage });
    if (!Array.isArray(translated)) throw createLocalOcrError("translate_failed");
    batch.indexes.forEach((originalIndex, i) => {
      results[originalIndex] = String(translated[i] || "");
    });
  }
  return results;
}

/** Show the localized toast for a local-OCR fallback (Firefox). */
export function notifyLocalOcrUnavailable(t) {
  showToast({ text: typeof t === "function" ? t("imageErrorOcrUnavailable") : "Local recognition unavailable" });
}

export function readTargetLanguage() {
  return String(twpConfig.get("targetLanguage") || "");
}
