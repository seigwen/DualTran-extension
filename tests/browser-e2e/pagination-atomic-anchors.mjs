/**
 * DualTran E2E — replaceOriginal + AI on a GitHub-style pagination (plan 179).
 *
 * Real-world report: on github.com/obra/superpowers/pulls, page 1 looked fine
 * (Google path, per-node), but after flipping pages the AI translation had
 * collapsed the pagination: the six inline-flex anchors (Previous / 1..4 /
 * Next) were ONE translation piece ("Previous1234Next"), so the AI result
 * cleared five links' text and wrote the merged string after the Next chevron
 * ("‹  … ›上一页1234下一页").
 *
 * What this scenario locks (fixture = live GitHub pagination DOM mirror):
 *   1. six anchors keep their own AI label (not one merged string);
 *   2. each anchor has exactly one replaceOriginal AI span (no duplicates);
 *   3. chevron/label order is preserved ("‹ 上一页", "下一页 ›");
 *   4. the pagination row stays a single 6-button row: heights 32, gaps 4px,
 *      no overlap, prev/next wide enough for chevron + label, current-page
 *      blue box survives;
 *   5. soak (3s) does not duplicate spans; cleanup leaves a clean page.
 *
 * The AI provider is an in-process mock HTTP server that answers each
 * <译泽 id> block with its own translated text (aimock's fixed reply cannot
 * map dynamic block ids). Google traffic is stubbed identity in the SW.
 *
 * @module pagination-atomic-anchors
 */

import http from "node:http";
import {
  waitForContentScriptInjected,
  waitForPageTranslatorReady,
  sendMessageToTab,
  readStorage,
  writeStorage,
} from "./setup.mjs";

export const name = "pagination-atomic-anchors";

/** No shared aimock needed: the AI mock server runs in-process. */
export const needsMock = false;

/** Not in the smoke subset (full AI stream + layout assertions). */
export const smoke = false;

const CONFIG_KEYS = [
  "targetLanguage",
  "targetLanguageTextTranslation",
  "targetLanguages",
  "whereToDisplayTranslatedText",
  "translateDynamicallyCreatedContent",
  "showOriginalTextWhenHovering",
  "aiProvider",
  "apiKeyOpenRouter",
  "openRouterApiBase",
  "openRouterModel",
  "aiImproveForLongerThan",
  "showFloatingBtn",
];

const EXPECTED_TEXTS = ["上一页", "1", "2", "3", "4", "下一页"];

function assert(condition, message) {
  if (!condition) throw new Error(`[pagination-atomic-anchors] ${message}`);
}

function mockTranslate(text) {
  const t = text.trim();
  if (t === "Previous") return "上一页";
  if (t === "Next") return "下一页";
  if (/^\d+$/.test(t)) return t;
  return "译文";
}

/**
 * Minimal OpenAI-compatible streaming mock that translates every
 * `<译泽 id="...">text</译泽>` block in the request independently.
 */
function startMockAiServer() {
  const requests = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      let payload = {};
      try {
        payload = JSON.parse(body);
      } catch (_) {
        payload = {};
      }
      requests.push({ url: req.url, payload });
      if (req.url.includes("/models")) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ data: [{ id: "mock-model" }] }));
        return;
      }
      const messages = Array.isArray(payload.messages) ? payload.messages : [];
      let userText = "";
      for (const message of messages) {
        if (message.role === "user" && typeof message.content === "string") {
          userText = message.content;
        }
      }
      const blocks = [
        ...userText.matchAll(/<译泽\s+id="([^"]+)">([\s\S]*?)<\/译泽>/g),
      ];
      const translated = blocks
        .map(([, id, text]) => `<译泽 id="${id}">${mockTranslate(text)}</译泽>`)
        .join("");

      const chunkOf = (content, finishReason = null) =>
        JSON.stringify({
          id: "chatcmpl-pagination-mock",
          object: "chat.completion.chunk",
          created: Math.floor(Date.now() / 1000),
          model: payload.model || "mock-model",
          choices: [
            {
              index: 0,
              delta: content === null ? {} : { content },
              finish_reason: finishReason,
            },
          ],
        });

      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      });
      const parts = translated.match(/[\s\S]{1,48}/g) || [""];
      for (const part of parts) {
        res.write(`data: ${chunkOf(part)}\n\n`);
      }
      res.write(`data: ${chunkOf(null, "stop")}\n\n`);
      res.write("data: [DONE]\n\n");
      res.end();
    });
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({
        url: `http://127.0.0.1:${port}`,
        requests,
        close: () => new Promise((done) => server.close(done)),
      });
    });
  });
}

