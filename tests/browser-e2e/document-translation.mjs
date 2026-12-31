/**
 * document-translation E2E (plan 180 P1–P3) — local document workspace.
 *
 * D1: upload TXT → segments rendered → edit translation → export bilingual TXT
 * D2: reload + re-select the same file → cache banner → resume restores translations
 * D3: upload PDF → text-layer segments → in-place mode renders page-pair canvases
 * D4: options#documentTranslation section renders its controls
 *
 * @module document-translation
 */

import path from "node:path";
import fs from "node:fs/promises";

export const name = "document-translation";
export const needsMock = false;
export const smoke = false;

function fileInputBuffer(text) {
  return {
    name: "hello.txt",
    mimeType: "text/plain",
    buffer: Buffer.from(text),
  };
}

export async function run(scope) {
  const { page, extensionId, context, collector } = scope;
  collector.attachPage(page, name);
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  const baseUrl = `chrome-extension://${extensionId}/document/document.html`;

  // D1 — upload, edit, export
  await page.goto(baseUrl);
  await page.waitForSelector("#docDropzone", { timeout: 15000 });
  await page.waitForFunction(() => Boolean(window.__dualtranDocument));
  await page.setInputFiles("#docFileInput", fileInputBuffer("Hello world.\n\nSecond paragraph here."));
  await page.waitForSelector("#docWorkspace:not([hidden])", { timeout: 15000 });
  await page.waitForTimeout(400);
  const parsedInfo = await page.evaluate(() => ({
    fileName: document.getElementById("docFileName").textContent,
    segments: window.__dualtranDocument.state.segments.map((segment) => segment.text),
  }));
  if (parsedInfo.segments.length !== 2) throw new Error(`expected 2 segments, got ${parsedInfo.segments.length}`);

  await page.click("#docSegmentsTab");
  await page.waitForSelector("#docSegmentsList .doc-seg-row", { timeout: 5000 });
  const textareas = page.locator("#docSegmentsList textarea");
  await textareas.nth(0).fill("你好世界。");
  await textareas.nth(1).fill("第二段。");
  await page.waitForTimeout(700);

  await page.click("#docExportBtn");
  await page.waitForSelector("#docExportDialog:not([hidden])", { timeout: 5000 });
  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: 10000 }),
    page.click("#docExportConfirm"),
  ]);
  const exportedPath = await download.path();
  const exportedText = await fs.readFile(exportedPath, "utf8");
  if (!exportedText.includes("Hello world.\n你好世界。")) throw new Error("bilingual TXT export missing source/translation pair");
  if (download.suggestedFilename() !== "hello.bilingual.txt") throw new Error(`unexpected export name: ${download.suggestedFilename()}`);

  // D2 — reload + cache resume
  await page.reload();
  await page.waitForSelector("#docDropzone", { timeout: 15000 });
  await page.waitForFunction(() => Boolean(window.__dualtranDocument));
  await page.setInputFiles("#docFileInput", fileInputBuffer("Hello world.\n\nSecond paragraph here."));
  await page.waitForSelector("#docWorkspace:not([hidden])", { timeout: 15000 });
  await page.waitForTimeout(800);
  const cacheInfo = await page.evaluate(() => ({
    banner: !document.getElementById("docCacheBanner").hidden,
    status: window.__dualtranDocument.state.status,
    translations: window.__dualtranDocument.state.segments.map((segment) => segment.translation),
  }));
  if (!cacheInfo.banner) throw new Error("cache restore banner did not appear");
  if (cacheInfo.translations[0] !== "你好世界。") throw new Error("cached translation was not restored");
  await page.click("#docCacheResume");
  await page.waitForTimeout(300);
  const resumedStatus = await page.evaluate(() => window.__dualtranDocument.state.status);
  if (resumedStatus !== "done") throw new Error(`expected done after resume, got ${resumedStatus}`);

  // D3 — PDF text layer + in-place viewer
  const pdfPath = path.join(process.cwd(), "extra", "e2e", "document-sample.pdf");
  await page.reload();
  await page.waitForSelector("#docDropzone", { timeout: 15000 });
  await page.waitForFunction(() => Boolean(window.__dualtranDocument));
  await page.setInputFiles("#docFileInput", pdfPath);
  await page.waitForSelector("#docWorkspace:not([hidden])", { timeout: 15000 });
  await page.waitForTimeout(1200);
  const pdfInfo = await page.evaluate(() => ({
    format: window.__dualtranDocument.state.format,
    status: window.__dualtranDocument.state.status,
    segmentCount: window.__dualtranDocument.state.segments.length,
  }));
  if (pdfInfo.format !== "pdf" || pdfInfo.segmentCount < 1) throw new Error(`PDF parse failed: ${JSON.stringify(pdfInfo)}`);
  await page.selectOption("#docPdfMode", "inplace");
  await page.waitForTimeout(1600);
  const canvasCount = await page.locator("#docPdfInplace canvas").count();
  const pairCount = await page.locator("#docPdfInplace .dt-pdf-pair").count();
  if (pairCount !== 2 || canvasCount !== 4) throw new Error(`expected 2 page pairs / 4 canvases, got ${pairCount}/${canvasCount}`);

  // D4 — options section
  const optionsPage = await context.newPage();
  await optionsPage.goto(`chrome-extension://${extensionId}/options/options.html#documentTranslation`);
  await optionsPage.waitForTimeout(700);
  const optionsOk = await optionsPage.evaluate(() => ({
    section: Boolean(document.getElementById("documentTranslation")),
    glossary: Boolean(document.getElementById("documentGlossary")),
    open: Boolean(document.getElementById("documentTranslationOpen")),
    cacheToggle: Boolean(document.getElementById("documentTranslationJobCache")),
  }));
  if (!optionsOk.section || !optionsOk.glossary || !optionsOk.open || !optionsOk.cacheToggle) {
    throw new Error(`options controls missing: ${JSON.stringify(optionsOk)}`);
  }
  await optionsPage.close();

  if (errors.length) throw new Error(`page errors: ${errors.join(" | ")}`);
}
