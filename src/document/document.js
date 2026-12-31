import "../lib/i18n.js";
import twpConfig from "../lib/config.js";
import twpLang from "../lib/languages.js";
import { i18nOrDefault } from "./i18n.js";
import {
  detectDocumentFormat,
  formatLabelKey,
  getExportKinds,
} from "../core/document/formats.js";
import {
  normalizePdfStyle,
  DOCUMENT_QUEUE_LIMITS,
  DOCUMENT_JOB_CACHE_LIMITS,
} from "../core/document/options.js";
import {
  segmentStats,
  resetSegmentsForRetry,
} from "../core/document/segments.js";
import {
  buildOptionsFingerprintInput,
  stableStringify,
  buildServiceKey,
} from "../core/document/fingerprint.js";
import { sameLanguage } from "../core/document/language.js";
import { buildRollingContext } from "../core/document/context.js";
import { normalizeDocumentGlossary } from "../core/document/glossary.js";
import {
  parseDocumentFile,
  previewDocumentHtml,
  exportDocumentFile,
  originalJsonText,
  translatedJsonText,
  buildEpubImageUrls,
  previewEpubChapterHtml,
} from "./formats/index.js";
import { configurePdfWorker, openPdfDocument, buildParsedFromStoredPages } from "./formats/pdf.js";
import {
  createGoogleDocumentTranslator,
  createAiDocumentTranslator,
  aiProviderStatus,
  resolveDocumentAiSettings,
} from "./translators.js";
import { runTranslationPipeline } from "./pipeline.js";
import {
  saveJob,
  saveJobFile,
  getJob,
  getJobFile,
  deleteJob,
  buildJobId,
  hashBytes,
  sha256Hex,
  updateJobTranslations,
  updateJobStoredPages,
  pruneJobs,
  listHistory,
  deleteHistoryEntry,
  clearHistory,
} from "./jobStore.js";
import { takeHandoff, cleanupHandoffs } from "../lib/documentHandoff.js";
import { PdfInplaceViewer } from "./pdfInplaceView.js";
import { exportInPlaceImagePdf } from "./pdfInplaceExport.js";
import { ocrPdfPages } from "./ocrPdf.js";
import { visionPdfPages } from "./visionPdf.js";
import { exportBatchZip } from "./batchExport.js";
import {
  addQueueItems,
  nextQueueItem,
  applyItemUpdate,
  stopQueue,
  resumeQueue,
  removeQueueItem,
  clearFinishedQueueItems,
  queueSummary,
} from "../core/document/queue.js";
import detectTextLanguage from "../util/detectTextLanguage.js";
import { escapeHtml } from "./formats/util.js";

configurePdfWorker(chrome.runtime.getURL("document/pdf.worker.min.mjs"));

const $ = (id) => document.getElementById(id);

const state = {
  settings: null,
  mode: "single",
  file: null,
  fileName: "",
  format: null,
  parsed: null,
  segments: [],
  status: "idle",
  progress: { done: 0, total: 0 },
  abortController: null,
  jobId: null,
  fileHash: null,
  optionsFingerprint: null,
  pendingJob: null,
  sourceService: "google",
  pdfViewer: null,
  pdfZoom: 1,
  segPage: 0,
  activeTab: "preview",
  epubChapterIndex: 0,
  epubImageUrls: null,
  saveTimer: null,
  previewTimer: null,
  exportContext: null,
  queue: { items: [], stopRequested: false },
  batchRunning: false,
  batchAbort: null,
  batchItemCounter: 0,
  cacheDisabled: false,
  toastTimer: null,
  confirmResolver: null,
  sameLanguageDismissed: false,
};

/* ------------------------------------------------------------------ */
/* Settings                                                            */
/* ------------------------------------------------------------------ */

function loadSettings() {
  const service = twpConfig.get("documentTranslationService") === "ai" ? "ai" : "google";
  const displayMode = twpConfig.get("documentTranslationDisplayMode") === "translation" ? "translation" : "bilingual";
  return {
    targetLanguage: twpConfig.get("targetLanguage") || "en",
    service,
    displayMode,
    txtBlankLines: Boolean(twpConfig.get("documentTranslationTxtBlankLines")),
    jsonScope: twpConfig.get("documentTranslationJsonScope") || "value",
    subtitleOrder: twpConfig.get("documentTranslationSubtitleOrder") || "original",
    subtitleTrack: twpConfig.get("documentTranslationSubtitleTrack") || "single",
    subtitleIncludeTimestamp: twpConfig.get("documentTranslationSubtitleIncludeTimestamp") !== false,
    subtitleAutoExport: Boolean(twpConfig.get("documentTranslationSubtitleAutoExport")),
    pdfMode: twpConfig.get("documentTranslationPdfMode") === "inplace" ? "inplace" : "reflow",
    pdfStyle: normalizePdfStyle(twpConfig.get("documentTranslationPdfStyle")),
    pdfPageRange: "",
    glossary: normalizeDocumentGlossary(twpConfig.get("documentGlossary")),
    customPrompt: twpConfig.get("documentCustomPrompt") || "",
    useContext: twpConfig.get("documentTranslationContextEnabled") !== false,
  };
}

function populateLanguageSelect(select, selected) {
  const langs = twpLang.getLanguageList() || {};
  const list = Object.keys(langs)
    .map((code) => [code, langs[code]])
    .sort((a, b) => String(a[1]).localeCompare(String(b[1])));
  select.textContent = "";
  for (const [code, name] of list) {
    const option = document.createElement("option");
    option.value = code;
    option.textContent = name;
    select.appendChild(option);
  }
  if (selected && !list.some(([code]) => code === selected)) {
    const option = document.createElement("option");
    option.value = selected;
    option.textContent = twpLang.codeToLanguage(selected) || selected;
    select.appendChild(option);
  }
  select.value = selected || "en";
}

function syncSettingsToUi() {
  $("docTargetLanguage").value = state.settings.targetLanguage;
  $("docBatchTargetLanguage").value = state.settings.targetLanguage;
  $("docService").value = state.settings.service;
  $("docBatchService").value = state.settings.service;
  $("docDisplayMode").value = state.settings.displayMode;
  $("docBatchDisplayMode").value = state.settings.displayMode;
  $("docTxtBlankLines").checked = state.settings.txtBlankLines;
  $("docJsonScope").value = state.settings.jsonScope;
  $("docSubtitleOrder").value = state.settings.subtitleOrder;
  $("docSubtitleTrack").value = state.settings.subtitleTrack;
  $("docSubtitleIncludeTimestamp").checked = state.settings.subtitleIncludeTimestamp;
  $("docSubtitleAutoExport").checked = state.settings.subtitleAutoExport;
  $("docPdfMode").value = state.settings.pdfMode;
  $("docPdfPageRange").value = state.settings.pdfPageRange;
  const style = state.settings.pdfStyle;
  $("docPdfTone").value = style.readingTone;
  $("docPdfOverflowRestriction").checked = style.overflowRestriction;
  $("docPdfCompactSpacing").checked = style.compactSpacing;
  $("docPdfFirstLineIndent").checked = style.firstLineIndent;
  $("docPdfLineSpacing").value = String(style.lineSpacing);
  $("docPdfAdjustLayout").value = String(style.adjustLayout);
  $("docPdfAdjustFontSize").value = String(style.adjustFontSize);
  updateProviderStatus();
  updateGlossaryStatus();
  updateFormatOptionsVisibility();
}

function updateProviderStatus() {
  const el = $("docProviderStatus");
  const info = aiProviderStatus();
  if (info) {
    el.textContent = i18nOrDefault("documentProviderReady", "AI: {0} · {1}", [info.provider, info.model || "-"]);
  } else {
    el.textContent = i18nOrDefault("documentProviderMissing", "No AI provider configured. Configure one in settings.");
  }
  $("docConfigureAi").hidden = Boolean(info);
}

function updateGlossaryStatus() {
  const el = $("docGlossaryStatus");
  const count = normalizeDocumentGlossary(twpConfig.get("documentGlossary")).length;
  const isAi = state.settings.service === "ai";
  $("docAiOnlyHint").hidden = isAi || count === 0;
  if (isAi && count > 0) {
    el.hidden = false;
    el.textContent = i18nOrDefault("documentGlossaryStatus", "{0} glossary terms applied", [String(count)]);
  } else {
    el.hidden = true;
  }
}

function updateFormatOptionsVisibility() {
  const format = state.parsed?.format || state.format || null;
  $("docTxtOptions").hidden = format !== "txt";
  $("docJsonOptions").hidden = format !== "json";
  $("docSubtitleOptions").hidden = format !== "subtitle";
  $("docPdfOptions").hidden = format !== "pdf";
  $("docEpubReadTab").hidden = format !== "epub";
}

function persistSetting(key, value) {
  twpConfig.set(key, value);
}

function applyTargetLanguage(value) {
  state.settings.targetLanguage = value;
  twpConfig.setTargetLanguage(value);
  $("docTargetLanguage").value = value;
  $("docBatchTargetLanguage").value = value;
}

function readPdfStyleFromUi() {
  const style = normalizePdfStyle({
    readingTone: $("docPdfTone").value,
    overflowRestriction: $("docPdfOverflowRestriction").checked,
    compactSpacing: $("docPdfCompactSpacing").checked,
    firstLineIndent: $("docPdfFirstLineIndent").checked,
    lineSpacing: Number($("docPdfLineSpacing").value),
    adjustLayout: Number($("docPdfAdjustLayout").value),
    adjustFontSize: Number($("docPdfAdjustFontSize").value),
  });
  state.settings.pdfStyle = style;
  persistSetting("documentTranslationPdfStyle", style);
  return style;
}

