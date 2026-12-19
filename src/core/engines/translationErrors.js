/**
 * Translation error taxonomy shared by the host-free engine layer.
 *
 * The page needs to distinguish a rate-limit response from a generic network
 * failure. Errors are classified in `Service.makeRequest`, carried through
 * `translateWithOutcomes`, and serialized to the content script as
 * `{ errorCode, retryAfterMs, errorMessage }`.
 */

export class TranslationError extends Error {
  /**
   * @param {string} message
   * @param {Object} [options]
   * @param {string} [options.code]
   * @param {number|null} [options.httpStatus]
   * @param {number|null} [options.retryAfterMs]
   * @param {unknown} [options.cause]
   */
  constructor(message, options = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = new.target.name;
    this.code = options.code || "unknown";
    this.httpStatus = options.httpStatus ?? null;
    this.retryAfterMs = options.retryAfterMs ?? null;
  }
}

export class RateLimitError extends TranslationError {
  /**
   * @param {string} message
   * @param {Object} [options]
   * @param {"automated_queries"|"http_429"} [options.reason]
   * @param {number|null} [options.retryAfterMs]
   * @param {number|null} [options.httpStatus]
   * @param {unknown} [options.cause]
   */
  constructor(message = "Translation endpoint rate limit", options = {}) {
    super(message, {
      code: "rate_limited",
      httpStatus: options.httpStatus ?? 429,
      retryAfterMs: options.retryAfterMs ?? null,
      cause: options.cause,
    });
    this.reason = options.reason || "http_429";
  }
}

export class TranslationHttpError extends TranslationError {
  /**
   * @param {string} message
   * @param {Object} [options]
   * @param {number|null} [options.httpStatus]
   * @param {string} [options.bodySample]
   * @param {unknown} [options.cause]
   */
  constructor(message, options = {}) {
    super(message, {
      code: "http_error",
      httpStatus: options.httpStatus ?? null,
      cause: options.cause,
    });
    this.bodySample = options.bodySample || "";
  }
}

export class BadResponseError extends TranslationError {
  /**
   * @param {string} message
   * @param {Object} [options]
   * @param {number|null} [options.httpStatus]
   * @param {string} [options.bodySample]
   * @param {unknown} [options.cause]
   */
  constructor(message, options = {}) {
    super(message, {
      code: "bad_response",
      httpStatus: options.httpStatus ?? null,
      cause: options.cause,
    });
    this.bodySample = options.bodySample || "";
  }
}

export class TimeoutError extends TranslationError {
  /** @param {string} message @param {unknown} [cause] */
  constructor(message = "Translation request timed out", cause = undefined) {
    super(message, { code: "timeout", cause });
  }
}

export class NetworkError extends TranslationError {
  /** @param {string} message @param {unknown} [cause] */
  constructor(message = "Translation network error", cause = undefined) {
    super(message, { code: "network_error", cause });
  }
}

/**
 * Parse a `Retry-After` header value (delta-seconds or HTTP date).
 * @param {string|null|undefined} value
 * @param {number} [now]
 * @returns {number|null} milliseconds to wait, or null when absent/invalid
 */
export function parseRetryAfter(value, now = Date.now()) {
  if (value === null || value === undefined || value === "") return null;

  const seconds = Number(value);
  if (Number.isFinite(seconds)) {
    return Math.max(0, Math.round(seconds * 1000));
  }

  const date = Date.parse(String(value));
  if (!Number.isNaN(date)) {
    return Math.max(0, date - now);
  }

  return null;
}

/**
 * A blank translation of a non-blank source is an engine failure, not a
 * successful empty translation.
 *
 * Google's free batch endpoint intermittently answers HTTP 200 with an empty
 * row (`[[""]]`) for text it normally translates. Treating that as success
 * rendered an empty translation block and marked the piece translated so it
 * was never retried (GitHub #259: the "Show less" translation line vanished).
 *
 * @param {string} sourceText — the source text sent to the engine
 * @param {string} translatedText — the translated text returned for it
 * @returns {boolean} true when the result must be treated as a failure
 */
export function isBlankTranslationFailure(sourceText, translatedText) {
  if (typeof sourceText !== "string" || sourceText.trim() === "") return false;
  return typeof translatedText !== "string" || translatedText.trim() === "";
}

/**
 * Detect an anti-bot page. Google returns the "automated queries" page with
 * HTTP 429, but some middleboxes/proxies can relay the same body with HTTP 200.
 * @param {string} contentType
 * @param {string} body
 * @returns {boolean}
 */
export function looksLikeAntiBotPage(contentType, body) {
  if (typeof body !== "string" || body.length === 0) return false;
  if (!/text\/html/i.test(contentType || "") && !/^\s*</.test(body)) return false;
  return /automated queries|unusual traffic|we're sorry/i.test(body);
}

/**
 * Classify a non-2xx response. HTTP 429 is always a rate limit; an HTML
 * anti-bot page is one regardless of the status code.
 * @param {number} status
 * @param {string} statusText
 * @param {string} body
 * @param {Headers|null|undefined} headers
 * @param {number} [now]
 * @returns {TranslationError}
 */
export function classifyHttpFailure(status, statusText, body, headers, now = Date.now()) {
  const retryAfterMs = parseRetryAfter(headers?.get?.("retry-after"), now);
  const isAbuse = looksLikeAntiBotPage(headers?.get?.("content-type"), body);

  if (status === 429 || isAbuse) {
    return new RateLimitError(
      `HTTP ${status} ${statusText || ""}`.trim(),
      {
        reason: isAbuse ? "automated_queries" : "http_429",
        retryAfterMs,
        httpStatus: status,
      }
    );
  }

  return new TranslationHttpError(
    `HTTP ${status} ${statusText || ""}`.trim(),
    { httpStatus: status, bodySample: body.slice(0, 500) }
  );
}
