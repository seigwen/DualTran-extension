/**
 * DualTran E2E — app-shell scroll preservation on translated pages.
 *
 * Reproduces fixed-height SPA shells (body overflow hidden/clip + inner
 * scroll container + sidebar text outside the scroller) where blindly setting
 * height:auto on every translated ancestor collapses the scroll container's
 * scroll range. After Google translation both wheel and keyboard scrolling
 * must still move the inner scroll container, while a genuinely height-clamped
 * card must still release its max-height.
 *
 * mode-symmetry-allow: height-limit release only runs in addTranslatedContent
 * (newLine); replaceOriginal has no unlimit-height ancestor path.
 *
 * @module scroll-shell
 */

import {
  waitForContentScriptInjected,
  waitForPageTranslatorReady,
  sendMessageToTab,
  assertNoDuplicateTranslationElements,
} from "./setup.mjs";

export const name = "scroll-shell";

/** Google translation only; the transport is mocked inside the service worker. */
export const needsMock = false;

/** Not in the smoke subset (layout + input-level scroll assertions). */
export const smoke = false;

async function installGoogleMock(serviceWorker) {
  await serviceWorker.evaluate(() => {
    if (!globalThis.__scrollShellOriginalFetch) {
      globalThis.__scrollShellOriginalFetch = globalThis.fetch;
    }
    globalThis.fetch = async (input, init) => {
      const url = typeof input === "string" ? input : (input?.url || "");
      if (!url.includes("translate.googleapis.com")) {
        return globalThis.__scrollShellOriginalFetch.call(globalThis, input, init);
      }
      const body = init?.body || "";
      const requestUrl = new URL(url);
      const qs = body
        ? new URLSearchParams(body).getAll("q")
        : requestUrl.searchParams.getAll("q");
      let payload;
      if (url.includes("/translate_a/t")) {
        payload = qs.map((q) => [`T:${q}`, "en"]);
      } else {
        payload = qs.map((q) => [[`T:${q}`, q, null, null, 10]]);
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
    if (globalThis.__scrollShellOriginalFetch) {
      globalThis.fetch = globalThis.__scrollShellOriginalFetch;
      delete globalThis.__scrollShellOriginalFetch;
    }
  });
}

async function measureLayout(page) {
  return page.evaluate(() => {
    const shell = document.getElementById("app-shell");
    const root = document.getElementById("root");
    const main = document.getElementById("main-content");
    const card = document.getElementById("clamped-card");
    return {
      innerHeight: window.innerHeight,
      shellHeight: shell.getBoundingClientRect().height,
      shellClasses: shell.className,
      rootClasses: root.className,
      mainClientHeight: main.clientHeight,
      mainScrollHeight: main.scrollHeight,
      mainOverflowY: getComputedStyle(main).overflowY,
      cardMaxHeight: getComputedStyle(card).maxHeight,
      cardHeight: card.getBoundingClientRect().height,
      translatedCount: document.querySelectorAll("translated").length,
      sidebarTranslated: !!document.querySelector("#sidebar-wrap translated"),
    };
  });
}

async function measureWheelScroll(page) {
  await page.bringToFront();
  const box = await page.locator("#main-content").boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.evaluate(() => {
    document.getElementById("main-content").scrollTop = 0;
  });
  await page.mouse.wheel(0, 500);
  await page.waitForTimeout(300);
  return await page.evaluate(() => document.getElementById("main-content").scrollTop);
}

async function measureKeyboardScroll(page) {
  await page.bringToFront();
  const box = await page.locator("#main-content").boundingBox();
  await page.evaluate(() => {
    document.getElementById("main-content").scrollTop = 0;
  });
  await page.mouse.click(box.x + 6, box.y + 6);
  await page.keyboard.press("PageDown");
  await page.waitForTimeout(400);
  return await page.evaluate(() => document.getElementById("main-content").scrollTop);
}

export async function run(scope) {
  const { page, serviceWorker, staticServer } = scope;
  const url = `${staticServer.baseUrl}/scroll-shell.html`;

  await page.goto(url, { waitUntil: "domcontentloaded" });
  await waitForContentScriptInjected(serviceWorker, page.url());
  await waitForPageTranslatorReady(serviceWorker, page.url());

  const before = await measureLayout(page);
  if (!(before.mainScrollHeight > before.mainClientHeight + 100)) {
    throw new Error(`fixture is not scrollable before translation: ${JSON.stringify(before)}`);
  }
  const wheelBefore = await measureWheelScroll(page);
  const keyboardBefore = await measureKeyboardScroll(page);
  if (!(wheelBefore > 0)) {
    throw new Error(`wheel did not scroll the main container before translation (scrollTop=${wheelBefore})`);
  }
  if (!(keyboardBefore > 0)) {
    throw new Error(`PageDown did not scroll the main container before translation (scrollTop=${keyboardBefore})`);
  }

  await installGoogleMock(serviceWorker);
  try {
    await sendMessageToTab(serviceWorker, page.url(), {
      action: "translatePage",
      targetLanguage: "fr",
    });

    await page.waitForFunction(
      () => {
        const main = document.getElementById("main-content");
        if (!main) return false;
        return main.querySelectorAll("translated").length >= 10 &&
          !!document.querySelector("#sidebar-wrap translated");
      },
      null,
      { timeout: 20000 }
    );

    await page.waitForTimeout(500);
    const after = await measureLayout(page);

    if (!after.sidebarTranslated) {
      throw new Error("sidebar text was not translated — the layout regression path did not run");
    }
    if (Math.abs(after.shellHeight - after.innerHeight) > 2) {
      throw new Error(
        `app shell grew past the viewport after translation: shellHeight=${after.shellHeight}, innerHeight=${after.innerHeight}`
      );
    }
    if (after.shellClasses.includes("unlimit-height") || after.rootClasses.includes("unlimit-height")) {
      throw new Error(
        `viewport shell received unlimit-height: shell="${after.shellClasses}", root="${after.rootClasses}"`
      );
    }
    if (!(after.mainScrollHeight > after.mainClientHeight + 100)) {
      throw new Error(
        `main container lost its scroll range after translation: clientHeight=${after.mainClientHeight}, scrollHeight=${after.mainScrollHeight}`
      );
    }
    if (after.cardMaxHeight !== "none" || !(after.cardHeight > 42)) {
      throw new Error(
        `clamped card was not released after translation: maxHeight=${after.cardMaxHeight}, height=${after.cardHeight}`
      );
    }

    const wheelAfter = await measureWheelScroll(page);
    const keyboardAfter = await measureKeyboardScroll(page);
    if (!(wheelAfter > 0)) {
      throw new Error(`wheel scrolling stopped after translation (scrollTop=${wheelAfter})`);
    }
    if (!(keyboardAfter > 0)) {
      throw new Error(`keyboard PageDown scrolling stopped after translation (scrollTop=${keyboardAfter})`);
    }

    await page.waitForTimeout(3000);
    await assertNoDuplicateTranslationElements(page);

    console.log(
      `  PASS — shell=${after.shellHeight}/${after.innerHeight}px, ` +
      `mainScroll=${after.mainScrollHeight}/${after.mainClientHeight}px, ` +
      `wheel ${wheelBefore}→${wheelAfter}, PageDown ${keyboardBefore}→${keyboardAfter}, ` +
      `card maxHeight=${after.cardMaxHeight}`
    );
  } finally {
    await removeGoogleMock(serviceWorker);
  }
}
