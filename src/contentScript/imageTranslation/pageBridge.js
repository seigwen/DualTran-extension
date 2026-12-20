/**
 * Isolated-world bridge to the MAIN-world canvas hook (plan 152 P2).
 *
 * Generates the per-page random token, sends enable/disable to the page hook
 * only while the master switch is active, and forwards token-validated
 * `canvasDraw` records to the controller.
 */

import { CANVAS_HOOK_GLOBAL } from "../../core/imageTranslation/canvasArgs.js";

function createRandomToken() {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
      const bytes = new Uint8Array(16);
      crypto.getRandomValues(bytes);
      return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
    }
  } catch (_) {
    /* fall through */
  }
  return `dt${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
}

export function createPageHookBridge({
  win = typeof window !== "undefined" ? window : null,
  generateToken = createRandomToken,
} = {}) {
  let token = "";
  let enabled = false;
  let handler = null;

  function onMessage(event) {
    try {
      const data = event && event.data;
      if (!data || typeof data !== "object" || data[CANVAS_HOOK_GLOBAL] !== 1) return;
      if (!token || data.token !== token) return;
      if (data.type === "canvasDraw" && data.record && typeof handler === "function") {
        handler({ canvasId: data.canvasId, record: data.record });
      }
    } catch (_) {
      /* ignore malformed messages */
    }
  }

  function enable() {
    if (!win || typeof win.postMessage !== "function") return;
    if (!enabled) {
      token = String(generateToken() || "");
      enabled = true;
      try {
        if (typeof win.addEventListener === "function") win.addEventListener("message", onMessage);
      } catch (_) {
        /* ignore */
      }
    }
    try {
      win.postMessage({ [CANVAS_HOOK_GLOBAL]: 1, type: "enable", token }, "*");
    } catch (_) {
      /* ignore */
    }
  }

  function disable() {
    if (!enabled) return;
    try {
      win.postMessage({ [CANVAS_HOOK_GLOBAL]: 1, type: "disable", token }, "*");
    } catch (_) {
      /* ignore */
    }
    enabled = false;
    token = "";
    try {
      if (win && typeof win.removeEventListener === "function") {
        win.removeEventListener("message", onMessage);
      }
    } catch (_) {
      /* ignore */
    }
  }

  function setHandler(fn) {
    handler = typeof fn === "function" ? fn : null;
  }

  return {
    enable,
    disable,
    setHandler,
    isEnabled: () => enabled,
    getToken: () => token,
    _onMessage: onMessage,
  };
}