function bindSettingsControls() {
  $("docTargetLanguage").addEventListener("change", (e) => applyTargetLanguage(e.target.value));
  $("docBatchTargetLanguage").addEventListener("change", (e) => applyTargetLanguage(e.target.value));

  const serviceHandler = (e) => {
    state.settings.service = e.target.value === "ai" ? "ai" : "google";
    persistSetting("documentTranslationService", state.settings.service);
    $("docService").value = state.settings.service;
    $("docBatchService").value = state.settings.service;
    updateProviderStatus();
    updateGlossaryStatus();
  };
  $("docService").addEventListener("change", serviceHandler);
  $("docBatchService").addEventListener("change", serviceHandler);

  const displayHandler = (e) => {
    state.settings.displayMode = e.target.value === "translation" ? "translation" : "bilingual";
    persistSetting("documentTranslationDisplayMode", state.settings.displayMode);
    $("docDisplayMode").value = state.settings.displayMode;
    $("docBatchDisplayMode").value = state.settings.displayMode;
    refreshPreview();
  };
  $("docDisplayMode").addEventListener("change", displayHandler);
  $("docBatchDisplayMode").addEventListener("change", displayHandler);

  $("docTxtBlankLines").addEventListener("change", (e) => {
    state.settings.txtBlankLines = e.target.checked;
    persistSetting("documentTranslationTxtBlankLines", state.settings.txtBlankLines);
  });
  $("docJsonScope").addEventListener("change", (e) => {
    state.settings.jsonScope = e.target.value;
    persistSetting("documentTranslationJsonScope", state.settings.jsonScope);
  });
  $("docSubtitleOrder").addEventListener("change", (e) => {
    state.settings.subtitleOrder = e.target.value;
    persistSetting("documentTranslationSubtitleOrder", state.settings.subtitleOrder);
  });
  $("docSubtitleTrack").addEventListener("change", (e) => {
    state.settings.subtitleTrack = e.target.value;
    persistSetting("documentTranslationSubtitleTrack", state.settings.subtitleTrack);
  });
  $("docSubtitleIncludeTimestamp").addEventListener("change", (e) => {
    state.settings.subtitleIncludeTimestamp = e.target.checked;
    persistSetting("documentTranslationSubtitleIncludeTimestamp", state.settings.subtitleIncludeTimestamp);
  });
  $("docSubtitleAutoExport").addEventListener("change", (e) => {
    state.settings.subtitleAutoExport = e.target.checked;
    persistSetting("documentTranslationSubtitleAutoExport", state.settings.subtitleAutoExport);
  });
  $("docPdfMode").addEventListener("change", (e) => {
    state.settings.pdfMode = e.target.value === "inplace" ? "inplace" : "reflow";
    persistSetting("documentTranslationPdfMode", state.settings.pdfMode);
    refreshPreview();
  });
  $("docPdfPageRange").addEventListener("change", (e) => {
    state.settings.pdfPageRange = e.target.value.trim();
  });
  for (const id of [
    "docPdfTone",
    "docPdfOverflowRestriction",
    "docPdfCompactSpacing",
    "docPdfFirstLineIndent",
    "docPdfLineSpacing",
    "docPdfAdjustLayout",
    "docPdfAdjustFontSize",
  ]) {
    $(id).addEventListener("change", () => {
      readPdfStyleFromUi();
      if (state.parsed?.format === "pdf" && state.settings.pdfMode === "inplace" && state.pdfViewer) {
        state.pdfViewer.refresh({ style: state.settings.pdfStyle });
      }
    });
  }
}

function getParseOptions() {
  const s = state.settings;
  return {
    documentTranslationTxtBlankLines: s.txtBlankLines,
    documentTranslationJsonScope: s.jsonScope,
    documentTranslationSubtitleOrder: s.subtitleOrder,
    documentTranslationSubtitleTrack: s.subtitleTrack,
    documentTranslationSubtitleIncludeTimestamp: s.subtitleIncludeTimestamp,
    documentTranslationSubtitleAutoExport: s.subtitleAutoExport,
    documentTranslationDisplayMode: s.displayMode,
    pdfPageRange: s.pdfPageRange,
    documentTranslationPdfMode: s.pdfMode,
  };
}

function currentServiceKey() {
  const info = state.settings.service === "ai" ? resolveDocumentAiSettings() : null;
  return buildServiceKey(
    { documentTranslationService: state.settings.service },
    { provider: info?.provider || "", model: info?.model || "", reasoningDepth: info?.reasoningDepth || "" }
  );
}

async function computeOptionsFingerprint(format) {
  const input = buildOptionsFingerprintInput({
    format,
    targetLanguage: state.settings.targetLanguage,
    serviceKey: currentServiceKey(),
    options: getParseOptions(),
    parserVersion: DOCUMENT_JOB_CACHE_LIMITS.parserVersion,
  });
  return sha256Hex(stableStringify(input));
}

/* ------------------------------------------------------------------ */
/* Small UI helpers                                                    */
/* ------------------------------------------------------------------ */

function showToast(message, duration = 3600) {
  const el = $("docToast");
  el.textContent = message;
  el.hidden = false;
  if (state.toastTimer) clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => {
    el.hidden = true;
  }, duration);
}

function askConfirm(message) {
  return new Promise((resolve) => {
    state.confirmResolver = resolve;
    $("docConfirmMessage").textContent = message;
    $("docConfirmDialog").hidden = false;
  });
}

function resolveConfirm(value) {
  $("docConfirmDialog").hidden = true;
  const resolver = state.confirmResolver;
  state.confirmResolver = null;
  if (resolver) resolver(value);
}

function downloadBlob(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function errorMessageKey(code) {
  switch (code) {
    case "unsupported_format":
      return ["documentErrorUnsupported", "Unsupported file format."];
    case "invalid_range":
      return ["documentPdfInvalidRange", "Invalid page range."];
    case "pdf_encrypted":
      return ["documentPdfEncrypted", "This PDF is encrypted. Please remove the password and try again."];
    case "pdf_corrupt":
      return ["documentPdfCorrupt", "This PDF could not be read."];
    case "pdf_parse_failed":
      return ["documentPdfCorrupt", "This PDF could not be read."];
    case "json_parse_failed":
      return ["documentErrorJson", "Invalid JSON file."];
    case "docx_invalid":
      return ["documentErrorDocx", "Invalid DOCX file."];
    case "epub_invalid":
      return ["documentErrorEpub", "Invalid ePub file."];
    case "provider_required":
      return ["documentErrorProvider", "Please configure an AI provider first."];
    case "local_lang_unsupported":
      return ["documentPdfOcrUnsupportedLang", "Local OCR supports English and Latin scripts only. Use AI vision for other languages."];
    case "ocr_unavailable":
      return ["documentPdfOcrUnavailable", "Local OCR is not available in this browser. Use Chrome/Edge or AI vision."];
    case "vision_parse_failed":
      return ["documentPdfVisionFailed", "AI vision failed: {0}"];
    default:
      return ["documentErrorGeneric", "Something went wrong: {0}"];
  }
}

function describeError(error) {
  const [key, fallback] = errorMessageKey(error?.code || error?.message);
  return i18nOrDefault(key, fallback, [String(error?.detail || error?.message || error?.code || "error")]);
}

/* ------------------------------------------------------------------ */
/* Empty state, history, dropzones                                     */
/* ------------------------------------------------------------------ */

function setEmptyTab(tab) {
  state.mode = tab;
  const single = tab === "single";
  $("docTabSingle").classList.toggle("active", single);
  $("docTabBatch").classList.toggle("active", !single);
  $("docSingleEmpty").hidden = !single;
  $("docBatchEmpty").hidden = single;
  if (single) refreshHistory();
}

function resetWorkspaceState() {
  if (state.abortController) {
    try {
      state.abortController.abort();
    } catch (_) {
      // ignore
    }
  }
  state.abortController = null;
  if (state.pdfViewer) {
    state.pdfViewer.destroy();
    state.pdfViewer = null;
  }
  if (state.epubImageUrls) {
    for (const url of state.epubImageUrls.values()) {
      try {
        URL.revokeObjectURL(url);
      } catch (_) {
        // ignore
      }
    }
  }
  state.epubImageUrls = null;
  if (state.saveTimer) clearTimeout(state.saveTimer);
  if (state.previewTimer) clearTimeout(state.previewTimer);
  state.saveTimer = null;
  state.previewTimer = null;
  state.file = null;
  state.fileName = "";
  state.format = null;
  state.parsed = null;
  state.segments = [];
  state.status = "idle";
  state.progress = { done: 0, total: 0 };
  state.jobId = null;
  state.fileHash = null;
  state.optionsFingerprint = null;
  state.pendingJob = null;
  state.sourceService = state.settings.service;
  state.pdfZoom = 1;
  state.segPage = 0;
  state.activeTab = "preview";
  state.epubChapterIndex = 0;
  state.sameLanguageDismissed = false;
  $("docCacheBanner").hidden = true;
  $("docSameLanguageBanner").hidden = true;
  $("docOcrPanel").hidden = true;
  $("docPdfZoomBar").hidden = true;
  $("docPreviewTab").classList.add("active");
  $("docSegmentsTab").classList.remove("active");
  $("docSegmentsPane").hidden = true;
  $("docPreviewPane").hidden = false;
  $("docPreviewFrame").removeAttribute("srcdoc");
  $("docJsonPreview").hidden = true;
  $("docSubtitlePreview").hidden = true;
  $("docPdfInplace").hidden = true;
  $("docEpubReader").hidden = true;
  $("docSegmentsList").textContent = "";
  $("docJsonOriginal").textContent = "";
  $("docJsonTranslated").textContent = "";
  $("docSubtitleBody").textContent = "";
}

function showEmpty() {
  resetWorkspaceState();
  $("docWorkspace").hidden = true;
  $("docBatchWorkspace").hidden = true;
  $("docEmpty").hidden = false;
  setEmptyTab(state.mode === "batch" ? "batch" : "single");
}

function showWorkspace() {
  $("docEmpty").hidden = true;
  $("docBatchWorkspace").hidden = true;
  $("docWorkspace").hidden = false;
}

function showBatchWorkspace() {
  $("docEmpty").hidden = true;
  $("docWorkspace").hidden = true;
  $("docBatchWorkspace").hidden = false;
  renderQueue();
}

function historyMetaText(entry) {
  const formatName = i18nOrDefault(formatLabelKey(entry.format), entry.format || "file");
  const date = entry.updatedAt ? new Date(entry.updatedAt).toLocaleString() : "";
  return `${formatName} · ${entry.size ? `${Math.max(1, Math.round(entry.size / 1024))} KB · ` : ""}${date}`;
}

async function refreshHistory() {
  const wrap = $("docHistory");
  const list = $("docHistoryList");
  let entries = [];
  try {
    entries = await listHistory();
  } catch (_) {
    entries = [];
  }
  list.textContent = "";
  if (!entries.length) {
    wrap.hidden = true;
    return;
  }
  wrap.hidden = false;
  for (const entry of entries.slice(0, 10)) {
    const li = document.createElement("li");
    const left = document.createElement("div");
    const name = document.createElement("div");
    name.textContent = entry.name || "document";
    const meta = document.createElement("div");
    meta.className = "doc-history-meta";
    meta.textContent = historyMetaText(entry);
    left.appendChild(name);
    left.appendChild(meta);
    const actions = document.createElement("div");
    actions.className = "doc-history-actions";
    const openBtn = document.createElement("button");
    openBtn.className = "doc-btn small";
    openBtn.textContent = i18nOrDefault("documentHistoryOpen", "Open");
    openBtn.addEventListener("click", () => openHistoryEntry(entry.id));
    const delBtn = document.createElement("button");
    delBtn.className = "doc-btn small";
    delBtn.textContent = i18nOrDefault("documentHistoryDelete", "Delete");
    delBtn.addEventListener("click", async () => {
      await deleteHistoryEntry(entry.id);
      await deleteJob(entry.id);
      refreshHistory();
    });
    actions.appendChild(openBtn);
    actions.appendChild(delBtn);
    li.appendChild(left);
    li.appendChild(actions);
    list.appendChild(li);
  }
}

async function openHistoryEntry(jobId) {
  const job = await getJob(jobId);
  const blob = await getJobFile(jobId);
  if (!job || !blob) {
    showToast(i18nOrDefault("documentHistoryFileMissing", "The original file is no longer in the local cache. Please choose it again."));
    return;
  }
  const file = new File([blob], job.name || "document", { type: blob.type || "" });
  await handleSingleFile(file, { restoredJobId: jobId });
}

function setupDropzone(zone, input, onFiles) {
  zone.addEventListener("click", (e) => {
    if (e.target.closest("button")) return;
    input.click();
  });
  zone.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      input.click();
    }
  });
  zone.addEventListener("dragover", (e) => {
    e.preventDefault();
    zone.classList.add("dragover");
  });
  zone.addEventListener("dragleave", () => zone.classList.remove("dragover"));
  zone.addEventListener("drop", (e) => {
    e.preventDefault();
    zone.classList.remove("dragover");
    if (e.dataTransfer?.files?.length) onFiles(Array.from(e.dataTransfer.files));
  });
  input.addEventListener("change", () => {
    if (input.files?.length) onFiles(Array.from(input.files));
    input.value = "";
  });
}

