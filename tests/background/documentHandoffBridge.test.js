import { describe, expect, it, vi } from "vitest";
import "fake-indexeddb/auto";
import { saveHandoff } from "../../src/lib/documentHandoff.js";
import { openDocumentTranslationForTab, documentTranslationUrl } from "../../src/background/documentHandoffBridge.js";

describe("document handoff bridge", () => {
  it("opens the document translator for a PDF tab via handoff", async () => {
    const create = vi.fn(() => Promise.resolve({ id: 1 }));
    globalThis.chrome = {
      runtime: { getURL: (p) => `chrome-extension://x/${p}` },
      tabs: { create },
    };
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: true,
      blob: async () => new Blob([new Uint8Array([1, 2, 3])], { type: "application/pdf" }),
    })));
    await openDocumentTranslationForTab({ id: 1, url: "https://example.com/paper.pdf" });
    expect(create).toHaveBeenCalledWith({
      url: expect.stringMatching(/document\/document\.html\?handoff=/),
    });
    vi.unstubAllGlobals();
  });

  it("opens the document translator with a fetchFailed notice when the PDF cannot be fetched", async () => {
    const create = vi.fn(() => Promise.resolve({ id: 1 }));
    globalThis.chrome = {
      runtime: { getURL: (p) => `chrome-extension://x/${p}` },
      tabs: { create },
    };
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 403, blob: async () => new Blob([]) })));
    await openDocumentTranslationForTab({ id: 1, url: "https://example.com/paper.pdf" });
    expect(create).toHaveBeenCalledWith({ url: documentTranslationUrl({ notice: "fetchFailed" }) });
    vi.unstubAllGlobals();
  });

  it("saves a handoff through the port protocol", async () => {
    const posted = [];
    const messageListeners = [];
    const disconnectListeners = [];
    const port = {
      name: "document-handoff",
      postMessage: (msg) => posted.push(msg),
      onMessage: { addListener: (fn) => messageListeners.push(fn) },
      onDisconnect: { addListener: (fn) => disconnectListeners.push(fn) },
      disconnect: vi.fn(),
    };
    const { handleDocumentHandoffPort } = await import("../../src/background/documentHandoffBridge.js");
    handleDocumentHandoffPort(port);
    const listener = messageListeners[0];
    listener({ type: "start", name: "x.pdf" });
    listener({ type: "chunk", data: Buffer.from([1, 2, 3]).toString("base64") });
    await listener({ type: "end" });
    expect(posted[0].ok).toBe(true);
    expect(posted[0].id).toBeTruthy();
    const saved = await saveHandoff({ name: "y.pdf", blob: new Blob(["x"]) });
    expect(saved).toBeTruthy();
    void disconnectListeners;
  });
});
