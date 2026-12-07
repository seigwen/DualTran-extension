/**
 * Block-level translation loading/error indicators.
 *
 * Manages small inline spinners next to each paragraph being translated.
 * - "google" type: Google-blue spinner
 * - "ai" type: purple spinner
 * - state: "loading" | "error" | "done"
 * - Idempotent per (targetNode, translationType, position) triple
 *
 * `position` (5th argument of setBlockTranslationIndicator) selects the anchor
 * the indicator is inserted at / looked up from:
 *   - "after"  (default) — immediately AFTER the target node. Google's anchor:
 *     the target is a source text node, so the spinner lands at the end of the
 *     original line.
 *   - "before" — immediately BEFORE the target node. AI's anchor in newLine
 *     mode: the target is the <translated> container, so the spinner lands at
 *     the end of the text the user is reading.
 *   - "append" — as the last child of the target node. AI's anchor in
 *     replaceOriginal mode: the target IS the block element, so the spinner
 *     trails its text.
 * Lookup and insertion MUST use the same position, otherwise a later "done" /
 * "error" transition cannot find the element it inserted and leaves a stale
 * spinner behind.
 */

import { getMessageWithFallback } from "./i18n.js";
import { ENGINE_COLORS } from "../lib/engineColors.js";

// Engine identity colors — read from the shared palette module (the same one
// the engine buttons and the translated-text defaults use), so recolouring an
// engine can never leave its block spinner or ⚠ error glyph on the old color.
const TYPE_COLORS = {
  google: ENGINE_COLORS.google.text,
  ai: ENGINE_COLORS.ai.text,
};

export { TYPE_COLORS };

/** Normalize a caller-provided anchor; unknown values fall back to "after". */
function normalizePosition(position) {
  return position === "before" || position === "append" ? position : "after";
}

function isIndicatorOfType(node, type) {
  return (
    node.nodeType === 1 &&
    node.classList &&
    node.classList.contains("dualtran-block-indicator") &&
    node.dataset.type === type
  );
}

function findExistingIndicator(targetNode, type, position = "after") {
  const pos = normalizePosition(position);

  if (pos === "before") {
    let sibling = targetNode.previousSibling;
    while (sibling) {
      if (isIndicatorOfType(sibling, type)) {
        return sibling;
      }
      sibling = sibling.previousSibling;
    }
    return null;
  }

  if (pos === "append") {
    const children = targetNode.children || [];
    for (let i = children.length - 1; i >= 0; i--) {
      if (isIndicatorOfType(children[i], type)) {
        return children[i];
      }
    }
    return null;
  }

  let sibling = targetNode.nextSibling;
  while (sibling) {
    if (isIndicatorOfType(sibling, type)) {
      return sibling;
    }
    sibling = sibling.nextSibling;
  }
  return null;
}

function removeIndicator(indicator) {
  if (indicator && indicator.parentNode) {
    indicator.parentNode.removeChild(indicator);
  }
}

/**
 * Track the indicator element per (target, type). A DOM sibling lookup cannot
 * find the indicator after the host page re-renders the target (GitHub Actions
 * replaces translated nodes on auto-refresh): the target is detached, the
 * spinner is still a live sibling in the old parent, and a later `done` call
 * would otherwise be unable to locate it. The tracker is the cleanup handle
 * for that detached case; it never replaces the DOM lookup for normal paths.
 */
const indicatorByTarget = new WeakMap();

function indicatorKey(translationType, position) {
  return `${translationType}:${position}`;
}

function trackedIndicator(targetNode, translationType, position) {
  const map = indicatorByTarget.get(targetNode);
  return map ? map[indicatorKey(translationType, position)] || null : null;
}

function trackIndicator(targetNode, translationType, position, indicator) {
  const map = indicatorByTarget.get(targetNode) || {};
  map[indicatorKey(translationType, position)] = indicator;
  indicatorByTarget.set(targetNode, map);
}

function removeTrackedIndicator(targetNode, translationType, position) {
  const map = indicatorByTarget.get(targetNode);
  const key = indicatorKey(translationType, position);
  if (!map || !map[key]) return;
  removeIndicator(map[key]);
  delete map[key];
}

/**
 * Insert the indicator at the requested anchor.
 *
 * "append" needs no parent (the target itself is the container), but "before" /
 * "after" do: a detached target is a silent no-op instead of a TypeError (the
 * AI path iterates many blocks; one detached block must not abort the rest).
 */
function insertIndicator(targetNode, position, indicator) {
  const pos = normalizePosition(position);

  if (pos === "append") {
    targetNode.appendChild(indicator);
    return;
  }

  const parent = targetNode.parentNode;
  if (!parent) return;

  if (pos === "before") {
    parent.insertBefore(indicator, targetNode);
    return;
  }

  parent.insertBefore(indicator, targetNode.nextSibling);
}