/* ------------------------------------------------------------------ */
/* File loading + cache                                                */
/* ------------------------------------------------------------------ */

function validateFile(file) {
  const format = detectDocumentFormat(file.name, file.type);
  if (!format) return { errorKey: "documentErrorUnsupported" };
  if (file.size > DOCUMENT_QUEUE_LIMITS.maxFileBytes) return { errorKey: "documentErrorTooLarge" };
  return { format };
}

function applyJobToSegments(job) {
  const translations = job.translations || {};
  const edited = job.edited || {};
  for (const segment of state.segments) {
    if (segment.status === "skipped") continue;
    if (Object.prototype.hasOwnProperty.call(translations, segment.id)) {
      segment.translation = translations[segment.id] || "";
      segment.status = segment.translation ? "done" : "pending";
    }
    if (edited[segment.id]) segment.edited = true;
  }
}

function collectTranslationsPayload() {
  const translations = {};
  const edited = {};
  for (const segment of state.segments) {
    if (segment.translation) translations[segment.id] = segment.translation;
    if (segment.edited) edited[segment.id] = true;
  }
  return { translations, edited };
}

function scheduleSaveJob(delay = 400) {
  if (!state.jobId || twpConfig.get("documentTranslationJobCache") === false || state.cacheDisabled) return;
  if (state.saveTimer) clearTimeout(state.saveTimer);
  state.saveTimer = setTimeout(() => {
    saveJobProgress().catch(() => {});
  }, delay);
}

async function saveJobProgress() {
  if (!state.jobId || state.cacheDisabled) return;
  try {
    const payload = collectTranslationsPayload();
    const status = computeFinalStatus();
    await updateJobTranslations(state.jobId, { ...payload, status });
    const s = segmentStats(state.segments);
    await updateJobStoredPagesIfNeeded();
    void s;
  } catch (error) {
    handleQuotaError(error);
  }
}

async function updateJobStoredPagesIfNeeded() {
  if (!state.jobId || !state.parsed) return;
  if (!state.parsed.doc?.ocr && !state.parsed.doc?.vision) return;
  const pages = state.parsed.doc.pages || [];
  try {
    await updateJobStoredPages(state.jobId, pages);
  } catch (error) {
    handleQuotaError(error);
  }
}

function handleQuotaError(error) {
  const name = String(error?.name || "");
  if (name === "QuotaExceededError" || /quota/i.test(String(error?.message || ""))) {
    state.cacheDisabled = true;
    showToast(i18nOrDefault("documentCacheSaveFailed", "Local cache is full; translation continues without saving progress."), 5000);
    pruneJobs().catch(() => {});
  }
}

async function saveInitialJob() {
  if (!state.jobId || twpConfig.get("documentTranslationJobCache") === false || state.cacheDisabled) return;
  try {
    const payload = collectTranslationsPayload();
    await saveJob({
      id: state.jobId,
      fileHash: state.fileHash,
      optionsFingerprint: state.optionsFingerprint,
      parserVersion: DOCUMENT_JOB_CACHE_LIMITS.parserVersion,
      format: state.format,
      name: state.fileName,
      size: state.file?.size || 0,
      targetLanguage: state.settings.targetLanguage,
      serviceKey: currentServiceKey(),
      options: { ...getParseOptions(), ocr: Boolean(state.parsed?.doc?.ocr), vision: Boolean(state.parsed?.doc?.vision) },
      pageCount: state.parsed?.doc?.pageCount || 0,
      pdfStyle: state.settings.pdfStyle,
      translations: payload.translations,
      edited: payload.edited,
      status: computeFinalStatus(),
    });
    await saveJobFile(state.jobId, state.file);
    await pruneJobs();
  } catch (error) {
    handleQuotaError(error);
  }
}

async function maybeShowSameLanguageNotice() {
  state.sameLanguageDismissed = false;
  $("docSameLanguageBanner").hidden = true;
  const sample = state.segments
    .filter((s) => s.status !== "skipped" && s.text)
    .slice(0, 40)
    .map((s) => s.meta?.sourceText || s.text)
    .join(" ")
    .slice(0, 1000);
  if (!sample || sample.length < 12) return;
  try {
    const result = await detectTextLanguage(sample);
    if (result?.isReliable && result?.lang && sameLanguage(result.lang, state.settings.targetLanguage)) {
      $("docSameLanguageBanner").hidden = false;
    }
  } catch (_) {
    // language detection is best-effort
  }
}

async function loadPdfStubFromError(error) {
  return {
    format: "pdf",
    segments: [],
    doc: {
      pdfDocument: error.pdfDocument,
      pageCount: error.pageCount || 0,
      selectedPages: error.selectedPages || [],
      pages: [],
      blocksByPage: new Map(),
      scanned: true,
    },
    meta: { pageCount: error.pageCount || 0 },
    warnings: [],
  };
}

