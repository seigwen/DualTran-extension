import Toastify from "toastify-js";

/**
 * Marker class carried by every DualTran toast. `isDualTranGeneratedNode` in
 * pageTranslator treats it as extension-generated DOM (second line of defense
 * for channels that do not consult `.notranslate`).
 */
export const TOAST_CLASS = "dualtran-toast";

const DEFAULT_STYLE = Object.freeze({
  background: "linear-gradient(to bottom, red, darkred)",
  fontSize: "12px",
});

/**
 * Show a DualTran toast that the page-translation pipeline must never treat as
 * page content.
 *
 * Why both markers:
 *   - `.notranslate` is honored by the page scanner (getPiecesToTranslate,
 *     getAttributesToTranslate) and by the characterData/attribute observer
 *     paths; every other DualTran UI host uses it too.
 *   - `translate="no"` is the standard opt-out and is also honored by Chrome's
 *     own translation.
 *   - TOAST_CLASS is recognized by isDualTranGeneratedNode, so dropping either
 *     marker in a future edit still cannot feed toasts into the pipeline.
 *
 * Visual defaults match the previous per-call options exactly; callers override
 * duration/position when needed. Do not expose a className override: a caller
 * that forgets the marker is the bug this helper exists to prevent.
 *
 * @param {object} options
 * @param {string} options.text Toast label (already localized by chrome.i18n).
 * @param {number} [options.duration=5000]
 * @param {"left"|"center"|"right"} [options.position="left"]
 * @param {"top"|"bottom"} [options.gravity="top"]
 * @param {boolean} [options.close=true]
 * @param {boolean} [options.newWindow=false]
 * @param {boolean} [options.stopOnFocus=true]
 * @param {Object<string, string>} [options.style] Extra CSS properties.
 * @param {Function} [options.onClick]
 * @returns {object} Toastify instance (toastElement is available after show).
 */
export function showToast({
  text,
  duration = 5000,
  position = "left",
  gravity = "top",
  close = true,
  newWindow = false,
  stopOnFocus = true,
  style,
  onClick,
} = {}) {
  const toast = Toastify({
    text,
    duration,
    close,
    gravity,
    position,
    newWindow,
    stopOnFocus,
    className: `${TOAST_CLASS} notranslate`,
    style: { ...DEFAULT_STYLE, ...(style || {}) },
    onClick,
  });
  toast.showToast();
  // Set the standard opt-out as well. The class marker is already on the root
  // before insertion; this attribute write is synchronous and lands before the
  // MutationObserver callback runs.
  toast.toastElement?.setAttribute("translate", "no");
  return toast;
}
