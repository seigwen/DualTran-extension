"use strict";

/**
 * Background image fetch for image translation (plan 152 P1).
 *
 * Fetches an image URL with the extension's optional host permission
 * (all http and https origins, requested when the user enables image
 * translation), validates the response, and returns base64 for the content
 * script. Pure helpers + an injectable handler (sw.js wires the real fetch).
 */

import { DEFAULT_IMAGE_TRANSLATION_OPTIONS } from "../core/imageTranslation/options.js";
import {
  normalizeRefererHost,
  normalizeSiteReferer,
} from "../core/imageTranslation/refererRules.js";

export const IMAGE_FETCH_ERRORS = Object.freeze({
  invalid_url: "invalid_url",
  permission_denied: "permission_denied",
  fetch_failed: "fetch_failed",
  gif_not_supported: "gif_not_supported",
  unsupported_type: "unsupported_type",
  too_large: "too_large",
  empty: "empty",
});

export const MAX_IMAGE_URL_LENGTH = 4096;

/** Only http(s) URLs can be fetched from the background. */
export function isFetchableImageUrl(url) {
  if (typeof url !== "string" || !url || url.length > MAX_IMAGE_URL_LENGTH) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch (_) {
    return false;
  }
}

/** Convert an ArrayBuffer to base64 (chunked to avoid call-stack limits). */
export function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

/**
 * Validate a response before downloading the body. Returns an error code or
 * null when the content type is acceptable.
 */
export function validateImageContentType(contentType) {
  const type = String(contentType || "").split(";")[0].trim().toLowerCase();
  if (!type) return null; // some CDNs omit content-type; accept and sniff later
  if (type === "image/gif") return IMAGE_FETCH_ERRORS.gif_not_supported;
  if (type === "image/svg+xml") return IMAGE_FETCH_ERRORS.unsupported_type;
  if (!type.startsWith("image/")) return IMAGE_FETCH_ERRORS.unsupported_type;
  return null;
}

/**
 * Fetch one image and return base64.
 *
 * @param {object} params
 * @param {string} params.url
 * @param {Function} params.fetchImpl
 * @param {number} [params.maxBytes]
 * @param {() => Promise<boolean>} [params.hasHostPermission] — when provided and
 *   it resolves false, returns `permission_denied` without fetching.
 * @param {string} [params.referer] — optional site Referer (e.g. pixiv.net)
 *   installed as a DNR session rule before fetching hot-link-protected images.
 * @param {(spec: {host: string, referer: string}) => Promise<unknown>} [params.ensureRefererRule]
 *   — best-effort rule installer (never blocks the fetch when it throws).
 * @returns {Promise<{ok: true, base64: string, mediaType: string, bytes: number} | {ok: false, error: string, status?: number}>}
 */
export async function fetchImageBase64({
  url,
  fetchImpl,
  maxBytes = DEFAULT_IMAGE_TRANSLATION_OPTIONS.maxFetchBytes,
  hasHostPermission,
  referer = "",
  ensureRefererRule,
}) {
  if (!isFetchableImageUrl(url)) {
    return { ok: false, error: IMAGE_FETCH_ERRORS.invalid_url };
  }
  if (typeof hasHostPermission === "function") {
    let granted = false;
    try {
      granted = (await hasHostPermission()) === true;
    } catch (_) {
      granted = false;
    }
    if (!granted) return { ok: false, error: IMAGE_FETCH_ERRORS.permission_denied };
  }
  const normalizedReferer = normalizeSiteReferer(referer);
  if (normalizedReferer && typeof ensureRefererRule === "function") {
    let host = "";
    try {
      host = normalizeRefererHost(new URL(url).hostname);
    } catch (_) {
      host = "";
    }
    if (host) {
      try {
        await ensureRefererRule({ host, referer: normalizedReferer });
      } catch (_) {
        /* referer rule setup is best-effort; let the fetch report its own status */
      }
    }
  }
  let response;
  try {
    response = await fetchImpl(url, { credentials: "include" });
  } catch (_) {
    return { ok: false, error: IMAGE_FETCH_ERRORS.fetch_failed };
  }
  if (!response || response.ok === false) {
    return {
      ok: false,
      error: IMAGE_FETCH_ERRORS.fetch_failed,
      status: response && typeof response.status === "number" ? response.status : 0,
    };
  }
  const contentType = response.headers && typeof response.headers.get === "function"
    ? response.headers.get("content-type")
    : "";
  const typeError = validateImageContentType(contentType);
  if (typeError) return { ok: false, error: typeError };
  const contentLength =
    response.headers && typeof response.headers.get === "function"
      ? Number(response.headers.get("content-length") || 0)
      : 0;
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    return { ok: false, error: IMAGE_FETCH_ERRORS.too_large };
  }
  let buffer;
  try {
    buffer = await response.arrayBuffer();
  } catch (_) {
    return { ok: false, error: IMAGE_FETCH_ERRORS.fetch_failed };
  }
  if (!buffer || buffer.byteLength === 0) {
    return { ok: false, error: IMAGE_FETCH_ERRORS.empty };
  }
  if (buffer.byteLength > maxBytes) {
    return { ok: false, error: IMAGE_FETCH_ERRORS.too_large };
  }
  const mediaType = String(contentType || "").split(";")[0].trim().toLowerCase() || "image/jpeg";
  return {
    ok: true,
    base64: arrayBufferToBase64(buffer),
    mediaType,
    bytes: buffer.byteLength,
  };
}

/**
 * Build the runtime-message handler for `{action: "imageFetch", url}`.
 * Returns null for unrelated messages so sw.js can chain it safely.
 */
export function createImageFetchHandler(options = {}) {
  const {
    fetchImpl,
    maxBytes = DEFAULT_IMAGE_TRANSLATION_OPTIONS.maxFetchBytes,
    hasHostPermission,
    ensureRefererRule,
  } = options;
  return async function handleImageFetch(request) {
    if (!request || request.action !== "imageFetch") return null;
    const url = typeof request.url === "string" ? request.url : "";
    const referer = typeof request.referer === "string" ? request.referer : "";
    return fetchImageBase64({ url, fetchImpl, maxBytes, hasHostPermission, referer, ensureRefererRule });
  };
}