async function handleSingleFile(file, { restoredJobId = null } = {}) {
  const check = validateFile(file);
  if (check.errorKey) {
    showToast(i18nOrDefault(check.errorKey, "Unsupported file format."));
    return;
  }
  resetWorkspaceState();
  state.file = file;
  state.fileName = file.name;
  state.format = check.format;
  state.settings.pdfPageRange = "";
  showWorkspace();
  renderWorkspaceHeader();

  let job = null;
  if (restoredJobId) {
    job = await getJob(restoredJobId);
    state.jobId = restoredJobId;
    state.fileHash = job?.fileHash || null;
    state.optionsFingerprint = job?.optionsFingerprint || null;
  } else if (twpConfig.get("documentTranslationJobCache") !== false) {
    try {
      const buffer = await file.arrayBuffer();
      state.fileHash = await hashBytes(buffer);
      state.optionsFingerprint = await computeOptionsFingerprint(check.format);
      state.jobId = await buildJobId(state.fileHash, state.optionsFingerprint);
      const existing = await getJob(state.jobId);
      if (existing && existing.parserVersion === DOCUMENT_JOB_CACHE_LIMITS.parserVersion) {
        const hasTranslations = existing.translations && Object.keys(existing.translations).length > 0;
        if (hasTranslations || (existing.storedPages && existing.storedPages.length)) job = existing;
      }
    } catch (error) {
      handleQuotaError(error);
    }
  }

  // Restore OCR/vision jobs without re-running recognition.
  if (job && Array.isArray(job.storedPages) && job.storedPages.length) {
    try {
      const buffer = await file.arrayBuffer();
      const pdfDocument = await openPdfDocument(buffer);
      const parsed = buildParsedFromStoredPages({
        pdfDocument,
        pageCount: job.pageCount || pdfDocument.numPages,
        selectedPages: job.storedPages.map((p) => p.page),
        pages: job.storedPages,
        ocr: Boolean(job.options?.ocr),
        vision: Boolean(job.options?.vision),
      });
      state.parsed = parsed;
      state.segments = parsed.segments;
      applyJobToSegments(job);
      afterParsedLoaded(job);
      return;
    } catch (_) {
      job = null;
      state.jobId = null;
    }
  }

  let parsed;
  try {
    parsed = await parseDocumentFile(file, {
      format: check.format,
      options: getParseOptions(),
      pdfStyle: state.settings.pdfStyle,
    });
  } catch (error) {
    if (error?.code === "pdf_scanned") {
      const stub = await loadPdfStubFromError(error);
      state.parsed = stub;
      state.segments = [];
      state.status = "scanned";
      renderWorkspaceHeader();
      updateFormatOptionsVisibility();
      $("docOcrPanel").hidden = false;
      $("docOcrMessage").textContent = i18nOrDefault("documentPdfScanned", "This PDF looks scanned and has no text layer.");
      $("docStartBtn").disabled = true;
      $("docExportBtn").disabled = true;
      $("docRetryBtn").hidden = true;
      $("docStateNote").textContent = i18nOrDefault("documentPdfScanned", "This PDF looks scanned and has no text layer.");
      return;
    }
    state.status = "error";
    $("docStateNote").textContent = describeError(error);
    showToast(describeError(error), 5000);
    return;
  }

  state.parsed = parsed;
  state.segments = parsed.segments;
  state.status = "ready";
  if (!state.segments.some((s) => s.status !== "skipped")) {
    $("docStateNote").textContent = i18nOrDefault("documentNoText", "No translatable text found in this document.");
  }

  if (job) {
    applyJobToSegments(job);
    state.pendingJob = job;
    const stats = segmentStats(state.segments);
    const translated = state.segments.filter((s) => s.status === "done").length;
    $("docCacheBannerDesc").textContent = i18nOrDefault(
      "documentCacheRestoreDesc",
      "{0} of {1} paragraphs translated {2}",
      [String(translated), String(stats.totalActive), job.updatedAt ? new Date(job.updatedAt).toLocaleString() : ""]
    );
    $("docCacheBanner").hidden = false;
  } else {
    await saveInitialJob();
    await maybeShowSameLanguageNotice();
  }
  afterParsedLoaded(null);
}

function afterParsedLoaded(job) {
  if (job) {
    const stats = segmentStats(state.segments);
    const translated = state.segments.filter((s) => s.status === "done").length;
    $("docCacheBannerDesc").textContent = i18nOrDefault(
      "documentCacheRestoreDesc",
      "{0} of {1} paragraphs translated {2}",
      [String(translated), String(stats.totalActive), job.updatedAt ? new Date(job.updatedAt).toLocaleString() : ""]
    );
    $("docCacheBanner").hidden = false;
  }
  renderWorkspaceHeader();
  updateFormatOptionsVisibility();
  finalizeStatus({ silent: true });
  refreshPreview();
  renderSegments();
}

function renderWorkspaceHeader() {
  $("docFileName").textContent = state.fileName || "document";
  const formatName = state.format ? i18nOrDefault(formatLabelKey(state.format), state.format) : "";
  const sizeText = state.file ? `${Math.max(1, Math.round(state.file.size / 1024))} KB` : "";
  $("docFileMeta").textContent = [formatName, sizeText].filter(Boolean).join(" · ");
}

/* ------------------------------------------------------------------ */
/* Status + translation                                                */
/* ------------------------------------------------------------------ */

function computeFinalStatus() {
  if (!state.segments.length && state.status === "scanned") return "scanned";
  if (state.segments.some((s) => s.status === "translating")) return "translating";
  const stats = segmentStats(state.segments);
  if (stats.failed > 0) return stats.done > 0 ? "partial" : "error";
  if (stats.pending > 0) return stats.done > 0 ? "ready" : "ready";
  if (stats.totalActive === 0) return "ready";
  return "done";
}

function statusNoteText() {
  switch (state.status) {
    case "translating":
      return i18nOrDefault("documentStatusTranslating", "Translating…");
    case "done":
      return i18nOrDefault("documentStatusDone", "Translation complete");
    case "partial":
      return i18nOrDefault("documentStatusPartial", "Translation finished with errors");
    case "cancelled":
      return i18nOrDefault("documentStatusCancelled", "Translation cancelled");
    case "error":
      return i18nOrDefault("documentStatusError", "Error");
    case "scanned":
      return i18nOrDefault("documentPdfScanned", "This PDF looks scanned and has no text layer.");
    case "ready":
      return i18nOrDefault("documentStatusReady", "Ready");
    default:
      return "";
  }
}

function updateStatusUi() {
  const stats = segmentStats(state.segments);
  const total = stats.totalActive || 0;
  const translated = stats.done || 0;
  const translating = state.status === "translating";
  const hasTranslation = translated > 0;

  $("docStartBtn").disabled = translating || state.status === "scanned" || !state.segments.some((s) => s.status === "pending" || s.status === "failed");
  $("docCancelBtn").hidden = !translating;
  $("docRetryBtn").hidden = translating || !(stats.failed > 0);
  $("docExportBtn").disabled = !(hasTranslation || state.status === "done" || state.status === "partial") || translating;
  $("docProgressWrap").hidden = !(total > 0);
  const pct = total > 0 ? Math.round((translated / total) * 100) : 0;
  $("docProgress").value = pct;
  $("docProgressText").textContent = i18nOrDefault("documentProgress", "{0} / {1} paragraphs", [String(translated), String(total)]);
  $("docStateNote").textContent = statusNoteText();
}

function finalizeStatus({ silent = false } = {}) {
  if (state.status !== "translating" && state.status !== "cancelled") {
    state.status = computeFinalStatus();
  }
  updateStatusUi();
  if (!silent) void 0;
}

function schedulePreviewRefresh() {
  if (state.previewTimer) clearTimeout(state.previewTimer);
  state.previewTimer = setTimeout(() => {
    state.previewTimer = null;
    refreshPreview();
  }, 200);
}

function buildTranslator() {
  if (state.settings.service === "ai") {
    return createAiDocumentTranslator({
      targetLanguage: state.settings.targetLanguage,
      documentTitle: state.fileName,
      glossary: normalizeDocumentGlossary(twpConfig.get("documentGlossary")),
      customPrompt: twpConfig.get("documentCustomPrompt") || "",
      useContext: twpConfig.get("documentTranslationContextEnabled") !== false,
    });
  }
  return createGoogleDocumentTranslator({ targetLanguage: state.settings.targetLanguage });
}

async function startTranslation({ subset = null, isRetry = false } = {}) {
  const working = subset || state.segments;
  if (!state.parsed || !working.length) return;
  if (state.status === "scanned") return;
  if (state.settings.service === "ai" && !resolveDocumentAiSettings()) {
    showToast(i18nOrDefault("documentErrorProvider", "Please configure an AI provider first."));
    return;
  }
  if (isRetry) resetSegmentsForRetry(working);
  if (!working.some((s) => s.status === "pending")) {
    finalizeStatus();
    refreshPreview();
    return;
  }
  state.abortController = new AbortController();
  state.status = "translating";
  updateStatusUi();
  const translator = buildTranslator();
  const useContext = state.settings.service === "ai" && twpConfig.get("documentTranslationContextEnabled") !== false;
  const contextBuilder = useContext
    ? (batch) => {
        const firstSegment = batch[0]?.segments?.[0];
        const index = firstSegment ? state.segments.indexOf(firstSegment) : 0;
        return buildRollingContext(state.segments, Math.max(0, index), {});
      }
    : null;
  try {
    await runTranslationPipeline({
      segments: working,
      translator,
      signal: state.abortController.signal,
      contextBuilder,
      onProgress: (stats) => {
        state.progress = { done: stats.done, total: stats.totalActive };
        updateStatusUi();
      },
      onBatchDone: () => {
        scheduleSaveJob(200);
        schedulePreviewRefresh();
        if (state.activeTab === "read") schedulePreviewRefresh();
      },
    });
    state.status = computeFinalStatus();
    await saveJobProgress();
    if (state.status === "done" || state.status === "partial") {
      maybeAutoExportSubtitle();
    }
  } catch (error) {
    if (error?.name === "AbortError" || state.abortController?.signal?.aborted) {
      state.status = "cancelled";
    } else {
      state.status = "error";
      showToast(describeError(error), 5000);
    }
    await saveJobProgress().catch(() => {});
  } finally {
    state.abortController = null;
    finalizeStatus();
    refreshPreview();
    if (state.activeTab === "segments") renderSegments();
    if (state.mode === "batch") renderQueue();
  }
}

