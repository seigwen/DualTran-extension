/**
 * MAIN-world canvas hook for image translation (plan 152 P2).
 *
 * Manifest content script (`world: "MAIN"`, `run_at: "document_start"`,
 * `all_frames: true`, `<all_urls>`). It is INERT until the isolated content
 * script sends `{ __dualtranImageHook: 1, type: "enable", token }` after
 * checking `imageTranslationEnabled` — no prototypes are patched and nothing is
 * recorded or posted while the master switch is off (zero active behavior; the
 * only resident code is this message listener, mirroring the existing
 * checkScriptIsInjected.js document_start script on all URLs).
 *
 * When enabled it patches `CanvasRenderingContext2D.drawImage`,
 * `OffscreenCanvasRenderingContext2D.drawImage`, `createImageBitmap` and
 * `OffscreenCanvas.transferToImageBitmap`, recording the latest source URL +
 * drawImage args + canvas size on the canvas (`data-dualtran-canvas`, base64
 * JSON) and posting a token-validated `canvasDraw` message to the isolated
 * world. All hooks are try/catch-wrapped so page drawing never breaks.
 */

import {
  CANVAS_HOOK_GLOBAL,
  CANVAS_RECORD_ATTRIBUTE,
  CANVAS_RECORD_ID_ATTRIBUTE,
  encodeCanvasRecord,
  normalizeCanvasDrawRecord,
  normalizeDrawImageArgs,
} from "../core/imageTranslation/canvasArgs.js";

const INSTALLED_FLAG = "__dualtranImageTranslationHookInstalled";
const PATCHED_FLAG = "__dualtranImageHookPatched";

function isValidToken(value) {
  return typeof value === "string" && value.length >= 8 && value.length <= 128;
}

