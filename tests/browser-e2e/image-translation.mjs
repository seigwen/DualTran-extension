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
 *      images → second click restores everything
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
          pointerover: window.__imageTranslationPoDebug || [],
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
    ].filter((id) => Boolean(document.getElementById(id))).length;
    return { section: Boolean(section), controls, table, groups };
  });
  assert(view.section, "visual: #mangaImage section missing");
  assert(view.controls === 8, `visual: expected 8 image controls, got ${view.controls}`);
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
    });
    await page.waitForTimeout(200);
    assert((await readStorage(serviceWorker, "imageTranslationEnabled")) === true, "options: enable not stored");
    assert((await readStorage(serviceWorker, "imageTranslationProvider")) === "local", "options: provider not stored");
    assert((await readStorage(serviceWorker, "imageToolsDelayTime")) === 300, "options: delay not stored");
    assert(
      JSON.stringify(await readStorage(serviceWorker, "imageToolsBlockedSites")) === JSON.stringify(["example.com"]),
      "options: blocked sites not stored normalized"
    );

    // Reload → values refill from storage.
    await page.goto(optionsUrl, { waitUntil: "load" });
    await waitForOptionsSelectReady(page, "imageTranslationProvider");
    const persisted = await page.evaluate(() => ({
      enabled: document.getElementById("imageTranslationEnabled").checked,
      provider: document.getElementById("imageTranslationProvider").value,
      delay: document.getElementById("imageToolsDelayTime").value,
      blocked: Array.from(document.querySelectorAll("#imageToolsBlockedSitesList li span")).map((s) => s.textContent),
      permissionVisible: document.getElementById("imagePermissionGrant").style.display !== "none",
    }));
    assert(persisted.enabled === true, "options: enable refill failed");
    assert(persisted.provider === "local", "options: provider refill failed");
    assert(persisted.delay === "300", "options: delay refill failed");
    assert(persisted.blocked.includes("example.com"), "options: blocked site refill failed");
    assert(persisted.permissionVisible === true, "options: permission grant button should show when permission missing");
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
  }
}
