/**
 * Plan 127 — real-site indicator canary.
 *
 * Google-only canary in scripts/real-site-verify.mjs is deliberately
 * independent; this script covers the AI side on a real host using the same
 * local aimock provider as E2E (no user API key needed).
 *
 * It is intentionally non-blocking: real-site DOM/network drift must not make
 * a PR red. The deterministic matrix in tests/browser-e2e/ is the blocking
 * gate; this is the early-warning alarm for real-host drift.
 *
 * Usage:
 *   xvfb-run -a node scripts/indicator-canary.mjs
 *   INDICATOR_CANARY_URL=https://github.com/obra/superpowers/actions?page=2
 */

import fs from "node:fs";
import path from "node:path";
import {
  launchExtensionBrowser,
  getExtensionServiceWorker,
  waitForTranslationQuiescence,
} from "../tests/browser-e2e/setup.mjs";
import { startMockServer } from "../tests/browser-e2e/setup.mjs";
import { resolveMockModeConfig } from "../tests/browser-e2e/browser-e2e-config.mjs";

const URL = process.env.INDICATOR_CANARY_URL || "https://github.com/obra/superpowers/actions?page=2";
const OUT = process.env.INDICATOR_CANARY_OUT || "/tmp/indicator-canary.json";
const evidence = {
  startedAt: new Date().toISOString(),
  url: URL,
  mode: "real-site + mock AI",
  blocked: null,
  error: null,
  audit: null,
  dom: null,
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let context;
let mock;

async function clickFloating(page, id) {
  return page.evaluate((buttonId) => {
    const host = document.getElementById("dualtran-floating-btn-host");
    const button = host?.shadowRoot?.getElementById(buttonId);
    if (!button) return false;
    button.click();
    return true;
  }, id);
}

async function main() {
  const projectRoot = process.cwd();
  const mockConfig = resolveMockModeConfig({ projectRoot });
  mock = await startMockServer(mockConfig);
  await sleep(1_000);

  context = await launchExtensionBrowser();
  const page = context.pages()[0] || (await context.newPage());
  const serviceWorker = await getExtensionServiceWorker(context, 30_000);

  await serviceWorker.evaluate(
    async ({ apiBase }) => {
      await chrome.storage.local.set({
        targetLanguage: "fr",
        targetLanguageTextTranslation: "fr",
        targetLanguages: ["fr", "en", "es"],
        aiProvider: "openrouter",
        apiKeyOpenRouter: "mock-openrouter-key",
        openRouterApiBase: apiBase,
        openRouterModel: "openai/gpt-4o-mini",
        autoImproveByAI: "no",
        aiImproveForLongerThan: 0,
        showFloatingBtn: "yes",
        translateDynamicallyCreatedContent: "yes",
      });
    },
    { apiBase: mockConfig.openRouterApiBase }
  );

  await page.bringToFront();
  await page.goto(URL, { waitUntil: "domcontentloaded", timeout: 90_000 });
  await page.waitForFunction(
    () =>
      !!document
        .getElementById("dualtran-floating-btn-host")
        ?.shadowRoot?.getElementById("btnAi"),
    null,
    { timeout: 30_000 }
  );

  // Google first, then AI: the reported user sequence.
  if (!(await clickFloating(page, "btnGoogle"))) throw new Error("Google button not found");
  await sleep(600);
  if (!(await clickFloating(page, "btnAi"))) throw new Error("AI button not found");

  await page.waitForFunction(
    () =>
      [...document.querySelectorAll(".dualtran-ai, .dualtran-aitranslatedtext-replacemode")].some(
        (node) => (node.textContent || "").trim().length > 0
      ),
    null,
    { timeout: 90_000 }
  );

  evidence.audit = await waitForTranslationQuiescence(page, serviceWorker, {
    timeoutMs: 30_000,
    stableMs: 1_500,
  });
  evidence.dom = await page.evaluate(() => ({
    loading: document.querySelectorAll(
      '.dualtran-block-indicator[data-state="loading"]'
    ).length,
    spinners: document.querySelectorAll(".dualtran-block-spinner").length,
    aiTextBlocks: [...document.querySelectorAll(".dualtran-ai")].filter(
      (node) => (node.textContent || "").trim().length > 0
    ).length,
    translated: document.querySelectorAll("translated").length,
  }));

  if (evidence.dom.loading > 0 || evidence.dom.spinners > 0) {
    throw new Error(`spinner still present: ${JSON.stringify(evidence.dom)}`);
  }
  if (evidence.audit.detachedTargets > 0 || evidence.audit.duplicates > 0) {
    throw new Error(`indicator audit not quiescent: ${JSON.stringify(evidence.audit)}`);
  }
  console.log("[indicator-canary] PASS", JSON.stringify(evidence));
}

try {
  await main();
} catch (error) {
  evidence.error = String(error?.stack || error);
  evidence.blocked = /Target page|net::ERR|Navigation timeout|ECONN|429/i.test(
    evidence.error
  )
    ? "host/network unavailable"
    : null;
  console.error("[indicator-canary] FAIL", evidence.error);
  process.exitCode = 1;
} finally {
  evidence.finishedAt = new Date().toISOString();
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(evidence, null, 2));
  console.log(`[indicator-canary] evidence: ${OUT}`);
  await context?.close().catch(() => {});
  mock?.kill?.();
}
