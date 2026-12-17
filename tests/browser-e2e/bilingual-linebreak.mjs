/**
 * DualTran E2E — bilingual line-break layout parity with Immersive Translate.
 *
 * Runs the deterministic matrix page `bilingual-linebreak.html` through two
 * rounds (plan 145 / DUAA-17):
 *
 *   1. lineBreakMode=always — every block uses the block form:
 *      <translated display:inline> → <br class="dualtran-layout-br"> +
 *      <span class="dualtran-layout-box" display:inline-block; margin:8px 0;
 *      padding:0>. Single-line paragraph with one-line translation is 64px
 *      (24 + 8 + 24 + 8); box width is fit-content (short translation shrinks,
 *      long translation fills the container); centered paragraphs center the
 *      shrunken box; styled paragraphs inherit font-size / line-height / color;
 *      flex-display anchors stay inline (no <br>).
 *
 *   2. lineBreakMode=smart — short paragraphs (2/3 words, 23 chars) render the
 *      inline form (no <br>, two-NBSP gap, inline box, container height
 *      unchanged); 4-word / 24-char / long paragraphs keep the block form;
 *      flex-display anchors stay inline.
 *
 * @module bilingual-linebreak
 */

import {
  waitForContentScriptInjected,
  waitForPageTranslatorReady,
  sendMessageToTab,
  writeStorage,
  readStorage,
  assertNoDuplicateTranslationElements,
} from "./setup.mjs";

export const name = "bilingual-linebreak";

/** Google translation only; the transport is mocked inside the service worker. */
export const needsMock = false;

/** Not in the smoke subset (computed layout assertions). */
export const smoke = false;

/** 17 pieces in the fixture (with-br splits into two pieces). */
const EXPECTED_TOTAL = 17;

const ALWAYS_BLOCK_IDS = [
  "short-2",
  "short-3",
  "char-23",
  "char-24",
  "word-4",
  "long-para",
  "h2-short",
  "h2-long",
  "centered",
  "styled",
  "li-short",
  "li-long",
  "with-br",
  "inline-block-box",
  "inline-tags",
];

const SMART_INLINE_IDS = [
  "short-2",
  "short-3",
  "char-23",
  "h2-short",
  "li-short",
  "with-br",
  "flex-row",
];

const SMART_BLOCK_IDS = [
  "char-24",
  "word-4",
  "long-para",
  "h2-long",
  "centered",
  "styled",
  "li-long",
  "inline-block-box",
  "inline-tags",
];

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

