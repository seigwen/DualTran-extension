/**
 * DualTran E2E — manga / image translation (plan 152 P1).
 *
 * Serves `extra/e2e/image-translation.html` under https://www.pixiv.net/ (a
 * built-in manga site so the page-level entry button is shown). The fixture
 * embeds a real 480×320 PNG ("Hello" / "World") as a data URL so the
 * background fetch permission path is not needed for the page tests.
 *
 * Covers:
 *   1. options page: defaults, toggle persistence (reload), blocked-sites list,
 *      supported-sites table rows, permission status row
 *   2. disabled by default → no entry button / quick button / vision request
 *   3. AI vision via the aimock server → quick button (hover) → clone swap +
 *      restore + retranslate + cache hit (no extra vision request)
 *   4. manga entry button → page mode → observer translates newly added
 *      images → 4a: "Show original" sticks while page mode stays on, then
 *      re-translate (cache hit) and "Translate again" still work (DUAA-46)
 *      → second click restores everything
 *   5. context-menu commands (`dualtranImageCommand`: translate / translatePage)
 *   6. local OCR path (Tesseract.js in the offscreen document) → Google mock →
 *      redraw
 *   7. options AI status row (models.dev vision capability)
 *   8. disabling the master switch removes hosts and restores images
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readStorage, writeStorage, screenshotCheckpoint, waitForOptionsSelectReady } from "./setup.mjs";

export const name = "image-translation";
export const needsMock = true;
export const smoke = false;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE_PATH = path.resolve(__dirname, "../../extra/e2e/image-translation.html");
const FIXTURE_URL = "https://www.pixiv.net/dualtran-image-translation-fixture";
const MOCK_REQUEST_LOG_URL = "http://127.0.0.1:8788/request-log";
const MOCK_REQUEST_LOG_RESET_URL = "http://127.0.0.1:8788/request-log/reset";

let activeServiceWorker = null;

function assert(condition, message) {
  if (!condition) throw new Error(`[image-translation] ${message}`);
}

async function resetMockRequestLog() {
  await fetch(MOCK_REQUEST_LOG_RESET_URL, { method: "POST" }).catch(() => {});
}

async function readMockRequestLog() {
  const response = await fetch(MOCK_REQUEST_LOG_URL);
  if (!response.ok) return [];
  const json = await response.json();
  return Array.isArray(json.requests) ? json.requests : [];
}

async function installGoogleMock(serviceWorker) {
  await serviceWorker.evaluate(() => {
    if (!globalThis.__imageTranslationOriginalFetch) {
      globalThis.__imageTranslationOriginalFetch = globalThis.fetch;
    }
    const translateFor = (text) => `译:${String(text ?? "")}`;
    globalThis.__imageTranslationGoogleCalls = 0;
    globalThis.fetch = async (input, init) => {
      const url = typeof input === "string" ? input : (input?.url || "");
      if (!url.includes("translate.googleapis.com")) {
        return globalThis.__imageTranslationOriginalFetch.call(globalThis, input, init);
      }
      globalThis.__imageTranslationGoogleCalls =
        (globalThis.__imageTranslationGoogleCalls || 0) + 1;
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
    if (globalThis.__imageTranslationOriginalFetch) {
      globalThis.fetch = globalThis.__imageTranslationOriginalFetch;
      delete globalThis.__imageTranslationOriginalFetch;
    }
  });
}

async function installRoutes(page, fixtureHtml) {
  await page.route("https://www.pixiv.net/**", (route) => {
    const url = route.request().url();
    if (url.startsWith(FIXTURE_URL)) {
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: fixtureHtml,
      });
    }
    return route.fulfill({ status: 404, contentType: "text/plain", body: "not found" });
  });
}

async function readImagePageState(page) {
  return page.evaluate(() => {
    const entryHost = document.getElementById("dualtran-image-entry-host");
    const entryButton = entryHost?.shadowRoot?.getElementById("dualtran-image-entry-btn");
    const toolsHost = document.getElementById("dualtran-image-tools-host");
    const testImage = document.getElementById("test-image");
    const clones = Array.from(document.querySelectorAll("img.dualtran-img-translated"));
    const statusHosts = document.querySelectorAll(".dualtran-image-status-host");
    return {
      entryHost: Boolean(entryHost),
      entryState: entryButton ? entryButton.getAttribute("data-state") : null,
      entryTitle: entryButton ? entryButton.getAttribute("title") : null,
      toolsHost: Boolean(toolsHost),
      toolsVisible: Boolean(toolsHost && toolsHost.style.display !== "none"),
      cloneCount: clones.length,
      cloneSrc: clones[0] ? clones[0].getAttribute("src") : null,
      cloneWidth: clones[0] ? clones[0].naturalWidth : 0,
      cloneHeight: clones[0] ? clones[0].naturalHeight : 0,
      originalDisplay: testImage ? testImage.style.display : null,
      statusHostCount: statusHosts.length,
      statusText:
        statusHosts[0]?.shadowRoot?.querySelector("[data-dualtran-image-status-label]")?.textContent || "",
      imageCount: document.querySelectorAll("img.dualtran-img-translated").length,
      allImageCount: document.querySelectorAll("img").length,
    };
  });
}

async function waitForPageState(page, predicate, label, arg = null, timeout = 20000) {
  try {
    await page.waitForFunction(predicate, arg, { timeout });
  } catch (error) {
    const state = await readImagePageState(page).catch(() => null);
    throw new Error(`[image-translation] timeout waiting for: ${label} — state=${JSON.stringify(state)}`);
  }
}

async function hoverTestImage(page) {
  const box = await page.evaluate(() => {
    const clone = document.querySelector("img.dualtran-img-translated");
    const img = clone && clone.offsetParent !== null ? clone : document.getElementById("test-image");
    if (!img) return null;
    img.scrollIntoView({ block: "center" });
    const rect = img.getBoundingClientRect();
    return {
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
      width: rect.width,
      height: rect.height,
    };
  });
  assert(box && box.width > 0, "test image has no bounding box");
  // Leave the image first so re-entering fires a fresh pointerover (moving
  // inside the same element does not re-fire pointerover).
  await page.mouse.move(2, 2);
  await page.mouse.move(box.x, box.y);
  await page.mouse.move(box.x + 2, box.y + 2);
}

async function waitForToolsButton(page, action, timeout = 10000) {
  try {
    await page.waitForFunction(
      (wantedAction) => {
        const host = document.getElementById("dualtran-image-tools-host");
        if (!host || host.style.display === "none") return false;
        const button = host.shadowRoot?.querySelector(`[data-action="${wantedAction}"]`);
        return Boolean(button);
      },
      action,
      { timeout }
    );
  } catch (error) {
    const debug = await page
      .evaluate(() => {
        const host = document.getElementById("dualtran-image-tools-host");
        const img = document.getElementById("test-image");
        return {
          host: host
            ? { display: host.style.display, html: host.shadowRoot ? host.shadowRoot.innerHTML.slice(0, 200) : "no-shadow" }
            : null,
          img: img
            ? { naturalWidth: img.naturalWidth, width: img.width, rect: img.getBoundingClientRect().toJSON() }
            : null,
        };
      })
      .catch(() => null);
    const swDebug = activeServiceWorker
      ? await activeServiceWorker
          .evaluate(async () => {
            const keys = [
              "imageTranslationEnabled",
              "imageToolsEnabled",
              "imageToolsDelayTime",
              "imageToolsBlockedSites",
              "imageHoverTranslate",
              "imageMangaEntry",
              "imageTranslationProvider",
            ];
            return chrome.storage.local.get(keys);
          })
          .catch((e) => ({ error: String(e) }))
      : null;
    throw new Error(`[image-translation] tools button "${action}" timeout: ${JSON.stringify(debug)} sw=${JSON.stringify(swDebug)}`);
  }
}

async function clickToolsButton(page, action) {
  await waitForToolsButton(page, action);
  await page.evaluate((wantedAction) => {
    const host = document.getElementById("dualtran-image-tools-host");
    host.shadowRoot.querySelector(`[data-action="${wantedAction}"]`).click();
  }, action);
}

async function sendImageCommand(serviceWorker, message) {
  return serviceWorker.evaluate(async (payload) => {
    const tabs = await chrome.tabs.query({});
    let delivered = 0;
    for (const tab of tabs) {
      if (!tab.id) continue;
      delivered += await new Promise((resolve) => {
        try {
          chrome.tabs.sendMessage(tab.id, payload, () => {
            const failed = Boolean(chrome.runtime.lastError);
            resolve(failed ? 0 : 1);
          });
        } catch (_) {
          resolve(0);
        }
      });
    }
    return delivered;
  }, message);
}

async function clickEntryButton(page) {
  await page.evaluate(() => {
    const host = document.getElementById("dualtran-image-entry-host");
    host.shadowRoot.getElementById("dualtran-image-entry-btn").click();
  });
}

function visionRequests(requests) {
  return requests.filter((entry) => {
    const body = String(entry.body || "");
    return body.includes("image_url") && body.includes("Translate all text in this image.");
  });
}

/** Read store-only ZIP local file headers until the central directory. */
function readZipLocalEntries(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder();
  const entries = [];
  let offset = 0;
  while (offset + 30 <= bytes.length) {
    if (view.getUint32(offset, true) !== 0x04034b50) break;
    const size = view.getUint32(offset + 18, true);
    const nameLength = view.getUint16(offset + 26, true);
    const extraLength = view.getUint16(offset + 28, true);
    const name = decoder.decode(bytes.subarray(offset + 30, offset + 30 + nameLength));
    const dataStart = offset + 30 + nameLength + extraLength;
    entries.push({ name, data: bytes.slice(dataStart, dataStart + size) });
    offset = dataStart + size;
  }
  return entries;
}

