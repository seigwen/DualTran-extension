"use strict";

import { createQueuePlayer } from "./audioQueue.js";

console.log("offscreen-audio.js is running");

// Shared queue logic lives in audioQueue.js (also used by the Firefox
// background-page fallback in textToSpeech.js). This file stays the thin
// message bridge for the Chrome offscreen document.
const player = createQueuePlayer({ createAudio: (src) => new Audio(src) });

// Lazy-loaded local OCR bundle (plan 152 P1). Kept out of this static script
// because offscreen-audio.js is copied verbatim (not webpack-bundled); the OCR
// bundle is a separate webpack entry with Tesseract.js included.
let ocrEnginePromise = null;

function loadOcrEngine() {
  if (!ocrEnginePromise) {
    ocrEnginePromise = import(chrome.runtime.getURL("background/offscreen-ocr.js"))
      .then(() => {
        const api = globalThis.__dualtranOffscreenOcr;
        if (!api || typeof api.createExtensionOcrEngine !== "function") {
          throw new Error("OCR bundle unavailable");
        }
        return api.createExtensionOcrEngine();
      })
      .catch((error) => {
        ocrEnginePromise = null;
        throw error;
      });
  }
  return ocrEnginePromise;
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.action === "offscreenPlay") {
    const { sources, requestId } = msg;
    player.playAll(sources, () => {
      chrome.runtime.sendMessage({ action: "offscreenAudioDone", requestId });
    });
    sendResponse();
    return true;
  }
  if (msg?.action === "offscreenStop") {
    player.stopAll();
    sendResponse();
  }
  if (msg?.action === "offscreenSetSpeed") {
    player.setSpeed(Number(msg.speed) || 1.0);
    sendResponse();
  }
  if (msg?.action === "offscreenPing") {
    sendResponse({ ok: true, pong: true });
    return true;
  }
  if (msg?.action === "imageOcrRecognizeOffscreen") {
    loadOcrEngine()
      .then((engine) =>
        engine.recognizeImage({
          base64: msg.base64,
          mediaType: msg.mediaType || "image/png",
        })
      )
      .then((result) => sendResponse(result))
      .catch((error) =>
        sendResponse({
          ok: false,
          error: "ocr_failed",
          message: String((error && error.message) || error || ""),
        })
      );
    return true;
  }
});