async function installGoogleMock(serviceWorker) {
  await serviceWorker.evaluate(() => {
    if (!globalThis.__linebreakOriginalFetch) {
      globalThis.__linebreakOriginalFetch = globalThis.fetch;
    }
    const SHORT = "短译文";
    const LONG = "这是一段用于验证双语对照排版的长中文译文内容".repeat(6);
    const CENTERED = "居中排列的较长中文译文文本内容展示测试";
    const translateFor = (q) => {
      const s = String(q ?? "");
      if (s.toLowerCase().includes("centered")) return CENTERED;
      if (s.length <= 30) return SHORT;
      return LONG;
    };
    globalThis.fetch = async (input, init) => {
      const url = typeof input === "string" ? input : (input?.url || "");
      if (!url.includes("translate.googleapis.com")) {
        return globalThis.__linebreakOriginalFetch.call(globalThis, input, init);
      }
      const body = init?.body || "";
      const requestUrl = new URL(url);
      const qs = body
        ? new URLSearchParams(body).getAll("q")
        : requestUrl.searchParams.getAll("q");
      let payload;
      if (url.includes("/translate_a/t")) {
        payload = qs.map((q) => [translateFor(q), "zh-CN"]);
      } else {
        payload = qs.map((q) => [[translateFor(q), "x", null, null, 10]]);
        payload = [payload[0] || [], null, "zh-CN"];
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
    if (globalThis.__linebreakOriginalFetch) {
      globalThis.fetch = globalThis.__linebreakOriginalFetch;
      delete globalThis.__linebreakOriginalFetch;
    }
  });
}

async function restoreStorage(serviceWorker, key, value) {
  if (value === null || value === undefined) {
    await serviceWorker.evaluate(async (k) => {
      await chrome.storage.local.remove(k);
    }, key);
  } else {
    await writeStorage(serviceWorker, key, value);
  }
}

function measure(page) {
  return page.evaluate(() => {
    const rect = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height };
    };
    const styleOf = (el) => {
      if (!el) return null;
      const cs = getComputedStyle(el);
      return {
        display: cs.display,
        marginTop: cs.marginTop,
        marginBottom: cs.marginBottom,
        paddingTop: cs.paddingTop,
        paddingRight: cs.paddingRight,
        paddingBottom: cs.paddingBottom,
        paddingLeft: cs.paddingLeft,
        fontSize: cs.fontSize,
        lineHeight: cs.lineHeight,
        color: cs.color,
        fontFamily: cs.fontFamily,
        textAlign: cs.textAlign,
      };
    };
    const infoById = (id) => {
      const container = document.getElementById(id);
      if (!container) return null;
      const translatedEls = [...container.querySelectorAll("translated")];
      return {
        containerRect: rect(container),
        containerStyle: styleOf(container),
        translatedCount: translatedEls.length,
        items: translatedEls.map((t) => {
          const box = t.querySelector(".dualtran-layout-box");
          const gap = t.querySelector(".dualtran-inline-gap");
          return {
            layout: t.dataset.dualtranLayout || null,
            inlineDisplay: t.style.display,
            parentIsContainer: t.parentElement === container,
            translatedStyle: styleOf(t),
            translatedRect: rect(t),
            boxRect: rect(box),
            boxStyle: styleOf(box),
            hasBr: !!t.querySelector(".dualtran-layout-br"),
            hasGap: !!gap,
            gapText: gap ? gap.textContent : null,
            googleText: (t.querySelector(".dualtran-google")?.textContent || "").trim(),
          };
        }),
      };
    };
    const ids = [
      "short-2",
      "short-3",
      "char-23",
      "char-24",
      "word-4",
      "long-para",
      "h2-short",
      "h2-long",
      "centered",
      "styled",
      "li-short",
      "li-long",
      "with-br",
      "flex-row",
      "inline-block-box",
      "inline-tags",
    ];
    const out = {};
    for (const id of ids) out[id] = infoById(id);
    out.totalTranslated = document.querySelectorAll("translated").length;
    return out;
  });
}

function assertBlockForm(item, label) {
  assert(item, `${label}: translated item missing`);
  assert(
    item.layout === "block",
    `${label}: expected block layout, got "${item.layout}"`
  );
  assert(
    item.parentIsContainer,
    `${label}: block form should stay inside its anchor container`
  );
  assert(item.hasBr, `${label}: block form must contain <br class="dualtran-layout-br">`);
  assert(!item.hasGap, `${label}: block form must not contain the inline gap`);
  assert(
    item.inlineDisplay === "inline",
    `${label}: <translated> inline style must be display:inline, got "${item.inlineDisplay}"`
  );
  assert(
    item.translatedStyle?.display === "inline",
    `${label}: computed <translated> display must be inline, got "${item.translatedStyle?.display}"`
  );
  assert(
    item.boxStyle?.display === "inline-block",
    `${label}: layout box must be display:inline-block, got "${item.boxStyle?.display}"`
  );
  assert(
    item.boxStyle?.marginTop === "8px" && item.boxStyle?.marginBottom === "8px",
    `${label}: layout box margins must be 8px/8px, got ${item.boxStyle?.marginTop}/${item.boxStyle?.marginBottom}`
  );
  assert(
    item.boxStyle?.paddingTop === "0px" &&
      item.boxStyle?.paddingBottom === "0px" &&
      item.boxStyle?.paddingLeft === "0px" &&
      item.boxStyle?.paddingRight === "0px",
    `${label}: layout box padding must be 0, got ${JSON.stringify(item.boxStyle)}`
  );
}

