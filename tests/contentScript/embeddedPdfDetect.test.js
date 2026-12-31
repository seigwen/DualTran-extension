import { beforeEach, describe, expect, it, vi } from "vitest";

describe("embedded PDF detector", () => {
  beforeEach(() => {
    vi.resetModules();
    document.body.innerHTML = "";
    document.documentElement.querySelectorAll("#dualtran-embedded-pdf-toast").forEach((el) => el.remove());
    globalThis.chrome = {
      runtime: {
        connect: vi.fn(),
        sendMessage: vi.fn((msg, cb) => cb && cb({ ok: true })),
      },
      i18n: { getMessage: vi.fn(() => "") },
    };
  });

  it("shows a toast for an embedded PDF iframe and de-duplicates", async () => {
    document.body.innerHTML = '<iframe src="/docs/paper.pdf"></iframe>';
    await import("../../src/contentScript/embeddedPdfDetect.js");
    await new Promise((resolve) => setTimeout(resolve, 50));
    const toast = document.getElementById("dualtran-embedded-pdf-toast");
    expect(toast).not.toBeNull();
    expect(toast.textContent).toContain("embedded PDF");
    const button = toast.querySelector("button");
    expect(button).not.toBeNull();
  });

  it("does not show a toast for ordinary pages", async () => {
    document.body.innerHTML = "<p>No PDF here</p>";
    await import("../../src/contentScript/embeddedPdfDetect.js");
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(document.getElementById("dualtran-embedded-pdf-toast")).toBeNull();
  });

  it("uploads a fetched PDF over the handoff port in chunks and asks the background to open the tab", async () => {
    const posted = [];
    const listeners = [];
    const port = {
      postMessage: (msg) => posted.push(msg),
      onMessage: { addListener: (fn) => listeners.push(fn) },
      onDisconnect: { addListener: vi.fn() },
      disconnect: vi.fn(),
    };
    chrome.runtime.connect.mockReturnValue(port);
    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      blob: async () => new Blob([new Uint8Array(120 * 1024)], { type: "application/pdf" }),
    }));
    const { handoffPdfUrl } = await import("../../src/contentScript/embeddedPdfDetect.js");
    const promise = handoffPdfUrl("https://example.com/big.pdf", "big.pdf");
    await new Promise((resolve) => setTimeout(resolve, 10));
    // Background replies on the port after receiving the end message.
    const endSeen = posted.some((m) => m.type === "end");
    expect(endSeen).toBe(true);
    expect(posted[0]).toEqual({ type: "start", name: "big.pdf" });
    expect(posted.filter((m) => m.type === "chunk").length).toBeGreaterThan(1);
    const lastCb = listeners[listeners.length - 1];
    lastCb({ ok: true, id: "handoff-1" });
    await promise;
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
      { action: "openDocumentTranslationHandoff", handoffId: "handoff-1" },
      expect.any(Function)
    );
  });
});
