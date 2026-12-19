/**
 * DualTran E2E — a blank Google translation is a failure, never a rendered
 * empty translation block (GitHub #259).
 *
 * Google's free batch endpoint intermittently answers HTTP 200 with an empty
 * row (`[[""]]`). Before this fix the blank row counted as a successful
 * translation: the page rendered an empty translation block (a phantom second
 * line — the "Show less / Afficher moins" visual-audit regression) and marked
 * the piece translated so it was never retried.
 *
 * The scenario drives the real content script against a service-worker fetch
 * mock of translate.googleapis.com for BOTH display modes:
 *
 *   1. retry heals — the first answer for each piece is blank, the retry
 *      returns text: the translation renders, exactly one retry request is
 *      issued (only the blank rows are re-requested), no error state.
 *   2. persistent blank — every answer is blank: the page reports the error
 *      state, no empty translation block is shown (newLine: the <translated>
 *      element stays display:none and the probe height is unchanged;
 *      replaceOriginal: the source text stays intact), the ⚠ indicator is
 *      present, and retries are bounded (1 initial attempt + 2 retries, then
 *      no further requests).
 *
 * @module empty-translation-defense
 */

import {
  waitForContentScriptInjected,
  waitForPageTranslatorReady,
  sendMessageToTab,
  forEachDisplayMode,
  assertNoDuplicateTranslationElements,
} from "./setup.mjs";

export const name = "empty-translation-defense";

/** The Google transport is mocked inside the service worker. */
export const needsMock = false;

/** Not in the smoke subset (two phases × both display modes). */
export const smoke = false;

const PROBE_COUNT = 2;

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

async function installGoogleMock(serviceWorker) {
  await serviceWorker.evaluate(() => {
    if (!globalThis.__emptyDefOriginalFetch) {
      globalThis.__emptyDefOriginalFetch = globalThis.fetch;
    }
    globalThis.__emptyDefMode = "retry";
    globalThis.__emptyDefSeen = new Set();
    globalThis.__emptyDefRequests = [];
    globalThis.fetch = async (input, init) => {
      const url = typeof input === "string" ? input : (input?.url || "");
      if (!url.includes("translate.googleapis.com")) {
        return globalThis.__emptyDefOriginalFetch.call(globalThis, input, init);
      }
      const body = init?.body || "";
      const requestUrl = new URL(url);
      const qs = body
        ? new URLSearchParams(body).getAll("q")
        : requestUrl.searchParams.getAll("q");
      globalThis.__emptyDefRequests.push({ qs, mode: globalThis.__emptyDefMode });
      const translate = (q) => {
        if (globalThis.__emptyDefMode === "blank") return "";
        if (!globalThis.__emptyDefSeen.has(q)) {
          globalThis.__emptyDefSeen.add(q);
          return "";
        }
        return `T:${q}`;
      };
      let payload;
      if (url.includes("/translate_a/t")) {
        payload = qs.map((q) => [translate(q), "en"]);
      } else {
        payload = qs.map((q) => [[translate(q), q, null, null, 10]]);
        payload = [payload[0] || [], null, "en"];
      }
      return new Response(JSON.stringify(payload), {
        status: 200,
        headers: { "content-type": "application/json; charset=utf-8" },
      });
    };
  });
}

async function removeGoogleMock(serviceWorker) {
  await serviceWorker.evaluate(() => {
    if (globalThis.__emptyDefOriginalFetch) {
      globalThis.fetch = globalThis.__emptyDefOriginalFetch;
      delete globalThis.__emptyDefOriginalFetch;
    }
    delete globalThis.__emptyDefRequests;
    delete globalThis.__emptyDefSeen;
    delete globalThis.__emptyDefMode;
  });
}

async function setGoogleMode(serviceWorker, mode) {
  await serviceWorker.evaluate((nextMode) => {
    globalThis.__emptyDefMode = nextMode;
    globalThis.__emptyDefSeen = new Set();
    globalThis.__emptyDefRequests = [];
  }, mode);
}

async function readRequests(serviceWorker) {
  return await serviceWorker.evaluate(() => globalThis.__emptyDefRequests || []);
}

async function waitForGoogleSettled(serviceWorker, tabUrl, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    last = await sendMessageToTab(serviceWorker, tabUrl, { action: "getFloatingUiState" });
    if (last && last.googleInFlight === false) return last;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(
    `Google pass did not settle within ${timeoutMs}ms: ${JSON.stringify(last)}`
  );
}

