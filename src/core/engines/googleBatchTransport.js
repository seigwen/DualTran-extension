/**
 * Google batch transport — the `translate_a/t?client=dict-chrome-ex` POST
 * shape used by the page translator.
 *
 * One POST can carry many logical pieces as repeated `q` parameters. The
 * response is aligned with the request order:
 *   - explicit `sl`: ["translated", ...]
 *   - `sl=auto`:   [["translated", "detected"], ...]
 *
 * No API key and no `tk` hash are required. Every function here is pure so the
 * alignment and boundary rules can be unit-tested without a browser.
 */

import { BadResponseError } from "./translationErrors.js";

export const GOOGLE_BATCH_ENDPOINT =
  "https://translate.googleapis.com/translate_a/t";
export const GOOGLE_BATCH_CLIENT = "dict-chrome-ex";
export const GOOGLE_BATCH_MAX_CHARS = 4000;
export const GOOGLE_BATCH_MAX_PIECES = 24;

/**
 * Build the batch query string (without the leading `?`).
 * @param {string} sourceLanguage
 * @param {string} targetLanguage
 * @returns {string}
 */
export function buildGoogleBatchQuery(sourceLanguage, targetLanguage) {
  return new URLSearchParams({
    client: GOOGLE_BATCH_CLIENT,
    sl: sourceLanguage,
    tl: targetLanguage,
  }).toString();
}

/**
 * Build the batch URL. `q` lives in the POST body, not in the query string,
 * so the URL stays short even for large batches.
 * @param {string} sourceLanguage
 * @param {string} targetLanguage
 * @returns {string}
 */
export function buildGoogleBatchUrl(sourceLanguage, targetLanguage) {
  return `${GOOGLE_BATCH_ENDPOINT}?${buildGoogleBatchQuery(sourceLanguage, targetLanguage)}`;
}

/**
 * Build the form body with one `q` parameter per logical piece.
 * @param {{originalText: string}[]} requests
 * @returns {string}
 */
export function buildGoogleBatchBody(requests) {
  const params = new URLSearchParams();
  for (const request of requests) {
    params.append("q", request.originalText);
  }
  return params.toString();
}

/**
 * Normalize the batch response into one result per request item.
 * @param {*} response
 * @param {number} [expectedCount]
 * @returns {{text: string, detectedLanguage: string|null}[]}
 * @throws {BadResponseError} when the response is not an aligned array
 */
export function parseGoogleBatchResponse(response, expectedCount) {
  let items = response;

  // A single-q request may answer with a bare string on some edge paths.
  if (typeof items === "string") {
    items = [items];
  }

  if (!Array.isArray(items)) {
    throw new BadResponseError("[google] Batch response is not an array", {
      bodySample: typeof response === "string" ? response.slice(0, 500) : "",
    });
  }

  if (Number.isInteger(expectedCount) && items.length !== expectedCount) {
    throw new BadResponseError(
      `[google] Batch response length ${items.length} does not match request count ${expectedCount}`
    );
  }

  return items.map((item) => {
    if (Array.isArray(item)) {
      const text = typeof item[0] === "string" ? item[0] : "";
      const detectedLanguage =
        typeof item[1] === "string" && item[1] ? item[1] : null;
      return { text, detectedLanguage };
    }

    if (item === null || item === undefined) {
      return { text: "", detectedLanguage: null };
    }

    return {
      text: typeof item === "string" ? item : String(item),
      detectedLanguage: null,
    };
  });
}