async function waitForProviderMigration(serviceWorker) {
  await serviceWorker.evaluate(async () => {
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      const stored = await chrome.storage.local.get("registryMigrated");
      if (stored.registryMigrated === "true") return;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error("provider migration did not finish");
  });
}

async function installGoogleIdentityMock(serviceWorker) {
  await serviceWorker.evaluate(() => {
    if (!globalThis.__paginationMockOriginalFetch) {
      globalThis.__paginationMockOriginalFetch = globalThis.fetch;
    }
    globalThis.fetch = async (input, init) => {
      const url = typeof input === "string" ? input : (input?.url || "");
      if (!url.includes("translate.googleapis.com")) {
        return globalThis.__paginationMockOriginalFetch.call(
          globalThis,
          input,
          init
        );
      }
      const body = init?.body || "";
      const requestUrl = new URL(url);
      const qs = body
        ? new URLSearchParams(body).getAll("q")
        : requestUrl.searchParams.getAll("q");
      let payload;
      if (url.includes("/translate_a/t")) {
        payload = qs.map((q) => [q, "zh-CN"]);
      } else {
        const rows = qs.map((q) => [q, q, null, null, 10]);
        payload = [rows, null, "zh-CN"];
      }
      return new Response(JSON.stringify(payload), {
        status: 200,
        headers: { "content-type": "application/json; charset=utf-8" },
      });
    };
  });
}

async function removeGoogleIdentityMock(serviceWorker) {
  await serviceWorker.evaluate(() => {
    if (globalThis.__paginationMockOriginalFetch) {
      globalThis.fetch = globalThis.__paginationMockOriginalFetch;
      delete globalThis.__paginationMockOriginalFetch;
    }
  });
}

function measurePagination(page) {
  return page.evaluate(() => {
    const nav = document.querySelector('nav[aria-label="Pagination"]');
    if (!nav) return { missing: true };
    const navRect = nav.getBoundingClientRect();
    const anchors = [...nav.querySelectorAll("a")].map((a) => {
      const r = a.getBoundingClientRect();
      const cs = getComputedStyle(a);
      const span = a.querySelector(".dualtran-aitranslatedtext-replacemode");
      const svg = a.querySelector("svg");
      return {
        text: a.textContent.trim(),
        href: a.getAttribute("href"),
        ariaCurrent: a.getAttribute("aria-current"),
        bg: cs.backgroundColor,
        display: cs.display,
        rect: { x: r.x, y: r.y, w: r.width, h: r.height },
        spanCount: a.querySelectorAll(".dualtran-aitranslatedtext-replacemode").length,
        spanText: span ? span.textContent.trim() : null,
        spanBeforeSvg:
          span && svg
            ? !!(span.compareDocumentPosition(svg) & Node.DOCUMENT_POSITION_FOLLOWING)
            : null,
        svgBeforeSpan:
          span && svg
            ? !!(svg.compareDocumentPosition(span) & Node.DOCUMENT_POSITION_FOLLOWING)
            : null,
        svgCount: a.querySelectorAll("svg").length,
      };
    });
    return {
      missing: false,
      navRect: { x: navRect.x, y: navRect.y, w: navRect.width, h: navRect.height },
      anchors,
      totalSpans: nav.querySelectorAll(".dualtran-aitranslatedtext-replacemode").length,
      translatedCount: document.querySelectorAll("translated").length,
    };
  });
}

async function snapshotConfig(serviceWorker) {
  return serviceWorker.evaluate(async (keys) => {
    const out = {};
    for (const key of keys) {
      const stored = await chrome.storage.local.get(key);
      out[key] = Object.prototype.hasOwnProperty.call(stored, key)
        ? { present: true, value: stored[key] }
        : { present: false };
    }
    return out;
  }, CONFIG_KEYS);
}

