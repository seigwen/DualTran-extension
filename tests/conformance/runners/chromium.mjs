/**
 * Chromium runner for the conformance matrix (plan 84, P1).
 *
 * Playwright can see the extension's service worker (and therefore seed storage the same
 * way the extension itself reads it) and pierces open shadow roots, so this runner is the
 * simplest of the two.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright";

export const engine = "chromium";

/**
 * @param {{extensionDir: string, artifactsDir: string}} options
 */
export async function launch({ extensionDir, artifactsDir }) {
  fs.mkdirSync(artifactsDir, { recursive: true });
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "dualtran-conf-cr-"));
  const context = await chromium.launchPersistentContext(userDataDir, {
    headless: false,
    executablePath: process.env.DT_CHROME || undefined,
    viewport: { width: 1280, height: 800 },
    args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`, "--no-first-run"],
  });

  let [worker] = context.serviceWorkers();
  if (!worker) worker = await context.waitForEvent("serviceworker", { timeout: 20000 });
  const extensionId = new URL(worker.url()).host;

  const page = await context.newPage();
  page.setDefaultTimeout(20000);

  const api = {
    engine,
    context,
    page,
    extensionId,

    async setConfig(config) {
      await worker.evaluate((cfg) => chrome.storage.local.set(cfg), config);
      // Wait until the write is observable from the extension itself: a scenario that starts
      // before the service worker sees the config looks exactly like a broken AI path.
      // Use the promise form inside the worker: the callback form could stall while the
      // service worker was still starting, which read as "config not applied".
      //
      // Compare every key the scenario set, not one hard-coded field. Checking `aiProvider`
      // alone made every BASE_CONFIG scenario fail once the options page began persisting
      // `aiProvider: ""` at startup: the key was absent from the expected object, so the
      // comparison was `"" === undefined` on all 20 attempts — a config write that worked
      // was reported as rejected.
      const applied = await worker.evaluate(async (expected) => {
        const keys = Object.keys(expected);
        // Deep equality that ignores object key order: the extension rewrites nested objects
        // (providerConfigs) in its own order, which is not a failed write.
        const same = (a, b) => {
          if (a === b) return true;
          if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
          if (Array.isArray(a) !== Array.isArray(b)) return false;
          const aKeys = Object.keys(a);
          const bKeys = Object.keys(b);
          if (aKeys.length !== bKeys.length) return false;
          return aKeys.every((key) => Object.prototype.hasOwnProperty.call(b, key) && same(a[key], b[key]));
        };
        for (let attempt = 0; attempt < 20; attempt += 1) {
          await chrome.storage.local.set(expected);
          const got = await chrome.storage.local.get(keys);
          if (keys.every((key) => same(got[key], expected[key]))) return true;
          await new Promise((r) => setTimeout(r, 150));
        }
        return false;
      }, config);
      if (!applied) throw new Error("extension storage did not accept the scenario config");
      // Visiting the options page makes the extension's config observers fire, which is how
      // browser-e2e has always applied storage changes.
      await page.goto(`chrome-extension://${extensionId}/options/options.html`);
      await page.waitForTimeout(600);
    },

    async open(url) {
      await page.goto(url, { waitUntil: "domcontentloaded" });
    },

    async waitForFloating(timeout = 20000) {
      // The host is present but visually hidden until the panel is opened, so wait for
      // attachment, not visibility.
      await page.waitForSelector("#dualtran-floating-btn-host", { state: "attached", timeout });
    },

    /** Click a floating-button segment: "Google" or "Ai" (works on hidden/collapsed panels). */
    async clickFloating(kind) {
      const clicked = await page.evaluate((id) => {
        const host = document.getElementById("dualtran-floating-btn-host");
        const btn = host?.shadowRoot?.getElementById(id);
        if (!btn) return false;
        btn.click();
        return true;
      }, `btn${kind}`);
      if (!clicked) throw new Error(`floating button btn${kind} not found`);
    },

    /** Text of every injected translation node. */
    async translated() {
      return page.$$eval("translated", (nodes) => nodes.map((n) => n.textContent.trim()).filter(Boolean));
    },

    /**
     * Failure evidence assertions cannot express. Engine failures render as
     * `.dualtran-block-error` icons whose `title` is the raw error text (plan 118 P3);
     * a live spinner means the request was still in flight, which is a different bug
     * from "the engine answered 429".
     */
    async diagnostics() {
      return page.evaluate(() => {
        const errors = [];
        for (const node of document.querySelectorAll(".dualtran-block-error")) {
          const message = (node.getAttribute("title") || "").trim().slice(0, 200);
          const type = node.dataset.type || "";
          if (message && !errors.some((e) => e.type === type && e.message === message)) {
            errors.push({ type, message });
          }
        }
        return {
          url: location.href,
          visibility: document.visibilityState,
          readyState: document.readyState,
          translated: document.querySelectorAll("translated").length,
          spinners: document.querySelectorAll(".dualtran-block-spinner").length,
          errors: errors.slice(0, 5),
        };
      });
    },

    /** Raw shadow-root HTML — enough to assert on user-visible error text. */
    async floatingHtml() {
      return page.evaluate(() => {
        const host = document.getElementById("dualtran-floating-btn-host");
        return host?.shadowRoot?.innerHTML || "";
      });
    },

    /** Visible text of the floating panel (shadow root has no innerText on the host). */
    async floatingText() {
      return page.evaluate(() => {
        const host = document.getElementById("dualtran-floating-btn-host");
        const root = host?.shadowRoot;
        if (!root) return "";
        return Array.from(root.querySelectorAll("*"))
          .map((n) => n.getAttribute("title") || n.textContent || "")
          .filter(Boolean)
          .join("\n");
      });
    },

    async openOptions() {
      await page.goto(`chrome-extension://${extensionId}/options/options.html`);
    },

    /** Provider labels in the order the dropdown renders them. */
    async providerOrder() {
      return page.$$eval("#aiProvider option", (options) => options.map((o) => o.textContent.trim()));
    },

    async screenshot(name) {
      const file = path.join(artifactsDir, `${name}.png`);
      await page.screenshot({ path: file });
      return file;
    },

    async close() {
      await context.close();
    },
  };

  return api;
}
