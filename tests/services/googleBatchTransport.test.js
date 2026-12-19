import { describe, expect, it } from "vitest";
import {
  buildGoogleBatchBody,
  buildGoogleBatchQuery,
  buildGoogleBatchUrl,
  parseGoogleBatchResponse,
} from "../../src/core/engines/googleBatchTransport.js";
import {
  RateLimitError,
  TranslationHttpError,
  classifyHttpFailure,
  isBlankTranslationFailure,
  looksLikeAntiBotPage,
  parseRetryAfter,
} from "../../src/core/engines/translationErrors.js";

describe("googleBatchTransport", () => {
  it("builds the dict-chrome-ex batch URL without q", () => {
    const url = new URL(buildGoogleBatchUrl("auto", "zh-CN"));
    expect(url.origin + url.pathname).toBe(
      "https://translate.googleapis.com/translate_a/t"
    );
    expect(url.searchParams.get("client")).toBe("dict-chrome-ex");
    expect(url.searchParams.get("sl")).toBe("auto");
    expect(url.searchParams.get("tl")).toBe("zh-CN");
    expect(url.searchParams.get("q")).toBeNull();
  });

  it("builds the same query string for the extra-parameters callback", () => {
    expect(buildGoogleBatchQuery("en", "fr")).toBe(
      "client=dict-chrome-ex&sl=en&tl=fr"
    );
  });

  it("appends one q parameter per piece and preserves order", () => {
    const body = buildGoogleBatchBody([
      { originalText: "One" },
      { originalText: "Two & <three>" },
    ]);
    const params = new URLSearchParams(body);
    expect(params.getAll("q")).toEqual(["One", "Two & <three>"]);
  });

  it("parses an explicit-sl string array", () => {
    expect(parseGoogleBatchResponse(["Uno", "Dos"], 2)).toEqual([
      { text: "Uno", detectedLanguage: null },
      { text: "Dos", detectedLanguage: null },
    ]);
  });

  it("parses an sl=auto pair array", () => {
    expect(parseGoogleBatchResponse([["Hola", "en"], ["Mundo", "en"]], 2)).toEqual([
      { text: "Hola", detectedLanguage: "en" },
      { text: "Mundo", detectedLanguage: "en" },
    ]);
  });

  it("normalizes empty, null, and single-string edge shapes", () => {
    expect(parseGoogleBatchResponse([""], 1)).toEqual([
      { text: "", detectedLanguage: null },
    ]);
    expect(parseGoogleBatchResponse([null], 1)).toEqual([
      { text: "", detectedLanguage: null },
    ]);
    expect(parseGoogleBatchResponse("Bonjour", 1)).toEqual([
      { text: "Bonjour", detectedLanguage: null },
    ]);
  });

  it("throws when the response length does not match the request count", () => {
    expect(() => parseGoogleBatchResponse(["only-one"], 2)).toThrow(
      /does not match request count/
    );
  });

  it("throws when the response is not an array", () => {
    expect(() => parseGoogleBatchResponse({ error: "nope" }, 1)).toThrow(
      /not an array/
    );
  });
});

describe("translationErrors", () => {
  it("parses Retry-After delta-seconds and HTTP dates", () => {
    expect(parseRetryAfter("120")).toBe(120000);
    expect(parseRetryAfter("0")).toBe(0);
    expect(
      parseRetryAfter(new Date(10_000).toUTCString(), 1_000)
    ).toBe(9_000);
    expect(parseRetryAfter("not-a-date")).toBeNull();
    expect(parseRetryAfter(null)).toBeNull();
  });

  it("detects the automated-queries page only for HTML bodies", () => {
    expect(
      looksLikeAntiBotPage(
        "text/html; charset=UTF-8",
        "<html>automated queries</html>"
      )
    ).toBe(true);
    expect(
      looksLikeAntiBotPage("application/json", '{"error":"automated queries"}')
    ).toBe(false);
    expect(looksLikeAntiBotPage("text/html", "<html>ok</html>")).toBe(false);
  });

  it("classifies 429 as a rate limit and carries Retry-After", () => {
    const headers = new Headers({ "retry-after": "60" });
    const error = classifyHttpFailure(
      429,
      "Too Many Requests",
      "<html>automated queries</html>",
      headers
    );
    expect(error).toBeInstanceOf(RateLimitError);
    expect(error.code).toBe("rate_limited");
    expect(error.reason).toBe("automated_queries");
    expect(error.retryAfterMs).toBe(60000);
  });

  it("classifies other HTTP failures as http_error", () => {
    const error = classifyHttpFailure(
      403,
      "Forbidden",
      "nope",
      new Headers()
    );
    expect(error).toBeInstanceOf(TranslationHttpError);
    expect(error.code).toBe("http_error");
    expect(error.httpStatus).toBe(403);
  });
});

describe("blank translation results (GitHub #259)", () => {
  it("treats a blank translation of a non-blank source as a failure", () => {
    expect(isBlankTranslationFailure("Show less", "")).toBe(true);
    expect(isBlankTranslationFailure("Show less", " \n\t ")).toBe(true);
    expect(isBlankTranslationFailure("Show less", undefined)).toBe(true);
    expect(isBlankTranslationFailure("&amp;", "")).toBe(true);
  });

  it("keeps real translations and blank-source rows as non-failures", () => {
    expect(isBlankTranslationFailure("Show less", "Afficher moins")).toBe(false);
    expect(isBlankTranslationFailure("", "")).toBe(false);
    expect(isBlankTranslationFailure("   ", "  ")).toBe(false);
    expect(isBlankTranslationFailure(undefined, "")).toBe(false);
  });
});
