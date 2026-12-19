/**
 * DualTran E2E — video subtitles (plan 148 P1).
 *
 * Serves `extra/e2e/video-subtitle.html` under https://www.youtube.com/ via
 * page.route (the adapter host match requires a real YouTube hostname) and
 * serves a mock JSON3 timedtext response for /api/timedtext.
 *
 * Covers:
 *   1. disabled by default -> no overlay host, no timedtext request
 *   2. enabled + auto-enable -> overlay, source + translated line, native
 *      captions hidden, quick button visible
 *   3. display modes / order / style changes apply live from storage
 *   4. quick panel controls write config, "仅本次关闭" hides the overlay,
 *      "不再显示" removes the quick button
 *   5. master switch off removes the host and restores native captions
 *   6. options page: #videoSubtitles controls persist, preview updates, reset
 *
 * @module video-subtitle
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  readStorage,
  writeStorage,
  waitForOptionsSelectReady,
  setOptionsSelectValueAndWait,
} from "./setup.mjs";

export const name = "video-subtitle";
export const needsMock = false;
export const smoke = false;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE_PATH = path.resolve(__dirname, "../../extra/e2e/video-subtitle.html");
const TRACK_FIXTURE_PATH = path.resolve(__dirname, "../../extra/e2e/video-subtitle-track.html");
const BILIBILI_FIXTURE_PATH = path.resolve(__dirname, "../../extra/e2e/video-subtitle-bilibili.html");
const YOUTUBE_URL = "https://www.youtube.com/video-subtitle-fixture";
const TRACK_URL = "https://video.example.com/watch";
const BILIBILI_URL = "https://www.bilibili.com/video/BV1dualtranfixture";
const TRACK_VTT_EN = "WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nTrack hello\n\n00:00:02.000 --> 00:00:04.000\nTrack second\n";
const TRACK_VTT_ZH = "WEBVTT\n\n00:00:00.000 --> 00:00:02.000\n中文一\n\n00:00:02.000 --> 00:00:04.000\n中文二\n";
const BILIBILI_SUBTITLE_BODY = JSON.stringify({
  body: [
    { from: 0, to: 2, content: "Bilibili 字幕" },
    { from: 2, to: 4, content: "第二行" },
  ],
});
const JSON3_BODY = JSON.stringify({
  events: [
    { tStartMs: 0, dDurationMs: 2000, segs: [{ utf8: "Hello world" }] },
    { tStartMs: 2000, dDurationMs: 2000, segs: [{ utf8: "Second cue" }] },
  ],
});

let activeServiceWorker = null;

const KEYS = [
  "videoSubtitleEnabled",
  "videoSubtitleAutoEnable",
  "videoSubtitleQuickButton",
  "videoSubtitleYoutubeAutoEnable",
  "videoSubtitleService",
  "videoSubtitleDisplayMode",
  "videoSubtitleTranslationPosition",
  "videoSubtitleLearningMode",
  "videoSubtitleHumanPreferred",
  "videoSubtitleFilterAmbient",
  "videoSubtitleYoutubePreTranslate",
  "videoSubtitleYoutubeMergeAsr",
  "videoSubtitleStyle",
  "targetLanguages",
  "targetLanguage",
  "whereToDisplayTranslatedText",
];

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function snapshotStorage(serviceWorker) {
  return serviceWorker.evaluate(async (keys) => {
    const out = {};
    for (const key of keys) {
      const result = await chrome.storage.local.get(key);
      out[key] = Object.prototype.hasOwnProperty.call(result, key) ? result[key] : null;
    }
    return out;
  }, KEYS);
}

async function restoreStorageSnapshot(serviceWorker, snapshot) {
  await serviceWorker.evaluate(async (snapshot) => {
    for (const [key, value] of Object.entries(snapshot)) {
      if (value === null || value === undefined) {
        await chrome.storage.local.remove(key);
      } else {
        await chrome.storage.local.set({ [key]: value });
      }
    }
  }, snapshot);
}

async function installGoogleMock(serviceWorker) {
  await serviceWorker.evaluate(() => {
    if (!globalThis.__videoSubtitleOriginalFetch) {
      globalThis.__videoSubtitleOriginalFetch = globalThis.fetch;
    }
    const translateFor = (text) => `译:${String(text ?? "")}`;
    globalThis.__videoSubtitleFetchCalls = 0;
    globalThis.fetch = async (input, init) => {
      const url = typeof input === "string" ? input : (input?.url || "");
      globalThis.__videoSubtitleLastUrl = url;
      if (!url.includes("translate.googleapis.com")) {
        return globalThis.__videoSubtitleOriginalFetch.call(globalThis, input, init);
      }
      globalThis.__videoSubtitleFetchCalls = (globalThis.__videoSubtitleFetchCalls || 0) + 1;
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
    if (globalThis.__videoSubtitleOriginalFetch) {
      globalThis.fetch = globalThis.__videoSubtitleOriginalFetch;
      delete globalThis.__videoSubtitleOriginalFetch;
    }
  });
}

async function installRoutes(page, fixtureHtml) {
  await page.route("https://www.youtube.com/**", (route) => {
    const url = route.request().url();
    if (url.includes("/api/timedtext")) {
      return route.fulfill({
        status: 200,
        contentType: "application/json; charset=utf-8",
        body: JSON3_BODY,
      });
    }
    if (url.startsWith(YOUTUBE_URL)) {
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: fixtureHtml,
      });
    }
    return route.fulfill({ status: 404, contentType: "text/plain", body: "not found" });
  });
}

async function installTrackRoutes(page, fixtureHtml) {
  await page.route("https://video.example.com/**", (route) => {
    const url = route.request().url();
    if (url.includes("/subs/en.vtt")) {
      return route.fulfill({ status: 200, contentType: "text/vtt; charset=utf-8", body: TRACK_VTT_EN });
    }
    if (url.includes("/subs/zh.vtt")) {
      return route.fulfill({ status: 200, contentType: "text/vtt; charset=utf-8", body: TRACK_VTT_ZH });
    }
    if (url.startsWith(TRACK_URL)) {
      return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: fixtureHtml });
    }
    return route.fulfill({ status: 404, contentType: "text/plain", body: "not found" });
  });
}

async function installBilibiliRoutes(page, fixtureHtml) {
  await page.route("https://www.bilibili.com/**", (route) => {
    if (route.request().url().startsWith(BILIBILI_URL)) {
      return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: fixtureHtml });
    }
    return route.fulfill({ status: 404, contentType: "text/plain", body: "not found" });
  });
  await page.route("https://aisubtitle.hdslb.com/**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      headers: { "access-control-allow-origin": "*" },
      body: BILIBILI_SUBTITLE_BODY,
    })
  );
}

async function readOverlay(page) {
  return page.evaluate(() => {
    const host = document.querySelector("dualtran-video-subtitle-host");
    if (!host || !host.shadowRoot) return { host: false };
    const root = host.shadowRoot;
    const source = root.querySelector(".dt-source");
    const translation = root.querySelector(".dt-translation");
    const windowEl = root.querySelector(".dt-sub-window");
    const quick = root.querySelector(".dt-sub-quick");
    const panel = root.querySelector(".dt-sub-panel");
    const native = document.querySelector(".ytp-caption-window-container");
    return {
      host: true,
      sourceText: source ? source.textContent : null,
      translationText: translation ? translation.textContent : null,
      nativeOpacity: native ? getComputedStyle(native).opacity : null,
      translationFirst: windowEl ? windowEl.classList.contains("dt-translation-first") : false,
      sourceColor: source ? getComputedStyle(source).color : null,
      bgVar: host.style.getPropertyValue("--dt-sub-bg"),
      quickHidden: quick ? quick.hidden : null,
      panelHidden: panel ? panel.hidden : null,
      statusText: root.querySelector(".dt-sub-status") ? root.querySelector(".dt-sub-status").textContent : null,
    };
  });
}

async function waitForState(page, predicate, label, timeout = 15000, serviceWorker = null) {
  try {
    await page.waitForFunction(predicate, null, { timeout });
  } catch (error) {
    const state = await readOverlay(page).catch(() => null);
    const swDebug = activeServiceWorker
      ? await activeServiceWorker.evaluate(() => ({
          mockInstalled: Boolean(globalThis.__videoSubtitleOriginalFetch),
          fetchCalls: globalThis.__videoSubtitleFetchCalls || 0,
          lastUrl: globalThis.__videoSubtitleLastUrl || "",
        })).catch((error) => ({ error: String(error) }))
      : null;
    throw new Error(`[video-subtitle] timeout waiting for: ${label} — overlay=${JSON.stringify(state)} sw=${JSON.stringify(swDebug)}`);
  }
}

export async function run(scope) {
  const { page, serviceWorker, extensionId } = scope;
  const fixtureHtml = fs.readFileSync(FIXTURE_PATH, "utf8");
  const trackFixtureHtml = fs.readFileSync(TRACK_FIXTURE_PATH, "utf8");
  const bilibiliFixtureHtml = fs.readFileSync(BILIBILI_FIXTURE_PATH, "utf8");
  activeServiceWorker = serviceWorker;
  const snapshot = await snapshotStorage(serviceWorker);
  await installGoogleMock(serviceWorker);
  await installRoutes(page, fixtureHtml);

  try {
    // ── 1. Disabled by default: no host, no timedtext request ──────────
    await writeStorage(serviceWorker, "videoSubtitleEnabled", false);
    await writeStorage(serviceWorker, "videoSubtitleAutoEnable", true);
    await writeStorage(serviceWorker, "videoSubtitleQuickButton", true);
    await writeStorage(serviceWorker, "videoSubtitleYoutubeAutoEnable", true);
    await writeStorage(serviceWorker, "videoSubtitleService", "google");
    await writeStorage(serviceWorker, "videoSubtitleDisplayMode", "dual");
    await writeStorage(serviceWorker, "videoSubtitleTranslationPosition", "bottom");
    await writeStorage(serviceWorker, "targetLanguages", ["zh-CN", "en", "de"]);
    await writeStorage(serviceWorker, "targetLanguage", "zh-CN");
    await writeStorage(serviceWorker, "whereToDisplayTranslatedText", "newLine");

    let timedtextRequests = 0;
    page.on("request", (request) => {
      if (request.url().includes("/api/timedtext")) timedtextRequests += 1;
    });

    await page.goto(YOUTUBE_URL, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(1500);
    const disabledOverlay = await readOverlay(page);
    assert(disabledOverlay.host === false, "disabled: overlay host must not exist");
    assert(timedtextRequests === 0, `disabled: no timedtext request expected, got ${timedtextRequests}`);
    console.log("[video-subtitle] 1. disabled → no host / no timedtext request ✓");

    // ── 2. Enable + auto-enable → bilingual overlay ────────────────────
    await writeStorage(serviceWorker, "videoSubtitleEnabled", true);
    await waitForState(
      page,
      () => {
        const host = document.querySelector("dualtran-video-subtitle-host");
        return Boolean(host && host.shadowRoot && host.shadowRoot.querySelector(".dt-source"));
      },
      "overlay host mounted"
    );
    await page.evaluate(() => window.__dtSetTime(0.5));
    await waitForState(
      page,
      () => {
        const host = document.querySelector("dualtran-video-subtitle-host");
        const source = host?.shadowRoot?.querySelector(".dt-source");
        const translation = host?.shadowRoot?.querySelector(".dt-translation");
        return source?.textContent === "Hello world" && translation?.textContent === "译:Hello world";
      },
      "bilingual lines rendered"
    );
    const overlay = await readOverlay(page);
    assert(overlay.nativeOpacity === "0", `native captions should be hidden, opacity=${overlay.nativeOpacity}`);
    assert(
      (await page.evaluate(() => document.documentElement.getAttribute("data-dualtran-video-subtitle"))) === "1",
      "html must carry the native-caption-hiding attribute"
    );
    assert(overlay.quickHidden === false, "quick subtitle button should be visible");
    console.log("[video-subtitle] 2. enabled → bilingual overlay + native captions hidden ✓");

    // ── 3. Display mode / order / style live updates ───────────────────
    await writeStorage(serviceWorker, "videoSubtitleDisplayMode", "translation");
    await waitForState(
      page,
      () => {
        const host = document.querySelector("dualtran-video-subtitle-host");
        const source = host?.shadowRoot?.querySelector(".dt-source");
        const translation = host?.shadowRoot?.querySelector(".dt-translation");
        return source?.textContent === "" && translation?.textContent === "译:Hello world";
      },
      "translation-only mode"
    );
    await writeStorage(serviceWorker, "videoSubtitleDisplayMode", "dual");
    await writeStorage(serviceWorker, "videoSubtitleTranslationPosition", "top");
    await waitForState(
      page,
      () => {
        const host = document.querySelector("dualtran-video-subtitle-host");
        const windowEl = host?.shadowRoot?.querySelector(".dt-sub-window");
        return windowEl?.classList.contains("dt-translation-first") === true;
      },
      "translation-first order"
    );
    await writeStorage(serviceWorker, "videoSubtitleStyle", {
      sourceFontFamily: "none",
      sourceFontSize: 150,
      sourceFontWeight: "400",
      sourceTextColor: "#ff0000",
      translationFontFamily: "none",
      translationFontSize: 100,
      translationFontWeight: "400",
      translationTextColor: "#FFFFFF",
      backgroundColor: "#102030",
      backgroundOpacity: 50,
      textShadowType: "outline",
    });
    await waitForState(
      page,
      () => {
        const host = document.querySelector("dualtran-video-subtitle-host");
        const source = host?.shadowRoot?.querySelector(".dt-source");
        return (
          host?.style.getPropertyValue("--dt-sub-bg") === "rgba(16, 32, 48, 0.5)" &&
          source &&
          getComputedStyle(source).color === "rgb(255, 0, 0)"
        );
      },
      "style variables applied"
    );
    const styled = await readOverlay(page);
    assert(styled.translationFirst === true, "order class should persist after style update");
    console.log("[video-subtitle] 3. display mode / order / style live updates ✓");

    // ── 4. Quick panel controls ────────────────────────────────────────
    await page.evaluate(() => {
      const host = document.querySelector("dualtran-video-subtitle-host");
      host.shadowRoot.querySelector(".dt-sub-quick").click();
    });
    await waitForState(
      page,
      () => {
        const host = document.querySelector("dualtran-video-subtitle-host");
        return host.shadowRoot.querySelector(".dt-sub-panel")?.hidden === false;
      },
      "quick panel open"
    );
    await page.evaluate(() => {
      const host = document.querySelector("dualtran-video-subtitle-host");
      const select = host.shadowRoot.querySelector(".dt-sub-panel-display");
      select.value = "translation";
      select.dispatchEvent(new Event("change"));
    });
    const modeAfterPanel = await readStorage(serviceWorker, "videoSubtitleDisplayMode");
    assert(modeAfterPanel === "translation", `quick panel display select should persist, got ${modeAfterPanel}`);

    await page.evaluate(() => {
      const host = document.querySelector("dualtran-video-subtitle-host");
      host.shadowRoot.querySelector(".dt-sub-panel-toggle").click();
    });
    await waitForState(
      page,
      () => {
        const host = document.querySelector("dualtran-video-subtitle-host");
        const source = host?.shadowRoot?.querySelector(".dt-source");
        const translation = host?.shadowRoot?.querySelector(".dt-translation");
        return source?.textContent === "" && translation?.textContent === "";
      },
      "turn off for this video hides lines"
    );
    await page.evaluate(() => {
      const host = document.querySelector("dualtran-video-subtitle-host");
      host.shadowRoot.querySelector(".dt-sub-panel-toggle").click();
    });
    await page.evaluate(() => {
      const host = document.querySelector("dualtran-video-subtitle-host");
      host.shadowRoot.querySelector(".dt-sub-panel-never-show").click();
    });
    await waitForState(
      page,
      () => {
        const host = document.querySelector("dualtran-video-subtitle-host");
        return host.shadowRoot.querySelector(".dt-sub-quick")?.hidden === true;
      },
      "never-show hides quick button"
    );
    assert((await readStorage(serviceWorker, "videoSubtitleQuickButton")) === false, "never-show must persist videoSubtitleQuickButton=false");
    await writeStorage(serviceWorker, "videoSubtitleQuickButton", true);
    await writeStorage(serviceWorker, "videoSubtitleDisplayMode", "dual");
    console.log("[video-subtitle] 4. quick panel controls + session toggle + never-show ✓");

    // ── 5. Master switch off restores native captions ──────────────────
    await writeStorage(serviceWorker, "videoSubtitleEnabled", false);
    await page.waitForFunction(
      () => !document.querySelector("dualtran-video-subtitle-host"),
      null,
      { timeout: 10000 }
    );
    const restored = await page.evaluate(() => ({
      attr: document.documentElement.hasAttribute("data-dualtran-video-subtitle"),
      nativeOpacity: getComputedStyle(document.querySelector(".ytp-caption-window-container")).opacity,
      styleEl: Boolean(document.getElementById("dualtran-video-subtitle-native-css")),
    }));
    assert(restored.attr === false, "disable: html attribute must be removed");
    assert(restored.nativeOpacity === "1", `disable: native captions should be visible, opacity=${restored.nativeOpacity}`);
    assert(restored.styleEl === false, "disable: native caption style element must be removed");
    console.log("[video-subtitle] 5. master switch off → host removed + native captions restored ✓");

    // ── 6. Options page persistence + preview ──────────────────────────
    await page.goto(`chrome-extension://${extensionId}/options/options.html#videoSubtitles`, {
      waitUntil: "load",
    });
    await page.waitForSelector("#videoSubtitleEnabled", { timeout: 5000 });
    await waitForOptionsSelectReady(page, "videoSubtitleService");
    await page.waitForFunction(
      () => document.querySelectorAll("#videoSubtitleSupportedSitesBody tr").length === 10,
      null,
      { timeout: 10000 }
    );
    const optionsInitial = await page.evaluate(() => {
      const nav = document.querySelector('nav a[href="#videoSubtitles"]');
      const section = document.getElementById("videoSubtitles");
      return {
        navLabel: nav ? nav.textContent.trim() : null,
        sectionDisplay: section ? getComputedStyle(section).display : null,
        enabled: document.getElementById("videoSubtitleEnabled").checked,
        service: document.getElementById("videoSubtitleService").value,
        serviceOptions: Array.from(document.getElementById("videoSubtitleService").options).map((o) => o.value),
        displayMode: document.getElementById("videoSubtitleDisplayMode").value,
        previewBg: document.getElementById("videoSubtitleStylePreview").style.getPropertyValue("--dt-sub-bg"),
      };
    });
    assert(optionsInitial.navLabel === "Video subtitles", `nav label expected "Video subtitles", got ${optionsInitial.navLabel}`);
    assert(optionsInitial.sectionDisplay !== "none", "options #videoSubtitles section should be visible");
    assert(optionsInitial.enabled === false, "options: videoSubtitleEnabled checkbox should reflect storage=false");
    assert(JSON.stringify(optionsInitial.serviceOptions) === JSON.stringify(["google", "ai"]), "service options mismatch");
    assert(optionsInitial.service === "google", `service value expected google, got ${optionsInitial.service}`);
    assert(optionsInitial.displayMode === "dual", `display mode expected dual, got ${optionsInitial.displayMode}`);
    assert(optionsInitial.previewBg === "rgba(16, 32, 48, 0.5)", `preview --dt-sub-bg mismatch: ${optionsInitial.previewBg}`);
    console.log("[video-subtitle] 6a. options section renders with persisted values + preview ✓");

    await page.evaluate(() => {
      const checkbox = document.getElementById("videoSubtitleEnabled");
      checkbox.checked = true;
      checkbox.dispatchEvent(new Event("change"));
    });
    const storageEnabled = await readStorage(serviceWorker, "videoSubtitleEnabled");
    assert(storageEnabled === true, `options checkbox should persist true, got ${storageEnabled}`);

    await setOptionsSelectValueAndWait(page, "videoSubtitleService", "ai");
    assert((await readStorage(serviceWorker, "videoSubtitleService")) === "ai", "service select should persist ai");
    await page.waitForFunction(
      () => document.getElementById("videoSubtitleAiInfo")?.style.display !== "none",
      null,
      { timeout: 5000 }
    );
    await setOptionsSelectValueAndWait(page, "videoSubtitleService", "google");

    await page.evaluate(() => {
      const range = document.getElementById("videoSubtitleSourceFontSize");
      range.value = "150";
      range.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await page.waitForFunction(
      () =>
        document.getElementById("videoSubtitleStylePreview").style.getPropertyValue("--dt-sub-source-size") ===
        "30px",
      null,
      { timeout: 5000 }
    );
    const styleAfterRange = await readStorage(serviceWorker, "videoSubtitleStyle");
    assert(styleAfterRange.sourceFontSize === 150, `style range should persist 150, got ${styleAfterRange.sourceFontSize}`);

    await page.reload({ waitUntil: "load" });
    await page.waitForSelector("#videoSubtitleSourceFontSize", { timeout: 5000 });
    await page.waitForFunction(
      () => document.getElementById("videoSubtitleSourceFontSize")?.value === "150",
      null,
      { timeout: 10000 }
    );
    const reloaded = await page.evaluate(() => ({
      enabled: document.getElementById("videoSubtitleEnabled").checked,
      rangeValue: document.getElementById("videoSubtitleSourceFontSize").value,
      previewBg: document.getElementById("videoSubtitleStylePreview").style.getPropertyValue("--dt-sub-bg"),
    }));
    assert(reloaded.enabled === true, "reload: enabled checkbox should stay checked");
    assert(reloaded.rangeValue === "150", "reload: font size range should keep 150");
    assert(reloaded.previewBg === "rgba(16, 32, 48, 0.5)", "reload: preview must re-render the persisted style");

    await page.click("#videoSubtitleResetSourceStyle");
    await page.waitForFunction(
      () => document.getElementById("videoSubtitleSourceFontSize")?.value === "100",
      null,
      { timeout: 5000 }
    );
    const resetStyle = await readStorage(serviceWorker, "videoSubtitleStyle");
    assert(resetStyle.sourceFontSize === 100, `reset should restore source font size 100, got ${resetStyle.sourceFontSize}`);
    assert(resetStyle.backgroundOpacity === 50, "reset must not touch other panels");
    console.log("[video-subtitle] 6b. options controls persist, reload, preview + reset ✓");

    // ── 7. Options page: P2 supported-sites table + site overrides ─────
    const p2Options = await page.evaluate(() => {
      const rows = Array.from(document.querySelectorAll("#videoSubtitleSupportedSitesBody tr"));
      const overrideIds = Array.from(
        document.querySelectorAll("#videoSubtitleSiteOverridesList input[type='checkbox']")
      ).map((input) => input.id);
      const netflix = document.getElementById("videoSubtitleSiteOverride-netflix");
      return {
        rowIds: rows.map((row) => row.getAttribute("data-site-id")),
        youtubeCells: rows[0] ? Array.from(rows[0].children).map((cell) => cell.textContent) : [],
        overrideIds,
        netflixChecked: netflix ? netflix.checked : null,
        netflixIndeterminate: netflix ? netflix.indeterminate : null,
      };
    });
    assert(p2Options.rowIds.length === 10, `options: expected 10 supported site rows, got ${p2Options.rowIds.length}`);
    assert(p2Options.rowIds[0] === "youtube" && p2Options.rowIds.includes("generic-track"), `options: site row ids mismatch: ${p2Options.rowIds}`);
    assert(p2Options.youtubeCells[0] === "YouTube", `options: first site cell expected YouTube, got ${p2Options.youtubeCells[0]}`);
    assert(p2Options.youtubeCells[2] === "Global", `options: region cell expected Global, got ${p2Options.youtubeCells[2]}`);
    assert(
      JSON.stringify(p2Options.overrideIds) ===
        JSON.stringify([
          "videoSubtitleSiteOverride-netflix",
          "videoSubtitleSiteOverride-disneyplus",
          "videoSubtitleSiteOverride-udemy",
          "videoSubtitleSiteOverride-coursera",
          "videoSubtitleSiteOverride-bilibili",
          "videoSubtitleSiteOverride-hulu",
          "videoSubtitleSiteOverride-ted",
          "videoSubtitleSiteOverride-khanacademy",
        ]),
      `options: site override checkboxes mismatch: ${p2Options.overrideIds}`
    );

    await page.evaluate(() => {
      const checkbox = document.getElementById("videoSubtitleSiteOverride-netflix");
      checkbox.checked = false;
      checkbox.dispatchEvent(new Event("change"));
    });
    const overridesAfterToggle = await readStorage(serviceWorker, "videoSubtitleSiteOverrides");
    assert(
      overridesAfterToggle && overridesAfterToggle["www.netflix.com"] === false,
      `options: netflix override should persist false, got ${JSON.stringify(overridesAfterToggle)}`
    );
    await page.click("#videoSubtitleResetSiteOverrides");
    await page.waitForFunction(
      () => document.getElementById("videoSubtitleSiteOverride-netflix")?.indeterminate === true,
      null,
      { timeout: 5000 }
    );
    const overridesAfterReset = await readStorage(serviceWorker, "videoSubtitleSiteOverrides");
    assert(
      overridesAfterReset && Object.keys(overridesAfterReset).length === 0,
      `options: reset should clear overrides, got ${JSON.stringify(overridesAfterReset)}`
    );
    console.log("[video-subtitle] 7. options: supported-sites table + site override toggle/reset ✓");

    // ── 8. Generic HTML5 <track> site (no pageHook) ────────────────────
    await installTrackRoutes(page, trackFixtureHtml);
    let vttRequests = 0;
    const vttRequestListener = (request) => {
      if (request.url().includes("/subs/")) vttRequests += 1;
    };
    page.on("request", vttRequestListener);
    await writeStorage(serviceWorker, "videoSubtitleEnabled", false);
    await writeStorage(serviceWorker, "videoSubtitleSiteOverrides", {});
    await page.goto(TRACK_URL, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(600);
    await page.evaluate(() => {
      window.__dtAddTrack("English", "en", "/subs/en.vtt", false);
    });
    await page.waitForTimeout(1200);
    const disabledTrackOverlay = await readOverlay(page);
    assert(disabledTrackOverlay.host === false, "generic disabled: overlay host must not exist");
    assert(vttRequests === 0, `generic disabled: no VTT request expected, got ${vttRequests}`);

    await writeStorage(serviceWorker, "videoSubtitleEnabled", true);
    await waitForState(
      page,
      () => {
        const host = document.querySelector("dualtran-video-subtitle-host");
        return Boolean(host && host.shadowRoot && host.shadowRoot.querySelector(".dt-source"));
      },
      "generic track overlay host mounted"
    );
    await page.evaluate(() => window.__dtSetTime(0.5));
    await waitForState(
      page,
      () => {
        const host = document.querySelector("dualtran-video-subtitle-host");
        const source = host?.shadowRoot?.querySelector(".dt-source");
        const translation = host?.shadowRoot?.querySelector(".dt-translation");
        return source?.textContent === "Track hello" && translation?.textContent === "译:Track hello";
      },
      "generic track bilingual lines rendered"
    );
    const genericState = await page.evaluate(() => {
      const video = document.getElementById("dt-track-video");
      const host = document.querySelector("dualtran-video-subtitle-host");
      return {
        modes: Array.from(video.textTracks).map((track) => track.mode),
        hostParentId: host?.parentElement?.id || null,
      };
    });
    assert(genericState.modes[0] === "hidden", `generic: selected track should be hidden, got ${genericState.modes[0]}`);
    assert(
      genericState.hostParentId === "generic-player",
      `generic: overlay should mount on the video parent, got ${genericState.hostParentId}`
    );

    await page.evaluate(() => {
      window.__dtAddTrack("中文", "zh-CN", "/subs/zh.vtt", true);
    });
    await waitForState(
      page,
      () => {
        const host = document.querySelector("dualtran-video-subtitle-host");
        const source = host?.shadowRoot?.querySelector(".dt-source");
        const translation = host?.shadowRoot?.querySelector(".dt-translation");
        return source?.textContent === "中文一" && translation?.textContent === "";
      },
      "generic track re-selects the new default zh track without translation"
    );
    const genericModesZh = await page.evaluate(() =>
      Array.from(document.getElementById("dt-track-video").textTracks).map((track) => track.mode)
    );
    assert(genericModesZh[1] === "hidden", `generic: zh track should be hidden, got ${genericModesZh[1]}`);
    assert(genericModesZh[0] === "disabled", `generic: previous en track should be restored, got ${genericModesZh[0]}`);

    await writeStorage(serviceWorker, "videoSubtitleEnabled", false);
    await page.waitForFunction(() => !document.querySelector("dualtran-video-subtitle-host"), null, { timeout: 10000 });
    const genericAfterDisable = await page.evaluate(() =>
      Array.from(document.getElementById("dt-track-video").textTracks).map((track) => track.mode)
    );
    assert(
      genericAfterDisable[1] !== "hidden",
      `generic disable: selected track must be restored, got ${genericAfterDisable[1]}`
    );
    page.off("request", vttRequestListener);
    await page.unroute("https://video.example.com/**").catch(() => {});
    console.log("[video-subtitle] 8. generic HTML5 <track> path (disabled → cues → switch track → disable) ✓");

    // ── 9. Hook site capture: Bilibili fixture + pageHook ──────────────
    await writeStorage(serviceWorker, "videoSubtitleEnabled", true);
    await writeStorage(serviceWorker, "videoSubtitleAutoEnable", true);
    await writeStorage(serviceWorker, "videoSubtitleSiteOverrides", {});
    await writeStorage(serviceWorker, "videoSubtitleDisplayMode", "dual");
    await installBilibiliRoutes(page, bilibiliFixtureHtml);
    await page.goto(BILIBILI_URL, { waitUntil: "domcontentloaded" });
    await waitForState(
      page,
      () => window.__dualtranVideoSubtitleInstalled === true,
      "bilibili pageHook installed"
    );
    await waitForState(
      page,
      () => {
        const host = document.querySelector("dualtran-video-subtitle-host");
        return Boolean(host && host.shadowRoot && host.shadowRoot.querySelector(".dt-source"));
      },
      "bilibili overlay host mounted before capture"
    );
    await page.evaluate(() => window.__dtFetchBilibiliSubtitle());
    await waitForState(
      page,
      () => {
        const host = document.querySelector("dualtran-video-subtitle-host");
        return Boolean(host && host.shadowRoot && host.shadowRoot.querySelector(".dt-source"));
      },
      "bilibili capture overlay mounted"
    );
    await page.evaluate(() => window.__dtSetTime(0.5));
    await waitForState(
      page,
      () => {
        const host = document.querySelector("dualtran-video-subtitle-host");
        const source = host?.shadowRoot?.querySelector(".dt-source");
        const translation = host?.shadowRoot?.querySelector(".dt-translation");
        return source?.textContent === "Bilibili 字幕" && translation?.textContent === "译:Bilibili 字幕";
      },
      "bilibili captured cues translated"
    );
    const biliState = await page.evaluate(() => {
      const native = document.querySelector(".bpx-player-subtitle-panel");
      return {
        nativeOpacity: native ? getComputedStyle(native).opacity : null,
        attr: document.documentElement.getAttribute("data-dualtran-video-subtitle"),
        styleText: document.getElementById("dualtran-video-subtitle-native-css")?.textContent || "",
      };
    });
    assert(biliState.nativeOpacity === "0", `bilibili: native captions should be hidden, opacity=${biliState.nativeOpacity}`);
    assert(biliState.attr === "1", "bilibili: html must carry the native-caption-hiding attribute");
    assert(
      biliState.styleText.includes(".bpx-player-subtitle-panel-text"),
      `bilibili: native caption CSS should target the Bilibili panel, got ${biliState.styleText}`
    );
    console.log("[video-subtitle] 9. hook site (Bilibili) captured JSON → bilingual overlay ✓");

  } finally {
    await page.unroute("https://www.youtube.com/**").catch(() => {});
    await page.unroute("https://video.example.com/**").catch(() => {});
    await page.unroute("https://www.bilibili.com/**").catch(() => {});
    await page.unroute("https://aisubtitle.hdslb.com/**").catch(() => {});
    await removeGoogleMock(serviceWorker).catch(() => {});
    await restoreStorageSnapshot(serviceWorker, snapshot).catch(() => {});
  }
}