function maybeAutoExportSubtitle() {
  if (state.format !== "subtitle" || !state.settings.subtitleAutoExport) return;
  if (!state.segments.some((s) => s.translation)) return;
  exportCurrent("original", state.settings.displayMode === "translation" ? "translation" : "bilingual", { silent: true }).catch(() => {});
}

/* ------------------------------------------------------------------ */
/* Preview / segments / ePub reader                                    */
/* ------------------------------------------------------------------ */

function setActiveTab(tab) {
  state.activeTab = tab;
  $("docPreviewTab").classList.toggle("active", tab === "preview");
  $("docSegmentsTab").classList.toggle("active", tab === "segments");
  $("docEpubReadTab").classList.toggle("active", tab === "read");
  refreshPreview();
  if (tab === "segments") renderSegments();
}

function hidePreviewViews() {
  $("docPreviewFrame").hidden = true;
  $("docJsonPreview").hidden = true;
  $("docSubtitlePreview").hidden = true;
  $("docPdfInplace").hidden = true;
  $("docEpubReader").hidden = true;
}

function refreshPreview() {
  if (!state.parsed) return;
  const format = state.parsed.format;
  $("docEpubReadTab").hidden = format !== "epub";
  if (state.activeTab === "segments") {
    $("docPreviewPane").hidden = true;
    $("docSegmentsPane").hidden = false;
    return;
  }
  $("docPreviewPane").hidden = false;
  $("docSegmentsPane").hidden = true;
  hidePreviewViews();

  if (state.activeTab === "read" && format === "epub") {
    $("docEpubReader").hidden = false;
    renderEpubReader();
    return;
  }

  if (format === "json") {
    $("docJsonPreview").hidden = false;
    $("docJsonOriginal").textContent = originalJsonText(state.parsed);
    const hasTranslation = state.segments.some((s) => s.translation);
    $("docJsonTranslated").textContent = hasTranslation ? translatedJsonText(state.parsed, state.segments) : originalJsonText(state.parsed);
    return;
  }
  if (format === "subtitle") {
    $("docSubtitlePreview").hidden = false;
    renderSubtitleTable();
    return;
  }
  if (format === "pdf" && state.settings.pdfMode === "inplace") {
    $("docPdfInplace").hidden = false;
    $("docPdfZoomBar").hidden = false;
    if (!state.pdfViewer) state.pdfViewer = new PdfInplaceViewer($("docPdfInplace"));
    if (state.pdfViewer.state?.parsed !== state.parsed) {
      state.pdfViewer.setState({
        parsed: state.parsed,
        segments: state.segments,
        mode: state.settings.displayMode,
        style: state.settings.pdfStyle,
        zoom: state.pdfZoom,
      });
    } else {
      state.pdfViewer.refresh({
        segments: state.segments,
        mode: state.settings.displayMode,
        style: state.settings.pdfStyle,
        zoom: state.pdfZoom,
      });
    }
    return;
  }
  $("docPdfZoomBar").hidden = true;
  $("docPreviewFrame").hidden = false;
  $("docPreviewFrame").srcdoc = previewDocumentHtml(state.parsed, state.segments, {
    mode: state.settings.displayMode,
    title: state.fileName,
    chapterIndex: undefined,
    imageUrls: state.epubImageUrls || new Map(),
  });
}

function formatClock(ms) {
  const total = Math.max(0, Math.round(Number(ms) || 0));
  const m = Math.floor(total / 60000);
  const s = Math.floor((total % 60000) / 1000);
  const msPart = total % 1000;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(msPart).padStart(3, "0")}`;
}

function renderSubtitleTable() {
  const body = $("docSubtitleBody");
  body.textContent = "";
  const cues = state.parsed.doc.parsed?.cues || [];
  const byCue = new Map();
  for (const seg of state.segments) {
    if (seg.meta?.cueIndex !== undefined) byCue.set(seg.meta.cueIndex, seg);
  }
  cues.forEach((cue, index) => {
    const tr = document.createElement("tr");
    const startTd = document.createElement("td");
    startTd.textContent = formatClock(cue.start);
    const endTd = document.createElement("td");
    endTd.textContent = formatClock(cue.end);
    const srcTd = document.createElement("td");
    srcTd.textContent = cue.text;
    const transTd = document.createElement("td");
    const textarea = document.createElement("textarea");
    textarea.value = byCue.get(index)?.translation || "";
    textarea.placeholder = i18nOrDefault("documentSegmentsTranslationPlaceholder", "Translation");
    textarea.addEventListener("input", () => {
      const seg = byCue.get(index);
      if (!seg) return;
      seg.translation = textarea.value;
      seg.edited = true;
      seg.status = textarea.value.trim() ? "done" : "pending";
      finalizeStatus({ silent: true });
      scheduleSaveJob(500);
    });
    transTd.appendChild(textarea);
    tr.appendChild(startTd);
    tr.appendChild(endTd);
    tr.appendChild(srcTd);
    tr.appendChild(transTd);
    body.appendChild(tr);
  });
}

const SEGMENTS_PAGE_SIZE = 40;

function renderSegments() {
  const list = $("docSegmentsList");
  list.textContent = "";
  const total = state.segments.length;
  const pages = Math.max(1, Math.ceil(total / SEGMENTS_PAGE_SIZE));
  state.segPage = Math.min(Math.max(0, state.segPage), pages - 1);
  const start = state.segPage * SEGMENTS_PAGE_SIZE;
  const slice = state.segments.slice(start, start + SEGMENTS_PAGE_SIZE);
  for (let i = 0; i < slice.length; i += 1) {
    const seg = slice[i];
    const row = document.createElement("div");
    row.className = `doc-seg-row doc-seg-status-${seg.status}`;
    const meta = document.createElement("div");
    meta.className = "doc-seg-meta";
    const idEl = document.createElement("span");
    idEl.textContent = `#${start + i + 1}`;
    const statusEl = document.createElement("span");
    statusEl.textContent = seg.status;
    meta.appendChild(idEl);
    meta.appendChild(statusEl);
    if (seg.error) {
      const errEl = document.createElement("span");
      errEl.textContent = seg.error;
      meta.appendChild(errEl);
    }
    const source = document.createElement("div");
    source.className = "doc-seg-source";
    source.textContent = seg.meta?.sourceText || seg.text;
    const textarea = document.createElement("textarea");
    textarea.value = seg.translation || "";
    textarea.placeholder = i18nOrDefault("documentSegmentsTranslationPlaceholder", "Translation");
    textarea.addEventListener("input", () => {
      seg.translation = textarea.value;
      seg.edited = true;
      seg.status = textarea.value.trim() ? "done" : "pending";
      row.className = `doc-seg-row doc-seg-status-${seg.status}`;
      finalizeStatus({ silent: true });
      scheduleSaveJob(500);
      schedulePreviewRefresh();
    });
    row.appendChild(meta);
    row.appendChild(source);
    row.appendChild(textarea);
    list.appendChild(row);
  }
  $("docSegPageInfo").textContent = i18nOrDefault("documentSegmentsPageInfo", "Page {0} of {1}", [String(state.segPage + 1), String(pages)]);
  $("docSegPrev").disabled = state.segPage <= 0;
  $("docSegNext").disabled = state.segPage >= pages - 1;
}

async function ensureEpubImageUrls() {
  if (state.epubImageUrls || state.parsed?.format !== "epub") return;
  try {
    state.epubImageUrls = await buildEpubImageUrls(state.parsed);
  } catch (_) {
    state.epubImageUrls = new Map();
  }
}

async function renderEpubReader() {
  if (state.parsed?.format !== "epub") return;
  await ensureEpubImageUrls();
  const chapters = state.parsed.doc.chapters || [];
  const list = $("docEpubChapterList");
  list.textContent = "";
  chapters.forEach((chapter, index) => {
    const li = document.createElement("li");
    li.textContent = chapter.title;
    if (index === state.epubChapterIndex) li.classList.add("active");
    li.addEventListener("click", () => {
      state.epubChapterIndex = index;
      renderEpubReader();
    });
    list.appendChild(li);
  });
  const chapter = chapters[state.epubChapterIndex];
  if (!chapter) return;
  $("docEpubFrame").srcdoc = previewEpubChapterHtml(state.parsed, state.segments, state.epubChapterIndex, {
    mode: state.settings.displayMode,
    imageUrls: state.epubImageUrls,
    title: chapter.title,
  });
  $("docEpubPrev").disabled = state.epubChapterIndex <= 0;
  $("docEpubNext").disabled = state.epubChapterIndex >= chapters.length - 1;
}

/* ------------------------------------------------------------------ */
/* Scanned PDF: local OCR + AI vision                                  */
/* ------------------------------------------------------------------ */

function setOcrBusy(busy) {
  $("docOcrLocalBtn").disabled = busy;
  $("docVisionBtn").disabled = busy;
  if (!busy) updateStatusUi();
}

