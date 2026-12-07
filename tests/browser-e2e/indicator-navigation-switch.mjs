/**
 * Plan 127 — navigation + engine-switch indicator quiescence.
 *
 * The user report involved Actions pages reached through back/forward and
 * Google↔AI switches, not a single static click. This scenario covers:
 *   - AI page translation on a Turbo-like SPA
 *   - SPA navigation (body element replacement) and back/forward
 *   - Google → AI switch while Google work may still be in flight
 *   - two tabs translating concurrently
 *
 * Every settled point goes through the plan-127 indicator audit.
 */

import {
  waitForContentScriptInjected,
  waitForPageTranslatorReady,
  assertTranslationQuiescence,
  readIndicatorAudit,
  assertUiStateMatchesEngine,
} from "./setup.mjs";

export const name = "indicator-navigation-switch";
export const needsMock = true;
export const smoke = false;
export const checksTranslation = true;

async function configureExtension(serviceWorker, mockServerConfig) {
  await serviceWorker.evaluate(
    async ({ apiBase }) => {
      await chrome.storage.local.set({
        targetLanguage: "fr",
        targetLanguages: ["fr", "en", "es"],
        whereToDisplayTranslatedText: "newLine",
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
    { apiBase: mockServerConfig.openRouterApiBase }
  );
}

async function clickFloating(page, id) {
  const clicked = await page.evaluate((buttonId) => {
    const host = document.getElementById("dualtran-floating-btn-host");
    const button = host?.shadowRoot?.getElementById(buttonId);
    if (!button) return false;
    button.click();
    return true;
  }, id);
  if (!clicked) throw new Error(`floating button not found: ${id}`);
}

async function waitForSpinnerOrTranslation(page, type = "ai", timeoutMs = 20_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const state = await page.evaluate((spinnerType) => ({
      spinners: document.querySelectorAll(
        `.dualtran-block-spinner[data-type="${spinnerType}"]`
      ).length,
      aiText: [...document.querySelectorAll(".dualtran-ai")].some(
        (node) => (node.textContent || "").trim().length > 0
      ),
    }), type);
    if (state.spinners > 0 || state.aiText) return state;
    await page.waitForTimeout(100);
  }
  throw new Error(`no ${type} spinner or AI text appeared within ${timeoutMs}ms`);
}

async function waitPageReady(scope, page) {
  await page.waitForTimeout(300);
  await waitForContentScriptInjected(scope.serviceWorker, page.url());
  await waitForPageTranslatorReady(scope.serviceWorker, page.url());
  await page.waitForFunction(
    () =>
      !!document
        .getElementById("dualtran-floating-btn-host")
        ?.shadowRoot?.getElementById("btnAi"),
    null,
    { timeout: 15_000 }
  );
}

/** Read the floating group's active highlight (navigation lint A3). */
async function getButtonHighlights(page) {
  return page.evaluate(() => {
    const root = document.getElementById("dualtran-floating-btn-host")?.shadowRoot;
    const active = (selector) =>
      !!root?.querySelector(`${selector}.dualtran-active, ${selector}[data-active="true"]`);
    const btn = (id) => root?.getElementById(id);
    return {
      original: !!btn("btnOriginal")?.classList.contains("dualtran-floating-btn-active"),
      google: !!btn("btnGoogle")?.classList.contains("dualtran-floating-btn-active"),
      ai: !!btn("btnAi")?.classList.contains("dualtran-floating-btn-active"),
      active,
    };
  });
}

export async function run(scope) {
  const { page, context, serviceWorker, spaSourceUrl, spaTargetUrl, testPageUrl, mockServerConfig, collector } = scope;
  collector.attachPage(page, name);
  collector.attachServiceWorker(serviceWorker);

  console.log("┌────────────────────────────────────────────────────┐");
  console.log("│ indicator-navigation-switch (plan 127)             │");
  console.log("└────────────────────────────────────────────────────┘");

  await configureExtension(serviceWorker, mockServerConfig);

  // ── 1) SPA forward + Google→AI switch ──
  await page.goto(spaSourceUrl, { waitUntil: "domcontentloaded" });
  await waitPageReady(scope, page);
  await clickFloating(page, "btnGoogle");
  await page.waitForTimeout(200);
  await clickFloating(page, "btnAi");
  await waitForSpinnerOrTranslation(page, "ai");
  await assertTranslationQuiescence(page, serviceWorker, "spa-source Google→AI");
  await assertUiStateMatchesEngine(page, serviceWorker, { expectTranslated: true });
  const sourceHighlights = await getButtonHighlights(page);
  if (!sourceHighlights.ai) {
    throw new Error(`spa-source: AI highlight missing after Google→AI: ${JSON.stringify(sourceHighlights)}`);
  }
  console.log("  PASS spa-source Google→AI");

  // ── 2) SPA navigation (body replacement) + translation ──
  await page.click("#test-link");
  await page.waitForURL("**/spa-target.html", { timeout: 15_000 });
  await waitPageReady(scope, page);
  await clickFloating(page, "btnAi");
  await waitForSpinnerOrTranslation(page, "ai");
  await assertTranslationQuiescence(page, serviceWorker, "spa-target navigation/AI");
  await assertUiStateMatchesEngine(page, serviceWorker, { expectTranslated: true });
  console.log("  PASS spa-target navigation/AI");

  // ── 3) back/forward round trip ──
  await page.goBack({ waitUntil: "domcontentloaded" });
  await waitPageReady(scope, page);
  await clickFloating(page, "btnAi");
  await waitForSpinnerOrTranslation(page, "ai");
  await assertTranslationQuiescence(page, serviceWorker, "spa back/AI");
  await assertUiStateMatchesEngine(page, serviceWorker, { expectTranslated: true });

  await page.goForward({ waitUntil: "domcontentloaded" });
  await waitPageReady(scope, page);
  await clickFloating(page, "btnAi");
  await waitForSpinnerOrTranslation(page, "ai");
  await assertTranslationQuiescence(page, serviceWorker, "spa forward/AI");
  await assertUiStateMatchesEngine(page, serviceWorker, { expectTranslated: true });
  console.log("  PASS spa back/forward/AI");

  // ── 4) two tabs concurrently ──
  const second = await context.newPage();
  collector.attachPage(second, `${name}/second-tab`);
  await second.goto(testPageUrl, { waitUntil: "domcontentloaded" });
  await waitPageReady(scope, second);
  await page.bringToFront();
  await clickFloating(page, "btnAi");
  await second.bringToFront();
  await clickFloating(second, "btnAi");
  await waitForSpinnerOrTranslation(page, "ai");
  await waitForSpinnerOrTranslation(second, "ai");
  await assertTranslationQuiescence(page, serviceWorker, "two-tab/first");
  await assertTranslationQuiescence(second, serviceWorker, "two-tab/second");
  console.log("  PASS two tabs");

  const firstAudit = await readIndicatorAudit(serviceWorker, page);
  const secondAudit = await readIndicatorAudit(serviceWorker, second);
  console.log(`  audits: first=${JSON.stringify(firstAudit)} second=${JSON.stringify(secondAudit)}`);
  await second.close();
}
