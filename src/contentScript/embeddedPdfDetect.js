/**
 * Embedded PDF detector (plan 180 P2) — shows a toast when a web page embeds
 * a PDF, with a button that fetches it locally and opens the document tab.
 */

import { getMessageWithFallback } from "./i18n.js";
import { DOCUMENT_HANDOFF_MAX_BYTES } from "../core/document/options.js";

const SEEN = new Set();
let toastEl = null;
let lastScan = 0;
let scheduled = false;

function isTopLevelPdf() {
  try {
    if (document.contentType === "application/pdf") return true;
    const path = location.pathname.toLowerCase();
    if (path.endsWith(".pdf")) return true;
  } catch (_) {
    // ignore
  }
  return false;
}

function findEmbeddedPdfUrl() {
  const candidates = [];
  for (const embed of Array.from(document.querySelectorAll('embed[type="application/pdf"], object[type="application/pdf"]'))) {
    const src = embed.getAttribute("src") || embed.getAttribute("data");
    if (src) candidates.push(src);
  }
  for (const frame of Array.from(document.querySelectorAll("iframe[src]"))) {
    const src = frame.getAttribute("src") || "";
    if (/\.pdf(?:$|[?#])/i.test(src)) candidates.push(src);
  }
  for (const link of Array.from(document.querySelectorAll('a[href$=".pdf"], a[href*=".pdf?"]'))) {
    void link;
    break;
  }
  for (const raw of candidates) {
    try {
      const absolute = new URL(raw, location.href).href;
      if (!SEEN.has(absolute)) return absolute;
    } catch (_) {
      // ignore invalid URLs
    }
  }
  return null;
}

function removeToast() {
  if (toastEl) {
    toastEl.remove();
    toastEl = null;
  }
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

function waitForPortReply(port) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error("handoff_timeout"));
    }, 30000);
    port.onMessage.addListener((message) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (message?.ok && message.id) resolve(message.id);
      else reject(new Error(message?.error || "handoff_failed"));
    });
    port.onDisconnect.addListener(() => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error("handoff_disconnected"));
    });
  });
}

function blobToBuffer(blob) {
  if (blob && typeof blob.arrayBuffer === "function") return blob.arrayBuffer();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

export async function handoffPdfUrl(url, name) {
  const response = await fetch(url, { credentials: "include" });
  if (!response.ok) throw new Error(`http_${response.status}`);
  const blob = await response.blob();
  if (blob.size > DOCUMENT_HANDOFF_MAX_BYTES) throw new Error("too_large");
  const buffer = await blobToBuffer(blob);
  const port = chrome.runtime.connect({ name: "document-handoff" });
  const replyPromise = waitForPortReply(port);
  port.postMessage({ type: "start", name: name || "document.pdf" });
  const chunkSize = 48 * 1024;
  const total = Math.ceil(buffer.byteLength / chunkSize);
  for (let i = 0; i < total; i += 1) {
    const slice = buffer.slice(i * chunkSize, (i + 1) * chunkSize);
    port.postMessage({ type: "chunk", data: arrayBufferToBase64(slice) });
  }
  port.postMessage({ type: "end" });
  const id = await replyPromise;
  try {
    port.disconnect();
  } catch (_) {
    // ignore
  }
  await new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage({ action: "openDocumentTranslationHandoff", handoffId: id }, () => resolve());
    } catch (_) {
      resolve();
    }
  });
  return id;
}

function showToastFor(url) {
  removeToast();
  const el = document.createElement("div");
  el.id = "dualtran-embedded-pdf-toast";
  el.style.cssText = [
    "position:fixed",
    "right:20px",
    "bottom:20px",
    "z-index:2147483646",
    "display:flex",
    "align-items:center",
    "gap:10px",
    "padding:12px 14px",
    "border-radius:10px",
    "background:#111827",
    "color:#fff",
    "font:13px/1.4 system-ui,-apple-system,sans-serif",
    "box-shadow:0 8px 24px rgba(0,0,0,.28)",
    "max-width:min(360px,90vw)",
  ].join(";");
  const text = document.createElement("span");
  text.textContent = getMessageWithFallback("documentEmbeddedPdfToast", "This page contains an embedded PDF. Translate it with DualTran?");
  const action = document.createElement("button");
  action.textContent = getMessageWithFallback("documentEmbeddedPdfAction", "Document translation");
  action.style.cssText = "border:0;border-radius:6px;padding:6px 10px;background:#2563eb;color:#fff;cursor:pointer;font:inherit;white-space:nowrap;";
  action.addEventListener("click", async () => {
    action.disabled = true;
    try {
      let name = "document.pdf";
      try {
        const parsed = new URL(url);
        const last = parsed.pathname.split("/").filter(Boolean).pop();
        if (last) name = decodeURIComponent(last);
        if (!/\.pdf$/i.test(name)) name = `${name}.pdf`;
      } catch (_) {
        // default
      }
      await handoffPdfUrl(url, name);
      removeToast();
    } catch (_) {
      try {
        chrome.runtime.sendMessage({ action: "openDocumentTranslationNotice", notice: "fetchFailed" }, () => {});
      } catch (_e) {
        // ignore
      }
      removeToast();
    }
  });
  const close = document.createElement("button");
  close.textContent = "×";
  close.setAttribute("aria-label", getMessageWithFallback("documentEmbeddedPdfClose", "Close"));
  close.style.cssText = "border:0;background:transparent;color:#9ca3af;cursor:pointer;font-size:16px;line-height:1;padding:0 2px;";
  close.addEventListener("click", () => {
    SEEN.add(url);
    removeToast();
  });
  el.appendChild(text);
  el.appendChild(action);
  el.appendChild(close);
  document.documentElement.appendChild(el);
  toastEl = el;
  SEEN.add(url);
}

function scan() {
  lastScan = Date.now();
  if (isTopLevelPdf()) return;
  const url = findEmbeddedPdfUrl();
  if (url) showToastFor(url);
}

function scheduleScan() {
  if (scheduled) return;
  scheduled = true;
  setTimeout(() => {
    scheduled = false;
    if (Date.now() - lastScan < 1000) return;
    scan();
  }, 800);
}

function init() {
  scan();
  try {
    const observer = new MutationObserver(() => scheduleScan());
    observer.observe(document.documentElement || document, { childList: true, subtree: true });
  } catch (_) {
    // ignore
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init, { once: true });
} else {
  init();
}