function createSpinner(type) {
  const span = document.createElement("span");
  span.className = "dualtran-block-indicator dualtran-block-spinner";
  span.dataset.type = type;
  span.dataset.state = "loading";
  span.style.cssText =
    "display:inline-block; width:12px; height:12px; border:2px solid currentColor; border-right-color:transparent; border-radius:999px; animation:dualtranBlockSpinnerRotate 0.7s linear infinite; opacity:0.5; vertical-align:middle; margin-left:4px; box-sizing:border-box;";
  span.style.color = TYPE_COLORS[type];
  // #157 batch ①: localized via locales through the shared getMessageWithFallback
  // helper (try/catch + optional chaining); the English string stays only as a
  // last-resort fallback for a missing i18n runtime.
  const progressText = getMessageWithFallback("msgTranslationInProgress", "translation in progress");
  span.setAttribute("aria-label", type + " " + progressText);
  return span;
}

function createErrorIcon(type, errorMessage) {
  const span = document.createElement("span");
  span.className = "dualtran-block-indicator dualtran-block-error";
  span.dataset.type = type;
  span.dataset.state = "error";
  // Feedback entry (plan 35): the icon is the "just got hit by a bug" signal —
  // clicking it opens the prefilled issue form (delegated listener in
  // feedbackReporter.js). It must LOOK clickable and carry a stable marker;
  // its `title` stays the PURE error text (the reporter sends it verbatim as
  // the issue's Error line — hint suffixes would pollute it).
  span.dataset.dualtranReport = "issue";
  span.setAttribute("role", "button");
  span.style.cssText =
    "display:inline-block; font-size:12px; opacity:0.5; vertical-align:middle; margin-left:4px; cursor:pointer;";
  span.style.color = TYPE_COLORS[type];
  span.textContent = "⚠";
  span.title = errorMessage || getMessageWithFallback("msgTranslationError", "Translation error"); // #157 batch ①: localized; English kept as last-resort fallback only
  const errorText = getMessageWithFallback("msgTranslationError", "translation error");
  span.setAttribute("aria-label", type + " " + errorText);
  return span;
}

/**
 * Manage a block-level translation indicator.
 *
 * @param {Node} targetNode - The node the indicator is anchored to
 * @param {"google"|"ai"} translationType - Which translation service
 * @param {"loading"|"error"|"done"} state - Indicator state
 * @param {string} [errorMessage] - Error message for "error" state
 * @param {"after"|"before"|"append"} [position="after"] - Anchor selector
 */
export function setBlockTranslationIndicator(targetNode, translationType, state, errorMessage, position = "after") {
  const pos = normalizePosition(position);
  const tracked = trackedIndicator(targetNode, translationType, pos);
  const existing = findExistingIndicator(targetNode, translationType, pos) || tracked;

  if (state === "done") {
    removeIndicator(existing);
    removeTrackedIndicator(targetNode, translationType, pos);
    return;
  }

  if (state === "loading") {
    if (existing && existing.dataset.state === "loading") {
      // Already loading — idempotent no-op. Re-track a sibling found by the
      // DOM lookup (e.g. an indicator created before the tracker existed).
      trackIndicator(targetNode, translationType, pos, existing);
      return;
    }
    removeIndicator(existing);
    removeTrackedIndicator(targetNode, translationType, pos);
    const spinner = createSpinner(translationType);
    insertIndicator(targetNode, pos, spinner);
    trackIndicator(targetNode, translationType, pos, spinner);
    return;
  }

  if (state === "error") {
    removeIndicator(existing);
    removeTrackedIndicator(targetNode, translationType, pos);
    const errorIcon = createErrorIcon(translationType, errorMessage);
    insertIndicator(targetNode, pos, errorIcon);
    trackIndicator(targetNode, translationType, pos, errorIcon);
  }
}

export function clearLoadingBlockIndicators(translationType) {
  document
    .querySelectorAll(
      `.dualtran-block-indicator[data-state="loading"][data-type="${translationType}"]`
    )
    .forEach(removeIndicator);
}

/**
 * Inject the CSS animation keyframes needed by the spinner.
 * Call once during page initialization.
 */
export function injectBlockIndicatorStyles() {
  if (document.getElementById("dualtran-block-indicator-style")) return;
  const style = document.createElement("style");
  style.id = "dualtran-block-indicator-style";
  style.textContent = `
    @keyframes dualtranBlockSpinnerRotate {
      from { transform: rotate(0deg); }
      to { transform: rotate(360deg); }
    }
  `;
  document.head.appendChild(style);
}
