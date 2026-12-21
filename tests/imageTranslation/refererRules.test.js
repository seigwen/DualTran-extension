import { describe, expect, it } from "vitest";
import {
  IMAGE_REFERER_HEADER,
  IMAGE_REFERER_RULE_ID_MAX,
  IMAGE_REFERER_RULE_ID_MIN,
  buildImageRefererRule,
  imageRefererRuleHost,
  imageRefererRuleValue,
  isImageRefererRuleId,
  normalizeRefererHost,
  normalizeSiteReferer,
  planImageRefererRuleCleanup,
  planImageRefererRulePrune,
  planImageRefererRuleUpsert,
  refererRuleIdForHost,
} from "../../src/core/imageTranslation/refererRules.js";

const PIXIV_REFERER = "https://www.pixiv.net/";
const PIXIV_IMG_HOST = "i.pximg.net";

describe("imageTranslation referer normalization", () => {
  it("normalizes an http(s) referer to its origin with a trailing slash", () => {
    expect(normalizeSiteReferer("https://www.pixiv.net/")).toBe(PIXIV_REFERER);
    expect(normalizeSiteReferer("  https://www.pixiv.net/artworks/153483227?x=1#frag  ")).toBe(PIXIV_REFERER);
    expect(normalizeSiteReferer("http://reader.example.com:8080/manga/1/chapter-2")).toBe(
      "http://reader.example.com:8080/"
    );
    expect(normalizeSiteReferer("https://reader.example.com")).toBe("https://reader.example.com/");
  });

  it("rejects non-http(s), malformed and overly long referer values", () => {
    for (const value of [
      "",
      "   ",
      null,
      undefined,
      42,
      "not a url",
      "javascript:alert(1)",
      "data:text/html,hi",
      "file:///tmp/a",
      "ftp://example.com/a",
      "https://",
      `https://example.com/${"a".repeat(4096)}`,
    ]) {
      expect(normalizeSiteReferer(value)).toBe("");
    }
  });

  it("normalizes request hostnames and rejects wildcards / URLs", () => {
    expect(normalizeRefererHost("i.pximg.net")).toBe("i.pximg.net");
    expect(normalizeRefererHost(" I.PXIMG.NET. ")).toBe("i.pximg.net");
    expect(normalizeRefererHost("img-a.example.co.jp")).toBe("img-a.example.co.jp");
    for (const value of ["", null, undefined, "*.pximg.net", "http://i.pximg.net", "i.pximg.net/path", "a b", ".."]) {
      expect(normalizeRefererHost(value)).toBe("");
    }
  });
});

