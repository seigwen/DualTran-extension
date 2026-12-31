/**
 * options-mobile E2E — plan 120 mobile settings layout.
 *
 * Covers:
 *   - phone section home (11 rows, no Hotkeys) and drill-in/back
 *   - every section at 360/412 without horizontal overflow
 *   - touch target sizes and the nine label + Add rows
 *   - 600/601 breakpoint, tablet drawer, desktop 1280 unchanged
 *   - initial deep link + in-app back
 *   - dark mode at phone width
 *
 * The browser is Chromium, but the options page's mobile-only branches use
 * the user agent (desktop-only sections) and the browser's viewport. Mobile
 * pages therefore override navigator.userAgent through CDP before loading.
 *
 * @module options-mobile
 */

import { readStorage, writeStorage, screenshotCheckpoint } from "./setup.mjs";

export const name = "options-mobile";
export const needsMock = false;
export const smoke = false;

const MOBILE_UA =
  "Mozilla/5.0 (Android 13; Mobile; rv:159.0) Gecko/159.0 Firefox/159.0";
const PHONE_SECTIONS = [
  "languages",
  "sites",
  "translations",
  "videoSubtitles",
  "ai",
  "style",
  "storage",
  "others",
  "feedback",
];

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function openOptions(context, extensionId, width, { height = 900, hash = "", mobileUA = true } = {}) {
  const page = await context.newPage();
  await page.setViewportSize({ width, height });
  if (mobileUA) {
    const client = await context.newCDPSession(page);
    await client.send("Emulation.setUserAgentOverride", { userAgent: MOBILE_UA, platform: "Android" });
  }
  await page.goto(`chrome-extension://${extensionId}/options/options.html${hash}`, { waitUntil: "load" });
  await page.waitForFunction(
    () => document.querySelector("#selectTargetLanguage")?.options.length > 1,
    null,
    { timeout: 15000 }
  );
  await page.waitForTimeout(300);
  return page;
}

/** Read all layout facts this scenario asserts on. */
async function metrics(page) {
  return page.evaluate(() => {
    const isVisible = (element) => {
      const style = getComputedStyle(element);
      if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") return false;
      const rect = element.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };
    const rect = (element) => {
      if (!element) return null;
      const r = element.getBoundingClientRect();
      return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), right: Math.round(r.right) };
    };
    const controls = [...document.querySelectorAll("button, select, input, a.dt-home-row, #btnBackToSettings, #btnOpenMenu")]
      .filter(isVisible)
      .map((element) => ({
        tag: element.tagName,
        type: element.getAttribute("type") || "",
        id: element.id,
        cls: (element.className || "").toString().slice(0, 40),
        ...rect(element),
      }));
    const smallControls = controls.filter((control) => control.w < 44 || control.h < 44);
    const checkboxLabels = [...document.querySelectorAll("#translations label")].filter(isVisible).map(rect);
    const checkOptions = [...document.querySelectorAll("label.dt-check-option")].filter(isVisible).map(rect);
    const radioOptions = [...document.querySelectorAll(".dt-radio-option")].filter(isVisible).map(rect);
    const addOverlaps = [];
    for (const row of document.querySelectorAll(".dt-add-row")) {
      const label = row.querySelector(".w3-display-left");
      const action = row.querySelector(".w3-display-right");
      if (!label || !action || !isVisible(row)) continue;
      const labelRect = label.getBoundingClientRect();
      const actionRect = action.getBoundingClientRect();
      if (labelRect.right > actionRect.left + 1) {
        addOverlaps.push({
          label: label.textContent.trim().slice(0, 40),
          labelRight: Math.round(labelRect.right),
          actionLeft: Math.round(actionRect.left),
        });
      }
    }
    const picker = document.querySelector("toolcool-color-picker");
    return {
      viewportWidth: document.documentElement.clientWidth,
      scrollWidth: document.documentElement.scrollWidth,
      bodyClass: document.body.className,
      bodyWidth: Math.round(document.body.getBoundingClientRect().width),
      headerHeight: Math.round(document.getElementById("header").getBoundingClientRect().height),
      headerTitle: document.getElementById("mobileHeaderTitle")?.textContent || "",
      backDisplay: getComputedStyle(document.getElementById("btnBackToSettings")).display,
      backRect: rect(document.getElementById("btnBackToSettings")),
      homeDisplay: getComputedStyle(document.getElementById("mobileHomeList")).display,
      headingDisplay: getComputedStyle(document.getElementById("itemSelectedName")).display,
      rows: [...document.querySelectorAll(".dt-home-row")].map((row) => ({
        id: row.dataset.sectionId,
        label: row.textContent.trim(),
        ...rect(row),
      })),
      visibleSections: ["languages", "sites", "translations", "videoSubtitles", "ai", "style", "hotkeys", "storage", "others", "feedback"]
        .filter((id) => document.getElementById(id) && isVisible(document.getElementById(id))),
      smallControls,
      checkboxLabels,
      checkOptions,
      radioOptions,
      radioGroupCount: [...document.querySelectorAll(".dt-radio-group[role='radiogroup']")].filter(isVisible).length,
      addOverlaps,
      picker: rect(picker),
      pickerButton: rect(picker?.shadowRoot?.querySelector(".button")),
      iconButton: (() => {
        const button = document.getElementById("btnAddCustomProvider");
        if (!button) return null;
        const style = getComputedStyle(button);
        return {
          ...rect(button),
          borderTop: parseFloat(style.borderTopWidth),
          backgroundColor: style.backgroundColor,
          fontSize: parseFloat(style.fontSize),
          borderRadius: style.borderRadius,
        };
      })(),
      sidebarDisplay: getComputedStyle(document.getElementById("sideBar")).display,
      menuDisplay: getComputedStyle(document.getElementById("btnOpenMenu")).display,
      desktopSelectHeight: Math.round(document.getElementById("selectTargetLanguage")?.getBoundingClientRect().height || 0),
    };
  });
}