function assertInlineForm(item, label, { flexAnchor = false } = {}) {
  assert(item, `${label}: translated item missing`);
  assert(
    item.layout === "inline",
    `${label}: expected inline layout, got "${item.layout}"`
  );
  assert(!item.hasBr, `${label}: inline form must not contain a <br>`);
  assert(item.hasGap, `${label}: inline form must contain the NBSP gap span`);
  assert(
    item.gapText === "\u00a0\u00a0",
    `${label}: inline gap must be two NBSP characters, got ${JSON.stringify(item.gapText)}`
  );
  assert(
    item.inlineDisplay === "inline",
    `${label}: <translated> inline style must be display:inline, got "${item.inlineDisplay}"`
  );
  // Children of a flex container are blockified by CSS: the inline style stays
  // "inline" but the computed display becomes "block". Everywhere else the
  // computed display must remain inline.
  if (flexAnchor) {
    assert(
      ["inline", "block"].includes(item.translatedStyle?.display),
      `${label}: blockified flex item display unexpected: "${item.translatedStyle?.display}"`
    );
  } else {
    assert(
      item.translatedStyle?.display === "inline",
      `${label}: computed <translated> display must be inline, got "${item.translatedStyle?.display}"`
    );
  }
  assert(
    item.boxStyle?.display === "inline",
    `${label}: inline layout box must be display:inline, got "${item.boxStyle?.display}"`
  );
  assert(
    item.boxStyle?.marginTop === "0px" && item.boxStyle?.marginBottom === "0px",
    `${label}: inline layout box must have no vertical margin, got ${item.boxStyle?.marginTop}/${item.boxStyle?.marginBottom}`
  );
}

function assertBlockIds(measurements, ids, label) {
  for (const id of ids) {
    const info = measurements[id];
    assert(info, `${label}: #${id} missing from page`);
    assert(
      info.translatedCount >= 1,
      `${label}: #${id} has no <translated> element`
    );
    assert(
      info.translatedCount === 1 || id === "with-br",
      `${label}: #${id} expected 1 translated element, got ${info.translatedCount}`
    );
    for (let i = 0; i < info.items.length; i++) {
      assertBlockForm(info.items[i], `${label} #${id}[${i}]`);
    }
  }
}

function assertInlineIds(measurements, ids, label) {
  for (const id of ids) {
    const info = measurements[id];
    assert(info, `${label}: #${id} missing from page`);
    assert(
      info.translatedCount >= 1,
      `${label}: #${id} has no <translated> element`
    );
    for (let i = 0; i < info.items.length; i++) {
      assertInlineForm(info.items[i], `${label} #${id}[${i}]`, {
        flexAnchor: (info.containerStyle?.display || "").includes("flex"),
      });
    }
  }
}

function assertHeight(measurements, id, expected, label) {
  const actual = measurements[id]?.containerRect?.h;
  assert(
    typeof actual === "number" && Math.abs(actual - expected) <= 0.5,
    `${label}: #${id} height expected ${expected}px, got ${actual}px`
  );
}

function assertHeightUnchanged(before, after, id, label) {
  const expected = before[id]?.containerRect?.h;
  const actual = after[id]?.containerRect?.h;
  assert(
    typeof expected === "number" && Math.abs(actual - expected) <= 0.5,
    `${label}: #${id} height changed from ${expected}px to ${actual}px (inline translation must stay on the source line)`
  );
}

async function waitForTranslation(page) {
  await page.waitForFunction(
    (expected) => {
      const all = [...document.querySelectorAll("translated")];
      if (all.length < expected) return false;
      return all.every((t) => {
        const g = t.querySelector(".dualtran-google");
        const box = t.querySelector(".dualtran-layout-box");
        return g && box && (g.textContent || "").trim().length > 0;
      });
    },
    EXPECTED_TOTAL,
    { timeout: 20000 }
  );
  await page.waitForTimeout(500);
}

