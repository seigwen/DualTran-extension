/**
 * Temporary PDF hand-off storage shared by the popup, background and the
 * document translator page (plan 180 P1/P2).
 */

const DB_NAME = "dualtran-document-handoff";
const STORE = "handoff";
const MAX_AGE_MS = 60 * 60 * 1000;

function openDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function generateId() {
  try {
    if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  } catch (_) {
    // fall through
  }
  return `h-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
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

export async function saveHandoff({ id, name = "document.pdf", type = "application/pdf", blob }) {
  const buffer = await blobToBuffer(blob);
  const db = await openDb();
  const handoffId = id || generateId();
  await new Promise((resolve, reject) => {
    const tx = db.transaction([STORE], "readwrite");
    tx.objectStore(STORE).put({ id: handoffId, name, type, buffer, createdAt: Date.now() });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
  return handoffId;
}

export async function takeHandoff(id) {
  if (!id) return null;
  const db = await openDb();
  const record = await new Promise((resolve, reject) => {
    const tx = db.transaction([STORE], "readwrite");
    const store = tx.objectStore(STORE);
    const get = store.get(id);
    let value = null;
    get.onsuccess = () => {
      value = get.result || null;
      if (value) store.delete(id);
    };
    tx.oncomplete = () => resolve(value);
    tx.onerror = () => reject(tx.error);
  });
  db.close();
  if (!record) return null;
  if (record.createdAt && Date.now() - record.createdAt > MAX_AGE_MS) return null;
  if (record.buffer) {
    return { ...record, blob: new Blob([record.buffer], { type: record.type || "" }) };
  }
  return record;
}

export async function cleanupHandoffs(maxAgeMs = MAX_AGE_MS) {
  const db = await openDb();
  const now = Date.now();
  await new Promise((resolve) => {
    const tx = db.transaction([STORE], "readwrite");
    const store = tx.objectStore(STORE);
    const request = store.openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      const value = cursor.value;
      if (!value?.createdAt || now - value.createdAt > maxAgeMs) cursor.delete();
      cursor.continue();
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
  db.close();
}