async function waitForVisionRequestCount(expected, label, timeout = 15000) {
  const started = Date.now();
  for (;;) {
    const count = visionRequests(await readMockRequestLog()).length;
    if (count >= expected) return count;
    if (Date.now() - started > timeout) {
      throw new Error(`[image-translation] timeout waiting for ${label}: vision requests=${count}, expected=${expected}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

async function assertImageTranslationOptionsVisible(page) {
  const view = await page.evaluate(() => {
    const section = document.getElementById("mangaImage");
    const groups = section ? section.querySelectorAll(".w3-row-padding, .w3-card, .w3-panel").length : 0;
    const table = document.querySelectorAll("#imageSupportedSitesBody tr").length;
    const controls = [
      "imageTranslationEnabled",
      "imageMangaEntry",
      "imageToolsEnabled",
      "imageToolsBlockedSitesList",
      "imageHoverTranslate",
      "imageTranslationProvider",
      "imageToolsDelayTime",
      "imagePermissionStatus",
      "imageInpaintEnabled",
      "imageInpaintModel",
      "imageInpaintStatus",
      "imageGlossary",
      "imageCustomPrompt",
      "imagePromptSave",
      "imageExportEntryNote",
    ].filter((id) => Boolean(document.getElementById(id))).length;
    return { section: Boolean(section), controls, table, groups };
  });
  assert(view.section, "visual: #mangaImage section missing");
  assert(view.controls === 15, `visual: expected 15 image controls, got ${view.controls}`);
  assert(view.table >= 45, `visual: supported sites table rows ${view.table}`);
}

async function assertTranslatedImageVisible(page) {
  const view = await page.evaluate(() => {
    const clone = document.querySelector("img.dualtran-img-translated");
    const original = document.getElementById("test-image");
    return {
      clone: Boolean(clone),
      loaded: Boolean(clone && clone.naturalWidth === 480 && clone.naturalHeight === 320),
      blob: Boolean(clone && String(clone.getAttribute("src")).startsWith("blob:")),
      originalHidden: Boolean(original && original.style.display === "none"),
    };
  });
  assert(view.clone && view.loaded, "visual: translated clone must be loaded at 480x320");
  assert(view.blob, "visual: translated clone must use a blob URL");
  assert(view.originalHidden, "visual: original image must stay hidden");
}

export async function run(scope) {
  const { page, serviceWorker, extensionId, mockServerConfig } = scope;
  const fixtureHtml = fs.readFileSync(FIXTURE_PATH, "utf8");
  activeServiceWorker = serviceWorker;
  await installRoutes(page, fixtureHtml);
  await installGoogleMock(serviceWorker);

  const optionsUrl = `chrome-extension://${extensionId}/options/options.html#mangaImage`;
  const defaults = {
    imageTranslationEnabled: false,
    imageMangaEntry: true,
    imageToolsEnabled: false,
    imageToolsBlockedSites: [],
    imageHoverTranslate: true,
    imageToolsDelayTime: 200,
    imageTranslationProvider: "auto",
    imageAutoAdapt: true,
    imageAutoAdaptRules: [],
    imageTouchGesture: true,
    imageInpaintEnabled: false,
    imageInpaintModel: "",
    imageInpaintTimeoutMs: 120000,
    imageGlossary: [],
    imageCustomPrompt: "",
  };
  const openrouterBase = mockServerConfig.openRouterApiBase;

  try {
    // ── 1. Options page: defaults, persistence, table, blocked list ────
    for (const [key, value] of Object.entries(defaults)) {
      await writeStorage(serviceWorker, key, value);
    }
    await writeStorage(serviceWorker, "targetLanguages", ["zh-CN", "en", "de"]);
    await writeStorage(serviceWorker, "targetLanguage", "zh-CN");
    await page.goto(optionsUrl, { waitUntil: "load" });
    await waitForOptionsSelectReady(page, "imageTranslationProvider");
    await page.waitForFunction(
      () => document.querySelectorAll("#imageSupportedSitesBody tr").length > 0,
      null,
      { timeout: 10000 }
    );

    const initial = await page.evaluate(() => ({
      enabled: document.getElementById("imageTranslationEnabled").checked,
      mangaEntry: document.getElementById("imageMangaEntry").checked,
      tools: document.getElementById("imageToolsEnabled").checked,
      hover: document.getElementById("imageHoverTranslate").checked,
      provider: document.getElementById("imageTranslationProvider").value,
      delay: document.getElementById("imageToolsDelayTime").value,
      rows: document.querySelectorAll("#imageSupportedSitesBody tr").length,
      columns: document.querySelectorAll("#imageSupportedSitesBody tr:first-child td").length,
      navText: document.querySelector('nav a[href="#mangaImage"]')?.textContent?.trim(),
      sectionVisible: document.getElementById("mangaImage").style.display !== "none",
      autoAdapt: document.getElementById("imageAutoAdapt").checked,
      touchGesture: document.getElementById("imageTouchGesture").checked,
      touchRowDisplay: getComputedStyle(document.getElementById("imageTouchGestureRow")).display,
      autoAdaptedListRows: document.querySelectorAll("#imageAutoAdaptedSitesList li").length,
      autoAdaptedEmptyVisible:
        getComputedStyle(document.getElementById("imageAutoAdaptedSitesEmpty")).display !== "none",
      cacheClearBtn: Boolean(document.getElementById("imageCacheClear")),
      inpaintEnabled: document.getElementById("imageInpaintEnabled").checked,
      inpaintModel: document.getElementById("imageInpaintModel").value,
      inpaintStatus: document.getElementById("imageInpaintStatus").textContent,
      glossary: document.getElementById("imageGlossary").value,
      customPrompt: document.getElementById("imageCustomPrompt").value,
      exportNote: Boolean(document.getElementById("imageExportEntryNote")),
      settingsCards: document.querySelectorAll("#mangaImage .dt-settings-card").length,
      groupHeadings: document.querySelectorAll("#mangaImage h4.dt-sub-group-title").length,
      headingsOutsideCards: [...document.querySelectorAll("#mangaImage h4.dt-sub-group-title")].filter(
        (h) => !h.closest(".dt-settings-card")
      ).length,
      radioGroups: document.querySelectorAll("#mangaImage .dt-radio-group[role='radiogroup']").length,
    }));
    assert(initial.enabled === false, "options: master switch default must be off");
    assert(initial.mangaEntry === true, "options: manga entry default must be on");
    assert(initial.tools === false, "options: tools button default must be off");
    assert(initial.hover === true, "options: hover default must be on");
    assert(initial.provider === "auto", "options: provider default must be auto");
    assert(initial.delay === "200", `options: delay default 200, got ${initial.delay}`);
    assert(initial.rows >= 45 && initial.rows <= 70, `options: expected ~50 manga sites, got ${initial.rows}`);
    assert(initial.columns === 3, "options: table must have 3 columns");
    assert(initial.navText && initial.navText.length > 0, "options: sidebar entry label missing");
    assert(initial.sectionVisible, "options: #mangaImage section should be visible on #mangaImage hash");
    assert(initial.autoAdapt === true, "options: auto-adapt default must be on");
    assert(initial.touchGesture === true, "options: touch gesture default must be on");
    assert(initial.touchRowDisplay === "none", "options: touch gesture row must be hidden on desktop");
    assert(initial.autoAdaptedListRows === 0, "options: auto-adapted list must start empty");
    assert(initial.autoAdaptedEmptyVisible, "options: auto-adapted empty state must be visible");
    assert(initial.cacheClearBtn, "options: cache clear button missing");
    assert(initial.inpaintEnabled === false, "options: inpainting toggle default must be off");
    assert(initial.inpaintModel === "", "options: inpainting model default must be empty");
    assert(initial.inpaintStatus.length > 0, "options: inpainting status row must render text");
    assert(initial.glossary === "", "options: glossary editor default must be empty");
    assert(initial.customPrompt === "", "options: custom prompt editor default must be empty");
    assert(initial.exportNote === true, "options: export entry note missing");
    assert(initial.settingsCards === 6, `options: expected 6 settings cards in mangaImage, got ${initial.settingsCards}`);
    assert(initial.groupHeadings === 6, `options: expected 6 group headings, got ${initial.groupHeadings}`);
    assert(initial.headingsOutsideCards === 0, `options: ${initial.headingsOutsideCards} manga group heading(s) outside cards`);
    assert(initial.radioGroups === 1, `options: expected 1 radio group in mangaImage, got ${initial.radioGroups}`);

    // Persist: toggle master switch, provider, delay and add a blocked site.
    await page.evaluate(() => {
      const enabled = document.getElementById("imageTranslationEnabled");
      enabled.checked = true;
      enabled.onchange({ target: enabled });
      const provider = document.getElementById("imageTranslationProvider");
      provider.value = "local";
      provider.onchange({ target: provider });
      const delay = document.getElementById("imageToolsDelayTime");
      delay.value = "300";
      delay.onchange({ target: delay });
      const input = document.getElementById("imageToolsBlockedSiteInput");
      input.value = "https://www.example.com/path";
      document.getElementById("imageToolsBlockedSiteAdd").onclick();
      const autoAdapt = document.getElementById("imageAutoAdapt");
      autoAdapt.checked = false;
      autoAdapt.onchange({ target: autoAdapt });
      const touch = document.getElementById("imageTouchGesture");
      touch.checked = false;
      touch.onchange({ target: touch });
      const inpaint = document.getElementById("imageInpaintEnabled");
      inpaint.checked = true;
      inpaint.onchange({ target: inpaint });
      const inpaintModel = document.getElementById("imageInpaintModel");
      inpaintModel.value = "gpt-image-2";
      inpaintModel.onchange({ target: inpaintModel });
      document.getElementById("imageGlossary").value = "Hello => 你好";
      document.getElementById("imageCustomPrompt").value = "Keep honorifics";
      document.getElementById("imagePromptSave").onclick();
    });
    await page.waitForTimeout(200);
    assert((await readStorage(serviceWorker, "imageTranslationEnabled")) === true, "options: enable not stored");
    assert((await readStorage(serviceWorker, "imageTranslationProvider")) === "local", "options: provider not stored");
    assert((await readStorage(serviceWorker, "imageToolsDelayTime")) === 300, "options: delay not stored");
    assert(
      JSON.stringify(await readStorage(serviceWorker, "imageToolsBlockedSites")) === JSON.stringify(["example.com"]),
      "options: blocked sites not stored normalized"
    );
    assert((await readStorage(serviceWorker, "imageAutoAdapt")) === false, "options: auto-adapt toggle not stored");
    assert((await readStorage(serviceWorker, "imageTouchGesture")) === false, "options: touch gesture toggle not stored");
    assert((await readStorage(serviceWorker, "imageInpaintEnabled")) === true, "options: inpainting toggle not stored");
    assert((await readStorage(serviceWorker, "imageInpaintModel")) === "gpt-image-2", "options: inpainting model not stored");
    assert(
      JSON.stringify(await readStorage(serviceWorker, "imageGlossary")) === JSON.stringify([{ from: "Hello", to: "你好" }]),
      "options: glossary not stored normalized"
    );
    assert((await readStorage(serviceWorker, "imageCustomPrompt")) === "Keep honorifics", "options: custom prompt not stored");

    // Reload → values refill from storage.
    await page.goto(optionsUrl, { waitUntil: "load" });
    await waitForOptionsSelectReady(page, "imageTranslationProvider");
    const persisted = await page.evaluate(() => ({
      enabled: document.getElementById("imageTranslationEnabled").checked,
      provider: document.getElementById("imageTranslationProvider").value,
      delay: document.getElementById("imageToolsDelayTime").value,
      blocked: Array.from(document.querySelectorAll("#imageToolsBlockedSitesList li span")).map((s) => s.textContent),
      permissionVisible: document.getElementById("imagePermissionGrant").style.display !== "none",
      autoAdapt: document.getElementById("imageAutoAdapt").checked,
      touchGesture: document.getElementById("imageTouchGesture").checked,
      inpaintEnabled: document.getElementById("imageInpaintEnabled").checked,
      inpaintModel: document.getElementById("imageInpaintModel").value,
      glossary: document.getElementById("imageGlossary").value,
      customPrompt: document.getElementById("imageCustomPrompt").value,
    }));
    assert(persisted.enabled === true, "options: enable refill failed");
    assert(persisted.provider === "local", "options: provider refill failed");
    assert(persisted.delay === "300", "options: delay refill failed");
    assert(persisted.blocked.includes("example.com"), "options: blocked site refill failed");
    assert(persisted.permissionVisible === true, "options: permission grant button should show when permission missing");
    assert(persisted.autoAdapt === false, "options: auto-adapt refill failed");
    assert(persisted.touchGesture === false, "options: touch gesture refill failed");
    assert(persisted.inpaintEnabled === true, "options: inpainting toggle refill failed");
    assert(persisted.inpaintModel === "gpt-image-2", "options: inpainting model refill failed");
    assert(persisted.glossary === "Hello => 你好", "options: glossary refill failed");
    assert(persisted.customPrompt === "Keep honorifics", "options: custom prompt refill failed");
    await assertImageTranslationOptionsVisible(page);
    await screenshotCheckpoint(page, "image-translation-options", { scenario: name });
    await page.evaluate(() => {
      document.getElementById("imageSupportedSitesBody").closest("table").scrollIntoView({ block: "center" });
    });
    await assertImageTranslationOptionsVisible(page);
    await screenshotCheckpoint(page, "image-translation-options-support", { scenario: name });
    await page.evaluate(() => window.scrollTo(0, 0));
    console.log("[image-translation] 1. options page (defaults, persistence, table, blocked sites) ✓");

    // ── 2. Disabled by default: no hosts, no requests ──────────────────
    await writeStorage(serviceWorker, "imageTranslationEnabled", false);
    await writeStorage(serviceWorker, "imageTranslationProvider", "auto");
    await writeStorage(serviceWorker, "imageToolsDelayTime", 0);
    await writeStorage(serviceWorker, "imageToolsBlockedSites", []);
    await writeStorage(serviceWorker, "imageToolsEnabled", true);
    await writeStorage(serviceWorker, "imageMangaEntry", true);
    await writeStorage(serviceWorker, "imageHoverTranslate", true);
    await writeStorage(serviceWorker, "imageAutoAdapt", true);
    await writeStorage(serviceWorker, "imageAutoAdaptRules", []);
    await writeStorage(serviceWorker, "imageTouchGesture", true);
    await writeStorage(serviceWorker, "imageInpaintEnabled", false);
    await writeStorage(serviceWorker, "imageInpaintModel", "");
    await writeStorage(serviceWorker, "imageInpaintTimeoutMs", 120000);
    await writeStorage(serviceWorker, "imageGlossary", []);
    await writeStorage(serviceWorker, "imageCustomPrompt", "");
    await resetMockRequestLog();
    await page.goto(FIXTURE_URL, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(1500);
    const disabledState = await readImagePageState(page);
    assert(disabledState.entryHost === false, "disabled: entry host must not exist");
    assert(disabledState.toolsHost === false, "disabled: tools host must not exist");
    await hoverTestImage(page);
    await page.waitForTimeout(500);
    const disabledAfterHover = await readImagePageState(page);
    assert(disabledAfterHover.toolsVisible === false, "disabled: quick button must not appear");
    assert(disabledAfterHover.cloneCount === 0, "disabled: no image translated");
    const disabledRequests = visionRequests(await readMockRequestLog());
    assert(disabledRequests.length === 0, "disabled: no vision request expected");
    console.log("[image-translation] 2. disabled by default → zero hosts / zero requests ✓");

    // ── 3. AI vision path via aimock (quick button + cache) ────────────
    await writeStorage(serviceWorker, "aiProvider", "openrouter");
    await writeStorage(serviceWorker, "providerConfigs", {
      openrouter: {
        apiKey: "sk-image-translation-test",
        apiBase: openrouterBase,
        model: "openai/gpt-4o-mini",
      },
    });
    await writeStorage(serviceWorker, "imageTranslationEnabled", true);
    await resetMockRequestLog();

    await waitForPageState(
      page,
      () => Boolean(document.getElementById("dualtran-image-entry-host")),
      "entry host appears on pixiv after enabling"
    );
    const enabledState = await readImagePageState(page);
    assert(enabledState.entryState === "original", `entry state should be original, got ${enabledState.entryState}`);

    await hoverTestImage(page);
    await clickToolsButton(page, "translate");
    await waitForPageState(
      page,
      () => {
        const clone = document.querySelector("img.dualtran-img-translated");
        return Boolean(clone && clone.naturalWidth > 0);
      },
      "AI vision translated clone"
    );
    const translated = await readImagePageState(page);
    assert(translated.cloneCount === 1, "vision: expected one translated clone");
    assert(String(translated.cloneSrc).startsWith("blob:"), `vision: clone src should be blob:, got ${translated.cloneSrc}`);
    assert(translated.cloneWidth === 480 && translated.cloneHeight === 320, "vision: translated image size must match original");
    assert(translated.originalDisplay === "none", "vision: original must be hidden");
    assert(translated.statusHostCount === 0, "vision: status pill must hide after success");

    let requests = visionRequests(await readMockRequestLog());
    assert(requests.length === 1, `vision: expected 1 vision request, got ${requests.length}`);
    assert(String(requests[0].body).includes("Chinese (Simplified)"), "vision: system prompt must name the target language");
    await assertTranslatedImageVisible(page);
    await screenshotCheckpoint(page, "image-translation-translated", { scenario: name });
    console.log("[image-translation] 3a. AI vision → clone swap + request shape ✓");

    // Show original restores the DOM.
    await hoverTestImage(page);
    await clickToolsButton(page, "show-original");
    await waitForPageState(
      page,
      () => !document.querySelector("img.dualtran-img-translated"),
      "restore removes clone"
    );
    const restored = await readImagePageState(page);
    assert(restored.originalDisplay === "", "restore: original display must be reset");

    // Restore + translate again → cache hit (no second vision request).
    await hoverTestImage(page);
    await clickToolsButton(page, "translate");
    await waitForPageState(
      page,
      () => Boolean(document.querySelector("img.dualtran-img-translated")),
      "cache-hit clone appears"
    );
    requests = visionRequests(await readMockRequestLog());
    assert(requests.length === 1, `vision: cache hit must not request again, got ${requests.length}`);

    // Retranslate forces a fresh request (and replaces the clone's blob URL).
    const cloneSrcBeforeRetranslate = await page.evaluate(
      () => document.querySelector("img.dualtran-img-translated")?.getAttribute("src") || ""
    );
    await hoverTestImage(page);
    await clickToolsButton(page, "retranslate");
    await waitForVisionRequestCount(2, "retranslate vision request");
    await waitForPageState(
      page,
      (before) => {
        const clone = document.querySelector("img.dualtran-img-translated");
        return Boolean(
          clone &&
            clone.naturalWidth > 0 &&
            clone.getAttribute("src") &&
            clone.getAttribute("src") !== before
        );
      },
      "retranslate replaces the clone blob URL",
      cloneSrcBeforeRetranslate
    );
    requests = visionRequests(await readMockRequestLog());
    assert(requests.length === 2, `vision: retranslate must issue a fresh request, got ${requests.length}`);
    console.log("[image-translation] 3b. restore / cache hit / retranslate ✓");

    // ── 4. Manga entry button → page mode + observer continuation ──────
    await clickEntryButton(page);
    await waitForPageState(
      page,
      () => {
        const host = document.getElementById("dualtran-image-entry-host");
        const button = host?.shadowRoot?.getElementById("dualtran-image-entry-btn");
        return button?.getAttribute("data-state") === "translated";
      },
      "entry button translated state"
    );
    const pageTranslated = await readImagePageState(page);
    assert(pageTranslated.cloneCount === 1, "page mode: first image translated");

    // Newly appended large image must be auto-translated by the observer.
    await page.evaluate(() => {
      const source = document.getElementById("test-image");
      const extra = document.createElement("img");
      extra.id = "extra-image";
      extra.width = 480;
      extra.height = 320;
      extra.src = source.src;
      document.body.appendChild(extra);
    });
    await waitForPageState(
      page,
      () => {
        const clones = document.querySelectorAll("img.dualtran-img-translated");
        return Array.from(clones).filter((clone) => clone.naturalWidth === 480).length >= 2;
      },
      "observer auto-translates newly added image"
    );

    // DUAA-46: in page mode "Show original" must stick. The restore writes
    // `style.display` back on the original; the page observer must ignore that
    // mutation instead of re-enqueueing (and instantly re-translating) it.
    await hoverTestImage(page);
    await clickToolsButton(page, "show-original");
    await waitForPageState(
      page,
      () => document.querySelectorAll("img.dualtran-img-translated").length === 1,
      "page mode: show original removes one clone"
    );
    await page.waitForTimeout(1500);
    const afterShowOriginal = await readImagePageState(page);
    assert(
      afterShowOriginal.cloneCount === 1,
      `page mode: restored image must stay original, got ${afterShowOriginal.cloneCount} clone(s)`
    );
    assert(
      afterShowOriginal.originalDisplay === "",
      `page mode: restored original display must be empty, got "${afterShowOriginal.originalDisplay}"`
    );
    assert(
      afterShowOriginal.entryState === "translated",
      `page mode: entry button must stay translated, got ${afterShowOriginal.entryState}`
    );

    // Hover the restored original → "Translate image" → cache hit (no request).
    const restoredBox = await page.evaluate(() => {
      const img = document.getElementById("test-image");
      img.scrollIntoView({ block: "center" });
      const rect = img.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    });
    await page.mouse.move(2, 2);
    await page.mouse.move(restoredBox.x, restoredBox.y);
    await page.mouse.move(restoredBox.x + 2, restoredBox.y + 2);
    await clickToolsButton(page, "translate");
    await waitForPageState(
      page,
      () => document.querySelectorAll("img.dualtran-img-translated").length === 2,
      "page mode: restored image translates again on demand"
    );
    requests = visionRequests(await readMockRequestLog());
    assert(requests.length === 2, `page mode: re-translate cache hit must not request, got ${requests.length}`);

    // "Translate again" still forces a fresh request in page mode.
    const pageCloneSrcBeforeRetranslate = await page.evaluate(
      () => document.querySelector("img.dualtran-img-translated")?.getAttribute("src") || ""
    );
    await hoverTestImage(page);
    await clickToolsButton(page, "retranslate");
    await waitForVisionRequestCount(3, "page mode retranslate vision request");
    await waitForPageState(
      page,
      (before) => {
        const clone = document.querySelector("img.dualtran-img-translated");
        return Boolean(
          clone &&
            clone.naturalWidth === 480 &&
            clone.getAttribute("src") &&
            clone.getAttribute("src") !== before
        );
      },
      "page mode retranslate replaces the clone blob URL",
      pageCloneSrcBeforeRetranslate
    );
    console.log("[image-translation] 4a. page mode show-original stays + re-translate / retranslate ✓");

    // DUAA-50: lazy-loaded image — the element exists with a tiny placeholder
    // source, then swaps src to a large image. At the mutation moment
    // naturalWidth is 0, so the observer must re-check the element once its
    // load event fires and auto-translate it without another DOM mutation.
    await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = 1;
      canvas.height = 1;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, 1, 1);
      const lazy = document.createElement("img");
      lazy.id = "lazy-image";
      lazy.width = 480;
      lazy.height = 320;
      lazy.alt = "lazy loaded page";
      lazy.style.display = "block";
      lazy.src = canvas.toDataURL("image/png");
      document.body.appendChild(lazy);
    });
    await waitForPageState(
      page,
      () => {
        const lazy = document.getElementById("lazy-image");
        return Boolean(lazy && lazy.complete && lazy.naturalWidth === 1);
      },
      "lazy image placeholder loaded"
    );
    const lazySwapInfo = await page.evaluate(async () => {
      const canvas = document.createElement("canvas");
      canvas.width = 480;
      canvas.height = 320;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#e2e8f0";
      ctx.fillRect(0, 0, 480, 320);
      ctx.fillStyle = "#0f172a";
      ctx.font = "48px sans-serif";
      ctx.fillText("Lazy page", 24, 180);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
      const nextUrl = URL.createObjectURL(blob);
      const lazy = document.getElementById("lazy-image");
      lazy.src = nextUrl;
      return {
        naturalWidthAtMutation: lazy.naturalWidth,
        clones: document.querySelectorAll("img.dualtran-img-translated").length,
      };
    });
    console.log("[image-translation] 4b. lazy src swapped", JSON.stringify(lazySwapInfo));
    assert(
      lazySwapInfo.naturalWidthAtMutation < 300,
      `lazy: expected a sub-threshold naturalWidth at the src mutation, got ${lazySwapInfo.naturalWidthAtMutation}`
    );
    await waitForPageState(
      page,
      () => {
        const lazy = document.getElementById("lazy-image");
        const clones = Array.from(document.querySelectorAll("img.dualtran-img-translated"));
        return Boolean(
          lazy &&
            lazy.style.display === "none" &&
            clones.length === 3 &&
            clones.every((clone) => clone.naturalWidth === 480 && clone.naturalHeight === 320)
        );
      },
      "observer auto-translates lazy image after its src change loads",
      null,
      30000
    );
    requests = visionRequests(await readMockRequestLog());
    assert(
      requests.length === 4,
      `page mode: lazy src resume must translate the new page, got ${requests.length} vision request(s)`
    );
    console.log("[image-translation] 4b. lazy src change auto-resumes ✓");

    await clickEntryButton(page);
    await waitForPageState(
      page,
      () => document.querySelectorAll("img.dualtran-img-translated").length === 0,
      "entry button restores all images"
    );
    const pageRestored = await readImagePageState(page);
    assert(pageRestored.entryState === "original", "page mode: entry button back to original");
    console.log("[image-translation] 4. manga entry page mode + observer continuation ✓");

    // ── 5. Context-menu commands ────────────────────────────────────────
    const testImageSrc = await page.evaluate(() => document.getElementById("test-image").src);
    await sendImageCommand(serviceWorker, {
      action: "dualtranImageCommand",
      cmd: "translate",
      srcUrl: testImageSrc,
    });
    await waitForPageState(
      page,
      () => Boolean(document.querySelector("img.dualtran-img-translated")),
      "context command translates image"
    );
    await sendImageCommand(serviceWorker, {
      action: "dualtranImageCommand",
      cmd: "translate",
      srcUrl: testImageSrc,
    });
    await waitForPageState(
      page,
      () => !document.querySelector("img.dualtran-img-translated"),
      "second context command restores image"
    );
    await sendImageCommand(serviceWorker, {
      action: "dualtranImageCommand",
      cmd: "translatePage",
    });
    await waitForPageState(
      page,
      () => document.getElementById("dualtran-image-entry-host")?.shadowRoot?.getElementById("dualtran-image-entry-btn")?.getAttribute("data-state") === "translated",
      "page command translates page images"
    );
    await sendImageCommand(serviceWorker, {
      action: "dualtranImageCommand",
      cmd: "translatePage",
    });
    await waitForPageState(
      page,
      () => document.querySelectorAll("img.dualtran-img-translated").length === 0,
      "second page command restores"
    );
    console.log("[image-translation] 5. context-menu commands (image / page toggle) ✓");

    // ── 5b. MangaDex blob: chapter reader (DUAA-45) ──────────────────────
    const mangadexReaderHtml = `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8" /><title>MangaDex blob chapter fixture</title></head>
  <body>
    <nav class="reader"><img id="nav-logo" width="300" height="75" alt="MangaDex logo" /></nav>
    <div class="md--reader-chapter">
      <div class="md--reader-pages">
        <div class="md--page"><img data-chapter-page="0" class="img sp limit-width limit-height mx-auto" width="480" height="320" alt="page 1" /></div>
        <div class="md--page"><img data-chapter-page="1" class="img sp limit-width limit-height mx-auto" width="480" height="320" alt="page 2" style="display: none;" /></div>
        <div class="md--page"><img data-chapter-page="2" class="img sp limit-width limit-height mx-auto" width="480" height="320" alt="page 3" style="display: none;" /></div>
      </div>
    </div>
    <img id="reader-outside" width="480" height="320" alt="outside reader" />
    <script>
      (async function () {
        async function makeBlob(w, h, color) {
          const canvas = document.createElement("canvas");
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext("2d");
          ctx.fillStyle = color;
          ctx.fillRect(0, 0, w, h);
          ctx.fillStyle = "#111";
          ctx.font = "48px sans-serif";
          ctx.fillText("Hello", 24, Math.round(h / 2));
          const blob = await new Promise(function (resolve) {
            canvas.toBlob(resolve, "image/png");
          });
          return URL.createObjectURL(blob);
        }
        document.getElementById("nav-logo").src = await makeBlob(300, 75, "#2b6cb0");
        const pages = Array.from(document.querySelectorAll("[data-chapter-page]"));
        const colors = ["#3b82f6", "#f59e0b", "#10b981"];
        for (let i = 0; i < pages.length; i += 1) {
          pages[i].src = await makeBlob(480, 320, colors[i]);
        }
        document.getElementById("reader-outside").src = await makeBlob(480, 320, "#7c3aed");
        document.body.setAttribute("data-mangadex-fixture", "ready");
      })();
    </script>
  </body>
</html>`;
    const mangadexEmptyHtml = `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8" /><title>MangaDex empty fixture</title></head>
  <body>
    <nav class="reader"><img id="nav-logo" width="300" height="75" alt="MangaDex logo" /></nav>
    <main class="md--reader-chapter"><p>No chapter pages.</p></main>
    <script>
      (async function () {
        const canvas = document.createElement("canvas");
        canvas.width = 300;
        canvas.height = 75;
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = "#2b6cb0";
        ctx.fillRect(0, 0, 300, 75);
        const blob = await new Promise(function (resolve) {
          canvas.toBlob(resolve, "image/png");
        });
        document.getElementById("nav-logo").src = URL.createObjectURL(blob);
        document.body.setAttribute("data-mangadex-fixture", "ready");
      })();
    </script>
  </body>
</html>`;
    await page.route("https://mangadex.org/**", (route) => {
      const url = route.request().url();
      if (url.endsWith("/dualtran-blob-fixture")) {
        return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: mangadexReaderHtml });
      }
      if (url.endsWith("/dualtran-empty-fixture")) {
        return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: mangadexEmptyHtml });
      }
      return route.fulfill({ status: 404, contentType: "text/plain", body: "not found" });
    });
    await page.goto("https://mangadex.org/chapter/dualtran-blob-fixture", { waitUntil: "domcontentloaded" });
    await waitForPageState(
      page,
      () =>
        document.body.getAttribute("data-mangadex-fixture") === "ready" &&
        Array.from(document.querySelectorAll("[data-chapter-page]")).every(
          (img) => img.complete && img.naturalWidth === 480 && img.naturalHeight === 320
        ),
      "mangadex blob chapter fixture ready"
    );
    await waitForPageState(
      page,
      () => Boolean(document.getElementById("dualtran-image-entry-host")),
      "entry host appears on mangadex"
    );
    const mangadexInitial = await readImagePageState(page);
    assert(mangadexInitial.entryState === "original", `mangadex: entry must start original, got ${mangadexInitial.entryState}`);

    await resetMockRequestLog();
    await clickEntryButton(page);
    await waitForPageState(
      page,
      () => {
        const clones = Array.from(document.querySelectorAll("img.dualtran-img-translated"));
        const button = document
          .getElementById("dualtran-image-entry-host")
          ?.shadowRoot?.getElementById("dualtran-image-entry-btn");
        return (
          clones.length === 3 &&
          clones.every((clone) => clone.naturalWidth === 480 && clone.naturalHeight === 320) &&
          button?.getAttribute("data-state") === "translated"
        );
      },
      "mangadex entry click translates all 3 blob chapter images",
      null,
      30000
    );
    const mangadexTranslated = await page.evaluate(() => {
      const clones = Array.from(document.querySelectorAll("img.dualtran-img-translated"));
      const outside = document.getElementById("reader-outside");
      return {
        clones: clones.length,
        allBlob: clones.every((clone) => String(clone.getAttribute("src")).startsWith("blob:")),
        allSized: clones.every((clone) => clone.naturalWidth === 480 && clone.naturalHeight === 320),
        page0Hidden: document.querySelector('[data-chapter-page="0"]').style.display === "none",
        outsideTranslated: outside.classList.contains("dualtran-img-translated"),
        outsideHidden: outside.style.display === "none",
      };
    });
    assert(mangadexTranslated.clones === 3, `mangadex: expected 3 clones, got ${mangadexTranslated.clones}`);
    assert(mangadexTranslated.allBlob, "mangadex: translated clones must use blob URLs");
    assert(mangadexTranslated.allSized, "mangadex: translated clones must keep 480x320");
    assert(mangadexTranslated.page0Hidden, "mangadex: first chapter page must be hidden while translated");
    assert(!mangadexTranslated.outsideTranslated && !mangadexTranslated.outsideHidden, "mangadex: image outside the reader must not be translated");
    let mangadexRequests = visionRequests(await readMockRequestLog());
    assert(
      mangadexRequests.length === 3,
      `mangadex: first translation must issue 3 vision requests, got ${mangadexRequests.length}`
    );

    // MangaDex flips page visibility via the style attribute; that mutation
    // must not pull in images outside the built-in reader selector.
    await page.evaluate(() => {
      document.getElementById("reader-outside").setAttribute("style", "display: block");
    });
    await page.waitForTimeout(600);
    const mangadexAfterMutation = await page.evaluate(() => {
      const outside = document.getElementById("reader-outside");
      return {
        clones: document.querySelectorAll("img.dualtran-img-translated").length,
        outsideTranslated: outside.classList.contains("dualtran-img-translated"),
        outsideHidden: outside.style.display === "none",
      };
    });
    assert(mangadexAfterMutation.clones === 3, `mangadex: attribute mutation must not add clones, got ${mangadexAfterMutation.clones}`);
    assert(!mangadexAfterMutation.outsideTranslated && !mangadexAfterMutation.outsideHidden, "mangadex: attribute mutation must not translate images outside the reader");
    mangadexRequests = visionRequests(await readMockRequestLog());
    assert(mangadexRequests.length === 3, `mangadex: attribute mutation must not add vision requests, got ${mangadexRequests.length}`);

    await clickEntryButton(page);
    await waitForPageState(
      page,
      () => {
        const button = document
          .getElementById("dualtran-image-entry-host")
          ?.shadowRoot?.getElementById("dualtran-image-entry-btn");
        return (
          document.querySelectorAll("img.dualtran-img-translated").length === 0 &&
          button?.getAttribute("data-state") === "original"
        );
      },
      "mangadex entry restores all chapter images"
    );

    // Re-translate via the context-menu command: same controller, cached
    // result, so zero new vision requests (DUAA-45 acceptance).
    await resetMockRequestLog();
    await sendImageCommand(serviceWorker, {
      action: "dualtranImageCommand",
      cmd: "translatePage",
    });
    await waitForPageState(
      page,
      () => document.querySelectorAll("img.dualtran-img-translated").length === 3,
      "mangadex translatePage re-translates restored images",
      null,
      30000
    );
    await page.waitForTimeout(400);
    mangadexRequests = visionRequests(await readMockRequestLog());
    assert(
      mangadexRequests.length === 0,
      `mangadex: translatePage cache hit must issue 0 vision requests, got ${mangadexRequests.length}`
    );

    // Reload gives fresh blob URLs: the content-keyed persistent cache must
    // still serve all 3 pages with zero vision requests.
    await clickEntryButton(page);
    await waitForPageState(
      page,
      () => document.querySelectorAll("img.dualtran-img-translated").length === 0,
      "mangadex restores before reload"
    );
    await page.reload({ waitUntil: "domcontentloaded" });
    await waitForPageState(
      page,
      () =>
        document.body.getAttribute("data-mangadex-fixture") === "ready" &&
        Array.from(document.querySelectorAll("[data-chapter-page]")).every(
          (img) => img.complete && img.naturalWidth === 480 && img.naturalHeight === 320
        ),
      "mangadex blob fixture ready after reload"
    );
    await waitForPageState(
      page,
      () => Boolean(document.getElementById("dualtran-image-entry-host")),
      "entry host appears on mangadex after reload"
    );
    await resetMockRequestLog();
    await clickEntryButton(page);
    await waitForPageState(
      page,
      () => document.querySelectorAll("img.dualtran-img-translated").length === 3,
      "mangadex reload translation served from persistent cache",
      null,
      30000
    );
    await page.waitForTimeout(400);
    mangadexRequests = visionRequests(await readMockRequestLog());
    assert(
      mangadexRequests.length === 0,
      `mangadex: persistent cache reload must issue 0 vision requests, got ${mangadexRequests.length}`
    );
    await clickEntryButton(page);
    await waitForPageState(
      page,
      () => document.querySelectorAll("img.dualtran-img-translated").length === 0,
      "mangadex restores after reload check"
    );

    // Zero candidates: the entry button must stay original and hint the user.
    await page.goto("https://mangadex.org/chapter/dualtran-empty-fixture", { waitUntil: "domcontentloaded" });
    await waitForPageState(
      page,
      () => document.body.getAttribute("data-mangadex-fixture") === "ready",
      "mangadex empty fixture ready"
    );
    await waitForPageState(
      page,
      () => Boolean(document.getElementById("dualtran-image-entry-host")),
      "entry host appears on mangadex empty fixture"
    );
    await resetMockRequestLog();
    await clickEntryButton(page);
    await page.waitForTimeout(600);
    const mangadexEmpty = await page.evaluate(() => {
      const button = document
        .getElementById("dualtran-image-entry-host")
        ?.shadowRoot?.getElementById("dualtran-image-entry-btn");
      const toast = document.querySelector(".dualtran-toast");
      return {
        entryState: button?.getAttribute("data-state") || null,
        entryTitle: button?.getAttribute("title") || "",
        clones: document.querySelectorAll("img.dualtran-img-translated").length,
        toastText: toast ? toast.textContent || "" : null,
      };
    });
    assert(mangadexEmpty.entryState === "original", `mangadex empty: entry must stay original, got ${mangadexEmpty.entryState}`);
    assert(mangadexEmpty.clones === 0, `mangadex empty: expected 0 clones, got ${mangadexEmpty.clones}`);
    assert(mangadexEmpty.entryTitle.length > 0, "mangadex empty: entry title must stay populated");
    assert(Boolean(mangadexEmpty.toastText), "mangadex empty: expected a no-images hint toast");
    assert(
      visionRequests(await readMockRequestLog()).length === 0,
      "mangadex empty: expected 0 vision requests"
    );
    console.log("[image-translation] 5b. MangaDex blob: chapter reader (entry, cache, selector, empty) ✓");

    // Restore the pixiv fixture page for the remaining steps (local OCR etc.).
    await page.goto(FIXTURE_URL, { waitUntil: "domcontentloaded" });
    await waitForPageState(
      page,
      () => Boolean(document.getElementById("dualtran-image-entry-host")),
      "pixiv fixture restored after mangadex section"
    );

    // ── 6. Local OCR path (Tesseract.js offscreen worker) ───────────────
    await writeStorage(serviceWorker, "imageTranslationProvider", "local");
    await page.waitForTimeout(400); // storage.onChanged → twpConfig in content script
    await sendImageCommand(serviceWorker, {
      action: "dualtranImageCommand",
      cmd: "translate",
      srcUrl: testImageSrc,
    });
    await waitForPageState(
      page,
      () => {
        const clone = document.querySelector("img.dualtran-img-translated");
        return Boolean(clone && clone.naturalWidth === 480);
      },
      "local OCR translated clone",
      null,
      45000
    );
    const googleCalls = await serviceWorker.evaluate(() => globalThis.__imageTranslationGoogleCalls || 0);
    assert(googleCalls >= 1, `local OCR: expected Google translation calls, got ${googleCalls}`);
    await sendImageCommand(serviceWorker, {
      action: "dualtranImageCommand",
      cmd: "translate",
      srcUrl: testImageSrc,
    });
    await waitForPageState(
      page,
      () => !document.querySelector("img.dualtran-img-translated"),
      "local OCR clone restored"
    );
    await writeStorage(serviceWorker, "imageTranslationProvider", "auto");
    console.log("[image-translation] 6. local OCR path (Tesseract + Google + redraw) ✓");

    // ── 7. Options AI status row (models.dev vision capability) ────────
    await writeStorage(serviceWorker, "modelsdev:providers", {
      data: {
        openrouter: {
          models: {
            "openai/gpt-4o-mini": { modalities: { input: ["text", "image"] } },
          },
        },
      },
      ts: Date.now(),
    });
    await page.goto(optionsUrl, { waitUntil: "load" });
    await waitForOptionsSelectReady(page, "imageTranslationProvider");
    await page.waitForFunction(
      () => {
        const el = document.getElementById("imageTranslationAiStatus");
        return Boolean(el && el.textContent && el.textContent.includes("OpenRouter"));
      },
      null,
      { timeout: 10000 }
    );
    const aiStatus = await page.evaluate(() => document.getElementById("imageTranslationAiStatus").textContent);
    assert(aiStatus.includes("openai/gpt-4o-mini"), `options: AI status must show the model, got ${aiStatus}`);
    assert(aiStatus.includes("supports image input"), `options: AI status must show vision support, got ${aiStatus}`);
    console.log("[image-translation] 7. options AI status row ✓");

    // ── 7b. P2: persistent cache across reload + canvas / background ────
    await page.goto(FIXTURE_URL, { waitUntil: "domcontentloaded" });
    await waitForPageState(
      page,
      () => Boolean(document.getElementById("dualtran-image-entry-host")),
      "entry host after reload (P2 cache check)"
    );
    await resetMockRequestLog();
    await clickEntryButton(page);
    await waitForPageState(
      page,
      () => {
        const clone = document.querySelector("img.dualtran-img-translated");
        return Boolean(clone && clone.naturalWidth === 480);
      },
      "persistent cache hit renders the translated clone"
    );
    await page.waitForTimeout(400);
    assert(
      visionRequests(await readMockRequestLog()).length === 0,
      "persistent cache: fresh page reload must not issue a vision request"
    );
    await clickEntryButton(page);
    await waitForPageState(
      page,
      () => document.querySelectorAll(".dualtran-img-translated").length === 0,
      "entry button restores images before canvas test"
    );

    const hookDataUrl = await page.evaluate(async () => {
      const source = document.getElementById("test-image").src;
      const canvas = document.createElement("canvas");
      canvas.id = "hook-canvas";
      canvas.width = 480;
      canvas.height = 320;
      canvas.style.display = "block";
      document.body.appendChild(canvas);
      const image = new Image();
      await new Promise((resolve, reject) => {
        image.onload = resolve;
        image.onerror = reject;
        image.src = source;
      });
      const ctx = canvas.getContext("2d");
      ctx.drawImage(image, 0, 0, 480, 320);
      const bg = document.createElement("div");
      bg.id = "bg-panel";
      bg.style.cssText =
        "width:480px;height:320px;background-size:100% 100%;background-image:url('" + source + "');";
      document.body.appendChild(bg);
      return canvas.getAttribute("data-dualtran-canvas");
    });
    assert(hookDataUrl, "page hook must record data-dualtran-canvas on drawImage");
    await waitForPageState(
      page,
      () => {
        const canvas = document.getElementById("hook-canvas");
        const bg = document.getElementById("bg-panel");
        return Boolean(
          canvas &&
            bg &&
            canvas.width === 480 &&
            bg.getBoundingClientRect().width >= 300
        );
      },
      "canvas and background fixture ready"
    );
    await clickEntryButton(page);
    await waitForPageState(
      page,
      () => {
        const canvasClone = document.querySelector("canvas.dualtran-img-translated");
        const bgClone = document.querySelector("div.dualtran-img-translated");
        return Boolean(canvasClone && bgClone);
      },
      "page mode translates canvas and background-image targets",
      null,
      30000
    );
    await waitForPageState(
      page,
      () => {
        const canvasClone = document.querySelector("canvas.dualtran-img-translated");
        if (!canvasClone) return false;
        const blank = document.createElement("canvas");
        blank.width = 480;
        blank.height = 320;
        return canvasClone.toDataURL() !== blank.toDataURL();
      },
      "translated canvas clone has drawn pixels"
    );
    const targetState = await page.evaluate(() => {
      const canvas = document.getElementById("hook-canvas");
      const bg = document.getElementById("bg-panel");
      const canvasClone = document.querySelector("canvas.dualtran-img-translated");
      const bgClone = document.querySelector("div.dualtran-img-translated");
      return {
        canvasHidden: canvas.style.display === "none",
        bgHidden: bg.style.display === "none",
        canvasCloneWidth: canvasClone.width,
        canvasCloneHeight: canvasClone.height,
        bgCloneImage: bgClone.style.backgroundImage,
      };
    });
    assert(targetState.canvasHidden, "canvas target: original must be hidden");
    assert(targetState.bgHidden, "background target: original must be hidden");
    assert(
      targetState.canvasCloneWidth === 480 && targetState.canvasCloneHeight === 320,
      "canvas clone must keep the original size"
    );
    assert(
      String(targetState.bgCloneImage).includes("blob:"),
      "background clone must use the translated blob URL"
    );
    await clickEntryButton(page);
    await waitForPageState(
      page,
      () =>
        document.querySelectorAll(".dualtran-img-translated").length === 0 &&
        document.getElementById("hook-canvas").style.display !== "none" &&
        document.getElementById("bg-panel").style.display !== "none",
      "canvas and background targets restore"
    );
    console.log("[image-translation] 7b. persistent cache reload + canvas/background targets ✓");

    // Clear the persistent cache from options and confirm the next translate refetches.
    await page.goto(optionsUrl, { waitUntil: "load" });
    await waitForOptionsSelectReady(page, "imageTranslationProvider");
    await page.waitForTimeout(200);
    await page.click("#imageCacheClear");
    await page.waitForFunction(
      () => {
        const status = document.getElementById("imageCacheClearStatus");
        return Boolean(status && status.textContent && status.textContent.length > 0);
      },
      null,
      { timeout: 10000 }
    );
    await page.goto(FIXTURE_URL, { waitUntil: "domcontentloaded" });
    await waitForPageState(
      page,
      () => Boolean(document.getElementById("dualtran-image-entry-host")),
      "entry host after cache clear"
    );
    await resetMockRequestLog();
    await clickEntryButton(page);
    await waitForPageState(
      page,
      () => {
        const clone = document.querySelector("img.dualtran-img-translated");
        return Boolean(clone && clone.naturalWidth === 480);
      },
      "translation after cache clear"
    );
    await page.waitForTimeout(300);
    assert(
      visionRequests(await readMockRequestLog()).length >= 1,
      "cache clear: next translation must issue a fresh vision request"
    );
    await clickEntryButton(page);
    await waitForPageState(
      page,
      () => document.querySelectorAll(".dualtran-img-translated").length === 0,
      "restore after cache clear check"
    );

    // ── 7c. P2: auto-adapt manga detect → confirm/dismiss → manage ─────
    const dataUrlMatch = fixtureHtml.match(/src="(data:image\/png;base64,[^"]+)"/);
    assert(dataUrlMatch, "fixture must embed a data URL PNG");
    const readerImageDataUrl = dataUrlMatch[1];
    const readerHtml = `<!doctype html><html><head><meta charset="utf-8"><title>Reader fixture</title></head><body>
      <h1>Chapter 12</h1>
      <p>Short chapter page.</p>
      <main id="reader">
        <img src="${readerImageDataUrl}" width="480" height="320" />
        <img src="${readerImageDataUrl}" width="480" height="320" />
        <img src="${readerImageDataUrl}" width="480" height="320" />
      </main>
      <nav><a rel="next" href="/chapter/13">Next chapter</a></nav>
    </body></html>`;
    const readerRoute = async (route) => {
      const url = route.request().url();
      if (url.includes("/chapter/")) {
        return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: readerHtml });
      }
      return route.fulfill({ status: 404, contentType: "text/plain", body: "not found" });
    };
    await page.route("https://manga-reader.example/**", readerRoute);
    await page.route("https://ignored-reader.example/**", readerRoute);
    await writeStorage(serviceWorker, "imageAutoAdapt", true);
    await writeStorage(serviceWorker, "imageAutoAdaptRules", []);
    await page.goto("https://manga-reader.example/chapter/12", { waitUntil: "domcontentloaded" });
    await waitForPageState(
      page,
      () => {
        const host = document.getElementById("dualtran-image-auto-adapt-host");
        return Boolean(host && host.shadowRoot && host.shadowRoot.querySelector('[data-action="confirm"]'));
      },
      "auto-adapt banner appears on an unadapted manga reader",
      null,
      15000
    );
    const bannerInfo = await page.evaluate(() => {
      const host = document.getElementById("dualtran-image-auto-adapt-host");
      return {
        className: host.className,
        translate: host.getAttribute("translate"),
        title: host.shadowRoot.querySelector("[data-dualtran-auto-adapt-title]")?.textContent || "",
      };
    });
    assert(String(bannerInfo.className).includes("notranslate"), "auto-adapt banner must be .notranslate");
    assert(bannerInfo.translate === "no", "auto-adapt banner must be translate=no");
    assert(bannerInfo.title.length > 0, "auto-adapt banner title missing");
    await page.evaluate(() => {
      const host = document.getElementById("dualtran-image-auto-adapt-host");
      host.shadowRoot.querySelector('[data-action="confirm"]').click();
    });
    await waitForPageState(
      page,
      () => {
        const host = document.getElementById("dualtran-image-entry-host");
        const button = host?.shadowRoot?.getElementById("dualtran-image-entry-btn");
        return Boolean(button && button.getAttribute("data-state") === "translated");
      },
      "confirming auto-adapt shows the entry and translates the chapter",
      null,
      30000
    );
    const autoRules = await readStorage(serviceWorker, "imageAutoAdaptRules");
    assert(Array.isArray(autoRules) && autoRules.length === 1, "auto-adapt rule must be saved");
    assert(autoRules[0].host === "manga-reader.example", `auto-adapt host mismatch: ${autoRules[0].host}`);
    assert(autoRules[0].kind === "manga", `auto-adapt kind mismatch: ${autoRules[0].kind}`);
    assert(autoRules[0].selectors?.images === "main img", "auto-adapt selector must be main img");
    assert(
      autoRules[0].expiresAt > Date.now() + 80 * 24 * 60 * 60 * 1000,
      "auto-adapt rule must expire in ~90 days"
    );
    const chapterClones = await page.evaluate(
      () => document.querySelectorAll("img.dualtran-img-translated").length
    );
    assert(chapterClones >= 3, `auto-adapt confirm must translate 3 images, got ${chapterClones}`);

    // Options page lists the auto-adapted site and can delete it.
    await page.goto(optionsUrl, { waitUntil: "load" });
    await waitForOptionsSelectReady(page, "imageTranslationProvider");
    await page.waitForFunction(
      () => Boolean(document.querySelector('#imageAutoAdaptedSitesList li[data-host="manga-reader.example"]')),
      null,
      { timeout: 10000 }
    );
    const listedRule = await page.evaluate(() => {
      const row = document.querySelector('#imageAutoAdaptedSitesList li[data-host="manga-reader.example"]');
      return {
        text: row?.textContent || "",
        emptyVisible:
          getComputedStyle(document.getElementById("imageAutoAdaptedSitesEmpty")).display !== "none",
        readapt: Boolean(row?.querySelector('[data-action="readapt"]')),
        deleteBtn: Boolean(row?.querySelector('[data-action="delete"]')),
      };
    });
    assert(listedRule.text.includes("manga-reader.example"), "options: auto-adapted host not listed");
    assert(listedRule.emptyVisible === false, "options: empty state must hide when a rule exists");
    assert(listedRule.readapt && listedRule.deleteBtn, "options: readapt/delete buttons missing");
    await page.click('#imageAutoAdaptedSitesList li[data-host="manga-reader.example"] [data-action="delete"]');
    await page.waitForTimeout(300);
    const rulesAfterDelete = await readStorage(serviceWorker, "imageAutoAdaptRules");
    assert(
      Array.isArray(rulesAfterDelete) && rulesAfterDelete.length === 0,
      "options: deleting the auto-adapted site must remove the rule"
    );
    const emptyAfterDelete = await page.evaluate(
      () => getComputedStyle(document.getElementById("imageAutoAdaptedSitesEmpty")).display !== "none"
    );
    assert(emptyAfterDelete, "options: empty state must return after deleting the last rule");

    // Dismiss flow: ignore this site for the session, no rule saved, no repeat prompt.
    await page.goto("https://ignored-reader.example/chapter/2", { waitUntil: "domcontentloaded" });
    await waitForPageState(
      page,
      () => {
        const host = document.getElementById("dualtran-image-auto-adapt-host");
        return Boolean(host && host.shadowRoot && host.shadowRoot.querySelector('[data-action="dismiss"]'));
      },
      "auto-adapt banner appears on the second unadapted site",
      null,
      15000
    );
    await page.evaluate(() => {
      const host = document.getElementById("dualtran-image-auto-adapt-host");
      host.shadowRoot.querySelector('[data-action="dismiss"]').click();
    });
    await waitForPageState(
      page,
      () => !document.getElementById("dualtran-image-auto-adapt-host"),
      "dismiss removes the banner"
    );
    const rulesAfterDismiss = await readStorage(serviceWorker, "imageAutoAdaptRules");
    assert(
      Array.isArray(rulesAfterDismiss) && rulesAfterDismiss.length === 0,
      "dismiss must not save an auto-adapt rule"
    );
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForTimeout(1500);
    const dismissReload = await page.evaluate(() => ({
      banner: Boolean(document.getElementById("dualtran-image-auto-adapt-host")),
      entry: Boolean(document.getElementById("dualtran-image-entry-host")),
    }));
    assert(dismissReload.banner === false, "dismissed host must not prompt again in the same session");
    assert(dismissReload.entry === false, "dismissed host must not become a manga site");
    console.log("[image-translation] 7c. auto-adapt detect / confirm / manage / dismiss ✓");

    // ── 7d. P3: BYOK image-output inpainting + failure fallback ─────────
    const p3ModelsDevData = {
      openrouter: {
        npm: "@ai-sdk/openai-compatible",
        models: {
          "openai/gpt-4o-mini": { modalities: { input: ["text", "image"], output: ["text"] } },
          "google/gemini-2.5-flash-image": {
            modalities: { input: ["text", "image"], output: ["text", "image"] },
          },
        },
      },
    };
    for (let i = 0; i < 12; i += 1) p3ModelsDevData[`_pad_${i}`] = { models: {} };
    await writeStorage(serviceWorker, "modelsdev:providers", {
      data: p3ModelsDevData,
      ts: Date.now(),
    });
    await writeStorage(serviceWorker, "imageTranslationProvider", "ai");
    await writeStorage(serviceWorker, "imageInpaintEnabled", true);
    await writeStorage(serviceWorker, "imageInpaintModel", "google/gemini-2.5-flash-image");
    await writeStorage(serviceWorker, "imageGlossary", [{ from: "Hello", to: "你好" }]);
    await writeStorage(serviceWorker, "imageCustomPrompt", "");
    await page.goto(FIXTURE_URL, { waitUntil: "domcontentloaded" });
    await waitForPageState(
      page,
      () => Boolean(document.getElementById("dualtran-image-entry-host")),
      "entry host for inpainting"
    );
    await resetMockRequestLog();
    await clickEntryButton(page);
    await waitForPageState(
      page,
      () => {
        const clone = document.querySelector("img.dualtran-img-translated");
        return Boolean(clone && clone.naturalWidth === 480 && clone.naturalHeight === 320);
      },
      "inpainting clone appears",
      null,
      30000
    );
    await page.waitForTimeout(400);
    let p3Log = await readMockRequestLog();
    const inpaintRequests = p3Log.filter((entry) => String(entry.pathname).endsWith("/images/edits"));
    assert(
      inpaintRequests.length === 1,
      `inpainting: expected 1 image-edits request, got ${inpaintRequests.length}`
    );
    const inpaintBody = String(inpaintRequests[0].body || "");
    assert(
      inpaintBody.includes("Chinese (Simplified)"),
      "inpainting: prompt must name the target language"
    );
    assert(
      inpaintBody.includes("Hello") && inpaintBody.includes("你好"),
      "inpainting: prompt must carry the glossary entry"
    );
    assert(
      visionRequests(p3Log).length === 0,
      "inpainting: no text-vision request expected on success"
    );

    // Retranslate with the fail marker → mock 500 → automatic overlay fallback.
    await writeStorage(serviceWorker, "imageCustomPrompt", "DT-INPAINT-FAIL");
    await page.waitForTimeout(300);
    const cloneSrcBeforeFallback = await page.evaluate(
      () => document.querySelector("img.dualtran-img-translated")?.getAttribute("src") || ""
    );
    await hoverTestImage(page);
    await clickToolsButton(page, "retranslate");
    await waitForVisionRequestCount(1, "inpainting fallback vision request");
    await waitForPageState(
      page,
      (before) => {
        const clone = document.querySelector("img.dualtran-img-translated");
        return Boolean(
          clone &&
            clone.naturalWidth === 480 &&
            clone.getAttribute("src") &&
            clone.getAttribute("src") !== before
        );
      },
      "inpainting fallback replaces the clone with the overlay result",
      cloneSrcBeforeFallback,
      30000
    );
    p3Log = await readMockRequestLog();
    assert(
      p3Log.some(
        (entry) =>
          String(entry.pathname).endsWith("/images/edits") &&
          String(entry.body || "").includes("DT-INPAINT-FAIL")
      ),
      "inpainting fallback: expected the failed image-edits request"
    );
    assert(
      visionRequests(p3Log).length === 1,
      "inpainting fallback: expected one vision overlay request"
    );
    await writeStorage(serviceWorker, "imageCustomPrompt", "");
    await page.waitForTimeout(300);
    console.log("[image-translation] 7d. BYOK inpainting + failure fallback to overlay ✓");

    // ── 7e. P3: chapter export ZIP (document order, manifest, zero network)
    await writeStorage(serviceWorker, "imageInpaintEnabled", false);
    await page.goto(FIXTURE_URL, { waitUntil: "domcontentloaded" });
    await waitForPageState(
      page,
      () => Boolean(document.getElementById("dualtran-image-entry-host")),
      "entry host for chapter export"
    );
    await page.evaluate(() => {
      const source = document.getElementById("test-image");
      const extra = document.createElement("img");
      extra.id = "export-image";
      extra.width = 480;
      extra.height = 320;
      extra.src = source.src;
      document.body.appendChild(extra);
    });
    await clickEntryButton(page);
    await waitForPageState(
      page,
      () => document.querySelectorAll("img.dualtran-img-translated").length >= 2,
      "two translated clones before export",
      null,
      30000
    );
    await page.waitForTimeout(400);
    const exportButtonState = await page.evaluate(() => {
      const host = document.getElementById("dualtran-image-entry-host");
      const btn = host?.shadowRoot?.getElementById("dualtran-image-entry-export-btn");
      return {
        exists: Boolean(btn),
        disabled: btn ? btn.disabled : true,
        title: btn?.getAttribute("title") || "",
      };
    });
    assert(exportButtonState.exists, "export: entry export button missing");
    assert(
      exportButtonState.disabled === false && exportButtonState.title.length > 0,
      "export: entry export button must be enabled after translation"
    );
    await resetMockRequestLog();
    const downloadPromise = page.waitForEvent("download", { timeout: 15000 });
    await page.evaluate(() => {
      const host = document.getElementById("dualtran-image-entry-host");
      host.shadowRoot.getElementById("dualtran-image-entry-export-btn").click();
    });
    const download = await downloadPromise;
    const suggestedName = download.suggestedFilename();
    assert(/\.zip$/.test(suggestedName), `export: expected a .zip download, got ${suggestedName}`);
    const downloadPath = await download.path();
    assert(Boolean(downloadPath), "export: download path missing");
    const zipBytes = new Uint8Array(fs.readFileSync(downloadPath));
    const zipEntries = readZipLocalEntries(zipBytes);
    const zipNames = zipEntries.map((entry) => entry.name);
    assert(
      zipNames[0] === "001.png" &&
        zipNames[1] === "002.png" &&
        zipNames[2] === "manifest.json",
      `export: unexpected zip entries ${zipNames.join(",")}`
    );
    const exportManifest = JSON.parse(new TextDecoder().decode(zipEntries[2].data));
    assert(exportManifest.targetLanguage === "zh-CN", "export: manifest targetLanguage mismatch");
    assert(
      Array.isArray(exportManifest.images) && exportManifest.images.length === 2,
      "export: manifest must list two images"
    );
    assert(
      exportManifest.images[0].translatedFileName === "001.png" &&
        exportManifest.images[1].translatedFileName === "002.png",
      "export: manifest ordering mismatch"
    );
    assert(
      zipEntries[0].data[0] === 0x89 &&
        zipEntries[0].data[1] === 0x50 &&
        zipEntries[0].data[2] === 0x4e &&
        zipEntries[0].data[3] === 0x47,
      "export: 001.png must be a valid PNG"
    );
    const exportRequests = await readMockRequestLog();
    assert(
      exportRequests.length === 0,
      `export: must be zero-network, got ${exportRequests.length} requests`
    );
    console.log("[image-translation] 7e. chapter export ZIP (order, manifest, zero network) ✓");

    // ── 8. Disabling the master switch removes hosts & restores images ──
    await page.goto(FIXTURE_URL, { waitUntil: "domcontentloaded" });
    await waitForPageState(
      page,
      () => Boolean(document.getElementById("dualtran-image-entry-host")),
      "entry host after reload (feature still enabled)"
    );
    await clickEntryButton(page);
    await waitForPageState(
      page,
      () => document.querySelectorAll("img.dualtran-img-translated").length >= 1,
      "page mode translated after reload"
    );
    await writeStorage(serviceWorker, "imageTranslationEnabled", false);
    await waitForPageState(
      page,
      () =>
        !document.getElementById("dualtran-image-entry-host") &&
        !document.getElementById("dualtran-image-tools-host") &&
        document.querySelectorAll("img.dualtran-img-translated").length === 0,
      "disable removes hosts and restores images"
    );
    await resetMockRequestLog();
    await hoverTestImage(page);
    await page.waitForTimeout(500);
    const finalState = await readImagePageState(page);
    assert(finalState.toolsVisible === false, "disable: quick button must not reappear");
    assert(visionRequests(await readMockRequestLog()).length === 0, "disable: no new vision request");
    console.log("[image-translation] 8. master switch off → hosts removed / images restored ✓");
  } finally {
    await removeGoogleMock(serviceWorker).catch(() => {});
    await page.unroute("https://www.pixiv.net/**").catch(() => {});
    await page.unroute("https://manga-reader.example/**").catch(() => {});
    await page.unroute("https://ignored-reader.example/**").catch(() => {});
    await page.unroute("https://mangadex.org/**").catch(() => {});
  }
}
