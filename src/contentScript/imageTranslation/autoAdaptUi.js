/**
 * Auto-adapt manga UI helpers (plan 152 P2):
 *   - collect plain DOM facts for the pure detector (`core/autoAdapt.js`)
 *   - one-time Shadow-DOM confirmation banner (`.notranslate`)
 *   - per-session "ignore this site" store (sessionStorage, memory fallback)
 */

import { normalizeSiteHost } from "../../core/imageTranslation/options.js";

const PAGINATION_LABELS = new Set([
  "next",
  "prev",
  "previous",
  "next page",
  "prev page",
  "previous page",
  "next chapter",
  "previous chapter",
  "next episode",
  "previous episode",
  "\u4e0a\u4e00\u9875",
  "\u4e0b\u4e00\u9875",
  "\u4e0a\u4e00\u7ae0",
  "\u4e0b\u4e00\u7ae0",
  "\u524d\u3078",
  "\u6b21\u3078",
  "\u6b21\u306e\u30da\u30fc\u30b8",
  "\u524d\u306e\u30da\u30fc\u30b8",
  "\ub2e4\uc74c",
  "\uc774\uc804",
]);

const IGNORE_PREFIX = "dualtran:imageAutoAdapt:ignored:";
const LARGE_EDGE = 300;

function elementText(element) {
  if (!element || typeof element !== "object") return "";
  return String(element.textContent || "").trim().toLowerCase();
}

function hasPaginationControls(doc) {
  try {
    if (doc.querySelector('a[rel="next"], a[rel="prev"]')) return true;
    const controls = Array.from(doc.querySelectorAll("a, button")).slice(0, 400);
    for (const control of controls) {
      const aria = String(control.getAttribute("aria-label") || "").trim().toLowerCase();
      const title = String(control.getAttribute("title") || "").trim().toLowerCase();
      const text = elementText(control);
      for (const candidate of [aria, title, text]) {
        if (candidate && PAGINATION_LABELS.has(candidate)) return true;
      }
    }
  } catch (_) {
    /* ignore */
  }
  return false;
}

function largeCanvasInfo(doc) {
  let count = 0;
  let width = 0;
  let height = 0;
  try {
    for (const canvas of Array.from(doc.querySelectorAll("canvas"))) {
      const w = Number(canvas.width || canvas.getAttribute("width")) || 0;
      const h = Number(canvas.height || canvas.getAttribute("height")) || 0;
      if (w >= LARGE_EDGE && h >= LARGE_EDGE) {
        count += 1;
        if (!width) {
          width = w;
          height = h;
        }
      }
    }
  } catch (_) {
    /* ignore */
  }
  return { count, width, height };
}

function containerHint(doc, canvasInfo) {
  if (canvasInfo.count > 0) return "canvas";
  try {
    const main = doc.querySelector("main");
    if (main) {
      const images = Array.from(main.querySelectorAll("img"));
      if (
        images.some((img) => {
          const w = Number(img.naturalWidth || img.width) || 0;
          const h = Number(img.naturalHeight || img.height) || 0;
          return w >= LARGE_EDGE && h >= LARGE_EDGE;
        })
      ) {
        return "main img";
      }
    }
  } catch (_) {
    /* ignore */
  }
  return "img";
}

/** Collect the plain-data detection input for `detectMangaReader`. */
export function collectAutoAdaptInput({ document: doc, url = "" } = {}) {
  const source = doc || (typeof document !== "undefined" ? document : null);
  if (!source) {
    return {
      url,
      images: [],
      canvasCount: 0,
      canvasWidth: 0,
      canvasHeight: 0,
      hasPaginationControls: false,
      textLength: 0,
      containerSelector: "img",
    };
  }
  const images = Array.from(source.images || []).map((img) => ({
    width: Number(img.naturalWidth || img.width) || 0,
    height: Number(img.naturalHeight || img.height) || 0,
  }));
  const canvasInfo = largeCanvasInfo(source);
  const body = source.body;
  const rawText = body ? body.innerText || body.textContent || "" : "";
  const textLength = Math.min(100000, String(rawText).trim().length);
  return {
    url: String(url || ""),
    images,
    canvasCount: canvasInfo.count,
    canvasWidth: canvasInfo.width,
    canvasHeight: canvasInfo.height,
    hasPaginationControls: hasPaginationControls(source),
    textLength,
    containerSelector: containerHint(source, canvasInfo),
  };
}