async function handleOcrLocal() {
  if (!state.parsed?.doc?.pdfDocument) return;
  setOcrBusy(true);
  try {
    const newParsed = await ocrPdfPages(state.parsed, {
      onProgress: ({ index, total }) => {
        $("docStateNote").textContent = i18nOrDefault("documentPdfOcrRunning", "Recognizing page {0} of {1}…", [String(index + 1), String(total)]);
      },
    });
    state.parsed = newParsed;
    state.segments = newParsed.segments;
    state.status = "ready";
    $("docOcrPanel").hidden = true;
    updateFormatOptionsVisibility();
    renderWorkspaceHeader();
    if (state.jobId) {
      await saveInitialJob();
      await updateJobStoredPages(state.jobId, newParsed.doc.pages, newParsed.doc.pageCount);
    } else {
      await ensureJobIdentityForCurrent();
      await saveInitialJob();
      await updateJobStoredPages(state.jobId, newParsed.doc.pages, newParsed.doc.pageCount);
    }
    finalizeStatus();
    refreshPreview();
    renderSegments();
  } catch (error) {
    if (error?.code === "ocr_unavailable") {
      showToast(i18nOrDefault("documentPdfOcrUnavailable", "Local OCR is not available in this browser. Use Chrome/Edge or AI vision."), 5000);
    } else if (error?.code === "local_lang_unsupported") {
      showToast(i18nOrDefault("documentPdfOcrUnsupportedLang", "Local OCR supports English and Latin scripts only. Use AI vision for other languages."), 5000);
    } else {
      showToast(i18nOrDefault("documentPdfOcrFailed", "OCR failed: {0}", [String(error?.message || error?.code || "error")]), 5000);
    }
    $("docStateNote").textContent = describeError(error);
  } finally {
    setOcrBusy(false);
  }
}

async function ensureJobIdentityForCurrent() {
  if (state.jobId || !state.file) return;
  try {
    const buffer = await state.file.arrayBuffer();
    state.fileHash = await hashBytes(buffer);
    state.optionsFingerprint = await computeOptionsFingerprint(state.format);
    state.jobId = await buildJobId(state.fileHash, state.optionsFingerprint);
  } catch (error) {
    handleQuotaError(error);
  }
}

async function handleVision() {
  if (!state.parsed?.doc?.pdfDocument) return;
  const settings = resolveDocumentAiSettings();
  if (!settings) {
    showToast(i18nOrDefault("documentErrorProvider", "Please configure an AI provider first."));
    return;
  }
  const pages = state.parsed.doc.selectedPages || [];
  const ok = await askConfirm(
    i18nOrDefault(
      "documentPdfVisionConfirm",
      "Send {0} page(s) to {1} / {2}? This may cost money.",
      [String(pages.length), settings.provider || "", settings.model || ""]
    )
  );
  if (!ok) return;
  setOcrBusy(true);
  try {
    const newParsed = await visionPdfPages(state.parsed, {
      targetLanguage: state.settings.targetLanguage,
      glossary: normalizeDocumentGlossary(twpConfig.get("documentGlossary")),
      customPrompt: twpConfig.get("documentCustomPrompt") || "",
      onProgress: ({ index, total }) => {
        $("docStateNote").textContent = i18nOrDefault("documentPdfVisionRunning", "Reading and translating page {0} of {1}…", [String(index + 1), String(total)]);
      },
    });
    state.parsed = newParsed;
    state.segments = newParsed.segments;
    state.status = "done";
    $("docOcrPanel").hidden = true;
    updateFormatOptionsVisibility();
    renderWorkspaceHeader();
    await ensureJobIdentityForCurrent();
    if (state.jobId) {
      await saveInitialJob();
      await updateJobStoredPages(state.jobId, newParsed.doc.pages, newParsed.doc.pageCount);
      await saveJobProgress();
    }
    finalizeStatus();
    refreshPreview();
    renderSegments();
  } catch (error) {
    showToast(describeError(error), 5000);
    $("docStateNote").textContent = describeError(error);
  } finally {
    setOcrBusy(false);
  }
}

/* ------------------------------------------------------------------ */
/* Export                                                              */
/* ------------------------------------------------------------------ */

function exportKindLabelKey(kind) {
  switch (kind) {
    case "html":
      return "documentExportKindHtml";
    case "print":
      return "documentExportKindPrint";
    case "imagePdf":
      return "documentExportKindImagePdf";
    case "plainText":
      return "documentExportKindPlainText";
    default:
      return "documentExportKindOriginal";
  }
}

function openExportDialog(context) {
  state.exportContext = context || { type: "single" };
  const isBatch = state.exportContext.type === "batch";
  $("docExportDialogTitle").textContent = isBatch
    ? i18nOrDefault("documentBatchZipTitle", "Export queue as ZIP")
    : i18nOrDefault("documentExportDialogTitle", "Export");
  $("docExportZipDesc").hidden = !isBatch;
  $("docExportKindWrap").hidden = isBatch;
  if (isBatch) {
    const defaultMode = state.settings.displayMode === "translation" ? "translation" : "bilingual";
    for (const radio of document.querySelectorAll('input[name="docExportMode"]')) {
      radio.checked = radio.value === defaultMode;
    }
  } else {
    const allowed = getExportKinds(state.format);
    const select = $("docExportKind");
    select.textContent = "";
    for (const kind of allowed) {
      const option = document.createElement("option");
      option.value = kind;
      option.textContent = i18nOrDefault(exportKindLabelKey(kind), kind);
      select.appendChild(option);
    }
    const defaultMode = state.settings.displayMode === "translation" ? "translation" : "bilingual";
    for (const radio of document.querySelectorAll('input[name="docExportMode"]')) {
      radio.checked = radio.value === defaultMode;
    }
  }
  $("docExportDialog").hidden = false;
}

function closeExportDialog() {
  $("docExportDialog").hidden = true;
  state.exportContext = null;
}

function selectedExportMode() {
  const checked = document.querySelector('input[name="docExportMode"]:checked');
  return checked?.value === "translation" ? "translation" : "bilingual";
}

function sanitizeForPrint(html) {
  const doc = new DOMParser().parseFromString(html, "text/html");
  for (const script of Array.from(doc.querySelectorAll("script"))) script.remove();
  for (const el of Array.from(doc.querySelectorAll("*"))) {
    for (const attr of Array.from(el.attributes)) {
      if (/^on/i.test(attr.name)) el.removeAttribute(attr.name);
    }
  }
  const doctype = doc.doctype ? `<!DOCTYPE ${doc.doctype.name}>\n` : "<!DOCTYPE html>\n";
  return `${doctype}${doc.documentElement.outerHTML}`;
}