async function runRetryPhase(scope, mode, token) {
  const { page, serviceWorker, verifyPageUrl } = scope;
  await page.goto(verifyPageUrl, { waitUntil: "domcontentloaded" });
  await waitForContentScriptInjected(serviceWorker, page.url());
  await waitForPageTranslatorReady(serviceWorker, page.url());
  await page.evaluate(
    ({ runToken, count }) => {
      document.title = "";
      document.body.innerHTML = "";
      const main = document.createElement("main");
      main.id = "empty-probe";
      for (let i = 1; i <= count; i++) {
        const p = document.createElement("p");
        p.id = `probe-retry-${i}`;
        p.textContent = `Show less retry ${runToken} paragraph ${i}.`;
        main.appendChild(p);
      }
      document.body.appendChild(main);
    },
    { runToken: token, count: PROBE_COUNT }
  );
  await setGoogleMode(serviceWorker, "retry");

  await sendMessageToTab(serviceWorker, page.url(), {
    action: "translatePage",
    targetLanguage: "fr",
  });

  if (mode === "newLine") {
    await page.waitForFunction(
      (count) => {
        const main = document.getElementById("empty-probe");
        if (!main) return false;
        const spans = [...main.querySelectorAll("translated .dualtran-google")];
        return (
          spans.length >= count &&
          spans.every((span) => (span.textContent || "").trim().startsWith("T:"))
        );
      },
      PROBE_COUNT,
      { timeout: 20000 }
    );
  } else {
    await page.waitForFunction(
      (count) => {
        const main = document.getElementById("empty-probe");
        if (!main) return false;
        const paragraphs = [...main.querySelectorAll("p")];
        return (
          paragraphs.length >= count &&
          paragraphs.every((p) => (p.textContent || "").trim().startsWith("T:"))
        );
      },
      PROBE_COUNT,
      { timeout: 20000 }
    );
  }

  const floatingState = await waitForGoogleSettled(serviceWorker, page.url());
  assert(
    floatingState?.pageRenderState === "success",
    `[${mode}] retry phase: expected pageRenderState=success, got ${floatingState?.pageRenderState}`
  );

  const requests = await readRequests(serviceWorker);
  const retryQs = requests[requests.length - 1]?.qs || [];
  const initialQs = requests[0]?.qs || [];
  assert(
    requests.length === 2,
    `[${mode}] retry phase: expected 2 Google requests (blank + retry), got ${requests.length} ` +
      `(${requests.map((r) => r.qs.length).join("/")})`
  );
  assert(
    initialQs.length === PROBE_COUNT && retryQs.length === PROBE_COUNT,
    `[${mode}] retry phase: expected both probes in the initial and retry request, ` +
      `got initial=${initialQs.length} retry=${retryQs.length}`
  );
  assert(
    initialQs.every((q) => retryQs.includes(q)),
    `[${mode}] retry phase: the retry must re-request the blank rows`
  );

  const rendered = await page.evaluate(() => {
    const main = document.getElementById("empty-probe");
    const googleSpans = [...main.querySelectorAll(".dualtran-google")];
    const translatedEls = [...main.querySelectorAll("translated")];
    const paragraphs = [...main.querySelectorAll("p")];
    return {
      googleTexts: googleSpans.map((s) => (s.textContent || "").trim()),
      texts: paragraphs.map((p) => (p.textContent || "").trim()),
      translatedCount: translatedEls.length,
      visibleTranslated: translatedEls.filter(
        (el) => getComputedStyle(el).display !== "none" && el.getBoundingClientRect().height > 0
      ).length,
      errorIndicators: main.querySelectorAll(".dualtran-block-error").length,
    };
  });
  if (mode === "newLine") {
    assert(
      rendered.googleTexts.length >= PROBE_COUNT &&
        rendered.googleTexts.every((text) => text.startsWith("T:")),
      `[${mode}] retry phase: translations missing after retry: ${JSON.stringify(rendered.googleTexts)}`
    );
    assert(
      rendered.visibleTranslated >= PROBE_COUNT,
      `[${mode}] retry phase: expected ${PROBE_COUNT} visible translated blocks, got ${rendered.visibleTranslated}`
    );
  } else {
    assert(
      rendered.texts.length >= PROBE_COUNT &&
        rendered.texts.every((text) => text.startsWith("T:")),
      `[${mode}] retry phase: translations missing after retry: ${JSON.stringify(rendered.texts)}`
    );
    assert(
      rendered.visibleTranslated === 0,
      `[${mode}] retry phase: replaceOriginal must not show a <translated> block (got ${rendered.visibleTranslated})`
    );
  }
  assert(
    rendered.errorIndicators === 0,
    `[${mode}] retry phase: healed blank rows must not surface error indicators (got ${rendered.errorIndicators})`
  );
  await assertNoDuplicateTranslationElements(page);
  console.log(`  [${mode}] PASS — blank first answer healed by one retry`);
}

