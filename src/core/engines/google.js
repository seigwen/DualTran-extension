/**
 * Google Translate engine.
 *
 * Two host-free transports share the same service contract:
 *   - batch:  POST translate_a/t?client=dict-chrome-ex (repeated `q` params)
 *   - legacy: GET  translate_a/single?client=gtx (one piece per request)
 *
 * `serviceRuntime.googleTransport` selects the transport at request time so
 * the extension can roll back without rebuilding the core. `translateGoogle`
 * is the one-shot helper for non-extension hosts (plan 59 §5).
 */

import { Service, serviceRuntime } from "./serviceBase.js";
import { Utils } from "./utils.js";
import {
  GOOGLE_BATCH_MAX_CHARS,
  GOOGLE_BATCH_MAX_PIECES,
  buildGoogleBatchBody,
  buildGoogleBatchQuery,
  parseGoogleBatchResponse,
} from "./googleBatchTransport.js";

const GOOGLE_LEGACY_URL =
  "https://translate.googleapis.com/translate_a/single";
const GOOGLE_BATCH_URL =
  "https://translate.googleapis.com/translate_a/t";

/**
 * Parse the client=gtx response into the concatenated translated text and the
 * detected language (pure — used by the legacy transport).
 * Response is a nested array: [[["translated sentence", "original sentence", ...], ...], null, "detectedLang", ...]
 * @param {*} response
 * @returns {{fullTranslatedText: string, detectedLanguage: string|null}}
 */
export function parseGoogleResponse(response) {
  let fullTranslatedText = "";
  let detectedLanguage = null;

  if (Array.isArray(response) && Array.isArray(response[0])) {
    for (const segment of response[0]) {
      if (Array.isArray(segment) && segment[0]) {
        fullTranslatedText += segment[0];
      }
    }
  }

  // Detected language is at response[2]
  if (Array.isArray(response) && response[2]) {
    detectedLanguage = response[2];
  }

  return { fullTranslatedText, detectedLanguage };
}

/** Join the text nodes of one piece with the intra-request separator. */
function transformRequest(sourceArray) {
  return sourceArray.map((text) => Utils.escapeHTML(text)).join("\n\n\n");
}

/** Split a translated piece back into its source text nodes. */
function transformResponse(result) {
  if (!result) return [""];
  return result.split("\n\n\n").map((value) => Utils.unescapeHTML(value));
}

/** Run a Google request through the optional host scheduler (rate limit gate). */
async function scheduleGoogleRequest(run) {
  const scheduler = serviceRuntime.googleScheduler;
  return scheduler ? await scheduler.run(run) : await run();
}

/**
 * Batch transport: one POST carries many logical pieces as repeated `q`
 * parameters. The server returns one aligned result per `q`.
 */
class GoogleBatchService extends Service {
  constructor() {
    super(
      "google",
      GOOGLE_BATCH_URL,
      "POST",
      transformRequest,
      function cbParseResponse(response, expectedCount) {
        return parseGoogleBatchResponse(response, expectedCount);
      },
      transformResponse,
      function cbGetExtraParameters(sourceLanguage, targetLanguage) {
        return `?${buildGoogleBatchQuery(sourceLanguage, targetLanguage)}`;
      },
      function cbGetRequestBody(sourceLanguage, targetLanguage, requests) {
        return buildGoogleBatchBody(requests);
      }
    );

    this.maxRequestChars = GOOGLE_BATCH_MAX_CHARS;
    this.maxRequestPieces = GOOGLE_BATCH_MAX_PIECES;
    this.requestTimeoutMs = 30000;
  }

  async makeRequest(sourceLanguage, targetLanguage, requests) {
    return scheduleGoogleRequest(() =>
      super.makeRequest(sourceLanguage, targetLanguage, requests)
    );
  }
}

/**
 * Legacy transport: GET translate_a/single?client=gtx, one piece per request.
 * Kept as a rollback path (`googleTransport="legacy"`).
 */
class GoogleLegacyService extends Service {
  constructor() {
    super(
      "google",
      GOOGLE_LEGACY_URL,
      "GET",
      transformRequest,
      function cbParseResponse(response) {
        const { fullTranslatedText, detectedLanguage } =
          parseGoogleResponse(response);

        // Split by the inter-request separator to get one result per request item.
        // The separator "\n\n\n\n\n" (5 newlines) is used between request items
        // in cbGetExtraParameters, distinct from the intra-request "\n\n\n" (3 newlines).
        const parts = fullTranslatedText.split("\n\n\n\n\n");
        return parts.map((text) => ({ text, detectedLanguage }));
      },
      transformResponse,
      function cbGetExtraParameters(sourceLanguage, targetLanguage, requests) {
        const text = requests.map((info) => info.originalText).join("\n\n\n\n\n");
        return `?client=gtx&sl=${sourceLanguage}&tl=${targetLanguage}&dt=t&q=${encodeURIComponent(text)}`;
      },
      undefined
    );
  }

