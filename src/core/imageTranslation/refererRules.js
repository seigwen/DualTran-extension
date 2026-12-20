/**
 * Per-site image Referer rules for background image fetches (DUAA-44).
 *
 * Some image CDNs (pixiv's i.pximg.net) reject hot-link requests that carry no
 * Referer header. Chrome strips a manually-set `Referer` header from fetch(),
 * so the only way to add it from the extension service worker is a
 * declarativeNetRequest `modifyHeaders` session rule. This module is pure and
 * host-free (lint:core-boundary): it validates referers/hosts and plans the
 * session-rule upsert/prune/cleanup against the rules Chrome currently holds.
 *
 * Rules managed here live in a reserved session-rule id range and only match
 * requests that do not originate from a tab (`tabIds: [-1]`, i.e. the service
 * worker / extension pages), so web pages are never affected.
 */

export const IMAGE_REFERER_HEADER = "Referer";
export const IMAGE_REFERER_RESOURCE_TYPES = Object.freeze(["xmlhttprequest"]);
export const IMAGE_REFERER_RULE_ID_MIN = 100000;
export const IMAGE_REFERER_RULE_ID_MAX = 199999;

const RULE_ID_RANGE = IMAGE_REFERER_RULE_ID_MAX - IMAGE_REFERER_RULE_ID_MIN + 1;
const HOST_LABEL_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * Normalize a site referer to its http(s) origin with a trailing slash. The
 * path/query/fragment are dropped so a full page URL can never leak through
 * the Referer header. Returns "" for anything unusable.
 */
export function normalizeSiteReferer(value) {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 2048) return "";
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return "";
    if (!parsed.hostname) return "";
    return `${parsed.origin}/`;
  } catch (_) {
    return "";
  }
}

/** Normalize an ASCII request hostname for a DNR urlFilter. Rejects wildcards/URLs. */
export function normalizeRefererHost(value) {
  if (typeof value !== "string") return "";
  const host = value.trim().toLowerCase().replace(/\.$/, "");
  if (!host || host.length > 253) return "";
  const labels = host.split(".");
  for (const label of labels) {
    if (!HOST_LABEL_PATTERN.test(label)) return "";
  }
  return host;
}

function fnv1a32(text) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/** Deterministic session-rule id for a request host inside the reserved range. */
export function refererRuleIdForHost(host) {
  const normalized = normalizeRefererHost(host);
  if (!normalized) return 0;
  return IMAGE_REFERER_RULE_ID_MIN + (fnv1a32(normalized) % RULE_ID_RANGE);
}

export function isImageRefererRuleId(id) {
  return Number.isInteger(id) && id >= IMAGE_REFERER_RULE_ID_MIN && id <= IMAGE_REFERER_RULE_ID_MAX;
}

/** Build one DNR session rule that sets Referer for service-worker fetches to host. */
export function buildImageRefererRule({ id, host, referer } = {}) {
  const normalizedHost = normalizeRefererHost(host);
  const normalizedReferer = normalizeSiteReferer(referer);
  if (!isImageRefererRuleId(id) || !normalizedHost || !normalizedReferer) return null;
  return {
    id,
    priority: 1,
    action: {
      type: "modifyHeaders",
      requestHeaders: [
        { header: IMAGE_REFERER_HEADER, operation: "set", value: normalizedReferer },
      ],
    },
    condition: {
      urlFilter: `||${normalizedHost}/`,
      resourceTypes: [...IMAGE_REFERER_RESOURCE_TYPES],
      tabIds: [-1],
    },
  };
}

/** Host matched by a managed referer rule (`||host/` → host), or "". */
export function imageRefererRuleHost(rule) {
  const filter = rule && rule.condition && rule.condition.urlFilter;
  if (typeof filter !== "string" || !filter.startsWith("||") || !filter.endsWith("/")) return "";
  return normalizeRefererHost(filter.slice(2, -1));
}

/** Referer value set by a managed referer rule, or "". */
export function imageRefererRuleValue(rule) {
  const action = rule && rule.action;
  if (!action || action.type !== "modifyHeaders" || !Array.isArray(action.requestHeaders)) return "";
  for (const header of action.requestHeaders) {
    if (
      header &&
      String(header.header || "").toLowerCase() === "referer" &&
      header.operation === "set"
    ) {
      return normalizeSiteReferer(header.value);
    }
  }
  return "";
}

/**
 * Plan the session-rule update needed before fetching from `host`: install a
 * rule when none matches host+referer, replace a stale same-host rule, and
 * probe for a free id when the deterministic id is taken.
 */
export function planImageRefererRuleUpsert({ rules, host, referer } = {}) {
  const noChange = { changed: false, addRules: [], removeRuleIds: [] };
  const normalizedHost = normalizeRefererHost(host);
  const normalizedReferer = normalizeSiteReferer(referer);
  if (!normalizedHost || !normalizedReferer) return noChange;
  const list = Array.isArray(rules) ? rules : [];
  const managedForHost = list.filter(
    (rule) => isImageRefererRuleId(rule && rule.id) && imageRefererRuleHost(rule) === normalizedHost
  );
  const keep = managedForHost.find((rule) => imageRefererRuleValue(rule) === normalizedReferer);
  const removeRuleIds = managedForHost.filter((rule) => rule !== keep).map((rule) => rule.id);
  if (keep) return { changed: removeRuleIds.length > 0, addRules: [], removeRuleIds };

  const usedIds = new Set(list.map((rule) => rule && rule.id));
  let id = refererRuleIdForHost(normalizedHost);
  for (let offset = 0; offset < RULE_ID_RANGE && usedIds.has(id); offset += 1) {
    id = IMAGE_REFERER_RULE_ID_MIN + ((id - IMAGE_REFERER_RULE_ID_MIN + 1) % RULE_ID_RANGE);
  }
  const rule = buildImageRefererRule({ id, host: normalizedHost, referer: normalizedReferer });
  if (!rule || usedIds.has(id)) return noChange;
  return { changed: true, addRules: [rule], removeRuleIds };
}

/** Remove managed rules whose referer no longer belongs to any active site rule. */
export function planImageRefererRulePrune({ rules, allowedReferers } = {}) {
  const allowed = new Set(
    (Array.isArray(allowedReferers) ? allowedReferers : [])
      .map((value) => normalizeSiteReferer(value))
      .filter(Boolean)
  );
  const removeRuleIds = (Array.isArray(rules) ? rules : [])
    .filter(
      (rule) =>
        isImageRefererRuleId(rule && rule.id) && !allowed.has(imageRefererRuleValue(rule))
    )
    .map((rule) => rule.id);
  return { changed: removeRuleIds.length > 0, removeRuleIds };
}

/** Remove every managed rule (master switch off / host permission revoked). */
export function planImageRefererRuleCleanup(rules) {
  const removeRuleIds = (Array.isArray(rules) ? rules : [])
    .filter((rule) => isImageRefererRuleId(rule && rule.id))
    .map((rule) => rule.id);
  return { changed: removeRuleIds.length > 0, removeRuleIds };
}
