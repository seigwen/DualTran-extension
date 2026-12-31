/**
 * Document glossary helpers (plan 180 P3) — pure, host-free.
 * Same text format as the image glossary: one "source => translation" per line.
 */

export const DOCUMENT_GLOSSARY_LIMITS = Object.freeze({
  maxEntries: 200,
  maxSourceChars: 100,
  maxTargetChars: 200,
  maxCustomPromptChars: 1000,
});

function normalizeEntry(raw) {
  if (!raw || typeof raw !== "object") return null;
  const from = String(raw.from ?? raw.source ?? "").trim().slice(0, DOCUMENT_GLOSSARY_LIMITS.maxSourceChars);
  const to = String(raw.to ?? raw.target ?? raw.translation ?? "").trim().slice(0, DOCUMENT_GLOSSARY_LIMITS.maxTargetChars);
  if (!from || !to) return null;
  return { from, to };
}

export function normalizeDocumentGlossary(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  const out = [];
  for (const raw of value) {
    const entry = normalizeEntry(raw);
    if (!entry) continue;
    const key = entry.from.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(entry);
    if (out.length >= DOCUMENT_GLOSSARY_LIMITS.maxEntries) break;
  }
  return out;
}

export function parseDocumentGlossaryText(text) {
  if (typeof text !== "string") return [];
  const out = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    let sep = line.indexOf("=>");
    let len = 2;
    if (sep === -1) {
      sep = line.indexOf("=");
      len = 1;
    }
    if (sep === -1) {
      sep = line.indexOf("\t");
      len = 1;
    }
    if (sep === -1) continue;
    const from = line.slice(0, sep).trim();
    const to = line.slice(sep + len).trim();
    if (!from || !to) continue;
    out.push({ from, to });
  }
  return normalizeDocumentGlossary(out);
}

export function formatDocumentGlossaryText(value) {
  return normalizeDocumentGlossary(value)
    .map((entry) => `${entry.from} => ${entry.to}`)
    .join("\n");
}

export function normalizeDocumentCustomPrompt(value) {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, DOCUMENT_GLOSSARY_LIMITS.maxCustomPromptChars);
}

/** Render glossary entries for the AI system prompt. */
export function buildGlossaryPromptLines(value) {
  const entries = normalizeDocumentGlossary(value);
  if (!entries.length) return "";
  const lines = ["Glossary (you MUST use these exact translations):"];
  for (const entry of entries) {
    lines.push(`- "${entry.from.replace(/"/g, '\\"')}" => "${entry.to.replace(/"/g, '\\"')}"`);
  }
  return lines.join("\n");
}
