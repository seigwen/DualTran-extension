/**
 * DualTran E2E — bilingual line-break layout (plan 145) + translated-block
 * layout guards (plan 141) under IT-parity block segmentation.
 *
 * Background: the Immersive Translate paragraph-boundary rule (`Dl`) treats a
 * node as a block boundary when its computed display is not inline-level.
 * Chromium blockifies grid items and flex items (`span` children of a grid /
 * flex container compute to `display:block`), so each grid/flex cell is its
 * own translation paragraph — a grid row with a title span and an id span
 * yields two independent field translations instead of one merged block.
 *
 * What this scenario locks:
 *
 *   - grid row cells: one block-form translation per field, staying inside its
 *     own cell (two cells => two translations, no direct <translated> on the
 *     grid row);
 *   - plan 141 guard: a block anchored directly on a grid container (text
 *     without a block-level child) is still relocated out of the grid into the
 *     surrounding block panel; the grid container keeps its height and the
 *     translation box takes the full panel width;
 *   - inline-flex button: flex-display anchors use the inline form in place
 *     (no <br>, two-NBSP gap, inline box); the host control keeps its 40px
 *     height;
 *   - sidebar-style flex link: the block-form translation stays inside the
 *     blockified label span (not appended to the link / flex container), the
 *     IT `Dl` paragraph-boundary rule;
 *   - horizontal flex row: block-form field translations sit inside their
 *     blockified flex-item spans (IT `always` parity), not as squeezed flex
 *     items of the row;
 *   - ordinary block paragraph: fit-content inline-block layout box inside
 *     the paragraph;
 *   - vertical flex card: field translation stays inside the card;
 *   - right-aligned flex row: block-form translation stays inside the row's
 *     link with the row font size;
 *   - tiny fixed icon box keeps its inline translation in place.
 *
 * @module translation-layout
 */

import {
  waitForContentScriptInjected,
  waitForPageTranslatorReady,
  sendMessageToTab,
  assertNoDuplicateTranslationElements,
  readStorage,
  writeStorage,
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
    const describe = (translated) => {
      const cs = translated ? getComputedStyle(translated) : null;
      const box = translated ? translated.querySelector(".dualtran-layout-box") : null;
      const boxStyle = box ? getComputedStyle(box) : null;
      const parent = translated ? translated.parentElement : null;
      return {
        hasTranslated: !!translated,
        translatedParent: parent
          ? `${parent.tagName}${parent.id ? `#${parent.id}` : ""}`
          : null,
        layout: translated ? translated.dataset.dualtranLayout || null : null,
        boxRect: rect(box),
        boxDisplay: boxStyle ? boxStyle.display : null,
        hasBr: translated ? !!translated.querySelector(".dualtran-layout-br") : false,
        hasGap: translated ? !!translated.querySelector(".dualtran-inline-gap") : false,
        fontSize: cs ? cs.fontSize : null,
        text: translated ? translated.innerText : null,
      };
    };
    const infos = (selector) => {
      const container = document.querySelector(selector);
      if (!container) return [];
      return [...container.querySelectorAll("translated")].map(describe);
    };
    const directInfos = (selector) => {
      const container = document.querySelector(selector);
      if (!container) return [];
      return [...container.querySelectorAll(":scope > translated")].map(describe);
    };
    const navButton = document.getElementById("nav-button");
    const navLink = document.getElementById("nav-link");
    const navLinkLabel = document.getElementById("nav-link-label");
    const tinyBox = document.getElementById("tiny-box");
    const gridRow = document.getElementById("grid-row");
    const gridDirect = document.getElementById("grid-direct");
    const contentsRow = document.getElementById("contents-row");
    const moreRow = document.getElementById("more-row");
    return {
      navPanel: infos("#nav-panel"),
      navButtonRect: rect(navButton),
      navButtonContainsTranslated: navButton.contains(navButton.querySelector("translated")),
      navLinkPanel: infos("#sidebar-link-panel"),
      navLinkDirectCount: navLink.querySelectorAll(":scope > translated").length,
      navLinkContainsTranslated: navLink.contains(navLink.querySelector("translated")),
      navLinkLabelContainsTranslated: navLinkLabel.contains(
        navLinkLabel.querySelector("translated")
      ),
      navLinkRect: rect(navLink),
      gridCells: infos("#grid-row"),
      gridRowRect: rect(gridRow),
      gridRowDirectCount: gridRow.querySelectorAll(":scope > translated").length,
      gridRowContainsTranslated: gridRow.contains(gridRow.querySelector("translated")),
      gridDirectPanel: infos("#grid-direct-panel"),
      gridDirectParent: gridDirect.parentElement
        ? `${gridDirect.parentElement.tagName}#${gridDirect.parentElement.id || ""}`
        : null,
      gridDirectRect: rect(gridDirect),
      gridDirectContainsTranslated: gridDirect.contains(gridDirect.querySelector("translated")),
      contentsPanel: infos("#contents-panel"),
      contentsRowRect: rect(contentsRow),
      contentsRowDirectCount: contentsRow.querySelectorAll(":scope > translated").length,
      contentsRowContainsTranslated: contentsRow.contains(contentsRow.querySelector("translated")),
      blockPara: infos("#block-para"),
      columnCard: infos("#column-card"),
      columnCardContainsTranslated: document
        .getElementById("column-card")
        .contains(document.getElementById("column-card").querySelector("translated")),
      tinyBox: infos("#tiny-box"),
      tinyBoxContainsTranslated: tinyBox.contains(tinyBox.querySelector("translated")),
      morePanel: infos("#more-panel"),
      moreRowContainsTranslated: moreRow.contains(moreRow.querySelector("translated")),
      translatedCount: document.querySelectorAll("translated").length,
      googleFilled: [...document.querySelectorAll("translated .dualtran-google")].filter(
        (s) => (s.textContent || "").trim().length > 0
      ).length,
    };
  });
}

