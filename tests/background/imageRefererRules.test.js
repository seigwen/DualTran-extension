import { describe, expect, it, vi } from "vitest";
import {
  createImageRefererRuleManager,
  shouldClearImageRefererRulesForRemovedPermissions,
} from "../../src/background/imageRefererRules.js";
import { buildImageRefererRule } from "../../src/core/imageTranslation/refererRules.js";

const PIXIV_REFERER = "https://www.pixiv.net/";
const PIXIV_IMG_HOST = "i.pximg.net";

function createFakeDnr(initialRules = []) {
  let rules = initialRules.slice();
  const updates = [];
  return {
    updates,
    get rules() {
      return rules;
    },
    getSessionRules: vi.fn(async () => rules.slice()),
    updateSessionRules: vi.fn(async ({ removeRuleIds = [], addRules = [] } = {}) => {
      updates.push({ removeRuleIds: removeRuleIds.slice(), addRules: addRules.slice() });
      const remove = new Set(removeRuleIds);
      rules = rules.filter((rule) => !remove.has(rule.id));
      for (const rule of addRules) {
        rules = rules.filter((existing) => existing.id !== rule.id);
        rules.push(rule);
      }
    }),
  };
}

describe("background imageRefererRules manager", () => {
  it("installs a session rule once and is idempotent on repeat ensure", async () => {
    const dnr = createFakeDnr();
    const manager = createImageRefererRuleManager({ dnr });
    const first = await manager.ensure({ host: PIXIV_IMG_HOST, referer: PIXIV_REFERER });
    expect(first).toEqual({ ok: true, changed: true });
    expect(dnr.rules).toHaveLength(1);
    expect(dnr.rules[0]).toMatchObject({
      action: {
        type: "modifyHeaders",
        requestHeaders: [{ header: "Referer", operation: "set", value: PIXIV_REFERER }],
      },
      condition: { urlFilter: "||i.pximg.net/", resourceTypes: ["xmlhttprequest"], tabIds: [-1] },
    });

    const second = await manager.ensure({ host: PIXIV_IMG_HOST, referer: PIXIV_REFERER });
    expect(second).toEqual({ ok: true, changed: false });
    expect(dnr.updateSessionRules).toHaveBeenCalledTimes(1);
  });

  it("replaces the same-host rule when the referer changes", async () => {
    const dnr = createFakeDnr();
    const manager = createImageRefererRuleManager({ dnr });
    await manager.ensure({ host: PIXIV_IMG_HOST, referer: PIXIV_REFERER });
    const next = await manager.ensure({ host: PIXIV_IMG_HOST, referer: "https://other.example.com/" });
    expect(next).toEqual({ ok: true, changed: true });
    expect(dnr.rules).toHaveLength(1);
    expect(dnr.rules[0].action.requestHeaders[0].value).toBe("https://other.example.com/");
  });

  it("rejects invalid host/referer and tolerates a missing or failing DNR API", async () => {
    const dnr = createFakeDnr();
    const manager = createImageRefererRuleManager({ dnr });
    expect(await manager.ensure({ host: "*.pximg.net", referer: PIXIV_REFERER })).toEqual({
      ok: false,
      changed: false,
    });
    expect(await manager.ensure({ host: PIXIV_IMG_HOST, referer: "javascript:alert(1)" })).toEqual({
      ok: false,
      changed: false,
    });
    expect(dnr.getSessionRules).not.toHaveBeenCalled();

    const noApi = createImageRefererRuleManager({ dnr: null });
    expect(await noApi.ensure({ host: PIXIV_IMG_HOST, referer: PIXIV_REFERER })).toEqual({
      ok: false,
      changed: false,
    });
    expect(await noApi.clear()).toEqual({ ok: false, changed: false, removed: 0 });

    const failing = createFakeDnr();
    failing.updateSessionRules.mockRejectedValueOnce(new Error("quota"));
    const failingManager = createImageRefererRuleManager({ dnr: failing });
    expect(await failingManager.ensure({ host: PIXIV_IMG_HOST, referer: PIXIV_REFERER })).toEqual({
      ok: false,
      changed: false,
    });
  });

  it("clears all managed rules but keeps unrelated session rules", async () => {
    const foreign = {
      id: 12,
      priority: 1,
      action: { type: "block" },
      condition: { urlFilter: "||ads.example/", resourceTypes: ["script"] },
    };
    const pixivRule = buildImageRefererRule({ id: 100001, host: PIXIV_IMG_HOST, referer: PIXIV_REFERER });
    const dnr = createFakeDnr([foreign, pixivRule]);
    const manager = createImageRefererRuleManager({ dnr });
    expect(await manager.clear()).toEqual({ ok: true, changed: true, removed: 1 });
    expect(dnr.rules).toEqual([foreign]);
    expect(await manager.clear()).toEqual({ ok: true, changed: false, removed: 0 });
  });

  it("prunes rules whose referer is no longer allowed", async () => {
    const pixivRule = buildImageRefererRule({ id: 100001, host: PIXIV_IMG_HOST, referer: PIXIV_REFERER });
    const autoRule = buildImageRefererRule({
      id: 100002,
      host: "cdn.reader.example",
      referer: "https://reader.example.com/",
    });
    const dnr = createFakeDnr([pixivRule, autoRule]);
    const manager = createImageRefererRuleManager({ dnr });
    expect(await manager.prune([PIXIV_REFERER])).toEqual({ ok: true, changed: true, removed: 1 });
    expect(dnr.rules).toEqual([pixivRule]);
    expect(await manager.prune([PIXIV_REFERER])).toEqual({ ok: true, changed: false, removed: 0 });
  });

  it("detects revocation of the optional image host permissions", () => {
    expect(shouldClearImageRefererRulesForRemovedPermissions({ origins: ["https://*/*"] })).toBe(true);
    expect(shouldClearImageRefererRulesForRemovedPermissions({ origins: ["http://*/*"] })).toBe(true);
    expect(shouldClearImageRefererRulesForRemovedPermissions({ origins: ["<all_urls>"] })).toBe(true);
    expect(shouldClearImageRefererRulesForRemovedPermissions({ permissions: ["webNavigation"] })).toBe(false);
    expect(shouldClearImageRefererRulesForRemovedPermissions({ origins: ["https://opencritic.com/*"] })).toBe(false);
    expect(shouldClearImageRefererRulesForRemovedPermissions(null)).toBe(false);
  });
});