  /**
   * Google free endpoint occasionally collapses or rewrites separator runs when
   * multiple logical requests are concatenated into a single network payload.
   * That makes the response parser return fewer result items than the original
   * request list, which later causes `result.text` access to throw.
   *
   * To keep page translation deterministic, each request item is sent as its
   * own network request while still preserving the inner `sourceArray`
   * aggregation handled by `transformRequest`.
   *
   * @param {string} sourceLanguage
   * @param {string} targetLanguage
   * @param {Array<string[]>} sourceArray2d
   * @returns {Promise<[Array<TranslationInfo[]>, TranslationInfo[]]>}
   */
  async getRequests(sourceLanguage, targetLanguage, sourceArray2d) {
    /** @type {Array<TranslationInfo[]>} */
    const requests = [];
    /** @type {TranslationInfo[]} */
    const currentTranslationsInProgress = [];

    for (const sourceArray of sourceArray2d) {
      const requestString = this.fixString(this.cbTransformRequest(sourceArray));
      const requestHash = [sourceLanguage, targetLanguage, requestString].join(
        ", "
      );

      const progressInfo = this.translationsInProgress.get(requestHash);
      if (progressInfo) {
        currentTranslationsInProgress.push(progressInfo);
        continue;
      }

      let status = "translating";
      /** @type {() => void} */
      let promiseResolve = null;

      /** @type {TranslationInfo} */
      const nextProgressInfo = {
        originalText: requestString,
        translatedText: null,
        detectedLanguage: null,
        get status() {
          return status;
        },
        set status(nextStatus) {
          status = nextStatus;
          promiseResolve();
        },
        waitTranlate: new Promise((resolve) => (promiseResolve = resolve)),
      };

      currentTranslationsInProgress.push(nextProgressInfo);
      this.translationsInProgress.set(requestHash, nextProgressInfo);

      const cacheEntry = serviceRuntime.cache
        ? await serviceRuntime.cache.get(
          this.serviceName,
          sourceLanguage,
          targetLanguage,
          requestString
        )
        : undefined;

      if (cacheEntry) {
        nextProgressInfo.translatedText = cacheEntry.translatedText;
        nextProgressInfo.detectedLanguage = cacheEntry.detectedLanguage;
        nextProgressInfo.status = "complete";
        continue;
      }

      requests.push([nextProgressInfo]);
    }

    return [requests, currentTranslationsInProgress];
  }

  async makeRequest(sourceLanguage, targetLanguage, requests) {
    return scheduleGoogleRequest(() =>
      super.makeRequest(sourceLanguage, targetLanguage, requests)
    );
  }
}

const googleBatchService = new GoogleBatchService();
const googleLegacyService = new GoogleLegacyService();

function activeGoogleService() {
  return serviceRuntime.googleTransport === "legacy"
    ? googleLegacyService
    : googleBatchService;
}

/**
 * Service facade. The active backend is resolved per call so `sw.js` can wire
 * `serviceRuntime.googleTransport` after this module has been imported.
 */
export const googleService = {
  serviceName: "google",

  get baseURL() {
    return activeGoogleService().baseURL;
  },

  get translationsInProgress() {
    return activeGoogleService().translationsInProgress;
  },

  getRequests(...args) {
    return activeGoogleService().getRequests(...args);
  },

  makeRequest(...args) {
    return activeGoogleService().makeRequest(...args);
  },

  translate(...args) {
    return activeGoogleService().translate(...args);
  },

  translateWithOutcomes(...args) {
    return activeGoogleService().translateWithOutcomes(...args);
  },

  removeTranslationsWithError() {
    googleBatchService.removeTranslationsWithError();
    googleLegacyService.removeTranslationsWithError();
  },

  fixString(str) {
    return activeGoogleService().fixString(str);
  },
};

/**
 * One-shot Google translation for non-extension hosts (plan 59 §5).
 * Binds cache/fetch onto the shared runtime for the duration of the call and
 * restores the previous binding afterwards. The extension never calls this —
 * it uses the singleton googleService wired in translationService.js.
 *
 * @param {Object} params
 * @param {string[]} params.sourceArray
 * @param {string} params.sourceLanguage
 * @param {string} params.targetLanguage
 * @param {{get: Function, set: Function}|null} [params.cache=null]
 * @param {Function|null} [params.fetchImpl=null]
 * @returns {Promise<string[]>} translated strings, aligned with sourceArray
 * @throws {Error} "Google translation failed: …" when the underlying request failed.
 *   The failure is never collapsed into an empty string (plan 61).
 */
export async function translateGoogle({ sourceArray, sourceLanguage, targetLanguage, cache = null, fetchImpl = null }) {
  const prevCache = serviceRuntime.cache;
  const prevFetch = serviceRuntime.fetchImpl;
  serviceRuntime.cache = cache;
  serviceRuntime.fetchImpl = fetchImpl;
  try {
    const pieces = Array.from(sourceArray);
    const { rows, outcomes } = await googleService.translateWithOutcomes(
      sourceLanguage,
      targetLanguage,
      [pieces]
    );

    const failed = outcomes.find((outcome) => outcome.status === "error");
    if (failed) {
      // Never collapse a failed request into a silent empty string (plan 61), and
      // never poison the session memo: clear the errored entry so a retry re-fetches.
      googleService.removeTranslationsWithError();
      const reason =
        failed.error?.message || "request failed (network or HTTP error)";
      throw new Error(`Google translation failed: ${reason}`);
    }

    return rows[0] || [];
  } finally {
    serviceRuntime.cache = prevCache;
    serviceRuntime.fetchImpl = prevFetch;
  }
}
