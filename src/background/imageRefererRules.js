/**
 * Service-worker manager for per-site image Referer session rules (DUAA-44).
 *
 * Wraps chrome.declarativeNetRequest session rules so the fetch handler and
 * the config/permission listeners in sw.js share one idempotent API. Every
 * call is best-effort: DNR failures are logged and never block image fetches.
 */

import {
  normalizeRefererHost,
  normalizeSiteReferer,
  planImageRefererRuleCleanup,
  planImageRefererRulePrune,
  planImageRefererRuleUpsert,
} from "../core/imageTranslation/refererRules.js";

/**
 * True when a permissions.onRemoved payload revoked the optional all-http(s)
 * host permission image translation needs.
 */
export function shouldClearImageRefererRulesForRemovedPermissions(permissions) {
  const origins = permissions && Array.isArray(permissions.origins) ? permissions.origins : [];
  return origins.some((origin) => {
    const value = String(origin || "").trim();
    return value === "https://*/*" || value === "http://*/*" || value === "<all_urls>" || value === "*://*/*";
  });
}

export function createImageRefererRuleManager({ dnr, warn = () => {} } = {}) {
  const canRead = () => Boolean(dnr && typeof dnr.getSessionRules === "function");
  const canWrite = () => Boolean(dnr && typeof dnr.updateSessionRules === "function");

  async function readRules() {
    if (!canRead()) return null;
    try {
      const rules = await dnr.getSessionRules();
      return Array.isArray(rules) ? rules : [];
    } catch (error) {
      warn("read session rules failed", error);
      return null;
    }
  }

  async function apply(plan) {
    if (!canWrite()) return false;
    try {
      await dnr.updateSessionRules({
        removeRuleIds: plan.removeRuleIds,
        addRules: plan.addRules,
      });
      return true;
    } catch (error) {
      warn("update session rules failed", error);
      return false;
    }
  }

  /** Ensure a Referer rule for `host` before a background fetch. Idempotent. */
  async function ensure({ host, referer } = {}) {
    if (!normalizeRefererHost(host) || !normalizeSiteReferer(referer)) {
      return { ok: false, changed: false };
    }
    const rules = await readRules();
    if (!rules) return { ok: false, changed: false };
    const plan = planImageRefererRuleUpsert({ rules, host, referer });
    if (!plan.changed) return { ok: true, changed: false };
    const applied = await apply(plan);
    return { ok: applied, changed: applied };
  }

  /** Remove every managed rule (image translation turned off / permission revoked). */
  async function clear() {
    const rules = await readRules();
    if (!rules) return { ok: false, changed: false, removed: 0 };
    const plan = planImageRefererRuleCleanup(rules);
    if (!plan.changed) return { ok: true, changed: false, removed: 0 };
    const applied = await apply(plan);
    return { ok: applied, changed: applied, removed: applied ? plan.removeRuleIds.length : 0 };
  }

  /** Drop managed rules whose referer is no longer backed by an active site rule. */
  async function prune(allowedReferers) {
    const rules = await readRules();
    if (!rules) return { ok: false, changed: false, removed: 0 };
    const plan = planImageRefererRulePrune({ rules, allowedReferers });
    if (!plan.changed) return { ok: true, changed: false, removed: 0 };
    const applied = await apply(plan);
    return { ok: applied, changed: applied, removed: applied ? plan.removeRuleIds.length : 0 };
  }

  return { ensure, clear, prune };
}
