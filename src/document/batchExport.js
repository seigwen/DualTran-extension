/**
 * Batch export ZIP for completed document jobs (plan 180 P3).
 * Re-parses each job's stored blob, applies cached translations, exports with
 * the selected mode and packs everything into a ZIP (JSZip).
 */

import JSZip from "jszip";
import { parseDocumentFile, exportDocumentFile } from "./formats/index.js";
import { getJob, getJobFile } from "./jobStore.js";

function uniqueName(used, name) {
  if (!used.has(name)) {
    used.add(name);
    return name;
  }
  const dot = name.lastIndexOf(".");
  const base = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : "";
  let i = 2;
  let candidate = `${base} (${i})${ext}`;
  while (used.has(candidate)) {
    i += 1;
    candidate = `${base} (${i})${ext}`;
  }
  used.add(candidate);
  return candidate;
}

function blobToBuffer(blob) {
  if (blob && typeof blob.arrayBuffer === "function") return blob.arrayBuffer();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

function applyStoredTranslations(parsed, job) {
  const translations = job.translations || {};
  const edited = job.edited || {};
  for (const segment of parsed.segments) {
    if (Object.prototype.hasOwnProperty.call(translations, segment.id)) {
      segment.translation = translations[segment.id] || "";
      segment.status = segment.translation ? "done" : segment.status;
    }
    if (edited[segment.id]) segment.edited = true;
  }
}

export async function exportBatchZip(items, { mode = "bilingual", onProgress } = {}) {
  const zip = new JSZip();
  const usedNames = new Set();
  const included = [];
  const skipped = [];
  const eligible = (items || []).filter((item) => ["done", "partial"].includes(item.status) && item.jobId);
  for (let i = 0; i < eligible.length; i += 1) {
    const item = eligible[i];
    onProgress?.({ index: i, total: eligible.length, item });
    const job = await getJob(item.jobId);
    const blob = await getJobFile(item.jobId);
    if (!job || !blob) {
      skipped.push({ name: item.name, reason: "missing_cache" });
      continue;
    }
    try {
      const buffer = await blobToBuffer(blob);
      const file = {
        name: job.name || item.name,
        type: blob.type || "",
        size: buffer.byteLength || 0,
        arrayBuffer: async () => buffer,
      };
      const parsed = await parseDocumentFile(file, { options: job.options || {}, pdfStyle: job.pdfStyle || {} });
      applyStoredTranslations(parsed, job);
      const exported = await exportDocumentFile(parsed, parsed.segments, {
        mode,
        fileName: job.name || item.name,
        exportKind: "original",
        settings: {
          subtitleOrder: job.options?.documentTranslationSubtitleOrder,
          subtitleTrack: job.options?.documentTranslationSubtitleTrack,
          includeTimestamp: job.options?.documentTranslationSubtitleIncludeTimestamp,
        },
      });
      const name = uniqueName(usedNames, exported.fileName);
      const bytes = await blobToBuffer(exported.blob);
      const store = /\.(docx|epub|pdf)$/i.test(name);
      zip.file(name, bytes, { binary: true, compression: store ? "STORE" : "DEFLATE" });
      included.push(name);
    } catch (error) {
      skipped.push({ name: item.name, reason: error?.code || "export_failed" });
    }
  }
  const zipBlob = await zip.generateAsync({ type: "blob" });
  const now = new Date();
  const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}-${String(now.getHours()).padStart(2, "0")}${String(now.getMinutes()).padStart(2, "0")}`;
  return {
    blob: zipBlob,
    fileName: `dualtran-documents-${stamp}.zip`,
    included,
    skipped,
  };
}

export { applyStoredTranslations };
