"use strict";

/**
 * Pure layout helpers for the options page.
 *
 * The page has three navigation modes:
 *   - desktop (>= 993px): fixed sidebar, no app bar
 *   - tablet  (601-992px): hamburger + drawer, app bar
 *   - phone   (<= 600px): section home list + drill-in, app bar with back
 *
 * Keeping the viewport/hash decisions here makes them testable without a DOM.
 */

export const PHONE_MAX_WIDTH = 600;
export const TABLET_MAX_WIDTH = 992;

/** @param {number} width @returns {boolean} */
export function isPhoneWidth(width) {
  return Number(width) <= PHONE_MAX_WIDTH;
}

/** @param {number} width @returns {boolean} */
export function isTabletWidth(width) {
  const numericWidth = Number(width);
  return numericWidth > PHONE_MAX_WIDTH && numericWidth <= TABLET_MAX_WIDTH;
}

/** @param {string | null | undefined} hash @returns {string} */
export function normalizeHash(hash) {
  if (!hash) return "";
  return String(hash).replace(/^#/, "");
}

/**
 * Resolve which view should be visible for a hash.
 *
 * On a phone an empty, unknown or explicitly "home" hash opens the section
 * list. Everywhere else an unknown hash falls back to "languages", preserving
 * the pre-existing desktop behaviour.
 *
 * @param {{ hash?: string, isPhone: boolean, sectionIds: string[] }} options
 * @returns {string} "home" or a section id
 */
export function resolveView({ hash, isPhone, sectionIds }) {
  const id = normalizeHash(hash);
  const ids = Array.isArray(sectionIds) ? sectionIds : [];
  const known = ids.includes(id);

  if (isPhone) {
    if (!id || id === "home" || !known) return "home";
    return id;
  }

  if (known) return id;
  return ids.includes("languages") ? "languages" : ids[0] || "home";
}

/**
 * Build the phone home-list entries from the existing sidebar anchors.
 *
 * Reusing the sidebar keeps labels and ordering in sync with the single
 * navigation source (including the i18n values already applied to the DOM).
 *
 * @param {Array<{ getAttribute: (name: string) => string | null, textContent: string, classList?: { contains: (name: string) => boolean } }>} navLinks
 * @param {{ isMobileUA?: boolean }} [options]
 * @returns {Array<{ id: string, href: string, label: string }>}
 */
export function buildHomeEntries(navLinks, { isMobileUA = false } = {}) {
  const entries = [];
  const seen = new Set();

  for (const link of navLinks || []) {
    if (!link || typeof link.getAttribute !== "function") continue;

    const href = link.getAttribute("href") || "";
    if (!href.startsWith("#")) continue;

    const id = href.slice(1);
    if (!id || id === "home" || seen.has(id)) continue;
    if (isMobileUA && link.classList?.contains?.("desktopOnly")) continue;

    const label = String(link.textContent || "").trim();
    if (!label) continue;

    seen.add(id);
    entries.push({ id, href, label });
  }

  return entries;
}
