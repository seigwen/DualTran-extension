/**
 * DualTran E2E — Google batch request shape.
 *
 * Locks plan 126's core claim on the real content-script path: a 30-piece page
 * must be translated with multiple q parameters per HTTP request, not one
 * request per piece. The SW fetch patch returns a deterministic reply, so this
 * scenario never calls Google.
 *
 * Pre-fix RED: the old one-request-per-piece transport issues 30 requests; the
 * `requests <= 3` assertion fails.
 *
 * @module google-batch-request-shape
 */

import {
  waitForContentScriptInjected,
  waitForPageTranslatorReady,
  sendMessageToTab,
} from "./setup.mjs";

export const name = "google-batch-request-shape";

/** No AI needed; the Google transport is the observed channel. */
export const needsMock = false;

/** Not in the smoke subset (30-piece page + request accounting). */
export const smoke = false;

const PIECE_COUNT = 30;

async function installGoogleBatchMock(serviceWorker) {
  await serviceWorker.evaluate(() => {
    if (!globalThis.__googleBatchOriginalFetch) {
      globalThis.__googleBatchOriginalFetch = globalThis.fetch;
    }
    globalThis.__googleBatchRequests = [];
    globalThis.fetch = async (input, init) => {
      const url = typeof input === "string" ? input : (input?.url || "");
      if (!url.includes("translate.googleapis.com")) {
        return globalThis.__googleBatchOriginalFetch.call(globalThis, input, init);
      }

      const startedAt = Date.now();
      const body = init?.body || "";
      const requestUrl = new URL(url);
      const qs = body
        ? new URLSearchParams(body).getAll("q")
        : requestUrl.searchParams.getAll("q");
      const record = { url, body, qs, startedAt, endedAt: startedAt };
      globalThis.__googleBatchRequests.push(record);

      let payload;
      if (url.includes("/translate_a/t")) {
        payload = qs.map((q) => [`T:${q}`, "en"]);
      } else {
        // Pre-fix/client=gtx shape, used only for the RED calibration build.
        payload = qs.map((q) => [[`T:${q}`, q, null, null, 10]]);
        payload = [payload[0] || [], null, "en"];
      }

      const response = new Response(JSON.stringify(payload), {
        status: 200,
        headers: { "content-type": "application/json; charset=utf-8" },
      });
      record.endedAt = Date.now();
      return response;
    };
  });
}

async function removeGoogleBatchMock(serviceWorker) {
  await serviceWorker.evaluate(() => {
    if (globalThis.__googleBatchOriginalFetch) {
      globalThis.fetch = globalThis.__googleBatchOriginalFetch;
      delete globalThis.__googleBatchOriginalFetch;
    }
    delete globalThis.__googleBatchRequests;
  });
}

async function installProbePage(page) {
  await page.evaluate((count) => {
    document.title = "";
    document.body.innerHTML = "";
    const main = document.createElement("main");
    main.id = "batch-probe";
    for (let i = 0; i < count; i++) {
      const p = document.createElement("p");
      p.style.display = "flex";
      p.textContent = `Batch probe ${i}: unique sentence for request-shape accounting.`;
      main.appendChild(p);
    }
    document.body.appendChild(main);
  }, PIECE_COUNT);
}

async function readRequests(serviceWorker) {
  return await serviceWorker.evaluate(() => globalThis.__googleBatchRequests || []);
}

export async function run(scope) {
  const { page, serviceWorker, verifyPageUrl } = scope;

  await page.goto(verifyPageUrl, { waitUntil: "domcontentloaded" });
  await waitForContentScriptInjected(serviceWorker, page.url());
  await waitForPageTranslatorReady(serviceWorker, page.url());
  await installProbePage(page);
  await installGoogleBatchMock(serviceWorker);

  try {
    await sendMessageToTab(serviceWorker, page.url(), {
      action: "translatePage",
      targetLanguage: "fr",
    });

    await page.waitForFunction(
      (count) => {
        const main = document.getElementById("batch-probe");
        if (!main) return false;
        return main.querySelectorAll("translated").length >= count;
      },
      PIECE_COUNT,
      { timeout: 20000 }
    );

    await page.waitForFunction(() => {
      const main = document.getElementById("batch-probe");
      if (!main) return false;
      const translated = [...main.querySelectorAll("translated")];
      return (
        translated.length > 0 &&
        translated.every((el) =>
          (el.querySelector(".dualtran-google")?.textContent || "").startsWith("T:")
        )
      );
    }, { timeout: 20000 });

    const requests = await readRequests(serviceWorker);
    if (requests.length > 3) {
      throw new Error(`expected <=3 Google requests for ${PIECE_COUNT} pieces, got ${requests.length}`);
    }

    const totalQs = requests.reduce((sum, request) => sum + request.qs.length, 0);
    if (totalQs !== PIECE_COUNT) {
      throw new Error(`expected ${PIECE_COUNT} q parameters, got ${totalQs}`);
    }
    if (requests.length > 1 && !requests.some((request) => request.qs.length > 1)) {
      throw new Error("no request carried multiple q parameters");
    }

    const rendered = await page.evaluate((count) => {
      const main = document.getElementById("batch-probe");
      const translated = [...main.querySelectorAll("translated")];
      return translated
        .slice(0, count)
        .map((el) => (el.querySelector(".dualtran-google")?.textContent || "").trim());
    }, PIECE_COUNT);

    for (let i = 0; i < PIECE_COUNT; i++) {
      if (!rendered[i].startsWith("T:")) {
        throw new Error(`piece ${i} was not rendered: ${JSON.stringify(rendered[i])}`);
      }
    }

    const maxConcurrent = requests.reduce((max, request) => {
      const concurrent = requests.filter(
        (other) => other.startedAt <= request.startedAt && other.endedAt >= request.startedAt
      ).length;
      return Math.max(max, concurrent);
    }, 0);
    if (maxConcurrent > 2) {
      throw new Error(`Google gate exceeded 2 concurrent requests (${maxConcurrent})`);
    }

    console.log(
      `  PASS — ${PIECE_COUNT} pieces rendered through ${requests.length} request(s), ` +
      `q counts ${requests.map((request) => request.qs.length).join("/")}`
    );
  } finally {
    await removeGoogleBatchMock(serviceWorker);
  }
}