function assertNoOverflow(m, label) {
  assert(
    m.scrollWidth <= m.viewportWidth + 1,
    `${label}: horizontal overflow (scrollWidth=${m.scrollWidth}, clientWidth=${m.viewportWidth})`
  );
}

function assertTouchTargets(m, label, { allowCheckboxes = false } = {}) {
  const bad = m.smallControls.filter(
    (control) =>
      !(
        allowCheckboxes &&
        control.tag === "INPUT" &&
        (control.type === "checkbox" || control.type === "radio")
      )
  );
  assert(bad.length === 0, `${label}: controls below 44px ${JSON.stringify(bad)}`);
  for (const labelRect of m.checkboxLabels) {
    assert(labelRect.h >= 44, `${label}: checkbox label is ${labelRect.h}px high`);
  }
  for (const checkRect of m.checkOptions) {
    assert(checkRect.h >= 44, `${label}: checkbox option is ${checkRect.h}px high`);
  }
  for (const radioRect of m.radioOptions) {
    assert(radioRect.h >= 44, `${label}: radio option is ${radioRect.h}px high`);
  }
}

function assertNoAddOverlap(m, label) {
  assert(m.addOverlaps.length === 0, `${label}: label/Add overlap ${JSON.stringify(m.addOverlaps)}`);
}

async function sectionLabel(page, id) {
  return page.evaluate((sectionId) => {
    const link = document.querySelector('nav a[href="#' + sectionId + '"]');
    return link ? link.textContent.trim() : "";
  }, id);
}

async function openSectionFromHome(page, id) {
  await page.evaluate((sectionId) => {
    const list = document.getElementById("mobileHomeList");
    if (!list || getComputedStyle(list).display === "none") {
      throw new Error("home list is not visible");
    }
    const row = document.querySelector('.dt-home-row[data-section-id="' + sectionId + '"]');
    if (!row) throw new Error("home row not found: " + sectionId);
    row.click();
  }, id);
  await page.waitForTimeout(250);
}

async function returnHome(page) {
  await page.click("#btnBackToSettings");
  await page.waitForFunction(() => document.body.classList.contains("dt-mobile-home"));
  await page.waitForTimeout(150);
}