function assertBlock(info, label, minWidth) {
  assert(info, `${label}: translated element missing`);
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
  assert(info, `${label}: translated element missing`);
  assert(info.layout === "inline", `${label}: expected inline layout, got "${info.layout}"`);
  assert(!info.hasBr, `${label}: inline form must not contain a <br>`);
  assert(info.hasGap, `${label}: inline form must contain the NBSP gap span`);
  assert(
    info.boxDisplay === "inline",
    `${label}: inline layout box must be display:inline, got "${info.boxDisplay}"`
  );
}

function assertSingle(infos, label) {
  assert(
    infos.length === 1,
    `${label}: expected exactly one translated block, got ${infos.length}`
  );
  return infos[0];
}

export async function run(scope) {
  const { page, serviceWorker, staticServer } = scope;
  const url = `${staticServer.baseUrl}/translation-layout.html`;

  // This scenario asserts the block-form (always-wrap) segmentation/layout;
  // pin the mode so a smart default cannot turn short field labels inline.
  const initialLineBreakMode = await readStorage(serviceWorker, "lineBreakMode");
  await writeStorage(serviceWorker, "lineBreakMode", "always");

  await page.goto(url, { waitUntil: "domcontentloaded" });
  await waitForContentScriptInjected(serviceWorker, page.url());
  await waitForPageTranslatorReady(serviceWorker, page.url());

  const before = await measure(page);
  assert(
    before.navButtonRect.h === 40,
    `fixture pre-check: nav button height should be 40px, got ${before.navButtonRect.h}`
  );
  assert(
    before.gridDirectRect.h === 24,
    `fixture pre-check: grid-direct height should be 24px, got ${before.gridDirectRect.h}`
  );
  assert(
    before.navLinkRect.h === 32,
    `fixture pre-check: sidebar link height should be 32px, got ${before.navLinkRect.h}`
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
        if (all.length < 11) return false;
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

    // 11 blocks: nav 1 + sidebar link 1 + grid cells 2 + grid-direct 1 +
    // contents cells 2 + block paragraph 1 + column card 1 + tiny box 1 +
    // more row 1.
    assert(
      after.translatedCount === 11 && after.googleFilled === 11,
      `expected 11 translated blocks with Google text, got translated=${after.translatedCount} filled=${after.googleFilled}`
    );

    // ── IT-parity segmentation: grid cells are independent field paragraphs ─
    assert(
      after.gridCells.length === 2,
      `grid row should split into 2 field translations (blockified grid-item spans), got ${after.gridCells.length}`
    );
    assert(
      after.gridRowDirectCount === 0,
      "grid row must not receive a direct <translated> (each cell is its own paragraph)"
    );
    assert(
      after.gridCells.every((cell) => cell.translatedParent === "SPAN"),
      `grid cell translations should live inside their cell span, got ${after.gridCells
        .map((c) => c.translatedParent)
        .join(", ")}`
    );
    for (const cell of after.gridCells) {
      assertBlock(cell, "grid cell", 120);
    }

    // ── Plan 141 guard: text anchored directly on a grid container ────────
    const gridDirect = assertSingle(after.gridDirectPanel, "grid-direct panel");
    assertBlock(gridDirect, "grid-direct", 288);
    assert(
      gridDirect.translatedParent === "DIV#grid-direct-panel",
      `grid-direct translation should be relocated into #grid-direct-panel, got ${gridDirect.translatedParent}`
    );
    assert(!after.gridDirectContainsTranslated, "grid-direct container should not keep its translation");
    assert(
      Math.abs(after.gridDirectRect.h - 24) < 0.5,
      `grid-direct container height changed after translation: ${after.gridDirectRect.h}`
    );

    // ── Plan 145 flex rule: inline-flex button keeps the inline form ─────
    const nav = assertSingle(after.navPanel, "nav panel");
    assertInlineForm(nav, "nav panel (inline-flex button)");
    assert(
      after.navButtonContainsTranslated,
      "inline-flex button translation should stay inline inside the control (Immersive Translate parity)"
    );
    assert(
      Math.abs(after.navButtonRect.h - 40) < 0.5,
      `inline-flex button height changed after translation: ${after.navButtonRect.h}`
    );
    assert(
      nav.fontSize === "12px",
      `nav translation should keep the source font size 12px, got ${nav.fontSize}`
    );

    // ── Sidebar-style flex link: translation stays inside the label span ──
    const navLink = assertSingle(after.navLinkPanel, "sidebar-style flex link");
    assertBlock(navLink, "sidebar-style flex link", 150);
    assert(
      after.navLinkDirectCount === 0,
      "sidebar flex link must not receive a direct <translated> (the label span is the paragraph)"
    );
    assert(
      navLink.translatedParent === "SPAN#nav-link-label",
      `sidebar label translation should live inside the label span, got ${navLink.translatedParent}`
    );
    assert(
      after.navLinkContainsTranslated && after.navLinkLabelContainsTranslated,
      "sidebar label translation should be contained by its label span in place"
    );

    // ── Horizontal flex row: block fields inside their blockified flex items ─
    assert(
      after.contentsPanel.length === 2,
      `flex row should split into 2 field translations, got ${after.contentsPanel.length}`
    );
    assert(
      after.contentsRowDirectCount === 0,
      "flex row must not receive a direct <translated> (each flex item is its own paragraph)"
    );
    assert(
      after.contentsPanel.every((cell) => cell.translatedParent === "SPAN"),
      `flex-row cell translations should live inside their cell span, got ${after.contentsPanel
        .map((c) => c.translatedParent)
        .join(", ")}`
    );
    for (const cell of after.contentsPanel) {
      assertBlock(cell, "contents row cell", 150);
    }

    // ── Ordinary block paragraph ──────────────────────────────────────────
    const blockPara = assertSingle(after.blockPara, "block paragraph");
    assertBlock(blockPara, "block paragraph", 300);
    assert(
      blockPara.translatedParent === "P#block-para",
      `ordinary block paragraph translation should stay inside its paragraph, got ${blockPara.translatedParent}`
    );

    // ── Vertical flex card: field translation stays inside the card ───────
    const columnCard = assertSingle(after.columnCard, "vertical flex card");
    assertBlock(columnCard, "vertical flex card", 200);
    assert(
      after.columnCardContainsTranslated,
      "vertical flex card translation should stay inside the card"
    );

    // ── Right-aligned flex row: block field inside the row link ───────────
    const more = assertSingle(after.morePanel, "right-aligned flex row panel");
    assertBlock(more, "right-aligned flex row", 300);
    assert(
      after.moreRowContainsTranslated,
      "right-aligned flex row translation should stay inside the row"
    );
    assert(
      more.fontSize === "12px",
      `more-row translation should keep the source font size 12px, got ${more.fontSize}`
    );

    // ── Tiny fixed icon box keeps its inline translation in place ─────────
    const tiny = assertSingle(after.tinyBox, "tiny fixed icon box");
    assertInlineForm(tiny, "tiny fixed icon box");
    assert(
      after.tinyBoxContainsTranslated,
      "tiny fixed icon box translation should stay in place (not relocated)"
    );

    await page.waitForTimeout(3000);
    await assertNoDuplicateTranslationElements(page);

    console.log(
      `  PASS — grid cells=${after.gridCells.length} (block), grid-direct box=${Math.round(
        gridDirect.boxRect.w
      )}px, blockPara box=${Math.round(blockPara.boxRect.w)}px, ` +
        `nav inline=${nav.layout}, contents=${after.contentsPanel.length} block cells, ` +
        `column=${columnCard.layout}, more=${more.layout}`
    );
  } finally {
    await removeGoogleMock(serviceWorker);
    if (initialLineBreakMode === null || initialLineBreakMode === undefined) {
      await serviceWorker.evaluate(async () => {
        await chrome.storage.local.remove("lineBreakMode");
      });
    } else {
      await writeStorage(serviceWorker, "lineBreakMode", initialLineBreakMode);
    }
  }
}
