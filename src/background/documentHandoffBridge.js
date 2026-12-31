/**
 * Background side of the document hand-off flow (plan 180 P1/P2):
 * - document-handoff port: content script uploads a fetched PDF in chunks
 * - openDocumentTranslationHandoff message: open the document tab
 * - openDocumentTranslationForTab: extension-icon menu entry for a PDF tab
 */

import { saveHandoff } from "../lib/documentHandoff.js";
import { DOCUMENT_HANDOFF_MAX_BYTES } from "../core/document/options.js";

function base64ToBytes(base64) {
  const binary = atob(String(base64 || ""));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function sanitizeName(name) {
  const raw = String(name || "document.pdf").split(/[\\/]/).pop() || "document.pdf";
  return raw.replace(/[<>:"|?*\u0000-\u001f]/g, "_").slice(0, 200);
}

export function handleDocumentHandoffPort(port) {
  if (!port || port.name !== "document-handoff") return;
  let meta = null;
  const chunks = [];
  let total = 0;
  let closed = false;
  const timer = setTimeout(() => {
    closed = true;
    try {
      port.disconnect();
    } catch (_) {
      // ignore
    }
  }, 30000);

  port.onDisconnect?.addListener(() => {
    closed = true;
    clearTimeout(timer);
  });

  port.onMessage?.addListener(async (message) => {
    if (closed || !message) return;
    try {
      if (!meta) {
        if (message.type !== "start") {
          port.postMessage({ ok: false, error: "bad_request" });
          return;
        }
        meta = { name: sanitizeName(message.name), type: "application/pdf" };
        return;
      }
      if (message.type === "chunk") {
        const bytes = base64ToBytes(message.data);
        total += bytes.byteLength;
        if (total > DOCUMENT_HANDOFF_MAX_BYTES) {
          closed = true;
          port.postMessage({ ok: false, error: "too_large" });
          try {
            port.disconnect();
          } catch (_) {
            // ignore
          }
          return;
        }
        chunks.push(bytes);
        return;
      }
      if (message.type === "end") {
        const blob = new Blob(chunks, { type: meta.type });
        const id = await saveHandoff({ name: meta.name, type: meta.type, blob });
        closed = true;
        clearTimeout(timer);
        port.postMessage({ ok: true, id });
      }
    } catch (error) {
      port.postMessage({ ok: false, error: String(error?.message || "handoff_failed") });
    }
  });
}

export function documentTranslationUrl(params = {}) {
  const query = new URLSearchParams(params).toString();
  return `${chrome.runtime.getURL("document/document.html")}${query ? `?${query}` : ""}`;
}

export async function openDocumentTranslationHandoff(handoffId) {
  if (!handoffId) return null;
  return chrome.tabs.create({ url: documentTranslationUrl({ handoff: handoffId }) });
}

export async function openDocumentTranslationForTab(tab) {
  const url = tab?.url || "";
  let name = "document.pdf";
  try {
    const parsed = new URL(url);
    const last = parsed.pathname.split("/").filter(Boolean).pop();
    if (last) name = sanitizeName(decodeURIComponent(last));
    if (!/\.pdf$/i.test(name)) name = `${name}.pdf`;
  } catch (_) {
    // keep default name
  }
  try {
    if (!/^https?:/i.test(url)) throw new Error("unsupported_url");
    const response = await fetch(url, { credentials: "include" });
    if (!response.ok) throw new Error(`http_${response.status}`);
    const blob = await response.blob();
    if (blob.size > DOCUMENT_HANDOFF_MAX_BYTES) throw new Error("too_large");
    const id = await saveHandoff({ name, type: "application/pdf", blob });
    return openDocumentTranslationHandoff(id);
  } catch (_) {
    return chrome.tabs.create({ url: documentTranslationUrl({ notice: "fetchFailed" }) });
  }
}

export function registerDocumentHandoffBridge() {
  try {
    chrome.runtime.onConnect?.addListener((port) => handleDocumentHandoffPort(port));
  } catch (_) {
    // ignore environments without runtime.onConnect (unit tests)
  }
  try {
    chrome.runtime.onMessage?.addListener((request, sender, sendResponse) => {
      if (request?.action === "openDocumentTranslationHandoff") {
        openDocumentTranslationHandoff(request.handoffId)
          .then(() => sendResponse?.({ ok: true }))
          .catch((error) => sendResponse?.({ ok: false, error: String(error?.message || error) }));
        return true;
      }
      if (request?.action === "openDocumentTranslationNotice") {
        chrome.tabs
          .create({ url: documentTranslationUrl({ notice: request.notice || "fetchFailed" }) })
          .then(() => sendResponse?.({ ok: true }))
          .catch((error) => sendResponse?.({ ok: false, error: String(error?.message || error) }));
        return true;
      }
      return false;
    });
  } catch (_) {
    // ignore
  }
}
