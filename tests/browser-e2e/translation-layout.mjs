/**
 * DualTran E2E — translated blocks must not be squeezed by horizontal grid
 * containers (plan 141), while flex-display anchors follow the bilingual
 * line-break layout rules of plan 145 (inline form in place, same as
 * Immersive Translate).
 *
 * Reproduces the Paperclip dashboard layout fixture: a <translated> block
 * appended to an inline-flex button, a grid row, a right-aligned flex row, or
 * a nested flex row used to become a flex/grid item and get compressed into
 * the row's leftover width. After plan 145:
 *
 *   - grid anchors (display:grid) still use the block form and are relocated
 *     out of the compressing grid row into the surrounding block panel with a
 *     near-full available width; the grid row's size is untouched;
 *   - flex anchors (inline-flex button, row flex, column flex, nested flex)
 *     take the inline bilingual form in place (no <br>, two-NBSP gap, inline
 *     box), matching Immersive Translate's flex rule; the host control's size
 *     is unchanged;
 *   - ordinary block paragraphs stay inside their paragraph with a fit-content
 *     inline-block layout box;
 *   - tiny fixed icon boxes keep their translation in place (never relocated).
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

// Long translation so a block-form layout box fills the available width
// (fit-content shrinks for short translations).
const TRANSLATION_TEXT = "译文块布局验证".repeat(8);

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
      const box = translated ? translated.querySelector(".dualtran-layout-box") : null;
      const boxStyle = box ? getComputedStyle(box) : null;
      return {
        hasTranslated: !!translated,
        translatedParent: translated
          ? `${translated.parentElement.tagName}#${translated.parentElement.id || ""}`
          : null,
        layout: translated ? translated.dataset.dualtranLayout || null : null,
        parentIsContainer: translated ? translated.parentElement === container : false,
        translatedRect: rect(translated),
        // Plan 145: the block translation text lives in an inline-block layout
        // box (fit-content) inside an inline <translated> wrapper; measure the
        // box to prove the available width is not squeezed.
        boxRect: rect(box),
        boxDisplay: boxStyle ? boxStyle.display : null,
        hasBr: translated ? !!translated.querySelector(".dualtran-layout-br") : false,
        hasGap: translated ? !!translated.querySelector(".dualtran-inline-gap") : false,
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
      gridRowContainsTranslated: document
        .getElementById("grid-row")
        .contains(document.getElementById("grid-row").querySelector("translated")),
      contentsPanel: info("#contents-panel"),
      blockPara: info("#block-para"),
      columnCard: info("#column-card"),
      tinyBoxContainsTranslated: tinyBox.contains(tinyBox.querySelector("translated")),
      morePanel: info("#more-panel"),
      moreRowContainsTranslated: document
        .getElementById("more-row")
        .contains(document.getElementById("more-row").querySelector("translated")),
      translatedCount: document.querySelectorAll("translated").length,
      googleFilled: [...document.querySelectorAll("translated .dualtran-google")].filter(
        (s) => (s.textContent || "").trim().length > 0
      ).length,
    };
  });
}

function assertBlock(info, label, minWidth) {
  assert(info.hasTranslated, `${label}: translated element missing`);
  assert(info.layout === "block", `${label}: expected block layout, got "${info.layout}"`);
  assert(info.hasBr, `${label}: block form must contain <br class="dualtran-layout-br">`);
  assert(!info.hasGap, `${label}: block form must not contain the inline gap`);
  assert(
    info.boxDisplay === "inline-block",
    `${label}: layout box must be display:inline-block, got "${info.boxDisplay}"`
  );
  assert(
    info.boxRect.w >= minWidth,
    `${label}: translated layout box is squeezed (width=${info.boxRect.w}px, expected >= ${minWidth}px)`
  );
}

function assertInlineForm(info, label) {
  assert(info.hasTranslated, `${label}: translated element missing`);
  assert(info.layout === "inline", `${label}: expected inline layout, got "${info.layout}"`);
  assert(!info.hasBr, `${label}: inline form must not contain a <br>`);
  assert(info.hasGap, `${label}: inline form must contain the NBSP gap span`);
  assert(
    info.boxDisplay === "inline",
    `${label}: inline layout box must be display:inline, got "${info.boxDisplay}"`
  );
}

export async function run(scope) {
  const { page, serviceWorker, staticServer } = scope;
  const url = `${staticServer.baseUrl}/translation-layout.html`;

  await page.goto(url, { waitUntil: "domcontentloaded" });
  await waitForContentScriptInjected(serviceWorker, page.url());
  await waitForPageTranslatorReady(serviceWorker, page.url());

  const before = await measure(page);
  assert(
    before.navButtonRect.h === 40,
    `fixture pre-check: nav button height should be 40px, got ${before.navButtonRect.h}`
  );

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

    assert(
      after.translatedCount === 7 && after.googleFilled === 7,
      `expected 7 translated blocks with Google text, got translated=${after.translatedCount} filled=${after.googleFilled}`
    );

    // ── Plan 141 block-form protection: grid row ─────────────────────────
    assertBlock(after.gridPanel, "grid panel", 288);
    assert(
      after.gridPanel.parentIsContainer,
      "grid translation should become a child of the block panel"
    );
    assert(
      after.gridPanel.translatedParent === "DIV#grid-panel",
      `grid translation parent should be #grid-panel, got ${after.gridPanel.translatedParent}`
    );
    assert(!after.gridRowContainsTranslated, "translation should leave the grid row");
    assert(
      Math.abs(after.gridRowRect.h - 32) < 0.5,
      `grid row height changed after translation: ${after.gridRowRect.h}`
    );

    // ── Plan 141 block-form protection: ordinary block paragraph ─────────
    assertBlock(after.blockPara, "block paragraph", 300);
    assert(
      after.blockPara.parentIsContainer,
      "ordinary block paragraph translation should stay inside its paragraph"
    );

    // ── Plan 145 flex rule: flex anchors take the inline form in place ───
    assertInlineForm(after.navPanel, "nav panel (inline-flex button)");
    assert(
      after.navButtonContainsTranslated,
      "inline-flex button translation should stay inline inside the control (Immersive Translate parity)"
    );
    assert(
      Math.abs(after.navButtonRect.h - 40) < 0.5,
      `inline-flex button height changed after translation: ${after.navButtonRect.h}`
    );
    assert(
      after.navPanel.fontSize === "12px",
      `nav translation should keep the source font size 12px, got ${after.navPanel.fontSize}`
    );

    assertInlineForm(after.contentsPanel, "contents panel (display:contents flex row)");
    assert(
      after.contentsPanel.translatedParent === "DIV#contents-row",
      `contents-row translation should stay inside the flex row, got parent ${after.contentsPanel.translatedParent}`
    );

    assertInlineForm(after.columnCard, "vertical flex card");
    assert(
      after.columnCard.parentIsContainer,
      "vertical flex card translation should stay inside the card"
    );

    assertInlineForm(after.morePanel, "right-aligned flex row panel");
    assert(
      after.moreRowContainsTranslated,
      "right-aligned flex row translation should stay inline inside the row"
    );
    assert(
      after.morePanel.fontSize === "12px",
      `more-row translation should keep the source font size 12px, got ${after.morePanel.fontSize}`
    );

    assert(
      after.tinyBoxContainsTranslated,
      "tiny fixed icon box translation should stay in place (not relocated)"
    );

    await page.waitForTimeout(3000);
    await assertNoDuplicateTranslationElements(page);

    console.log(
      `  PASS — grid box=${Math.round(after.gridPanel.boxRect.w)}px, ` +
        `blockPara box=${Math.round(after.blockPara.boxRect.w)}px, ` +
        `flex inline: nav=${after.navPanel.layout}, contents=${after.contentsPanel.layout}, ` +
        `column=${after.columnCard.layout}, more=${after.morePanel.layout}`
    );
  } finally {
    await removeGoogleMock(serviceWorker);
  }
}