export async function run(scope) {
  const { context, extensionId, serviceWorker, page: mainPage } = scope;
  const errors = [];
  const desktopUA =
    (await mainPage.evaluate(() => navigator.userAgent).catch(() => "")) ||
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";

  async function step(stepName, fn) {
    try {
      await fn();
      console.log(`  [${stepName}] PASS`);
    } catch (error) {
      errors.push({ step: stepName, error });
      console.error(`  [${stepName}] FAIL: ${error.message}`);
    }
  }

  async function withPage(options, fn) {
    const page = await openOptions(context, extensionId, options.width, options);
    try {
      await fn(page);
    } finally {
      await page.close().catch(() => {});
    }
  }

  console.log(`\n=== 开始场景: "${name}" ===\n`);

  await step("phone-home", async () => {
    await withPage({ width: 360 }, async (page) => {
      const m = await metrics(page);
      assertNoOverflow(m, "360 home");
      assert(m.homeDisplay !== "none", "360 home: home list hidden");
      assert(m.rows.length === 11, `360 home: expected 11 rows, got ${m.rows.length}`);
      assert(m.rows.some((row) => row.id === "mangaImage"), "360 home: mangaImage row missing");
      assert(m.rows.some((row) => row.id === "documentTranslation"), "360 home: documentTranslation row missing");
      assert(!m.rows.some((row) => row.id === "hotkeys"), "360 home: Hotkeys must be hidden on mobile UA");
      assert(m.backDisplay === "none", "360 home: back button must be hidden");
      assert(m.headerHeight === 56, `360 home: header height ${m.headerHeight}`);
      assert(m.headingDisplay !== "none", "360 home: Settings heading hidden");
      for (const row of m.rows) assert(row.h >= 56, `360 home: row ${row.id} is ${row.h}px high`);
      await screenshotCheckpoint(page, "options-mobile-home", { scenario: name });
    });
  });

  await step("phone-sections", async () => {
    await withPage({ width: 360 }, async (page) => {
      for (const id of PHONE_SECTIONS) {
        await openSectionFromHome(page, id);
        const m = await metrics(page);
        const label = await sectionLabel(page, id);
        assertNoOverflow(m, `360 ${id}`);
        assertTouchTargets(m, `360 ${id}`, { allowCheckboxes: true });
        assertNoAddOverlap(m, `360 ${id}`);
        if (id === "videoSubtitles") {
          assert(m.radioGroupCount === 4, `360 videoSubtitles: radio groups ${m.radioGroupCount} != 4`);
        }
        if (id === "translations") {
          assert(m.radioGroupCount === 3, `360 translations: visible radio groups ${m.radioGroupCount} != 3`);
          assert(m.checkOptions.length === 6, `360 translations: visible checkbox options ${m.checkOptions.length} != 6`);
        }
        if (id === "ai") {
          assert(m.checkOptions.length === 1, `360 ai: visible checkbox options ${m.checkOptions.length} != 1`);
        }
        if (id === "style") {
          assert(m.checkOptions.length === 0, `360 style: visible checkbox options ${m.checkOptions.length} != 0 (desktopOnly hidden)`);
        }
        if (id === "others") {
          assert(m.radioGroupCount === 0, `360 others: visible radio groups ${m.radioGroupCount} != 0`);
          assert(
            m.checkOptions.length === 1,
            `360 others: expected 1 visible checkbox option, got ${m.checkOptions.length}`
          );
        }
        assert(m.visibleSections.length === 1 && m.visibleSections[0] === id, `360 ${id}: visible sections ${m.visibleSections}`);
        assert(m.homeDisplay === "none", `360 ${id}: home list still visible`);
        assert(m.backDisplay === "flex", `360 ${id}: back button not visible`);
        assert(m.backRect.w >= 44 && m.backRect.h >= 44, `360 ${id}: back target ${JSON.stringify(m.backRect)}`);
        assert(m.headingDisplay === "none", `360 ${id}: page heading duplicates the app bar title`);
        assert(m.headerTitle === label, `360 ${id}: title "${m.headerTitle}" != "${label}"`);
        if (id === "style") {
          assert(m.picker && m.picker.h >= 44, `360 style: color picker ${JSON.stringify(m.picker)}`);
          assert(m.pickerButton && m.pickerButton.w >= 44 && m.pickerButton.h >= 44, `360 style: picker button ${JSON.stringify(m.pickerButton)}`);
        }
        if (id === "videoSubtitles") {
          const p2 = await page.evaluate(() => ({
            rows: document.querySelectorAll("#videoSubtitleSupportedSitesBody tr").length,
            overrideRows: document.querySelectorAll("#videoSubtitleSiteOverridesList .dt-sub-site-override-row").length,
          }));
          assert(p2.rows === 13, `360 videoSubtitles: supported sites rows ${p2.rows}`);
          assert(p2.overrideRows === 8, `360 videoSubtitles: site override rows ${p2.overrideRows}`);
        }
        if (id === "ai") {
          assert(m.iconButton, "360 ai: provider add button missing");
          assert(m.iconButton.w >= 44 && m.iconButton.h >= 44, `360 ai: provider add button ${JSON.stringify(m.iconButton)}`);
          assert(m.iconButton.borderTop >= 1, `360 ai: provider add button has no visible border ${JSON.stringify(m.iconButton)}`);
          assert(m.iconButton.backgroundColor !== "rgba(0, 0, 0, 0)", `360 ai: provider add button has no background ${JSON.stringify(m.iconButton)}`);
          assert(m.iconButton.fontSize >= 18, `360 ai: provider add glyph is ${m.iconButton.fontSize}px`);
          await screenshotCheckpoint(page, "options-mobile-ai", { scenario: name });
        } else if (id === "translations") {
          await screenshotCheckpoint(page, "options-mobile-translations", { scenario: name });
        }
        await returnHome(page);
      }
    });
  });

  await step("phone-back", async () => {
    await withPage({ width: 360 }, async (page) => {
      await openSectionFromHome(page, "ai");
      await page.click("#btnBackToSettings");
      await page.waitForFunction(() => document.body.classList.contains("dt-mobile-home"));
      const m = await metrics(page);
      assert(m.homeDisplay !== "none", "back: home list not visible");
      assert(m.backDisplay === "none", "back: back button still visible");
      assert(await page.evaluate(() => location.hash === ""), "back: URL hash not cleared");
    });
  });

  await step("phone-deeplink", async () => {
    await withPage({ width: 360, hash: "#ai" }, async (page) => {
      const m = await metrics(page);
      assert(m.visibleSections.length === 1 && m.visibleSections[0] === "ai", "deep link: AI not visible");
      assert(m.backDisplay === "flex", "deep link: back button missing");
      await page.click("#btnBackToSettings");
      await page.waitForFunction(() => document.body.classList.contains("dt-mobile-home"));
      assert(await page.evaluate(() => location.hash === ""), "deep link: back did not return home");
    });
  });

  await step("phone-412", async () => {
    await withPage({ width: 412 }, async (page) => {
      let m = await metrics(page);
      assertNoOverflow(m, "412 home");
      assert(m.rows.length === 11, `412 home: ${m.rows.length} rows`);
      for (const id of PHONE_SECTIONS) {
        await openSectionFromHome(page, id);
        m = await metrics(page);
        assertNoOverflow(m, `412 ${id}`);
        assertTouchTargets(m, `412 ${id}`, { allowCheckboxes: true });
        assertNoAddOverlap(m, `412 ${id}`);
        await returnHome(page);
      }
    });
  });

  await step("breakpoint-600-601", async () => {
    await withPage({ width: 600 }, async (page) => {
      const m = await metrics(page);
      assertNoOverflow(m, "600");
      assert(m.bodyClass.includes("dt-mobile-home"), "600: expected phone home");
      assert(m.rows.length === 11, `600: ${m.rows.length} rows`);
    });
    await withPage({ width: 601, hash: "#languages" }, async (page) => {
      const m = await metrics(page);
      assertNoOverflow(m, "601");
      assert(!m.bodyClass.includes("dt-mobile"), "601: phone classes leaked into tablet");
      assert(m.homeDisplay === "none", "601: home list visible");
      assert(m.backDisplay === "none", "601: back button visible");
      assert(m.headerHeight > 56 && m.headerHeight < 90, `601: header height ${m.headerHeight}`);
      assert(m.menuDisplay !== "none", "601: hamburger missing");
      assert(m.visibleSections.length === 1 && m.visibleSections[0] === "languages", "601: languages not visible");
    });
  });

  await step("tablet-800", async () => {
    await withPage({ width: 800, hash: "#languages" }, async (page) => {
      let m = await metrics(page);
      assertNoOverflow(m, "800");
      assert(m.homeDisplay === "none", "800: home list visible");
      assert(m.backDisplay === "none", "800: back button visible");
      assert(m.headerHeight > 56 && m.headerHeight < 90, `800: header height ${m.headerHeight}`);
      assert(m.sidebarDisplay === "none", "800: sidebar should start hidden");
      assertTouchTargets(m, "800 languages");

      await page.click("#btnOpenMenu");
      await page.waitForTimeout(250);
      m = await metrics(page);
      assert(m.sidebarDisplay === "block", "800: drawer did not open");
      await screenshotCheckpoint(page, "options-mobile-tablet-drawer", { scenario: name });
      await page.click("#sideBarBackdrop");
      await page.waitForTimeout(250);
      m = await metrics(page);
      assert(m.sidebarDisplay === "none", "800: drawer did not close from backdrop");

      for (const id of ["sites", "translations", "style"]) {
        await page.evaluate((sectionId) => { location.hash = "#" + sectionId; }, id);
        await page.waitForTimeout(250);
        m = await metrics(page);
        assertNoOverflow(m, `800 ${id}`);
        assertTouchTargets(m, `800 ${id}`, { allowCheckboxes: true });
        assertNoAddOverlap(m, `800 ${id}`);
        if (id === "style") {
          assert(m.pickerButton && m.pickerButton.h >= 44, `800 style: picker ${JSON.stringify(m.pickerButton)}`);
        }
      }
    });
  });

  await step("desktop-1280", async () => {
    await withPage({ width: 1280, hash: "#languages", mobileUA: false }, async (page) => {
      const m = await metrics(page);
      assertNoOverflow(m, "1280");
      assert(m.bodyWidth === 1080, `1280: body width ${m.bodyWidth}`);
      assert(m.homeDisplay === "none", "1280: home list visible");
      assert(m.backDisplay === "none", "1280: back button visible");
      assert(m.headerHeight === 0, `1280: header height ${m.headerHeight}`);
      assert(m.sidebarDisplay !== "none", "1280: sidebar hidden");
      assert(m.visibleSections.length === 1 && m.visibleSections[0] === "languages", "1280: languages not visible");
      assert(m.desktopSelectHeight < 44, `1280: desktop select height changed to ${m.desktopSelectHeight}`);
      await screenshotCheckpoint(page, "options-mobile-desktop", { scenario: name });
    });
  });

  await step("resize-style", async () => {
    await withPage({ width: 360, hash: "#style" }, async (page) => {
      let m = await metrics(page);
      assert(m.pickerButton && m.pickerButton.h >= 44, `resize: phone picker ${JSON.stringify(m.pickerButton)}`);
      await page.setViewportSize({ width: 1280, height: 720 });
      await page.waitForTimeout(350);
      m = await metrics(page);
      assert(m.bodyWidth === 1080, `resize: desktop body width ${m.bodyWidth}`);
      assert(m.headerHeight === 0, `resize: desktop header ${m.headerHeight}`);
      assert(m.pickerButton && m.pickerButton.h <= 30, `resize: picker touch style leaked to desktop ${JSON.stringify(m.pickerButton)}`);
      await page.setViewportSize({ width: 360, height: 900 });
      await page.waitForTimeout(350);
      m = await metrics(page);
      assert(m.pickerButton && m.pickerButton.h >= 44, `resize: phone picker not restored ${JSON.stringify(m.pickerButton)}`);
    });
  });

  await step("dark-mode-360", async () => {
    const previousDarkMode = await readStorage(serviceWorker, "darkMode").catch(() => "");
    await writeStorage(serviceWorker, "darkMode", "yes");
    try {
      await withPage({ width: 360 }, async (page) => {
        await page.reload({ waitUntil: "load" });
        await page.waitForFunction(() => document.querySelector("#selectTargetLanguage")?.options.length > 1, null, { timeout: 15000 });
        await page.waitForTimeout(500);
        const m = await metrics(page);
        assert(await page.evaluate(() => Boolean(document.getElementById("darkModeElement"))), "dark: dark-mode style missing");
        assertNoOverflow(m, "dark 360");
        assert(m.rows.length === 11, `dark: ${m.rows.length} rows`);
        for (const row of m.rows) assert(row.h >= 56, `dark: row ${row.id} is ${row.h}px high`);
        await screenshotCheckpoint(page, "options-mobile-dark", { scenario: name });
      });
    } finally {
      await writeStorage(serviceWorker, "darkMode", previousDarkMode ?? "auto").catch(() => {});
    }
  });

  if (desktopUA) {
    await writeStorage(serviceWorker, "originalUserAgent", desktopUA).catch(() => {});
  }

  if (errors.length) {
    const detail = errors.map((entry) => `${entry.step}: ${entry.error.message}`).join("\n");
    throw new Error(`${errors.length} step(s) failed:\n${detail}`);
  }
  console.log(`\n  PASS: options-mobile (plan 120)\n`);
}