describe("imageTranslation referer DNR rule generation", () => {
  it("builds a session modifyHeaders rule that sets Referer for SW-only requests", () => {
    const rule = buildImageRefererRule({
      id: 123456,
      host: PIXIV_IMG_HOST,
      referer: PIXIV_REFERER,
    });
    expect(rule).toEqual({
      id: 123456,
      priority: 1,
      action: {
        type: "modifyHeaders",
        requestHeaders: [{ header: IMAGE_REFERER_HEADER, operation: "set", value: PIXIV_REFERER }],
      },
      condition: {
        urlFilter: "||i.pximg.net/",
        resourceTypes: ["xmlhttprequest"],
        tabIds: [-1],
      },
    });
    expect(IMAGE_REFERER_HEADER).toBe("Referer");
    expect(imageRefererRuleHost(rule)).toBe(PIXIV_IMG_HOST);
    expect(imageRefererRuleValue(rule)).toBe(PIXIV_REFERER);
  });

  it("returns null for invalid ids, hosts or referers", () => {
    expect(buildImageRefererRule({ id: 1, host: PIXIV_IMG_HOST, referer: PIXIV_REFERER })).toBeNull();
    expect(buildImageRefererRule({ id: "x", host: PIXIV_IMG_HOST, referer: PIXIV_REFERER })).toBeNull();
    expect(buildImageRefererRule({ id: 123456, host: "*.pximg.net", referer: PIXIV_REFERER })).toBeNull();
    expect(buildImageRefererRule({ id: 123456, host: PIXIV_IMG_HOST, referer: "javascript:alert(1)" })).toBeNull();
  });

  it("derives deterministic rule ids inside the reserved session-rule range", () => {
    const a = refererRuleIdForHost(PIXIV_IMG_HOST);
    const b = refererRuleIdForHost(PIXIV_IMG_HOST);
    expect(a).toBe(b);
    expect(isImageRefererRuleId(a)).toBe(true);
    expect(a).toBeGreaterThanOrEqual(IMAGE_REFERER_RULE_ID_MIN);
    expect(a).toBeLessThanOrEqual(IMAGE_REFERER_RULE_ID_MAX);
    expect(refererRuleIdForHost("cdn.example.com")).not.toBe(a);
    expect(refererRuleIdForHost("cdn.example.com")).toBeGreaterThanOrEqual(IMAGE_REFERER_RULE_ID_MIN);
    expect(refererRuleIdForHost("")).toBe(0);
    expect(isImageRefererRuleId(1)).toBe(false);
    expect(isImageRefererRuleId(IMAGE_REFERER_RULE_ID_MIN - 1)).toBe(false);
    expect(isImageRefererRuleId(IMAGE_REFERER_RULE_ID_MIN)).toBe(true);
    expect(isImageRefererRuleId(IMAGE_REFERER_RULE_ID_MAX)).toBe(true);
    expect(isImageRefererRuleId(IMAGE_REFERER_RULE_ID_MAX + 1)).toBe(false);
  });

  it("plans an idempotent upsert: add once, then no-op while host+referer match", () => {
    const first = planImageRefererRuleUpsert({
      rules: [],
      host: PIXIV_IMG_HOST,
      referer: PIXIV_REFERER,
    });
    expect(first.changed).toBe(true);
    expect(first.removeRuleIds).toEqual([]);
    expect(first.addRules).toHaveLength(1);
    expect(first.addRules[0].id).toBe(refererRuleIdForHost(PIXIV_IMG_HOST));

    const second = planImageRefererRuleUpsert({
      rules: first.addRules,
      host: PIXIV_IMG_HOST,
      referer: "https://www.pixiv.net/artworks/1",
    });
    expect(second).toEqual({ changed: false, addRules: [], removeRuleIds: [] });
  });

  it("replaces an existing rule for the same host when the referer changes", () => {
    const first = planImageRefererRuleUpsert({
      rules: [],
      host: PIXIV_IMG_HOST,
      referer: PIXIV_REFERER,
    });
    const next = planImageRefererRuleUpsert({
      rules: first.addRules,
      host: PIXIV_IMG_HOST,
      referer: "https://other.example.com/",
    });
    expect(next.changed).toBe(true);
    expect(next.removeRuleIds).toEqual([first.addRules[0].id]);
    expect(next.addRules).toHaveLength(1);
    expect(imageRefererRuleValue(next.addRules[0])).toBe("https://other.example.com/");
  });

  it("probes for a free id when the deterministic id is already used by another host", () => {
    const takenId = refererRuleIdForHost(PIXIV_IMG_HOST);
    const foreignRule = {
      id: takenId,
      priority: 1,
      action: { type: "modifyHeaders", requestHeaders: [{ header: "Referer", operation: "set", value: "https://x.example/" }] },
      condition: { urlFilter: "||x.example/", resourceTypes: ["xmlhttprequest"], tabIds: [-1] },
    };
    const plan = planImageRefererRuleUpsert({
      rules: [foreignRule],
      host: PIXIV_IMG_HOST,
      referer: PIXIV_REFERER,
    });
    expect(plan.changed).toBe(true);
    expect(plan.addRules).toHaveLength(1);
    expect(plan.addRules[0].id).not.toBe(takenId);
    expect(isImageRefererRuleId(plan.addRules[0].id)).toBe(true);
    expect(plan.removeRuleIds).toEqual([]);
  });

  it("ignores invalid upsert input without touching rules", () => {
    expect(planImageRefererRuleUpsert({ rules: [], host: "", referer: PIXIV_REFERER })).toEqual({
      changed: false,
      addRules: [],
      removeRuleIds: [],
    });
    expect(planImageRefererRuleUpsert({ rules: [], host: PIXIV_IMG_HOST, referer: "" })).toEqual({
      changed: false,
      addRules: [],
      removeRuleIds: [],
    });
  });
});

describe("imageTranslation referer DNR rule cleanup", () => {
  it("prunes managed rules whose referer is no longer backed by any site rule", () => {
    const pixiv = buildImageRefererRule({ id: 100001, host: PIXIV_IMG_HOST, referer: PIXIV_REFERER });
    const auto = buildImageRefererRule({
      id: 100002,
      host: "cdn.reader.example",
      referer: "https://reader.example.com/",
    });
    expect(
      planImageRefererRulePrune({ rules: [pixiv, auto], allowedReferers: [PIXIV_REFERER] })
    ).toEqual({ changed: true, removeRuleIds: [100002] });
    expect(
      planImageRefererRulePrune({
        rules: [pixiv, auto],
        allowedReferers: [PIXIV_REFERER, "https://reader.example.com/"],
      })
    ).toEqual({ changed: false, removeRuleIds: [] });
  });

  it("clears every managed rule but leaves unrelated session rules alone", () => {
    const pixiv = buildImageRefererRule({ id: 100001, host: PIXIV_IMG_HOST, referer: PIXIV_REFERER });
    const unrelated = {
      id: 77,
      priority: 1,
      action: { type: "block" },
      condition: { urlFilter: "||ads.example/", resourceTypes: ["script"] },
    };
    expect(planImageRefererRuleCleanup([pixiv, unrelated])).toEqual({
      changed: true,
      removeRuleIds: [100001],
    });
    expect(planImageRefererRuleCleanup([unrelated])).toEqual({ changed: false, removeRuleIds: [] });
    expect(planImageRefererRuleCleanup(null)).toEqual({ changed: false, removeRuleIds: [] });
  });
});
