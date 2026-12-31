/**
 * Markdown document adapter (plan 180 P1).
 */

import {
  escapeHtml,
  exportedFileName,
  stripExtension,
  textOfSegment,
  wrapHtmlDocument,
} from "./util.js";
import { createSegment, shouldSkipSegment } from "../../core/document/segments.js";
import { protectInline, restoreInline } from "../../core/document/inline.js";

function isFenceStart(line) {
  return /^(\s{0,3})(```|~~~)/.test(line);
}

function isHr(line) {
  return /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/.test(line);
}

function isTableSeparator(line) {
  return /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(line);
}

function splitTableRow(line) {
  let trimmed = line.trim();
  if (trimmed.startsWith("|")) trimmed = trimmed.slice(1);
  if (trimmed.endsWith("|")) trimmed = trimmed.slice(0, -1);
  return trimmed.split("|").map((cell) => cell.trim());
}

/** Split raw markdown into blocks. Deterministic: re-running on the same text yields the same blocks. */
export function parseMarkdownBlocks(raw) {
  const lines = String(raw ?? "").replace(/\r\n?/g, "\n").split("\n");
  const blocks = [];
  let i = 0;
  let inFrontmatter = false;

  if (lines[0] !== undefined && lines[0].trim() === "---") {
    // YAML frontmatter only when a closing fence exists.
    let close = -1;
    for (let j = 1; j < lines.length; j += 1) {
      if (lines[j].trim() === "---") {
        close = j;
        break;
      }
    }
    if (close > 0) {
      blocks.push({ type: "raw", raw: lines.slice(0, close + 1).join("\n") });
      i = close + 1;
      inFrontmatter = true;
    }
  }
  void inFrontmatter;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i += 1;
      continue;
    }
    if (isFenceStart(line)) {
      const fence = line.trim().slice(0, 3);
      const start = i;
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith(fence)) i += 1;
      if (i < lines.length) i += 1;
      blocks.push({ type: "raw", raw: lines.slice(start, i).join("\n") });
      continue;
    }
    if (/^ {0,3}#{1,6}\s+/.test(line)) {
      const m = /^ {0,3}(#{1,6})\s+(.*)$/.exec(line);
      blocks.push({ type: "heading", level: m[1].length, raw: line, text: m[2].trim() });
      i += 1;
      continue;
    }
    if (isHr(line)) {
      blocks.push({ type: "raw", raw: line });
      i += 1;
      continue;
    }
    if (/^ {0,3}>/.test(line)) {
      const start = i;
      const inner = [];
      while (i < lines.length && /^ {0,3}>/.test(lines[i])) {
        inner.push(lines[i].replace(/^ {0,3}>\s?/, ""));
        i += 1;
      }
      blocks.push({ type: "blockquote", raw: lines.slice(start, i).join("\n"), text: inner.join(" ").trim() });
      continue;
    }
    if (line.includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const start = i;
      const header = splitTableRow(line);
      const separator = lines[i + 1];
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes("|")) {
        rows.push(splitTableRow(lines[i]));
        i += 1;
      }
      blocks.push({ type: "table", raw: lines.slice(start, i).join("\n"), header, separator, rows });
      continue;
    }
    const listMatch = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (listMatch) {
      const start = i;
      const indent = listMatch[1];
      const marker = listMatch[2];
      const textLines = [listMatch[3]];
      i += 1;
      while (i < lines.length && lines[i].trim() && /^\s{2,}/.test(lines[i]) && !/^(\s*)([-*+]|\d+[.)])\s+/.test(lines[i])) {
        textLines.push(lines[i].trim());
        i += 1;
      }
      blocks.push({ type: "listItem", raw: lines.slice(start, i).join("\n"), indent, marker, text: textLines.join(" ").trim() });
      continue;
    }
    if (/^ {0,3}<[A-Za-z!]/.test(line)) {
      // Raw HTML block: keep untouched until a blank line.
      const start = i;
      while (i < lines.length && lines[i].trim()) i += 1;
      blocks.push({ type: "raw", raw: lines.slice(start, i).join("\n") });
      continue;
    }
    // Paragraph: collect consecutive plain lines.
    const start = i;
    const paraLines = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !isFenceStart(lines[i]) &&
      !/^ {0,3}#{1,6}\s+/.test(lines[i]) &&
      !/^ {0,3}>/.test(lines[i]) &&
      !isHr(lines[i]) &&
      !/^(\s*)([-*+]|\d+[.)])\s+/.test(lines[i]) &&
      !(lines[i].includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
    ) {
      paraLines.push(lines[i].trim());
      i += 1;
    }
    blocks.push({ type: "paragraph", raw: lines.slice(start, i).join("\n"), text: paraLines.join(" ") });
  }
  return blocks;
}

export function parseMarkdown(buffer, { options = {} } = {}) {
  void options;
  const raw = typeof buffer === "string"
    ? buffer.replace(/\r\n?/g, "\n")
    : buffer.text !== undefined
      ? buffer.text
      : new TextDecoder("utf-8").decode(buffer).replace(/\r\n?/g, "\n");
  const blocks = parseMarkdownBlocks(raw);
  const segments = [];
  const inlineTokens = new Map();

  const addTextBlock = (blockIndex, text, meta = {}) => {
    if (!text) return;
    const protectedText = protectInline(text);
    const id = `s${segments.length}`;
    const segment = createSegment(id, protectedText.text, {
      ...meta,
      blockIndex,
      sourceText: text,
      tokens: protectedText.tokens,
    });
    if (shouldSkipSegment(text)) segment.status = "skipped";
    segments.push(segment);
    inlineTokens.set(blockIndex, protectedText.tokens);
  };

  blocks.forEach((block, blockIndex) => {
    if (block.type === "heading" || block.type === "paragraph" || block.type === "blockquote" || block.type === "listItem") {
      addTextBlock(blockIndex, block.text, { kind: block.type });
    } else if (block.type === "table") {
      block.header.forEach((cell, col) => addTextBlock(blockIndex, cell, { kind: "table", row: -1, col }));
      block.rows.forEach((row, rowIndex) => {
        row.forEach((cell, col) => addTextBlock(blockIndex, cell, { kind: "table", row: rowIndex, col }));
      });
    }
  });

  return {
    format: "markdown",
    segments,
    doc: { raw, blocks },
    meta: { blockCount: blocks.length, charCount: raw.length },
    warnings: [],
  };
}

function restoreSegmentTranslation(segment) {
  if (!segment || !segment.translation) return "";
  if (segment.status === "failed") return "";
  const restored = restoreInline(segment.translation, segment.meta?.tokens || []);
  return restored === null ? "" : restored;
}

function renderMarkdown(parsed, segments, mode) {
  const byBlock = new Map();
  for (const seg of segments) {
    const bi = seg.meta?.blockIndex;
    if (bi === undefined) continue;
    if (!byBlock.has(bi)) byBlock.set(bi, []);
    byBlock.get(bi).push(seg);
  }
  const out = [];
  parsed.doc.blocks.forEach((block, blockIndex) => {
    const segs = byBlock.get(blockIndex) || [];
    if (block.type === "raw") {
      out.push(block.raw);
      return;
    }
    if (block.type === "heading") {
      const seg = segs[0];
      const trans = restoreSegmentTranslation(seg);
      if (mode === "translation") {
        out.push(`${"#".repeat(block.level)} ${trans || block.text}`);
      } else {
        out.push(block.raw);
        if (trans) out.push(`${"#".repeat(block.level)} ${trans}`);
      }
      return;
    }
    if (block.type === "paragraph") {
      const seg = segs[0];
      const trans = restoreSegmentTranslation(seg);
      if (mode === "translation") out.push(trans || block.text);
      else out.push(block.raw, trans);
      return;
    }
    if (block.type === "blockquote") {
      const seg = segs[0];
      const trans = restoreSegmentTranslation(seg);
      if (mode === "translation") out.push(`> ${trans || block.text}`);
      else {
        out.push(block.raw);
        if (trans) out.push(`> ${trans}`);
      }
      return;
    }
    if (block.type === "listItem") {
      const seg = segs[0];
      const trans = restoreSegmentTranslation(seg);
      if (mode === "translation") out.push(`${block.indent}${block.marker} ${trans || block.text}`);
      else {
        out.push(block.raw);
        if (trans) out.push(`${block.indent}  - ${trans}`);
      }
      return;
    }
    if (block.type === "table") {
      const cellFor = (row, col) => segs.find((s) => s.meta?.row === row && s.meta?.col === col);
      const renderRow = (cells, rowIndex) => {
        const rendered = cells.map((cell, col) => {
          const trans = restoreSegmentTranslation(cellFor(rowIndex, col));
          if (mode === "translation") return (trans || cell).replace(/\|/g, "\\|");
          return trans ? `${cell.replace(/\|/g, "\\|")}<br>${trans.replace(/\|/g, "\\|")}` : cell.replace(/\|/g, "\\|");
        });
        return `| ${rendered.join(" | ")} |`;
      };
      const header = block.header;
      const rows = [];
      rows.push(renderRow(header, -1));
      rows.push(block.separator);
      block.rows.forEach((row, rowIndex) => rows.push(renderRow(row, rowIndex)));
      out.push(rows.join("\n"));
    }
  });
  return out.join("\n\n").replace(/\n{3,}/g, "\n\n").trimEnd() + "\n";
}

export function exportMarkdown(parsed, segments, { mode = "bilingual", fileName = "document.md" } = {}) {
  const markdown = renderMarkdown(parsed, segments, mode);
  return {
    blob: new Blob([markdown], { type: "text/markdown;charset=utf-8" }),
    fileName: exportedFileName(fileName, mode, "md"),
    mime: "text/markdown",
  };
}

export function previewMarkdownHtml(parsed, segments, { mode = "bilingual", title = "Markdown" } = {}) {
  const byBlock = new Map();
  for (const seg of segments) {
    const bi = seg.meta?.blockIndex;
    if (bi === undefined) continue;
    if (!byBlock.has(bi)) byBlock.set(bi, []);
    byBlock.get(bi).push(seg);
  }
  const parts = [];
  parsed.doc.blocks.forEach((block, blockIndex) => {
    const segs = byBlock.get(blockIndex) || [];
    if (block.type === "raw") {
      if (/^\s*```/.test(block.raw)) parts.push(`<pre><code>${escapeHtml(block.raw.replace(/^.*\n/, "").replace(/```\s*$/, ""))}</code></pre>`);
      else parts.push(`<hr>`);
      return;
    }
    if (block.type === "heading" || block.type === "paragraph" || block.type === "blockquote") {
      const seg = segs[0];
      const trans = restoreSegmentTranslation(seg) || "";
      if (block.type === "heading") {
        const tag = `h${Math.min(6, block.level)}`;
        if (mode === "translation") parts.push(`<${tag}>${escapeHtml(trans || block.text)}</${tag}>`);
        else parts.push(`<${tag}>${escapeHtml(block.text)}</${tag}>${trans ? `<p class="dt-trans">${escapeHtml(trans)}</p>` : ""}`);
      } else if (block.type === "paragraph") {
        if (mode === "translation") parts.push(`<p class="dt-trans-only">${escapeHtml(trans || block.text)}</p>`);
        else parts.push(`<p class="dt-src">${escapeHtml(block.text)}</p>${trans ? `<p class="dt-trans">${escapeHtml(trans)}</p>` : ""}`);
      } else {
        if (mode === "translation") parts.push(`<blockquote>${escapeHtml(trans || block.text)}</blockquote>`);
        else parts.push(`<blockquote>${escapeHtml(block.text)}${trans ? `<div class="dt-trans">${escapeHtml(trans)}</div>` : ""}</blockquote>`);
      }
      return;
    }
    if (block.type === "listItem") {
      const seg = segs[0];
      const trans = restoreSegmentTranslation(seg) || "";
      if (mode === "translation") parts.push(`<p>• ${escapeHtml(trans || block.text)}</p>`);
      else parts.push(`<div class="dt-src">• ${escapeHtml(block.text)}</div>${trans ? `<div class="dt-trans">${escapeHtml(trans)}</div>` : ""}`);
      return;
    }
    if (block.type === "table") {
      const cellFor = (row, col) => segs.find((s) => s.meta?.row === row && s.meta?.col === col);
      const cellHtml = (cell, row, col) => {
        const trans = restoreSegmentTranslation(cellFor(row, col));
        if (mode === "translation") return escapeHtml(trans || cell);
        return trans ? `${escapeHtml(cell)}<br><span class="dt-trans">${escapeHtml(trans)}</span>` : escapeHtml(cell);
      };
      const head = block.header.map((c, i) => `<th>${cellHtml(c, -1, i)}</th>`).join("");
      const body = block.rows.map((row, r) => `<tr>${row.map((c, i) => `<td>${cellHtml(c, r, i)}</td>`).join("")}</tr>`).join("");
      parts.push(`<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`);
    }
  });
  return wrapHtmlDocument(title, parts.join("\n"));
}

export function markdownBaseName(fileName) {
  return stripExtension(fileName);
}
