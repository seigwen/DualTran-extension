import twpConfig from "../lib/config.js";
import "../lib/i18n.js";
import { saveHandoff } from "../lib/documentHandoff.js";

const translateBtn = document.getElementById("docTranslateBtn");
const pleaseWait = document.getElementById("pleasewait");
const errorBox = document.getElementById("errorBox");
const openDocumentBtn = document.getElementById("openDocumentBtn");

function downloadDocument(url) {
  return new Promise((resolve, reject) => {
    try {
      const http = new XMLHttpRequest();
      http.open("get", url, true);
      http.responseType = "arraybuffer";
      http.onprogress = (e) => {
        if (e.lengthComputable) {
          const percentComplete = (e.loaded / e.total) * 100;
          pleaseWait.textContent = `${chrome.i18n.getMessage("msgPleaseWait")} ${percentComplete.toFixed(1)}%`;
        }
      };
      http.onload = () => resolve(http.response);
      http.onerror = (e) => reject(e);
      http.send();
    } catch (e) {
      reject(e);
    }
  });
}

function fileNameFromUrl(url) {
  try {
    const parsed = new URL(url);
    const last = parsed.pathname.split("/").filter(Boolean).pop();
    if (last) {
      const decoded = decodeURIComponent(last);
      return /\.pdf$/i.test(decoded) ? decoded : `${decoded}.pdf`;
    }
  } catch (_) {
    // ignore
  }
  return "document.pdf";
}

function showError() {
  pleaseWait.style.display = "none";
  translateBtn.style.display = "none";
  errorBox.style.display = "block";
  openDocumentBtn.style.display = "block";
}

openDocumentBtn.addEventListener("click", () => {
  chrome.tabs.create({ url: chrome.runtime.getURL("document/document.html") });
  window.close();
});

translateBtn.addEventListener("click", () => {
  translateBtn.disabled = true;
  pleaseWait.style.display = "block";
  errorBox.style.display = "none";
  chrome.tabs.query({ active: true, currentWindow: true }, async (tabs) => {
    try {
      const tab = tabs && tabs[0];
      const url = tab?.url || "";
      if (!url || !/^https?:/i.test(url)) {
        showError();
        return;
      }
      const data = await downloadDocument(url);
      const blob = new Blob([data], { type: "application/pdf" });
      const id = await saveHandoff({ name: fileNameFromUrl(url), type: "application/pdf", blob });
      pleaseWait.style.display = "none";
      chrome.tabs.create({ url: chrome.runtime.getURL("document/document.html") + "?handoff=" + encodeURIComponent(id) });
      window.close();
    } catch (_) {
      showError();
    }
  });
});

function disableDarkMode() {
  if (!document.querySelector("#lightModeElement")) {
    const el = document.createElement("style");
    el.setAttribute("id", "lightModeElement");
    el.setAttribute("rel", "stylesheet");
    el.textContent = `
        body { color: rgb(0, 0, 0); background-color: rgb(224, 224, 224); }
        .title { background-color: rgba(0, 0, 0, 0.2); }
        .hint { color: #4b5563; }
        `;
    document.head.appendChild(el);
  }
}

function enableDarkMode() {
  const el = document.querySelector("#lightModeElement");
  if (el) el.remove();
}

twpConfig.onReady(() => {
  switch (twpConfig.get("darkMode")) {
    case "auto":
      if (matchMedia("(prefers-color-scheme: dark)").matches) enableDarkMode();
      else disableDarkMode();
      break;
    case "yes":
      enableDarkMode();
      break;
    case "no":
      disableDarkMode();
      break;
  }
});