/** One-time confirmation banner hosted in a `.notranslate` Shadow DOM root. */
export function createAutoAdaptBanner({
  document: doc,
  t = (key) => key,
  host = "",
  onConfirm = () => {},
  onDismiss = () => {},
} = {}) {
  const hostEl = doc.createElement("div");
  hostEl.id = "dualtran-image-auto-adapt-host";
  hostEl.className = "notranslate";
  hostEl.setAttribute("translate", "no");
  hostEl.style.cssText = [
    "position: fixed",
    "left: 50%",
    "bottom: 24px",
    "transform: translateX(-50%)",
    "z-index: 2147483646",
  ].join(";");
  const shadow = hostEl.attachShadow({ mode: "open" });
  const container = doc.createElement("div");
  container.setAttribute("data-dualtran-image-auto-adapt", "1");
  container.style.cssText = [
    "display: flex",
    "align-items: center",
    "gap: 10px",
    "padding: 10px 14px",
    "border-radius: 10px",
    "background: rgba(17, 24, 39, 0.96)",
    "color: #ffffff",
    "font: 13px/1.4 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif",
    "box-shadow: 0 10px 28px rgba(0, 0, 0, 0.32)",
    "max-width: min(520px, 92vw)",
  ].join(";");

  const textWrap = doc.createElement("div");
  textWrap.style.cssText = "display: flex; flex-direction: column; gap: 2px; min-width: 0;";
  const title = doc.createElement("strong");
  title.textContent = t("imageAutoAdaptBannerTitle");
  title.setAttribute("data-dualtran-auto-adapt-title", "1");
  const body = doc.createElement("span");
  body.textContent = t("imageAutoAdaptBannerBody", [String(host || "")]);
  body.style.cssText = "opacity: 0.85; font-size: 12px;";
  textWrap.append(title, body);

  function button(action, label, handler) {
    const el = doc.createElement("button");
    el.type = "button";
    el.setAttribute("data-action", action);
    el.textContent = label;
    el.style.cssText = [
      "all: initial",
      "font: 12px/1.2 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif",
      "color: #ffffff",
      "padding: 6px 10px",
      "border-radius: 6px",
      "cursor: pointer",
      "white-space: nowrap",
      action === "confirm" ? "background: #2563eb" : "background: rgba(255,255,255,0.14)",
    ].join(";");
    el.addEventListener("click", (event) => {
      if (event && typeof event.preventDefault === "function") event.preventDefault();
      if (event && typeof event.stopPropagation === "function") event.stopPropagation();
      handler();
    });
    return el;
  }

  container.append(
    textWrap,
    button("confirm", t("imageAutoAdaptConfirm"), onConfirm),
    button("dismiss", t("imageAutoAdaptDismiss"), onDismiss)
  );
  shadow.appendChild(container);
  const root = doc.documentElement || doc.body;
  if (root) root.appendChild(hostEl);

  function destroy() {
    if (hostEl.parentNode) hostEl.parentNode.removeChild(hostEl);
  }

  return { destroy, getHost: () => hostEl, isVisible: () => Boolean(hostEl.parentNode) };
}

/** Session-scoped ignore list (sessionStorage when available, memory otherwise). */
export function createAutoAdaptIgnoreStore({
  storage = typeof sessionStorage !== "undefined" ? sessionStorage : null,
  prefix = IGNORE_PREFIX,
} = {}) {
  const memory = new Set();
  return {
    isIgnored(hostname) {
      const host = normalizeSiteHost(hostname);
      if (!host) return false;
      if (memory.has(host)) return true;
      try {
        if (storage && typeof storage.getItem === "function") {
          return storage.getItem(prefix + host) === "1";
        }
      } catch (_) {
        /* ignore */
      }
      return false;
    },
    markIgnored(hostname) {
      const host = normalizeSiteHost(hostname);
      if (!host) return;
      memory.add(host);
      try {
        if (storage && typeof storage.setItem === "function") {
          storage.setItem(prefix + host, "1");
        }
      } catch (_) {
        /* ignore */
      }
    },
  };
}