export async function run(scope) {
  const { page, serviceWorker, staticServer } = scope;
  const url = `${staticServer.baseUrl}/bilingual-linebreak.html`;

  const initialLineBreakMode = await readStorage(serviceWorker, "lineBreakMode");
  const initialTranslatedColor = await readStorage(serviceWorker, "translatedColor");
  const initialDisplayMode = await readStorage(serviceWorker, "whereToDisplayTranslatedText");

  await installGoogleMock(serviceWorker);
  try {
    // ═══════════════════════════════════════════════════════════════
    // Round 1 — lineBreakMode=always (M1: Immersive Translate parity)
    // ═══════════════════════════════════════════════════════════════
    console.log("[bilingual-linebreak] Round 1: lineBreakMode=always");
    await writeStorage(serviceWorker, "whereToDisplayTranslatedText", "newLine");
    await writeStorage(serviceWorker, "lineBreakMode", "always");
    // User-observed parity precondition: translation color reset to source color.
    await writeStorage(serviceWorker, "translatedColor", "#222222");

    await page.goto(url, { waitUntil: "domcontentloaded" });
    await waitForContentScriptInjected(serviceWorker, page.url());
    await waitForPageTranslatorReady(serviceWorker, page.url());
    const beforeAlways = await measure(page);

    await sendMessageToTab(serviceWorker, page.url(), {
      action: "translatePage",
      targetLanguage: "zh-CN",
    });
    await waitForTranslation(page);
    const always = await measure(page);

    assert(
      always.totalTranslated === EXPECTED_TOTAL,
      `[always] expected ${EXPECTED_TOTAL} <translated> elements, got ${always.totalTranslated}`
    );
    assertBlockIds(always, ALWAYS_BLOCK_IDS, "[always]");
    assertInlineIds(always, ["flex-row"], "[always]");
    assert(
      always["with-br"].translatedCount === 2,
      `[always] #with-br should split into 2 translated blocks, got ${always["with-br"].translatedCount}`
    );

    // Single-line source + one-line translation with p{margin:0}: 24 + 8 + 24 + 8 = 64px.
    assertHeight(always, "short-2", 64, "[always]");
    assertHeight(always, "word-4", 64, "[always]");
    assertHeight(always, "char-24", 64, "[always]");
    // h2: 24px font / 36px line-height → 36 + 8 + 36 + 8 = 88px.
    assertHeight(always, "h2-short", 88, "[always]");
    assert(
      beforeAlways["short-2"].containerRect.h === 24,
      `[always] fixture pre-check: #short-2 source height should be 24px, got ${beforeAlways["short-2"].containerRect.h}px`
    );

    // fit-content widths: long translations fill the container; short ones shrink.
    const longBox = always["long-para"].items[0].boxRect;
    const longContainer = always["long-para"].containerRect;
    assert(
      Math.abs(longBox.w - longContainer.w) <= 1,
      `[always] long-para box should fill the container (${longContainer.w}px), got ${longBox.w}px`
    );
    const shortBox = always["short-2"].items[0].boxRect;
    const shortContainer = always["short-2"].containerRect;
    assert(
      shortBox.w < shortContainer.w * 0.5,
      `[always] short paragraph box should shrink to fit (container ${shortContainer.w}px, box ${shortBox.w}px)`
    );
    const inlineBlockBox = always["inline-block-box"].items[0].boxRect;
    const inlineBlockContainer = always["inline-block-box"].containerRect;
    assert(
      Math.abs(inlineBlockBox.w - inlineBlockContainer.w) <= 1,
      `[always] inline-block anchor box should fill its 420px box, got ${inlineBlockBox.w}px`
    );

    // Centered paragraph: shrunken box is horizontally centered in the container.
    const centered = always["centered"];
    const centeredBox = centered.items[0].boxRect;
    const centeredContainer = centered.containerRect;
    assert(
      centeredBox.w < centeredContainer.w * 0.75,
      `[always] centered translation box should shrink (container ${centeredContainer.w}px, box ${centeredBox.w}px)`
    );
    assert(
      Math.abs(
        centeredBox.x + centeredBox.w / 2 - (centeredContainer.x + centeredContainer.w / 2)
      ) <= 1,
      `[always] centered translation box should be centered in its paragraph`
    );
    assert(
      centered.containerStyle.textAlign === "center" &&
        centered.items[0].boxStyle.textAlign === "center",
      `[always] centered translation box must inherit text-align:center`
    );

    // Styled paragraph: typography inheritance (20px / 36px line-height / color).
    const styled = always["styled"];
    const styledBox = styled.items[0].boxStyle;
    assert(
      styledBox.fontSize === "20px",
      `[always] styled box font-size should be 20px, got ${styledBox.fontSize}`
    );
    assert(
      styledBox.lineHeight === "36px",
      `[always] styled box line-height should be 36px, got ${styledBox.lineHeight}`
    );
    assert(
      styledBox.fontFamily === styled.containerStyle.fontFamily,
      `[always] styled box font-family should inherit the source (${styled.containerStyle.fontFamily}), got ${styledBox.fontFamily}`
    );
    assert(
      styledBox.color === styled.containerStyle.color,
      `[always] styled box color should equal the source (${styled.containerStyle.color}), got ${styledBox.color}`
    );

    await page.waitForTimeout(3000);
    await assertNoDuplicateTranslationElements(page);
    console.log(
      `  PASS always — short block=${always["short-2"].containerRect.h}px, ` +
        `long box=${Math.round(longBox.w)}px, centered box=${Math.round(centeredBox.w)}px`
    );

    // ═══════════════════════════════════════════════════════════════
    // Round 2 — lineBreakMode=smart (M2)
    // ═══════════════════════════════════════════════════════════════
    console.log("[bilingual-linebreak] Round 2: lineBreakMode=smart");
    await writeStorage(serviceWorker, "lineBreakMode", "smart");

    await page.goto(url, { waitUntil: "domcontentloaded" });
    await waitForContentScriptInjected(serviceWorker, page.url());
    await waitForPageTranslatorReady(serviceWorker, page.url());
    const beforeSmart = await measure(page);

    await sendMessageToTab(serviceWorker, page.url(), {
      action: "translatePage",
      targetLanguage: "zh-CN",
    });
    await waitForTranslation(page);
    const smart = await measure(page);

    assert(
      smart.totalTranslated === EXPECTED_TOTAL,
      `[smart] expected ${EXPECTED_TOTAL} <translated> elements, got ${smart.totalTranslated}`
    );
    assertInlineIds(smart, SMART_INLINE_IDS, "[smart]");
    assertBlockIds(smart, SMART_BLOCK_IDS, "[smart]");
    assert(
      smart["with-br"].translatedCount === 2,
      `[smart] #with-br should split into 2 translated blocks, got ${smart["with-br"].translatedCount}`
    );

    // Inline translations stay on the source line: element height must not grow.
    // (flex-display anchors are excluded: their children are blockified into
    // flex items, so row height is owned by the flex layout, not by line boxes.)
    for (const id of ["short-2", "short-3", "char-23", "h2-short", "li-short", "with-br"]) {
      assertHeightUnchanged(beforeSmart, smart, id, "[smart]");
    }
    // Block translations keep the always-mode geometry.
    assertHeight(smart, "char-24", 64, "[smart]");
    assertHeight(smart, "word-4", 64, "[smart]");

    // flex-display anchors stay inline in both wrap modes.
    assertInlineForm(smart["flex-row"].items[0], "[smart] #flex-row[0]", { flexAnchor: true });
    assertInlineForm(always["flex-row"].items[0], "[always] #flex-row[0]", { flexAnchor: true });

    await page.waitForTimeout(3000);
    await assertNoDuplicateTranslationElements(page);
    console.log(
      `  PASS smart — inline ${SMART_INLINE_IDS.length} containers, block ${SMART_BLOCK_IDS.length} containers`
    );
  } finally {
    await removeGoogleMock(serviceWorker);
    await restoreStorage(serviceWorker, "lineBreakMode", initialLineBreakMode);
    await restoreStorage(serviceWorker, "translatedColor", initialTranslatedColor);
    await restoreStorage(serviceWorker, "whereToDisplayTranslatedText", initialDisplayMode);
  }
}