async function restoreConfig(serviceWorker, saved) {
  await serviceWorker.evaluate(async (snapshot) => {
    const toSet = {};
    const toRemove = [];
    for (const [key, entry] of Object.entries(snapshot || {})) {
      if (entry.present) toSet[key] = entry.value;
      else toRemove.push(key);
    }
    if (Object.keys(toSet).length > 0) await chrome.storage.local.set(toSet);
    if (toRemove.length > 0) await chrome.storage.local.remove(toRemove);
  }, saved);
}

export async function run(scope) {
  const { page, serviceWorker, staticServer } = scope;
  const fixtureUrl = `${staticServer.baseUrl}/pagination-atomic-anchors.html`;
  const mockAi = await startMockAiServer();
  let savedConfig = null;

  try {
    await waitForProviderMigration(serviceWorker);
    savedConfig = await snapshotConfig(serviceWorker);

    await writeStorage(serviceWorker, "targetLanguage", "zh-CN");
    await writeStorage(serviceWorker, "targetLanguageTextTranslation", "zh-CN");
    await writeStorage(serviceWorker, "targetLanguages", ["zh-CN", "en"]);
    await writeStorage(serviceWorker, "whereToDisplayTranslatedText", "replaceOriginal");
    await writeStorage(serviceWorker, "translateDynamicallyCreatedContent", "yes");
    await writeStorage(serviceWorker, "showOriginalTextWhenHovering", "no");
    await writeStorage(serviceWorker, "aiProvider", "openrouter");
    await writeStorage(serviceWorker, "apiKeyOpenRouter", "mock-openrouter-key");
    await writeStorage(serviceWorker, "openRouterApiBase", `${mockAi.url}/v1`);
    await writeStorage(serviceWorker, "openRouterModel", "mock-model");
    await writeStorage(serviceWorker, "aiImproveForLongerThan", 0);
    await writeStorage(serviceWorker, "showFloatingBtn", "yes");

    await installGoogleIdentityMock(serviceWorker);

    // ── Baseline: untranslated GitHub-style pagination ────────────────
    await page.goto(fixtureUrl, { waitUntil: "domcontentloaded" });
    await waitForContentScriptInjected(serviceWorker, page.url());
    await waitForPageTranslatorReady(serviceWorker, page.url());
    const before = await measurePagination(page);
    assert(!before.missing, "fixture pagination nav missing");
    assert(
      before.anchors.length === 6,
      `expected 6 pagination anchors before translation, got ${before.anchors.length}`
    );
    assert(
      before.anchors.map((a) => a.text).join(",") === "Previous,1,2,3,4,Next",
      `unexpected baseline labels: ${JSON.stringify(before.anchors.map((a) => a.text))}`
    );

    // ── Trigger AI page translation via the floating button ──────────
    await page.waitForFunction(
      () => !!document.getElementById("dualtran-floating-btn-host")?.shadowRoot?.getElementById("btnAi"),
      null,
      { timeout: 15000 }
    );
    await page.evaluate(() => {
      document
        .getElementById("dualtran-floating-btn-host")
        .shadowRoot.getElementById("btnAi")
        .click();
    });

    // Every anchor must own a non-empty AI span (pre-fix: only Next does).
    await page.waitForFunction(
      () => {
        const anchors = [...document.querySelectorAll('nav[aria-label="Pagination"] a')];
        return (
          anchors.length === 6 &&
          anchors.every(
            (a) =>
              a
                .querySelector(".dualtran-aitranslatedtext-replacemode")
                ?.textContent.trim().length > 0
          )
        );
      },
      null,
      { timeout: 30000 }
    );
    await page.waitForTimeout(600);

    const after = await measurePagination(page);
    const afterTexts = after.anchors.map((a) => a.text);
    assert(
      afterTexts.join(",") === EXPECTED_TEXTS.join(","),
      `each anchor must keep its own AI label, got ${JSON.stringify(afterTexts)}`
    );
    assert(after.anchors.length === 6, `expected 6 anchors after AI, got ${after.anchors.length}`);
    assert(
      after.totalSpans === 6 && after.anchors.every((a) => a.spanCount === 1),
      `each anchor must own exactly one AI span (total ${after.totalSpans})`
    );
    assert(
      after.anchors.every((a, i) => a.spanText === EXPECTED_TEXTS[i]),
      `span texts must match their anchor labels: ${JSON.stringify(after.anchors.map((a) => a.spanText))}`
    );

    // Chevron/label order is preserved on both ends.
    const prev = after.anchors[0];
    const next = after.anchors[5];
    assert(prev.svgCount === 1 && prev.svgBeforeSpan === true, "Previous chevron must stay left of its label");
    assert(next.svgCount === 1 && next.spanBeforeSvg === true, "Next label must stay left of its chevron");

    // Layout: one compact row of six buttons, no collapse / wrap / overlap.
    const baseY = before.anchors[0].rect.y;
    for (let i = 0; i < after.anchors.length; i++) {
      const r = after.anchors[i].rect;
      assert(Math.abs(r.y - after.anchors[0].rect.y) <= 1, `anchor ${i} left the row (y=${r.y})`);
      assert(Math.abs(r.h - 32) <= 1, `anchor ${i} height ${r.h} != 32`);
      assert(r.w >= 31.5, `anchor ${i} collapsed width ${r.w}`);
      if (i > 0) {
        const prevRect = after.anchors[i - 1].rect;
        assert(
          r.x >= prevRect.x + prevRect.w - 0.5,
          `anchor ${i} overlaps anchor ${i - 1}`
        );
        const gap = r.x - (prevRect.x + prevRect.w);
        assert(gap <= 8, `anchor ${i} gap ${gap}px is not the 4px row rhythm`);
      }
    }
    assert(Math.abs(after.anchors[0].rect.y - baseY) <= 1, "pagination row moved");
    assert(
      after.anchors[0].rect.w >= 48 && after.anchors[5].rect.w >= 48,
      `prev/next must be wide enough for chevron + label (prev ${after.anchors[0].rect.w}, next ${after.anchors[5].rect.w})`
    );
    // Current page keeps its blue box + aria-current.
    const current = after.anchors[2];
    assert(current.ariaCurrent === "page", "aria-current page marker lost");
    assert(
      current.bg === "rgb(9, 105, 218)",
      `current page blue box lost (bg=${current.bg})`
    );
    assert(
      after.anchors.every((a, i) => a.href === before.anchors[i].href),
      "anchor hrefs must be untouched"
    );

    // Soak: no duplicate spans appear.
    await page.waitForTimeout(3000);
    const soaked = await measurePagination(page);
    assert(
      soaked.totalSpans === 6 && soaked.anchors.every((a) => a.spanCount === 1),
      `span count drifted during soak: ${soaked.totalSpans}`
    );
    assert(
      soaked.anchors.map((a) => a.text).join(",") === EXPECTED_TEXTS.join(","),
      `labels drifted during soak: ${JSON.stringify(soaked.anchors.map((a) => a.text))}`
    );

    // ── Self-cleanup + purity check on reload (#108 convention) ──────
    await sendMessageToTab(serviceWorker, page.url(), { action: "restorePage" }).catch(() => {});
    await page.waitForTimeout(300);
    await page.evaluate(() => {
      try {
        for (const key of Object.keys(sessionStorage)) {
          if (key.startsWith("dualtran:")) sessionStorage.removeItem(key);
        }
      } catch (_) {}
    });
    await page.goto(fixtureUrl, { waitUntil: "domcontentloaded" });
    await waitForContentScriptInjected(serviceWorker, page.url());
    const clean = await measurePagination(page);
    assert(
      clean.totalSpans === 0 && clean.translatedCount === 0,
      `page not clean after restore+reload (spans=${clean.totalSpans}, translated=${clean.translatedCount})`
    );
    assert(
      clean.anchors.map((a) => a.text).join(",") === "Previous,1,2,3,4,Next",
      `labels not restored cleanly: ${JSON.stringify(clean.anchors.map((a) => a.text))}`
    );
    console.log("[pagination-atomic-anchors] all assertions passed");
  } finally {
    await removeGoogleIdentityMock(serviceWorker).catch(() => {});
    if (savedConfig) await restoreConfig(serviceWorker, savedConfig).catch(() => {});
    await mockAi.close().catch(() => {});
  }
}
