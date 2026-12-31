/**
 * Document AI translation prompt + `<译泽>` batch protocol (plan 180 P1/P3).
 * Pure, host-free; reuses the existing XML block protocol.
 */

import {
  normalizeDocumentGlossary,
  normalizeDocumentCustomPrompt,
  buildGlossaryPromptLines,
} from "./glossary.js";

export const DOCUMENT_AI_ASSISTANT_ACK = "I understand. Please give me the text.";

export function escapeXmlText(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function decodeXmlEntities(text) {
  return String(text ?? "")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : _;
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) ? String.fromCodePoint(code) : _;
    })
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

/** Build the user message content: optional context + XML blocks. */
export function buildDocBatchContent(segments, { context = "" } = {}) {
  const parts = [];
  const contextText = String(context ?? "").trim();
  if (contextText) parts.push(contextText);
  for (const segment of Array.isArray(segments) ? segments : []) {
    if (!segment || !segment.text) continue;
    parts.push(`<译泽 id="${segment.id}">${escapeXmlText(segment.text)}</译泽>`);
  }
  return parts.join("\n");
}

/** Build the system prompt (P1 base + P3 glossary/custom prompt extras). */
export function buildDocumentSystemPrompt({
  targetLanguageName,
  documentTitle = "",
  glossary = [],
  customPrompt = "",
}) {
  const language = String(targetLanguageName || "English").trim() || "English";
  const title = String(documentTitle || "").trim() || "Untitled document";
  const lines = [
    "You are a professional translation engine.",
    `Translate the content inside each <译泽 id="..."> tag into ${language}.`,
    `The document is titled "${title.replace(/"/g, '\\"')}". Use it only as context; do not translate the title itself.`,
    "Keep the XML structure exactly: same tags, attributes and ids. Do not add explanations.",
    "Preserve placeholders like ⟦0⟧ exactly as they are.",
    `Preserve line breaks inside a block. If a block is already in ${language}, return it unchanged.`,
  ];
  const glossaryText = buildGlossaryPromptLines(glossary);
  if (glossaryText) lines.push(glossaryText);
  const custom = normalizeDocumentCustomPrompt(customPrompt);
  if (custom) {
    lines.push(
      "Additional instructions from the user (follow them unless they conflict with the XML format rules above):",
      custom
    );
  }
  return lines.join("\n");
}

/**
 * Build chat messages for one document batch.
 * Returns { system, assistant, user, messages }.
 */
export function buildDocAiMessages({
  targetLanguageName,
  documentTitle = "",
  glossary = [],
  customPrompt = "",
  context = "",
  segments = [],
}) {
  const system = buildDocumentSystemPrompt({
    targetLanguageName,
    documentTitle,
    glossary: normalizeDocumentGlossary(glossary),
    customPrompt,
  });
  const user = buildDocBatchContent(segments, { context });
  const messages = [
    { role: "system", content: system },
    { role: "assistant", content: DOCUMENT_AI_ASSISTANT_ACK },
    { role: "user", content: user },
  ];
  return { system, assistant: DOCUMENT_AI_ASSISTANT_ACK, user, messages };
}

/**
 * Parse `<译泽 id="...">...</译泽>` blocks from a model response.
 * Only ids present in `allowedIds` (when provided) are accepted.
 * Returns Map<id, string>.
 */
export function parseDocAiResponse(text, allowedIds = null) {
  const out = new Map();
  const source = String(text ?? "");
  const allowed = allowedIds instanceof Set ? allowedIds : Array.isArray(allowedIds) ? new Set(allowedIds) : null;
  const re = /<译泽\s+id="([^"]+)">([\s\S]*?)<\/译泽>/g;
  let match;
  while ((match = re.exec(source))) {
    const id = match[1];
    if (allowed && !allowed.has(id)) continue;
    let body = match[2] || "";
    body = body.replace(/<[^>]*>/g, "");
    body = decodeXmlEntities(body);
    body = body.replace(/[ \t]+/g, " ").replace(/\s*\n\s*/g, " ").trim();
    if (id && body) out.set(id, body);
  }
  return out;
}