async function runBlankPhase(scope, mode, token) {
  const { page, serviceWorker, verifyPageUrl } = scope;
  await page.goto(verifyPageUrl, { waitUntil: "domcontentloaded" });
  await waitForContentScriptInjected(serviceWorker, page.url());
  await waitForPageTranslatorReady(serviceWorker, page.url());
  const beforeHeights = await page.evaluate(
    ({ runToken, count }) => {
      document.title = "";
      document.body.innerHTML = "";
      const main = document.createElement("main");
      main.id = "empty-probe";
      for (let i = 1; i <= count; i++) {
        const p = document.createElement("p");
        p.id = `probe-blank-${i}`;
        p.textContent = `Show less blank ${runToken} paragraph ${i}.`;
        main.appendChild(p);
      }
      document.body.appendChild(main);
      return [...main.querySelectorAll("p")].map(
        (p) => p.getBoundingClientRect().height
      );
    },
    { runToken: token, count: PROBE_COUNT }
  );
  await setGoogleMode(serviceWorker, "blank");

  await sendMessageToTab(serviceWorker, page.url(), {
    action: "translatePage",
    targetLanguage: "fr",
  });

  const floatingState = await waitForGoogleSettled(serviceWorker, page.url());
  assert(
    floatingState?.pageRenderState === "error",
    `[${mode}] blank phase: expected pageRenderState=error, got ${floatingState?.pageRenderState}`
  );

  const requests = await readRequests(serviceWorker);
  assert(
    requests.length === 3,
    `[${mode}] blank phase: expected 1 initial + 2 bounded retries = 3 Google requests, got ${requests.length}`
  );
  // No auto-hammer after the bounded retries settle.
  await page.waitForTimeout(1200);
  const requestsAfterWait = await readRequests(serviceWorker);
  assert(
    requestsAfterWait.length === requests.length,
    `[${mode}] blank phase: Google requests kept firing after the bounded retries (${requests.length} → ${requestsAfterWait.length})`
  );

  const state = await page.evaluate(() => {
    const main = document.getElementById("empty-probe");
    const paragraphs = [...main.querySelectorAll("p")];
    const translatedEls = [...main.querySelectorAll("translated")];
    return {
      heights: paragraphs.map((p) => p.getBoundingClientRect().height),
      texts: paragraphs.map((p) => p.textContent || ""),
      translatedCount: translatedEls.length,
      visibleTranslated: translatedEls.filter(
        (el) => getComputedStyle(el).display !== "none"
      ).length,
      emptyGoogleSpans: translatedEls.filter(
        (el) => (el.querySelector(".dualtran-google")?.textContent || "").trim() === ""
      ).length,
      errorIndicators: main.querySelectorAll(".dualtran-block-error").length,
      toast: (() => {
        const el = document.querySelector(".dualtran-toast");
        return el ? (el.textContent || "").trim() : "";
      })(),
    };
  });

  const heightDiffs = state.heights.map((h, i) => Math.abs(h - beforeHeights[i]));
  assert(
    heightDiffs.every((diff) => diff < 1),
    `[${mode}] blank phase: probe heights changed after the failed translation ` +
      `(before=${JSON.stringify(beforeHeights)} after=${JSON.stringify(state.heights)})`
  );
  assert(
    state.errorIndicators >= 1,
    `[${mode}] blank phase: expected a block ⚠ indicator, got ${state.errorIndicators}`
  );
  assert(
    state.toast.length > 0,
    `[${mode}] blank phase: expected a translation-failure toast`
  );

  if (mode === "newLine") {
    assert(
      state.translatedCount >= PROBE_COUNT,
      `[${mode}] blank phase: expected source-registered <translated> blocks, got ${state.translatedCount}`
    );
    assert(
      state.visibleTranslated === 0,
      `[${mode}] blank phase: an empty translation block is visible (${state.visibleTranslated} shown)`
    );
    assert(
      state.emptyGoogleSpans >= PROBE_COUNT,
      `[${mode}] blank phase: expected empty Google spans not rendered, got ${state.emptyGoogleSpans}`
    );
    assert(
      state.texts.every((text) => text.includes("Show less blank")),
      `[${mode}] blank phase: source text missing: ${JSON.stringify(state.texts)}`
    );
  } else {
    assert(
      state.visibleTranslated === 0,
      `[${mode}] blank phase: replaceOriginal must not show a <translated> block (got ${state.visibleTranslated})`
    );
    assert(
      state.texts.every((text) => text.includes("Show less blank")),
      `[${mode}] blank phase: a blank result overwrote the source text: ${JSON.stringify(state.texts)}`
    );
    assert(
      !state.texts.some((text) => text.trim().startsWith("T:")),
      `[${mode}] blank phase: blank result was rendered as a translation`
    );
  }
  await assertNoDuplicateTranslationElements(page);
  console.log(`  [${mode}] PASS — persistent blank surfaces error, no empty block`);
}

/**
 * Scenario entry.
 * @param {Object} scope
 */
export async function run(scope) {
  const { serviceWorker } = scope;
  await installGoogleMock(serviceWorker);
  const runToken = `t${Date.now().toString(36)}`;
  try {
    await forEachDisplayMode(scope, async (mode, index) => {
      await runRetryPhase(scope, mode, `${runToken}-${index}`);
      await runBlankPhase(scope, mode, `${runToken}-${index}`);
    });
  } finally {
    await removeGoogleMock(serviceWorker).catch(() => {});
  }
}
