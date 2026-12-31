/**
 * Document translation job cache + local history (plan 180 P2/P3).
 * Two stores: jobs (translations + options) and files (original blob).
 * A third store (history) keeps lightweight recent-task metadata.
 */

import {
  DOCUMENT_JOB_CACHE_LIMITS,
  DOCUMENT_HISTORY_LIMITS,
} from "../core/document/options.js";

const DB_NAME = "dualtran-document-jobs";
const DB_VERSION = 1;
const JOBS = "jobs";
const FILES = "files";
const HISTORY = "history";

function openDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(JOBS)) db.createObjectStore(JOBS, { keyPath: "id" });
      if (!db.objectStoreNames.contains(FILES)) db.createObjectStore(FILES, { keyPath: "id" });
      if (!db.objectStoreNames.contains(HISTORY)) db.createObjectStore(HISTORY, { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function requestToPromise(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error("transaction_aborted"));
  });
}

export async function sha256Hex(input) {
  const data = input instanceof ArrayBuffer ? input : new TextEncoder().encode(String(input));
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function hashBytes(buffer) {
  return sha256Hex(buffer);
}

export async function buildJobId(fileHash, optionsFingerprint) {
  return sha256Hex(`${fileHash}:${optionsFingerprint}`);
}

export async function saveJob(job) {
  const db = await openDb();
  const tx = db.transaction([JOBS, HISTORY], "readwrite");
  const record = { ...job, updatedAt: Date.now(), createdAt: job.createdAt || Date.now() };
  tx.objectStore(JOBS).put(record);
  tx.objectStore(HISTORY).put({
    id: record.id,
    name: record.name,
    format: record.format,
    size: record.size || 0,
    targetLanguage: record.targetLanguage || "",
    serviceKey: record.serviceKey || "",
    status: record.status || "ready",
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  });
  await txDone(tx);
  db.close();
  return record;
}

export async function updateJobTranslations(id, { translations, edited, status }) {
  const db = await openDb();
  const tx = db.transaction([JOBS], "readwrite");
  const store = tx.objectStore(JOBS);
  const existing = await requestToPromise(store.get(id));
  if (!existing) {
    await txDone(tx);
    db.close();
    return null;
  }
  existing.translations = translations;
  existing.edited = edited;
  if (status) existing.status = status;
  existing.updatedAt = Date.now();
  store.put(existing);
  await txDone(tx);
  // Refresh history metadata status.
  const tx2 = db.transaction([HISTORY], "readwrite");
  const hStore = tx2.objectStore(HISTORY);
  const history = await requestToPromise(hStore.get(id));
  if (history) {
    history.status = existing.status;
    history.updatedAt = existing.updatedAt;
    hStore.put(history);
  }
  await txDone(tx2);
  db.close();
  return existing;
}

export async function updateJobStoredPages(id, pages, pageCount) {
  const db = await openDb();
  const tx = db.transaction([JOBS], "readwrite");
  const store = tx.objectStore(JOBS);
  const existing = await requestToPromise(store.get(id));
  if (!existing) {
    await txDone(tx);
    db.close();
    return null;
  }
  existing.storedPages = Array.isArray(pages) ? pages : [];
  if (pageCount) existing.pageCount = pageCount;
  existing.updatedAt = Date.now();
  store.put(existing);
  await txDone(tx);
  db.close();
  return existing;
}

export async function getJob(id) {
  const db = await openDb();
  const tx = db.transaction([JOBS], "readonly");
  const result = await requestToPromise(tx.objectStore(JOBS).get(id));
  db.close();
  return result || null;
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

export async function saveJobFile(id, blob) {
  const buffer = await blobToBuffer(blob);
  const db = await openDb();
  const tx = db.transaction([FILES], "readwrite");
  tx.objectStore(FILES).put({ id, buffer, type: blob?.type || "" });
  await txDone(tx);
  db.close();
}

export async function getJobFile(id) {
  const db = await openDb();
  const tx = db.transaction([FILES], "readonly");
  const result = await requestToPromise(tx.objectStore(FILES).get(id));
  db.close();
  if (!result) return null;
  if (result.buffer) return new Blob([result.buffer], { type: result.type || "" });
  return result.blob || null;
}

export async function deleteJob(id) {
  const db = await openDb();
  const tx = db.transaction([JOBS, FILES], "readwrite");
  tx.objectStore(JOBS).delete(id);
  tx.objectStore(FILES).delete(id);
  await txDone(tx);
  db.close();
}

export async function clearAllJobs() {
  const db = await openDb();
  const tx = db.transaction([JOBS, FILES], "readwrite");
  tx.objectStore(JOBS).clear();
  tx.objectStore(FILES).clear();
  await txDone(tx);
  db.close();
}

export async function listJobs() {
  const db = await openDb();
  const tx = db.transaction([JOBS], "readonly");
  const all = (await requestToPromise(tx.objectStore(JOBS).getAll())) || [];
  db.close();
  return all.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

export async function getCacheStats() {
  const jobs = await listJobs();
  const bytes = jobs.reduce((sum, job) => sum + (Number(job.size) || 0), 0);
  return { count: jobs.length, bytes };
}

export async function pruneJobs(limits = DOCUMENT_JOB_CACHE_LIMITS) {
  const jobs = await listJobs();
  const now = Date.now();
  const keep = [];
  let totalBytes = 0;
  for (const job of jobs) {
    const expired = job.updatedAt && now - job.updatedAt > limits.maxAgeMs;
    const tooMany = keep.length >= limits.maxJobs;
    const tooBig = totalBytes + (Number(job.size) || 0) > limits.maxTotalBytes;
    if (expired || tooMany || tooBig) {
      await deleteJob(job.id);
    } else {
      keep.push(job);
      totalBytes += Number(job.size) || 0;
    }
  }
  return { kept: keep.length, totalBytes };
}

export async function saveHistoryEntry(entry) {
  const db = await openDb();
  const tx = db.transaction([HISTORY], "readwrite");
  tx.objectStore(HISTORY).put({ ...entry, updatedAt: Date.now(), createdAt: entry.createdAt || Date.now() });
  await txDone(tx);
  db.close();
  await pruneHistory();
}

export async function listHistory() {
  const db = await openDb();
  const tx = db.transaction([HISTORY], "readonly");
  const all = (await requestToPromise(tx.objectStore(HISTORY).getAll())) || [];
  db.close();
  return all.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

export async function deleteHistoryEntry(id) {
  const db = await openDb();
  const tx = db.transaction([HISTORY], "readwrite");
  tx.objectStore(HISTORY).delete(id);
  await txDone(tx);
  db.close();
}

export async function clearHistory() {
  const db = await openDb();
  const tx = db.transaction([HISTORY], "readwrite");
  tx.objectStore(HISTORY).clear();
  await txDone(tx);
  db.close();
}

export async function pruneHistory(limits = DOCUMENT_HISTORY_LIMITS) {
  const db = await openDb();
  const tx = db.transaction([HISTORY], "readwrite");
  const store = tx.objectStore(HISTORY);
  const all = (await requestToPromise(store.getAll())) || [];
  const now = Date.now();
  const sorted = all.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  sorted.forEach((entry, index) => {
    const expired = entry.updatedAt && now - entry.updatedAt > limits.maxAgeMs;
    if (expired || index >= limits.maxEntries) store.delete(entry.id);
  });
  await txDone(tx);
  db.close();
}

export async function clearHistoryAndJobs() {
  await clearAllJobs();
  await clearHistory();
}

export const DOCUMENT_JOBS_DB = DB_NAME;
