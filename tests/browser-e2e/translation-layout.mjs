/**
 * DualTran E2E — translated blocks must not be squeezed by horizontal flex /
 * grid containers.
 *
 * Reproduces the Paperclip dashboard layout: a <translated> block appended to
 * an inline-flex button, a grid row, a right-aligned flex row, or a nested
 * flex row becomes a flex/grid item and is compressed into the row's leftover
 * width (a narrow column that wraps text one or two characters per line).
 * After translation the <translated> block must live in the surrounding block
 * flow with a near-full available width, while the original control's size is
 * untouched. Block paragraphs, vertical flex cards and tiny fixed icon boxes
 * must keep their translations in place.
 *
 * @module translation-layout
 */

import {
  waitForContentScriptInjected,
  waitForPageTranslatorReady,
  sendMessageToTab,
  assertNoDuplicateTranslationElements,
} from "./setup.mjs";

export const name = "translation-layout";

/** Google translation only; the transport is mocked inside the service worker. */
export const needsMock = false;

/** Not in the smoke subset (computed layout assertions). */
export const smoke = false;

const TRANSLATION_TEXT = "译文块布局验证";

async function installGoogleMock(serviceWorker) {
  await serviceWorker.evaluate((translation) => {
    if (!globalThis.__layoutOriginalFetch) {
      globalThis.__layoutOriginalFetch = globalThis.fetch;
    }
    globalThis.fetch = async (input, init) => {
      const url = typeof input === "string" ? input : (input?.url || "");
      if (!url.includes("translate.googleapis.com")) {
        return globalThis.__layoutOriginalFetch.call(globalThis, input, init);
      }
      const body = init?.body || "";
      const requestUrl = new URL(url);
      const qs = body
        ? new URLSearchParams(body).getAll("q")
        : requestUrl.searchParams.getAll("q");
      let payload;
      if (url.includes("/translate_a/t")) {
        payload = qs.map(() => [translation, "zh-CN"]);
      } else {
        payload = qs.map(() => [[translation, "x", null, null, 10]]);
        payload = [payload[0] || [], null, "zh-CN"];
      }
      return new Response(JSON.stringify(payload), {
        status: 200,
        headers: { "content-type": "application/json; charset=utf-8" },
      });
    };
  }, TRANSLATION_TEXT);
}

async function removeGoogleMock(serviceWorker) {
  await serviceWorker.evaluate(() => {
    if (globalThis.__layoutOriginalFetch) {
      globalThis.fetch = globalThis.__layoutOriginalFetch;
      delete globalThis.__layoutOriginalFetch;
    }
  });
}

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function measure(page) {
  return page.evaluate(() => {
    const rect = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height };
    };
    const info = (containerSel, translatedSel) => {
      const container = document.querySelector(containerSel);
      const translated = translatedSel
        ? container.querySelector(translatedSel)
        : container.querySelector("translated");
      const cs = translated ? getComputedStyle(translated) : null;
      return {
        hasTranslated: !!translated,
        parentIsContainer: translated ? translated.parentElement === container : false,
        translatedRect: rect(translated),
        containerRect: rect(container),
        fontSize: cs ? cs.fontSize : null,
        text: translated ? translated.innerText : null,
      };
    };
    const navButton = document.getElementById("nav-button");
    const tinyBox = document.getElementById("tiny-box");
    return {
      navPanel: info("#nav-panel"),
      navButtonRect: rect(navButton),
      navButtonContainsTranslated: navButton.contains(navButton.querySelector("translated")),
      gridPanel: info("#grid-panel"),
      gridRowRect: rect(document.getElementById("grid-row")),
      gridRowContainsTranslated: document.getElementById("grid-row").contains(document.getElementById("grid-row").querySelector("translated")),
      contentsPanel: info("#contents-panel"),
      blockPara: info("#block-para"),
      columnCard: info("#column-card"),
      tinyBoxContainsTranslated: tinyBox.contains(tinyBox.querySelector("translated")),
      morePanel: info("#more-panel"),
      moreRowContainsTranslated: document.getElementById("more-row").contains(document.getElementById("more-row").querySelector("translated")),
      translatedCount: document.querySelectorAll("translated").length,
      googleFilled: [...document.querySelectorAll("translated .dualtran-google")].filter((s) => (s.textContent || "").trim().length > 0).length,
    };
  });
}

