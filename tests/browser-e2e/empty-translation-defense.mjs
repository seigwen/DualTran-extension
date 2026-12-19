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
 *      returns text: the translation renders, each probe is requested exactly
 *      twice (blank + retry), no error state.
 *   2. persistent blank — every answer is blank: the page reports the error
 *      state, no empty translation block is shown (newLine: the <translated>
 *      element stays display:none and the probe height is unchanged;
 *      replaceOriginal: the source text stays intact), the ⚠ indicator is
 *      present, and retries are bounded (each probe requested exactly 3 times:
 *      1 initial + 2 retries, then no further probe requests).
 *
 * Request accounting is scoped to the current phase's unique probe texts so
 * unrelated service-worker traffic (e.g. a straggler batch from a previous
 * phase) cannot make the assertions flaky.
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

function probeTexts(phase, token) {
  return Array.from(
    { length: PROBE_COUNT },
    (_, i) => `Show less ${phase} ${token} paragraph ${i + 1}.`
  );
}

/**
 * Count requests carrying this phase's probe texts (exact q match). Returns
 * the per-probe request count and the matched requests.
 */
function countProbeRequests(requests, expectedTexts) {
  const expected = new Set(expectedTexts);
  const matched = requests.filter(
    (request) =>
      Array.isArray(request.qs) && request.qs.some((q) => expected.has(q))
  );
  const perQ = {};
  for (const text of expectedTexts) {
    perQ[text] = matched.reduce(
      (count, request) => count + request.qs.filter((q) => q === text).length,
      0
    );
  }
  return { matched, perQ };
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
  const expectedTexts = probeTexts("retry", token);
  await page.goto(verifyPageUrl, { waitUntil: "domcontentloaded" });
  await waitForContentScriptInjected(serviceWorker, page.url());
  await waitForPageTranslatorReady(serviceWorker, page.url());
  await page.evaluate(
    ({ texts }) => {
      document.title = "";
      document.body.innerHTML = "";
      const main = document.createElement("main");
      main.id = "empty-probe";
      texts.forEach((text, index) => {
        const p = document.createElement("p");
        p.id = `probe-retry-${index + 1}`;
        p.textContent = text;
        main.appendChild(p);
      });
      document.body.appendChild(main);
    },
    { texts: expectedTexts }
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
  const { perQ } = countProbeRequests(requests, expectedTexts);
  assert(
    Object.values(perQ).every((count) => count === 2),
    `[${mode}] retry phase: each probe must be requested exactly twice ` +
      `(blank + retry), got ${JSON.stringify(perQ)}; ` +
      `all q=${JSON.stringify(requests.map((r) => r.qs))}`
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
  const expectedTexts = probeTexts("blank", token);
  await page.goto(verifyPageUrl, { waitUntil: "domcontentloaded" });
  await waitForContentScriptInjected(serviceWorker, page.url());
  await waitForPageTranslatorReady(serviceWorker, page.url());
  const beforeHeights = await page.evaluate(
    ({ texts }) => {
      document.title = "";
      document.body.innerHTML = "";
      const main = document.createElement("main");
      main.id = "empty-probe";
      texts.forEach((text, index) => {
        const p = document.createElement("p");
        p.id = `probe-blank-${index + 1}`;
        p.textContent = text;
        main.appendChild(p);
      });
      document.body.appendChild(main);
      return [...main.querySelectorAll("p")].map(
        (p) => p.getBoundingClientRect().height
      );
    },
    { texts: expectedTexts }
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
  const { perQ } = countProbeRequests(requests, expectedTexts);
  assert(
    Object.values(perQ).every((count) => count === 3),
    `[${mode}] blank phase: each probe must be requested exactly 3 times ` +
      `(1 initial + 2 bounded retries), got ${JSON.stringify(perQ)}; ` +
      `all q=${JSON.stringify(requests.map((r) => r.qs))}`
  );
  // No auto-hammer after the bounded retries settle.
  await page.waitForTimeout(1200);
  const requestsAfterWait = await readRequests(serviceWorker);
  const { perQ: perQAfterWait } = countProbeRequests(requestsAfterWait, expectedTexts);
  assert(
    Object.values(perQAfterWait).every((count) => count === 3),
    `[${mode}] blank phase: probe requests kept firing after the bounded retries ` +
      `(${JSON.stringify(perQ)} → ${JSON.stringify(perQAfterWait)})`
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
      await runRetryPhase(scope, mode, `${runToken}-${index}-retry`);
      await runBlankPhase(scope, mode, `${runToken}-${index}-blank`);
    });
  } finally {
    await removeGoogleMock(serviceWorker).catch(() => {});
  }
}