export function installDualTranImageTranslationHook(win) {
  if (!win || typeof win !== "object") return null;
  try {
    if (win[INSTALLED_FLAG]) return win[INSTALLED_FLAG];
    win[INSTALLED_FLAG] = { installed: true };
  } catch (_) {
    return null;
  }

  const MARK = CANVAS_HOOK_GLOBAL;
  let enabled = false;
  let token = "";
  let canvasCounter = 0;
  const canvasIds = new WeakMap();
  const canvasRecords = new WeakMap();
  const bitmapSources = new WeakMap();

  function post(message) {
    try {
      if (typeof win.postMessage === "function") win.postMessage(message, "*");
    } catch (_) {
      /* posting must never break the host page */
    }
  }

  function onMessage(event) {
    try {
      const data = event && event.data;
      if (!data || typeof data !== "object" || data[MARK] !== 1) return;
      if (data.type === "enable" && isValidToken(data.token)) {
        token = data.token;
        enabled = true;
        post({ [MARK]: 1, token, type: "enabled" });
        return;
      }
      if (data.type === "disable" && typeof data.token === "string" && data.token === token) {
        enabled = false;
        token = "";
      }
    } catch (_) {
      /* ignore malformed messages */
    }
  }

  try {
    if (typeof win.addEventListener === "function") win.addEventListener("message", onMessage);
  } catch (_) {
    /* ignore */
  }

  function resolveSourceInfo(source) {
    if (!source || typeof source !== "object") return null;
    try {
      if (bitmapSources.has(source)) return bitmapSources.get(source);
    } catch (_) {
      /* ignore */
    }
    if (canvasRecords.has(source)) {
      const record = canvasRecords.get(source);
      if (record) return { url: record.url, width: record.imageWidth, height: record.imageHeight };
    }
    const tag = source.tagName || source.nodeName || "";
    const src =
      typeof source.currentSrc === "string" && source.currentSrc
        ? source.currentSrc
        : typeof source.src === "string"
          ? source.src
          : "";
    const isImageElement =
      tag === "IMG" || (win.HTMLImageElement && source instanceof win.HTMLImageElement);
    if (src && isImageElement) {
      return {
        url: src,
        width: Number(source.naturalWidth || source.width) || 0,
        height: Number(source.naturalHeight || source.height) || 0,
      };
    }
    return null;
  }

  function recordDraw(context, args) {
    if (!enabled || !token) return;
    const list = Array.prototype.slice.call(args || []);
    const source = list[0];
    const info = resolveSourceInfo(source);
    if (!info || !info.url) return;
    const canvas = context && context.canvas;
    if (!canvas) return;
    const canvasWidth = Number(canvas.width || 0);
    const canvasHeight = Number(canvas.height || 0);
    if (!(canvasWidth > 0) || !(canvasHeight > 0)) return;
    const normalizedArgs = normalizeDrawImageArgs(list.slice(1), info.width, info.height);
    if (!normalizedArgs) return;
    const record = normalizeCanvasDrawRecord({
      url: info.url,
      imageWidth: info.width || normalizedArgs.sWidth,
      imageHeight: info.height || normalizedArgs.sHeight,
      hasSourceRect: normalizedArgs.hasSourceRect,
      sx: normalizedArgs.sx,
      sy: normalizedArgs.sy,
      sWidth: normalizedArgs.sWidth,
      sHeight: normalizedArgs.sHeight,
      dx: normalizedArgs.dx,
      dy: normalizedArgs.dy,
      dWidth: normalizedArgs.dWidth,
      dHeight: normalizedArgs.dHeight,
      canvasWidth,
      canvasHeight,
      ts: Date.now(),
    });
    if (!record) return;
    try {
      canvasRecords.set(canvas, record);
    } catch (_) {
      /* ignore */
    }
    let canvasId = "";
    if (typeof canvas.getAttribute === "function" && typeof canvas.setAttribute === "function") {
      try {
        canvasId = canvas.getAttribute(CANVAS_RECORD_ID_ATTRIBUTE) || "";
        if (!canvasId) {
          canvasCounter += 1;
          canvasId = `c${canvasCounter}`;
          canvas.setAttribute(CANVAS_RECORD_ID_ATTRIBUTE, canvasId);
        }
        const encoded = encodeCanvasRecord(record);
        if (encoded) canvas.setAttribute(CANVAS_RECORD_ATTRIBUTE, encoded);
      } catch (_) {
        /* ignore attribute failures */
      }
    } else {
      try {
        canvasId = canvasIds.get(canvas) || "";
        if (!canvasId) {
          canvasCounter += 1;
          canvasId = `o${canvasCounter}`;
          canvasIds.set(canvas, canvasId);
        }
      } catch (_) {
        canvasId = "";
      }
    }
    post({ [MARK]: 1, token, type: "canvasDraw", canvasId, record });
  }

  function patchDrawImage(proto) {
    if (!proto || typeof proto.drawImage !== "function") return;
    const original = proto.drawImage;
    if (original[PATCHED_FLAG]) return;
    const wrapped = function dualtranDrawImage() {
      const result = original.apply(this, arguments);
      try {
        if (enabled) recordDraw(this, arguments);
      } catch (_) {
        /* recording must never break drawing */
      }
      return result;
    };
    try {
      wrapped[PATCHED_FLAG] = true;
      proto.drawImage = wrapped;
    } catch (_) {
      /* ignore frozen prototypes */
    }
  }

  try {
    patchDrawImage(win.CanvasRenderingContext2D && win.CanvasRenderingContext2D.prototype);
    patchDrawImage(
      win.OffscreenCanvasRenderingContext2D && win.OffscreenCanvasRenderingContext2D.prototype
    );
  } catch (_) {
    /* ignore */
  }

  try {
    const originalCreateImageBitmap =
      typeof win.createImageBitmap === "function" ? win.createImageBitmap : null;
    if (originalCreateImageBitmap && !originalCreateImageBitmap[PATCHED_FLAG]) {
      const wrapped = function dualtranCreateImageBitmap(source) {
        let info = null;
        try {
          info = enabled ? resolveSourceInfo(source) : null;
        } catch (_) {
          info = null;
        }
        const result = originalCreateImageBitmap.apply(this, arguments);
        try {
          if (info && result && typeof result.then === "function") {
            result.then((bitmap) => {
              try {
                if (bitmap && typeof bitmap === "object") bitmapSources.set(bitmap, info);
              } catch (_) {
                /* ignore */
              }
            });
          }
        } catch (_) {
          /* ignore */
        }
        return result;
      };
      wrapped[PATCHED_FLAG] = true;
      win.createImageBitmap = wrapped;
    }
  } catch (_) {
    /* ignore */
  }

  try {
    const proto = win.OffscreenCanvas && win.OffscreenCanvas.prototype;
    const original =
      proto && typeof proto.transferToImageBitmap === "function"
        ? proto.transferToImageBitmap
        : null;
    if (original && !original[PATCHED_FLAG]) {
      const wrapped = function dualtranTransferToImageBitmap() {
        const bitmap = original.apply(this, arguments);
        try {
          if (enabled) {
            const info = resolveSourceInfo(this);
            if (info && bitmap && typeof bitmap === "object") bitmapSources.set(bitmap, info);
          }
        } catch (_) {
          /* ignore */
        }
        return bitmap;
      };
      wrapped[PATCHED_FLAG] = true;
      proto.transferToImageBitmap = wrapped;
    }
  } catch (_) {
    /* ignore */
  }

  return { installed: true, onMessage };
}

try {
  if (typeof window !== "undefined" && window && typeof window.postMessage === "function") {
    installDualTranImageTranslationHook(window);
  }
} catch (_) {
  /* the hook must never break the host page */
}
