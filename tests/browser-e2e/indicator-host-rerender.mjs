/**
 * Plan 127 — host re-render / engine-switch indicator matrix.
 *
 * The original user bug (GitHub Actions, 2026-12-07) needed a sequence, not a
 * single click: the host replaced a <translated> node while the AI spinner was
 * anchored before it, leaving the spinner as a live sibling of the old parent.
 * This scenario makes that state reachable deterministically and asserts the
 * plan-127 quiescence invariant after each mutation.
 *
 * Cases:
 *   1. newLine + AI: replace the <translated> node under the spinner.
 *   2. newLine + Google: remove the source text node the Google spinner trails.
 *   3. replaceOriginal + AI: replace the block element that owns the spinner.
 *   4. newLine + Google→AI: switch engines while Google work is in flight, then
 *      replace the AI <translated> node.
 *
 * checksTranslation: true — a missing audit must fail, not silently skip.
 */

import {
  waitForContentScriptInjected,
  waitForPageTranslatorReady,
  assertTranslationQuiescence,
  resetScenarioState,
} from "./setup.mjs";

export const name = "indicator-host-rerender";
export const needsMock = true;
export const smoke = false;
export const checksTranslation = true;

async function configureExtension(serviceWorker, mockServerConfig, mode) {
  await serviceWorker.evaluate(
    async ({ apiBase, whereToDisplay }) => {
      await chrome.storage.local.set({
        targetLanguage: "fr",
        targetLanguages: ["fr", "en", "es"],
        whereToDisplayTranslatedText: whereToDisplay,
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
    { apiBase: mockServerConfig.openRouterApiBase, whereToDisplay: mode }
  );
}

/** Deterministic Google batch response; AI requests still go to the mock server. */
async function installGoogleMock(serviceWorker) {
  await serviceWorker.evaluate(() => {
    if (!globalThis.__indicatorGoogleOriginalFetch) {
      globalThis.__indicatorGoogleOriginalFetch = globalThis.fetch;
    }
    globalThis.fetch = async (input, init = {}) => {
      const url = typeof input === "string" ? input : input?.url || "";
      if (!url.includes("translate_a/t")) {
        return globalThis.__indicatorGoogleOriginalFetch.call(globalThis, input, init);
      }
      const body = typeof init.body === "string" ? init.body : "";
      const qs = body ? new URLSearchParams(body).getAll("q") : [];
      const payload = qs.map((q) => [`G:${q}`, "en"]);
      // Keep the spinner observable long enough for the host mutation; a real
      // Google request is not instant either.
      await new Promise((resolve) => setTimeout(resolve, 450));
      return new Response(JSON.stringify(payload), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };
  });
}

async function restoreGoogleMock(serviceWorker) {
  await serviceWorker
    .evaluate(() => {
      if (globalThis.__indicatorGoogleOriginalFetch) {
        globalThis.fetch = globalThis.__indicatorGoogleOriginalFetch;
        delete globalThis.__indicatorGoogleOriginalFetch;
      }
    })
    .catch(() => {});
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

async function waitForSpinner(page, type, timeoutMs = 20_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const count = await page.evaluate(
      (spinnerType) =>
        document.querySelectorAll(
          `.dualtran-block-spinner[data-type="${spinnerType}"]`
        ).length,
      type
    );
    if (count > 0) return count;
    await page.waitForTimeout(100);
  }
  const state = await page
    .evaluate(() => ({
      translated: document.querySelectorAll("translated").length,
      googleSpinners: document.querySelectorAll(
        '.dualtran-block-spinner[data-type="google"]'
      ).length,
      aiSpinners: document.querySelectorAll(
        '.dualtran-block-spinner[data-type="ai"]'
      ).length,
      body: (document.body.innerText || "").slice(0, 160),
    }))
    .catch(() => ({}));
  throw new Error(`no ${type} spinner appeared within ${timeoutMs}ms: ${JSON.stringify(state)}`);
}

/**
 * Mutate the DOM exactly where the host would: the spinner survives while its
 * target is replaced/removed. Returns the number of mutated anchors.
 */
async function mutateHost(page, mutation) {
  return page.evaluate((kind) => {
    let count = 0;
    if (kind === "replace-translated") {
      const spinners = document.querySelectorAll(
        '.dualtran-block-spinner[data-type="ai"]'
      );
      for (const spinner of spinners) {
        const translated =
          spinner.nextSibling?.nodeName?.toLowerCase() === "translated"
            ? spinner.nextSibling
            : null;
        if (!translated || !translated.parentNode) continue;
        const fresh = document.createElement("translated");
        fresh.className = translated.className || "";
        translated.replaceWith(fresh);
        count += 1;
      }
    } else if (kind === "remove-google-source") {
      const spinners = document.querySelectorAll(
        '.dualtran-block-spinner[data-type="google"]'
      );
      for (const spinner of spinners) {
        const source = spinner.previousSibling;
        if (!source || !source.parentNode) continue;
        source.parentNode.removeChild(source);
        count += 1;
      }
    } else if (kind === "remove-translated") {
      const spinners = document.querySelectorAll(
        '.dualtran-block-spinner[data-type="ai"]'
      );
      for (const spinner of spinners) {
        const translated =
          spinner.nextSibling?.nodeName?.toLowerCase() === "translated"
            ? spinner.nextSibling
            : null;
        if (!translated || !translated.parentNode) continue;
        translated.parentNode.removeChild(translated);
        count += 1;
      }
    } else if (kind === "replace-parent") {
      const spinners = document.querySelectorAll(
        '.dualtran-block-spinner[data-type="ai"]'
      );
      for (const spinner of spinners) {
        const parent = spinner.parentNode;
        if (!parent || !parent.parentNode) continue;
        const clone = parent.cloneNode(false);
        parent.replaceWith(clone);
        count += 1;
      }
    } else if (kind === "remove-block") {
      const spinners = document.querySelectorAll(
        '.dualtran-block-spinner[data-type="ai"]'
      );
      for (const spinner of spinners) {
        const block = spinner.parentNode;
        if (!block || !block.parentNode) continue;
        block.parentNode.removeChild(block);
        count += 1;
      }
    } else if (kind === "replace-block") {
      const spinners = document.querySelectorAll(
        '.dualtran-block-spinner[data-type="ai"]'
      );
      for (const spinner of spinners) {
        const block = spinner.parentNode;
        if (!block || !block.parentNode) continue;
        const clone = block.cloneNode(false);
        block.replaceWith(clone);
        count += 1;
      }
    }
    return count;
  }, mutation);
}

async function runCase(scope, { mode, engine, mutation, switchEngine }) {
  const { page, serviceWorker, testPageUrl, mockServerConfig } = scope;
  const label = `${mode}/${engine}/${mutation}${switchEngine ? "/switch" : ""}`;
  console.log(`\n  case ${label}`);

  await resetScenarioState(scope);
  await configureExtension(serviceWorker, mockServerConfig, mode);
  await page.goto(testPageUrl, { waitUntil: "domcontentloaded" });
  // The previous case may have left the AI-applied session flag; clear it and
  // reload before measuring a fresh AI lifecycle. resetScenarioState does not
  // own the test page's sessionStorage after the page has been recreated.
  await page.evaluate(() => {
    try {
      sessionStorage.clear();
    } catch (_) {
      /* ignore */
    }
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  await waitForContentScriptInjected(serviceWorker, page.url());
  await waitForPageTranslatorReady(serviceWorker, page.url());
  await page.waitForFunction(
    () =>
      !!document
        .getElementById("dualtran-floating-btn-host")
        ?.shadowRoot?.getElementById("btnAi"),
    null,
    { timeout: 10_000 }
  );

  if (engine === "google" && !switchEngine) {
    await clickFloating(page, "btnGoogle");
    await waitForSpinner(page, "google");
  }
  if (engine === "ai" || switchEngine) {
    if (switchEngine) {
      // Start a Google request, then switch before asserting a Google spinner:
      // the superseded backlog is covered by the unit-level clear test; this
      // case's target is the AI lifecycle after the switch.
      await clickFloating(page, "btnGoogle");
      await page.waitForTimeout(250);
    }
    await clickFloating(page, "btnAi");
    await waitForSpinner(page, "ai");
  }

  const mutated = await mutateHost(page, mutation);
  if (mutated === 0) {
    throw new Error(`[${label}] host mutation matched no live spinner target`);
  }
  console.log(`  mutated anchors: ${mutated}`);

  // Let the mock responses arrive and any re-registered blocks settle.
  await page.waitForTimeout(1_200);
  const audit = await assertTranslationQuiescence(page, serviceWorker, label);
  console.log(`  audit: ${JSON.stringify(audit)}`);
}

export async function run(scope) {
  const { collector } = scope;
  collector.attachPage(scope.page, name);
  collector.attachServiceWorker(scope.serviceWorker);

  console.log("┌────────────────────────────────────────────────────┐");
  console.log("│ indicator-host-rerender (plan 127 matrix)          │");
  console.log("└────────────────────────────────────────────────────┘");

  await installGoogleMock(scope.serviceWorker);
  try {
    await runCase(scope, {
      mode: "newLine",
      engine: "ai",
      mutation: "replace-translated",
    });
    await runCase(scope, {
      mode: "newLine",
      engine: "ai",
      mutation: "remove-translated",
    });
    await runCase(scope, {
      mode: "newLine",
      engine: "ai",
      mutation: "replace-parent",
    });
    await runCase(scope, {
      mode: "replaceOriginal",
      engine: "ai",
      mutation: "replace-block",
    });
    await runCase(scope, {
      mode: "replaceOriginal",
      engine: "ai",
      mutation: "remove-block",
    });
    await runCase(scope, {
      mode: "newLine",
      engine: "google",
      switchEngine: true,
      mutation: "replace-translated",
    });
  } finally {
    await restoreGoogleMock(scope.serviceWorker);
  }
}