function assertWide(info, label, minWidth) {
  assert(info.hasTranslated, `${label}: translated element missing`);
  assert(
    info.translatedRect.w >= minWidth,
    `${label}: translated block is squeezed (width=${info.translatedRect.w}px, expected >= ${minWidth}px)`
  );
}

export async function run(scope) {
  const { page, serviceWorker, staticServer } = scope;
  const url = `${staticServer.baseUrl}/translation-layout.html`;

  await page.goto(url, { waitUntil: "domcontentloaded" });
  await waitForContentScriptInjected(serviceWorker, page.url());
  await waitForPageTranslatorReady(serviceWorker, page.url());

  const before = await measure(page);
  assert(before.navButtonRect.h === 40, `fixture pre-check: nav button height should be 40px, got ${before.navButtonRect.h}`);

  await installGoogleMock(serviceWorker);
  try {
    await sendMessageToTab(serviceWorker, page.url(), {
      action: "translatePage",
      targetLanguage: "zh-CN",
    });

    await page.waitForFunction(
      () => {
        const all = [...document.querySelectorAll("translated")];
        if (all.length < 6) return false;
        return all.every((t) => {
          const g = t.querySelector(".dualtran-google");
          return g && (g.textContent || "").trim().length > 0;
        });
      },
      null,
      { timeout: 20000 }
    );
    await page.waitForTimeout(500);

    const after = await measure(page);

    assertWide(after.navPanel, "nav panel (inline-flex button)", 240);
    assert(!after.navButtonContainsTranslated, "translation should leave the inline-flex button");
    assert(
      after.navPanel.parentIsContainer,
      "translation should become a child of the block nav panel"
    );
    assert(
      Math.abs(after.navButtonRect.h - 40) < 0.5,
      `inline-flex button height changed after translation: ${after.navButtonRect.h}`
    );
    assert(
      after.navPanel.fontSize === "12px",
      `nav translation should keep the source font size 12px, got ${after.navPanel.fontSize}`
    );

    assertWide(after.gridPanel, "grid panel", 288);
    assert(!after.gridRowContainsTranslated, "translation should leave the grid row");
    assert(
      after.gridPanel.parentIsContainer,
      "grid translation should become a child of the block panel"
    );
    assert(
      Math.abs(after.gridRowRect.h - 32) < 0.5,
      `grid row height changed after translation: ${after.gridRowRect.h}`
    );

    assertWide(after.contentsPanel, "contents panel", 288);
    assert(
      after.contentsPanel.parentIsContainer,
      "display:contents + flex row translation should become a child of the block panel"
    );

    assertWide(after.blockPara, "block paragraph", 300);
    assert(
      after.blockPara.parentIsContainer,
      "ordinary block paragraph translation should stay inside its paragraph"
    );

    assertWide(after.columnCard, "vertical flex card", 190);
    assert(
      after.columnCard.hasTranslated,
      "vertical flex card translation should stay inside the card"
    );

    assert(
      after.tinyBoxContainsTranslated,
      "tiny fixed icon box translation should stay in place (not relocated)"
    );

    assertWide(after.morePanel, "right-aligned flex row panel", 288);
    assert(!after.moreRowContainsTranslated, "translation should leave the right-aligned flex row");
    assert(
      after.morePanel.parentIsContainer,
      "right-aligned flex row translation should become a child of the block panel"
    );
    assert(
      after.morePanel.fontSize === "12px",
      `more-row translation should keep the source font size 12px, got ${after.morePanel.fontSize}`
    );

    await page.waitForTimeout(3000);
    await assertNoDuplicateTranslationElements(page);

    console.log(
      `  PASS — nav=${Math.round(after.navPanel.translatedRect.w)}px, ` +
      `grid=${Math.round(after.gridPanel.translatedRect.w)}px, ` +
      `contents=${Math.round(after.contentsPanel.translatedRect.w)}px, ` +
      `blockPara=${Math.round(after.blockPara.translatedRect.w)}px, ` +
      `columnCard=${Math.round(after.columnCard.translatedRect.w)}px, ` +
      `more=${Math.round(after.morePanel.translatedRect.w)}px`
    );
  } finally {
    await removeGoogleMock(serviceWorker);
  }
}
