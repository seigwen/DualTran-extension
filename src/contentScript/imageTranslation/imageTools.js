/**
 * Hover quick-translate button for images (plan 152 P1).
 *
 * Enabled by `imageToolsEnabled` (default off). When the pointer rests on an
 * image at least `toolsMinSize` (280px) square for `imageToolsDelayTime` ms, a
 * Shadow-DOM button appears at the image's top-right corner:
 *   original/error → "Translate image"
 *   queued/reading/recognizing/translating → progress label (disabled)
 *   translated → "Show original" + "Translate again"
 */

export const IMAGE_TOOLS_STATE_KEYS = Object.freeze({
  queued: "imageStateQueued",
  reading: "imageStateReading",
  recognizing: "imageStateRecognizing",
  translating: "imageStateTranslating",
});

export const IMAGE_TOOLS_HIDE_DELAY_MS = 150;

export function createImageTools({
  document,
  win,
  t,
  getDelayMs = () => 200,
  isBlockedHost = () => false,
  minSize = 280,
  getState = () => "original",
  onTranslate = () => {},
  onRestore = () => {},
  onRetranslate = () => {},
  setTimeoutFn = (fn, ms) => setTimeout(fn, ms),
  clearTimeoutFn = (id) => clearTimeout(id),
}) {
  let enabled = false;
  let host = null;
  let shadow = null;
  let visibleImg = null;
  let pendingImg = null;
  let showTimer = null;
  let hideTimer = null;
  let pointerOnButton = false;

  function imageFromTarget(target) {
    if (!target || typeof target !== "object") return null;
    if (target.tagName === "IMG") return target;
    if (typeof target.closest === "function") {
      const found = target.closest("img");
      if (found) return found;
    }
    return null;
  }

  function isCandidate(img) {
    if (!img) return false;
    const width = Number(img.naturalWidth || img.width) || 0;
    const height = Number(img.naturalHeight || img.height) || 0;
    return width >= minSize && height >= minSize;
  }

  function ensureHost() {
    if (host) return;
    const doc = document;
    host = doc.createElement("div");
    host.id = "dualtran-image-tools-host";
    host.className = "notranslate";
    host.setAttribute("translate", "no");
    host.style.display = "none";
    shadow = host.attachShadow({ mode: "open" });
    host.addEventListener("pointerenter", () => {
      pointerOnButton = true;
      if (hideTimer) {
        clearTimeoutFn(hideTimer);
        hideTimer = null;
      }
    });
    host.addEventListener("pointerleave", () => {
      pointerOnButton = false;
      scheduleHide();
    });
    const root = doc.documentElement || doc.body;
    if (root) root.appendChild(host);
  }

  function clearShowTimer() {
    if (showTimer) {
      clearTimeoutFn(showTimer);
      showTimer = null;
    }
  }

  function clearHideTimer() {
    if (hideTimer) {
      clearTimeoutFn(hideTimer);
      hideTimer = null;
    }
  }

  function hideButton() {
    clearShowTimer();
    clearHideTimer();
    pointerOnButton = false;
    visibleImg = null;
    if (shadow) shadow.textContent = "";
    if (host) host.style.display = "none";
  }

  function addButton(label, action, onClick, { disabled = false } = {}) {
    const doc = document;
    const button = doc.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.setAttribute("data-action", action);
    button.style.cssText = [
      "all: initial",
      "font: 12px/1.2 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif",
      "color: #ffffff",
      "background: transparent",
      "border: none",
      "padding: 4px 8px",
      "border-radius: 6px",
      "cursor: pointer",
      "white-space: nowrap",
    ].join(";");
    if (disabled) {
      button.disabled = true;
      button.style.cursor = "default";
      button.style.opacity = "0.8";
    } else if (typeof onClick === "function") {
      button.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        onClick();
      });
    }
    return button;
  }

  function renderButton(img) {
    ensureHost();
    if (!shadow) return;
    const doc = document;
    const rect =
      typeof img.getBoundingClientRect === "function"
        ? img.getBoundingClientRect()
        : { left: 0, top: 0, right: 0, bottom: 0 };
    host.style.display = "block";
    host.style.position = "fixed";
    host.style.zIndex = "2147483645";
    host.style.left = `${Math.round(rect.right - 4)}px`;
    host.style.top = `${Math.round(rect.top + 4)}px`;
    host.style.transform = "translateX(-100%)";

    shadow.textContent = "";
    const container = doc.createElement("div");
    container.setAttribute("data-dualtran-image-tools", "1");
    container.style.cssText = [
      "display: flex",
      "align-items: center",
      "gap: 4px",
      "padding: 2px",
      "border-radius: 8px",
      "background: rgba(17, 24, 39, 0.92)",
      "box-shadow: 0 6px 18px rgba(0, 0, 0, 0.28)",
    ].join(";");

    const state = getState(img);
    if (state === "translated") {
      container.appendChild(
        addButton(t("imageToolsShowOriginal"), "show-original", () => onRestore(img))
      );
      container.appendChild(
        addButton(t("imageToolsRetranslate"), "retranslate", () => onRetranslate(img))
      );
    } else if (IMAGE_TOOLS_STATE_KEYS[state]) {
      container.appendChild(
        addButton(t(IMAGE_TOOLS_STATE_KEYS[state]), "loading", null, { disabled: true })
      );
    } else {
      container.appendChild(
        addButton(t("imageToolsTranslate"), "translate", () => onTranslate(img))
      );
    }
    shadow.appendChild(container);
    visibleImg = img;
  }

  function scheduleHide() {
    if (hideTimer) clearTimeoutFn(hideTimer);
    hideTimer = setTimeoutFn(() => {
      hideTimer = null;
      if (!pointerOnButton) {
        pendingImg = null;
        hideButton();
      }
    }, IMAGE_TOOLS_HIDE_DELAY_MS);
  }

  function handlePointerOver(target) {
    if (!enabled) return;
    if (pointerOnButton) return;
    const img = imageFromTarget(target);
    if (!img) {
      scheduleHide();
      return;
    }
    if (isBlockedHost()) return;
    if (!isCandidate(img)) return;
    if (visibleImg === img && host && host.style.display !== "none") return;
    pendingImg = img;
    clearShowTimer();
    clearHideTimer();
    showTimer = setTimeoutFn(() => {
      showTimer = null;
      if (!enabled || pendingImg !== img) return;
      if (isBlockedHost()) return;
      renderButton(img);
    }, Math.max(0, Number(getDelayMs()) || 0));
  }

  function handlePointerOut(target) {
    if (!enabled) return;
    const img = imageFromTarget(target);
    if (img && img === pendingImg) {
      clearShowTimer();
      pendingImg = null;
    }
    if (img && img === visibleImg && !pointerOnButton) scheduleHide();
    if (!img && !pointerOnButton) scheduleHide();
  }

  function onPointerOver(event) {
    handlePointerOver(event && event.target);
  }

  function onPointerOut(event) {
    handlePointerOut(event && event.target);
  }

  function attach() {
    if (!win || typeof win.document === "undefined") return;
    document.addEventListener("pointerover", onPointerOver, true);
    document.addEventListener("pointerout", onPointerOut, true);
  }

  function detach() {
    document.removeEventListener("pointerover", onPointerOver, true);
    document.removeEventListener("pointerout", onPointerOut, true);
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
    pendingImg = null;
    hideButton();
    if (host && host.parentNode) host.parentNode.removeChild(host);
    host = null;
    shadow = null;
  }

  function refresh(img) {
    if (!enabled || !img) return;
    if (visibleImg === img && host && host.style.display !== "none") renderButton(img);
  }

  return {
    enable,
    disable,
    refresh,
    isVisible: () => Boolean(visibleImg && host && host.style.display !== "none"),
    getVisibleImage: () => visibleImg,
    getHost: () => host,
    _handlePointerOver: handlePointerOver,
    _handlePointerOut: handlePointerOut,
  };
}
