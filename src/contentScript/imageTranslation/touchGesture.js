/**
 * Touch translation gesture for mobile / touch devices (plan 152 P2).
 *
 * Long-press (~500 ms) on an image/canvas/background target at least
 * `minSize` square translates it; long-pressing a translated target (or
 * tapping its translated clone) restores the original. Movement cancels the
 * pending gesture so scrolling is never blocked: we never call
 * `preventDefault()` on touchstart/touchmove; only the context menu that the
 * browser would open right after a long-press is suppressed once.
 */

export const TOUCH_LONG_PRESS_MS = 500;
export const TOUCH_MOVE_TOLERANCE_PX = 10;
export const TOUCH_CONTEXT_MENU_SUPPRESS_MS = 1500;

const TRANSLATED_CLONE_CLASS = "dualtran-img-translated";

function targetSize(element) {
  if (!element || typeof element !== "object") return { width: 0, height: 0 };
  if (element.tagName === "IMG") {
    return {
      width: Number(element.naturalWidth || element.width) || 0,
      height: Number(element.naturalHeight || element.height) || 0,
    };
  }
  if (element.tagName === "CANVAS") {
    return {
      width: Number(element.width || element.getAttribute("width")) || 0,
      height: Number(element.height || element.getAttribute("height")) || 0,
    };
  }
  if (typeof element.getBoundingClientRect === "function") {
    const rect = element.getBoundingClientRect();
    return { width: Number(rect.width) || 0, height: Number(rect.height) || 0 };
  }
  return { width: 0, height: 0 };
}

function resolveOriginalTarget(element) {
  if (!element || typeof element !== "object") return null;
  if (element.dualtranOriginalImage) return element.dualtranOriginalImage;
  if (element.tagName === "IMG") return element;
  if (element.tagName === "CANVAS") return element;
  if (typeof element.closest === "function") {
    const clone = element.closest(`.${TRANSLATED_CLONE_CLASS}`);
    if (clone && clone.dualtranOriginalImage) return clone.dualtranOriginalImage;
    const found = element.closest("img, canvas, [style*='background']");
    if (found) return found.dualtranOriginalImage || found;
  }
  return null;
}

export function createTouchGesture({
  document,
  win,
  getEnabled = () => true,
  getState = () => "original",
  minSize = 100,
  longPressMs = TOUCH_LONG_PRESS_MS,
  moveTolerancePx = TOUCH_MOVE_TOLERANCE_PX,
  onLongPress = () => {},
  onRestore = () => {},
  setTimeoutFn = (fn, ms) => setTimeout(fn, ms),
  clearTimeoutFn = (id) => clearTimeout(id),
  now = () => Date.now(),
} = {}) {
  let enabled = false;
  let pending = null;
  let suppressContextMenuUntil = 0;

  function cancelPending() {
    if (pending && pending.timer !== null && pending.timer !== undefined) {
      try {
        clearTimeoutFn(pending.timer);
      } catch (_) {
        /* ignore */
      }
    }
    pending = null;
  }

  function isCandidate(target) {
    if (!target) return false;
    const size = targetSize(target);
    return size.width >= minSize && size.height >= minSize;
  }

  function handleTouchStart(event) {
    if (!enabled || !getEnabled()) return;
    const touches = event && event.touches;
    if (!touches || touches.length !== 1) {
      cancelPending();
      return;
    }
    const target = resolveOriginalTarget(event.target);
    if (!target || !isCandidate(target)) return;
    const touch = touches[0] || {};
    cancelPending();
    const record = {
      target,
      startX: Number(touch.clientX) || 0,
      startY: Number(touch.clientY) || 0,
      timer: null,
    };
    pending = record;
    record.timer = setTimeoutFn(() => {
      if (pending !== record) return;
      pending = null;
      suppressContextMenuUntil = now() + TOUCH_CONTEXT_MENU_SUPPRESS_MS;
      if (getState(record.target) === "translated") onRestore(record.target);
      else onLongPress(record.target);
    }, longPressMs);
  }

  function handleTouchMove(event) {
    if (!pending) return;
    const touch = event && event.touches && event.touches[0];
    if (!touch) return;
    const dx = Math.abs((Number(touch.clientX) || 0) - pending.startX);
    const dy = Math.abs((Number(touch.clientY) || 0) - pending.startY);
    if (dx > moveTolerancePx || dy > moveTolerancePx) cancelPending();
  }

  function handleTouchEnd() {
    cancelPending();
  }

  function handleContextMenu(event) {
    if (!suppressContextMenuUntil) return;
    if (now() >= suppressContextMenuUntil) {
      suppressContextMenuUntil = 0;
      return;
    }
    suppressContextMenuUntil = 0;
    if (event && typeof event.preventDefault === "function") event.preventDefault();
    if (event && typeof event.stopPropagation === "function") event.stopPropagation();
  }

  function handleClick(event) {
    if (!enabled || !getEnabled()) return;
    const target = event && event.target;
    if (!target || typeof target.closest !== "function") return;
    const clone = target.closest(`.${TRANSLATED_CLONE_CLASS}`);
    if (!clone) return;
    const original = clone.dualtranOriginalImage;
    if (!original) return;
    if (getState(original) !== "translated") return;
    if (typeof event.preventDefault === "function") event.preventDefault();
    if (typeof event.stopPropagation === "function") event.stopPropagation();
    onRestore(original);
  }

  function attach() {
    if (!document || typeof document.addEventListener !== "function") return;
    document.addEventListener("touchstart", handleTouchStart, { capture: true, passive: true });
    document.addEventListener("touchmove", handleTouchMove, { capture: true, passive: true });
    document.addEventListener("touchend", handleTouchEnd, { capture: true, passive: true });
    document.addEventListener("touchcancel", handleTouchEnd, { capture: true, passive: true });
    document.addEventListener("contextmenu", handleContextMenu, true);
    document.addEventListener("click", handleClick, true);
  }

  function detach() {
    if (!document || typeof document.removeEventListener !== "function") return;
    document.removeEventListener("touchstart", handleTouchStart, true);
    document.removeEventListener("touchmove", handleTouchMove, true);
    document.removeEventListener("touchend", handleTouchEnd, true);
    document.removeEventListener("touchcancel", handleTouchEnd, true);
    document.removeEventListener("contextmenu", handleContextMenu, true);
    document.removeEventListener("click", handleClick, true);
  }

  function enable() {
    if (enabled) return;
    enabled = true;
    attach();
  }

  function disable() {
    if (!enabled) return;
    enabled = false;
    detach();
    cancelPending();
    suppressContextMenuUntil = 0;
  }

  return {
    enable,
    disable,
    isEnabled: () => enabled,
    _handleTouchStart: handleTouchStart,
    _handleTouchMove: handleTouchMove,
    _handleTouchEnd: handleTouchEnd,
  };
}