function buildPrintHtml() {
  const mode = state.settings.displayMode;
  if (state.format === "json") {
    const text = translatedJsonText(state.parsed, state.segments);
    return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escapeHtml(state.fileName)}</title><style>body{font-family:ui-monospace,Menlo,monospace;padding:20px;white-space:pre-wrap;word-break:break-word;}</style></head><body>${escapeHtml(text)}</body></html>`;
  }
  return sanitizeForPrint(
    previewDocumentHtml(state.parsed, state.segments, {
      mode,
      title: state.fileName,
      chapterIndex: undefined,
      imageUrls: state.epubImageUrls || new Map(),
    })
  );
}

function printHtmlInNewWindow(html) {
  const win = window.open("", "_blank");
  if (!win) {
    showToast(i18nOrDefault("documentExportPrintBlocked", "The print window was blocked. Allow pop-ups and try again."));
    return;
  }
  win.document.open();
  win.document.write(html);
  win.document.close();
  setTimeout(() => {
    try {
      win.focus();
      win.print();
    } catch (_) {
      // ignore
    }
  }, 400);
}

async function exportCurrent(kind, mode, { silent = false } = {}) {
  if (!state.parsed) return;
  try {
    if (kind === "print") {
      printHtmlInNewWindow(buildPrintHtml());
      return;
    }
    if (kind === "imagePdf") {
      if (!state.parsed.doc?.pdfDocument) {
        showToast(i18nOrDefault("documentExportFailed", "Export failed: {0}", ["pdf_unavailable"]), 5000);
        return;
      }
      const exported = await exportInPlaceImagePdf(state.parsed, state.segments, {
        mode,
        style: state.settings.pdfStyle,
        fileName: state.fileName,
        onProgress: ({ index, total }) => {
          $("docStateNote").textContent = i18nOrDefault("documentExportProgress", "Exporting page {0} of {1}…", [String(index + 1), String(total)]);
        },
      });
      downloadBlob(exported.blob, exported.fileName);
      updateStatusUi();
      if (!silent) showToast(i18nOrDefault("documentExportDone", "Export complete"));
      return;
    }
    const exported = await exportDocumentFile(state.parsed, state.segments, {
      mode,
      fileName: state.fileName,
      exportKind: kind,
      settings: {
        subtitleOrder: state.settings.subtitleOrder,
        subtitleTrack: state.settings.subtitleTrack,
        includeTimestamp: state.settings.subtitleIncludeTimestamp,
      },
    });
    downloadBlob(exported.blob, exported.fileName);
    if (!silent) showToast(i18nOrDefault("documentExportDone", "Export complete"));
  } catch (error) {
    showToast(i18nOrDefault("documentExportFailed", "Export failed: {0}", [String(error?.message || error?.code || error)]), 5000);
  }
}

/* ------------------------------------------------------------------ */
/* Batch queue                                                         */
/* ------------------------------------------------------------------ */

function batchStatusLabel(status) {
  switch (status) {
    case "queued":
      return i18nOrDefault("documentBatchStatusQueued", "Waiting");
    case "parsing":
      return i18nOrDefault("documentBatchStatusParsing", "Parsing");
    case "translating":
      return i18nOrDefault("documentBatchStatusTranslating", "Translating");
    case "done":
      return i18nOrDefault("documentBatchStatusDone", "Done");
    case "partial":
      return i18nOrDefault("documentBatchStatusPartial", "Partly failed");
    case "failed":
      return i18nOrDefault("documentBatchStatusFailed", "Failed");
    case "cancelled":
      return i18nOrDefault("documentBatchStatusCancelled", "Cancelled");
    default:
      return status;
  }
}

function handleBatchFiles(files) {
  const entries = [];
  for (const file of files) {
    const check = validateFile(file);
    if (check.errorKey) {
      showToast(i18nOrDefault(check.errorKey, "Unsupported file format."));
      continue;
    }
    state.batchItemCounter += 1;
    entries.push({
      id: `q${Date.now()}-${state.batchItemCounter}`,
      file,
      format: check.format,
      name: file.name,
      size: file.size,
    });
  }
  if (!entries.length) return;
  const result = addQueueItems(state.queue, entries, DOCUMENT_QUEUE_LIMITS);
  state.queue = result.state;
  for (const rejected of result.rejected) {
    if (rejected.reason === "too_many_files") {
      showToast(i18nOrDefault("documentBatchTooMany", "You can queue up to 20 files at once."));
    } else if (rejected.reason === "file_too_large") {
      showToast(i18nOrDefault("documentErrorTooLarge", "File is too large (max 50 MB)."));
    } else if (rejected.reason === "total_too_large") {
      showToast(i18nOrDefault("documentBatchTotalTooLarge", "The queue exceeds 200 MB in total."));
    }
  }
  showBatchWorkspace();
}

function renderQueue() {
  const tbody = $("docBatchQueueBody");
  if (!tbody) return;
  tbody.textContent = "";
  const items = state.queue.items || [];
  for (const item of items) {
    const tr = document.createElement("tr");
    const fileTd = document.createElement("td");
    const nameDiv = document.createElement("div");
    nameDiv.textContent = item.name;
    const typeDiv = document.createElement("div");
    typeDiv.className = "doc-hint";
    typeDiv.textContent = `${i18nOrDefault(formatLabelKey(item.format), item.format)} · ${i18nOrDefault("documentSizeKb", "$SIZE$ KB", [String(Math.max(1, Math.round(item.size / 1024)))])}`;
    fileTd.appendChild(nameDiv);
    fileTd.appendChild(typeDiv);

    const statusTd = document.createElement("td");
    statusTd.textContent = batchStatusLabel(item.status);
    if (item.error) {
      const err = document.createElement("span");
      err.className = "doc-queue-error";
      err.textContent = item.error;
      statusTd.appendChild(err);
    }

    const progressTd = document.createElement("td");
    progressTd.className = "doc-queue-progress";
    progressTd.textContent = item.progress?.total ? `${item.progress.done}/${item.progress.total}` : "";

    const actionsTd = document.createElement("td");
    const actions = document.createElement("div");
    actions.className = "doc-queue-actions";
    const addBtn = (labelKey, labelFallback, handler) => {
      const btn = document.createElement("button");
      btn.className = "doc-btn small";
      btn.textContent = i18nOrDefault(labelKey, labelFallback);
      btn.addEventListener("click", handler);
      actions.appendChild(btn);
    };
    const finished = ["done", "partial"].includes(item.status);
    const retryable = ["failed", "cancelled"].includes(item.status);
    if (finished) {
      addBtn("documentBatchActionView", "View", () => viewQueueItem(item.id));
      addBtn("documentBatchActionExport", "Export", () => viewQueueItem(item.id, { openExport: true }));
    }
    if (retryable && !state.batchRunning) {
      addBtn("documentBatchActionRetry", "Retry", () => retryQueueItem(item.id));
    }
    if (!["parsing", "translating"].includes(item.status)) {
      addBtn("documentBatchActionRemove", "Remove", () => removeQueueItemById(item.id));
    }
    actionsTd.appendChild(actions);

    tr.appendChild(fileTd);
    tr.appendChild(statusTd);
    tr.appendChild(progressTd);
    tr.appendChild(actionsTd);
    tbody.appendChild(tr);
  }
  if (!items.length) {
    showEmpty();
    setEmptyTab("batch");
    return;
  }
  const summary = queueSummary(state.queue);
  $("docBatchSummary").textContent = i18nOrDefault(
    "documentBatchSummary",
    "Completed {0}/{1} · success {2} · failed {3}",
    [String(summary.doneCount), String(summary.total), String(summary.done), String(summary.failed)]
  );
  $("docBatchStart").hidden = state.batchRunning || Boolean(state.queue.stopRequested && summary.queued > 0);
  $("docBatchCancel").hidden = !state.batchRunning;
  $("docBatchResume").hidden = state.batchRunning || !(state.queue.stopRequested && summary.queued > 0);
  $("docBatchExportZip").disabled = summary.doneCount === 0;
  $("docBatchService").disabled = state.batchRunning;
  $("docBatchTargetLanguage").disabled = state.batchRunning;
  $("docBatchDisplayMode").disabled = state.batchRunning;
  $("docBatchTargetLanguage").value = state.settings.targetLanguage;
  $("docBatchService").value = state.settings.service;
  $("docBatchDisplayMode").value = state.settings.displayMode;
}

function retryQueueItem(id) {
  state.queue = applyItemUpdate(state.queue, id, { status: "queued", error: null, progress: { done: 0, total: 0 } });
  renderQueue();
  if (!state.batchRunning) startBatch();
}

function removeQueueItemById(id) {
  state.queue = removeQueueItem(state.queue, id);
  if (!state.queue.items.length) {
    showEmpty();
    setEmptyTab("batch");
  } else {
    renderQueue();
  }
}

async function viewQueueItem(id, { openExport = false } = {}) {
  const item = (state.queue.items || []).find((entry) => entry.id === id);
  if (!item || !item.jobId) {
    showToast(i18nOrDefault("documentHistoryFileMissing", "The original file is no longer in the local cache. Please choose it again."));
    return;
  }
  const job = await getJob(item.jobId);
  const blob = await getJobFile(item.jobId);
  if (!job || !blob) {
    showToast(i18nOrDefault("documentHistoryFileMissing", "The original file is no longer in the local cache. Please choose it again."));
    return;
  }
  const file = new File([blob], job.name || item.name, { type: blob.type || "" });
  await handleSingleFile(file, { restoredJobId: item.jobId });
  if (openExport) openExportDialog({ type: "single" });
}

function buildBatchTranslator(documentTitle) {
  if (state.settings.service === "ai") {
    return createAiDocumentTranslator({
      targetLanguage: state.settings.targetLanguage,
      documentTitle,
      glossary: normalizeDocumentGlossary(twpConfig.get("documentGlossary")),
      customPrompt: twpConfig.get("documentCustomPrompt") || "",
      useContext: twpConfig.get("documentTranslationContextEnabled") !== false,
    });
  }
  return createGoogleDocumentTranslator({ targetLanguage: state.settings.targetLanguage });
}

async function processQueueItem(item) {
  state.queue = applyItemUpdate(state.queue, item.id, { status: "parsing", error: null, progress: { done: 0, total: 0 } });
  renderQueue();
  let parsed;
  try {
    parsed = await parseDocumentFile(item.file, {
      format: item.format,
      options: getParseOptions(),
      pdfStyle: state.settings.pdfStyle,
    });
  } catch (error) {
    const text = error?.code === "pdf_scanned"
      ? i18nOrDefault("documentPdfScanned", "This PDF looks scanned and has no text layer.")
      : describeError(error);
    state.queue = applyItemUpdate(state.queue, item.id, { status: "failed", error: text });
    renderQueue();
    return;
  }

  let jobId = null;
  try {
    const buffer = await item.file.arrayBuffer();
    const fileHash = await hashBytes(buffer);
    const fingerprint = await computeOptionsFingerprint(item.format);
    jobId = await buildJobId(fileHash, fingerprint);
    if (twpConfig.get("documentTranslationJobCache") !== false) {
      await saveJob({
        id: jobId,
        fileHash,
        optionsFingerprint: fingerprint,
        parserVersion: DOCUMENT_JOB_CACHE_LIMITS.parserVersion,
        format: item.format,
        name: item.name,
        size: item.size,
        targetLanguage: state.settings.targetLanguage,
        serviceKey: currentServiceKey(),
        options: getParseOptions(),
        pdfStyle: state.settings.pdfStyle,
        translations: {},
        edited: {},
        status: "ready",
      });
      await saveJobFile(jobId, item.file);
      await pruneJobs();
    }
  } catch (error) {
    handleQuotaError(error);
  }
  state.queue = applyItemUpdate(state.queue, item.id, { status: "translating", jobId, progress: { done: 0, total: 0 } });
  renderQueue();

  const translator = buildBatchTranslator(item.name);
  const useContext = state.settings.service === "ai" && twpConfig.get("documentTranslationContextEnabled") !== false;
  const contextBuilder = useContext
    ? (batch) => {
        const firstSegment = batch[0]?.segments?.[0];
        const index = firstSegment ? parsed.segments.indexOf(firstSegment) : 0;
        return buildRollingContext(parsed.segments, Math.max(0, index), {});
      }
    : null;

  try {
    await runTranslationPipeline({
      segments: parsed.segments,
      translator,
      signal: state.batchAbort?.signal,
      contextBuilder,
      onProgress: (stats) => {
        state.queue = applyItemUpdate(state.queue, item.id, { progress: { done: stats.done, total: stats.totalActive } });
        renderQueue();
      },
    });
    const stats = segmentStats(parsed.segments);
    let finalStatus;
    if (stats.failed > 0) finalStatus = stats.done > 0 ? "partial" : "failed";
    else finalStatus = "done";
    if (jobId) {
      const translations = {};
      const edited = {};
      for (const seg of parsed.segments) {
        if (seg.translation) translations[seg.id] = seg.translation;
        if (seg.edited) edited[seg.id] = true;
      }
      await updateJobTranslations(jobId, { translations, edited, status: finalStatus }).catch(() => {});
    }
    state.queue = applyItemUpdate(state.queue, item.id, { status: finalStatus, progress: { done: stats.done, total: stats.totalActive } });
  } catch (error) {
    if (error?.name === "AbortError" || state.batchAbort?.signal?.aborted) {
      state.queue = applyItemUpdate(state.queue, item.id, { status: "cancelled" });
    } else {
      state.queue = applyItemUpdate(state.queue, item.id, { status: "failed", error: describeError(error) });
    }
  }
  renderQueue();
}

async function startBatch() {
  if (state.batchRunning) return;
  if (state.settings.service === "ai" && !resolveDocumentAiSettings()) {
    showToast(i18nOrDefault("documentErrorProvider", "Please configure an AI provider first."));
    return;
  }
  state.queue = resumeQueue(state.queue);
  state.batchRunning = true;
  state.batchAbort = new AbortController();
  renderQueue();
  try {
    while (!state.queue.stopRequested) {
      const item = nextQueueItem(state.queue);
      if (!item) break;
      await processQueueItem(item);
      if (state.queue.stopRequested) break;
    }
  } finally {
    state.batchRunning = false;
    state.batchAbort = null;
    renderQueue();
  }
}

function cancelBatch() {
  state.queue = stopQueue(state.queue);
  if (state.batchAbort) state.batchAbort.abort();
  renderQueue();
}

async function exportQueueZip(mode) {
  const items = state.queue.items || [];
  if (!items.length) return;
  $("docBatchSummary").textContent = i18nOrDefault("documentBatchZipProgress", "Packing {0} of {1}…", ["0", String(items.length)]);
  try {
    const exported = await exportBatchZip(items, {
      mode,
      onProgress: ({ index, total }) => {
        $("docBatchSummary").textContent = i18nOrDefault("documentBatchZipProgress", "Packing {0} of {1}…", [String(index + 1), String(total)]);
      },
    });
    downloadBlob(exported.blob, exported.fileName);
    showToast(
      i18nOrDefault("documentBatchZipDone", "{0} files exported, {1} skipped", [String(exported.included.length), String(exported.skipped.length)])
    );
  } catch (error) {
    showToast(i18nOrDefault("documentExportFailed", "Export failed: {0}", [String(error?.message || error)]), 5000);
  }
  renderQueue();
}

/* ------------------------------------------------------------------ */
/* Init                                                                */
/* ------------------------------------------------------------------ */

function openOptions(hash = "") {
  const url = chrome.runtime.getURL(`options/options.html${hash}`);
  chrome.tabs.create({ url });
}

function bindButtons() {
  $("docTabSingle").addEventListener("click", () => setEmptyTab("single"));
  $("docTabBatch").addEventListener("click", () => setEmptyTab("batch"));
  $("docChooseFile").addEventListener("click", () => $("docFileInput").click());
  $("docBatchChooseFiles").addEventListener("click", () => $("docBatchInput").click());
  $("docNewFileBtn").addEventListener("click", () => {
    showEmpty();
    refreshHistory();
  });
  $("docBatchBack").addEventListener("click", () => {
    showEmpty();
    setEmptyTab("batch");
  });

  $("docStartBtn").addEventListener("click", () => startTranslation());
  $("docCancelBtn").addEventListener("click", () => {
    if (state.abortController) state.abortController.abort();
  });
  $("docRetryBtn").addEventListener("click", () => startTranslation({ isRetry: true }));
  $("docExportBtn").addEventListener("click", () => openExportDialog({ type: "single" }));

  $("docCacheResume").addEventListener("click", async () => {
    const job = state.pendingJob;
    if (job) applyJobToSegments(job);
    $("docCacheBanner").hidden = true;
    state.pendingJob = null;
    finalizeStatus();
    refreshPreview();
    renderSegments();
    if (state.segments.some((s) => s.status === "pending")) await startTranslation();
  });
  $("docCacheRetranslate").addEventListener("click", async () => {
    if (state.jobId) await deleteJob(state.jobId).catch(() => {});
    state.jobId = null;
    for (const seg of state.segments) {
      if (seg.status === "skipped") continue;
      seg.translation = "";
      seg.status = "pending";
      seg.edited = false;
      seg.error = null;
    }
    state.pendingJob = null;
    $("docCacheBanner").hidden = true;
    await ensureJobIdentityForCurrent();
    if (!state.jobId && state.fileHash && state.optionsFingerprint) state.jobId = await buildJobId(state.fileHash, state.optionsFingerprint);
    await saveInitialJob();
    finalizeStatus();
    refreshPreview();
    renderSegments();
  });
  $("docCacheClear").addEventListener("click", async () => {
    if (state.jobId) await deleteJob(state.jobId).catch(() => {});
    state.jobId = null;
    $("docCacheBanner").hidden = true;
    state.pendingJob = null;
    finalizeStatus();
  });
  $("docSameLanguageProceed").addEventListener("click", () => {
    state.sameLanguageDismissed = true;
    $("docSameLanguageBanner").hidden = true;
  });

  $("docOpenSettings").addEventListener("click", (e) => {
    e.preventDefault();
    openOptions("#documentTranslation");
  });
  $("docConfigureAi").addEventListener("click", (e) => {
    e.preventDefault();
    openOptions("#ai");
  });
  $("docBrand").addEventListener("click", (e) => e.preventDefault());
  $("docGlossaryStatus").addEventListener("click", () => openOptions("#documentTranslation"));

  $("docPreviewTab").addEventListener("click", () => setActiveTab("preview"));
  $("docSegmentsTab").addEventListener("click", () => setActiveTab("segments"));
  $("docEpubReadTab").addEventListener("click", () => setActiveTab("read"));
  $("docSegPrev").addEventListener("click", () => {
    state.segPage = Math.max(0, state.segPage - 1);
    renderSegments();
  });
  $("docSegNext").addEventListener("click", () => {
    state.segPage += 1;
    renderSegments();
  });

  $("docEpubPrev").addEventListener("click", () => {
    state.epubChapterIndex = Math.max(0, state.epubChapterIndex - 1);
    renderEpubReader();
  });
  $("docEpubNext").addEventListener("click", () => {
    const max = Math.max(0, (state.parsed?.doc?.chapters?.length || 1) - 1);
    state.epubChapterIndex = Math.min(max, state.epubChapterIndex + 1);
    renderEpubReader();
  });
  $("docEpubTranslateChapter").addEventListener("click", () => {
    const idx = state.epubChapterIndex;
    const subset = state.segments.filter(
      (seg) => seg.meta?.chapterIndex === idx && (seg.status === "pending" || seg.status === "failed")
    );
    if (!subset.length) return;
    startTranslation({ subset, isRetry: true });
  });

  $("docPdfZoomIn").addEventListener("click", () => {
    state.pdfZoom = Math.min(2, state.pdfZoom + 0.25);
    refreshPreview();
  });
  $("docPdfZoomOut").addEventListener("click", () => {
    state.pdfZoom = Math.max(0.5, state.pdfZoom - 0.25);
    refreshPreview();
  });

  $("docOcrLocalBtn").addEventListener("click", handleOcrLocal);
  $("docVisionBtn").addEventListener("click", handleVision);

  $("docExportConfirm").addEventListener("click", async () => {
    const context = state.exportContext || { type: "single" };
    const mode = selectedExportMode();
    const kind = $("docExportKind").value || "original";
    closeExportDialog();
    if (context.type === "batch") await exportQueueZip(mode);
    else await exportCurrent(kind, mode);
  });
  $("docExportCancel").addEventListener("click", closeExportDialog);

  $("docConfirmOk").addEventListener("click", () => resolveConfirm(true));
  $("docConfirmCancel").addEventListener("click", () => resolveConfirm(false));

  $("docBatchStart").addEventListener("click", startBatch);
  $("docBatchCancel").addEventListener("click", cancelBatch);
  $("docBatchResume").addEventListener("click", startBatch);
  $("docBatchClear").addEventListener("click", () => {
    state.queue = clearFinishedQueueItems(state.queue);
    if (!state.queue.items.length) {
      showEmpty();
      setEmptyTab("batch");
    } else renderQueue();
  });
  $("docBatchExportZip").addEventListener("click", () => openExportDialog({ type: "batch" }));
}

async function init() {
  state.settings = loadSettings();
  populateLanguageSelect($("docTargetLanguage"), state.settings.targetLanguage);
  populateLanguageSelect($("docBatchTargetLanguage"), state.settings.targetLanguage);
  bindSettingsControls();
  bindButtons();
  syncSettingsToUi();

  setupDropzone($("docDropzone"), $("docFileInput"), (files) => {
    if (files[0]) handleSingleFile(files[0]);
  });
  setupDropzone($("docBatchDropzone"), $("docBatchInput"), handleBatchFiles);

  cleanupHandoffs().catch(() => {});
  showEmpty();
  refreshHistory();

  const params = new URLSearchParams(location.search);
  if (params.get("notice") === "fetchFailed") {
    showToast(i18nOrDefault("documentEmbeddedPdfFetchFailed", "Could not read the PDF embedded in the page. Download it and drop it here."), 5000);
  }
  const handoffId = params.get("handoff");
  if (handoffId) {
    try {
      const record = await takeHandoff(handoffId);
      if (record) {
        const file = new File([record.blob], record.name || "document.pdf", { type: record.type || "application/pdf" });
        await handleSingleFile(file);
      }
    } catch (_) {
      // ignore stale handoff
    }
  }
  // Keep a small helper on window for automated tests / debugging.
  window.__dualtranDocument = { state, handleSingleFile, handleBatchFiles, startBatch };
}

twpConfig.onReady(init);


