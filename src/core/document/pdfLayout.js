/**
 * PDF layout helpers (plan 180 P1/P2) — pure, host-free.
 *
 * Converts extracted PDF text items into line boxes and paragraph blocks with
 * normalized 0..1 page coordinates, detects multi-column reading order, parses
 * page ranges and decides whether a PDF looks scanned (no text layer).
 */

const CJK_RE = /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef]/;
const TERMINAL_RE = /[.!?。！？:：;；]["'”’)\]]*$/;
const BULLET_RE = /^(?:[•·▪◦●○]|\d{1,2}[.)])\s+/;
const PAGE_NUMBER_RE = /^(?:\d{1,4}|[ivxlcdm]{1,6})$/i;

export function parsePdfPageRange(input, totalPages) {
  const total = Math.max(0, Math.floor(Number(totalPages) || 0));
  if (total <= 0) return { ok: false, error: "invalid_range", pages: [] };
  const raw = String(input ?? "").trim();
  if (!raw) return { ok: true, pages: Array.from({ length: total }, (_, i) => i + 1) };
  const pages = new Set();
  const tokens = raw.split(",").map((t) => t.trim()).filter(Boolean);
  if (!tokens.length) return { ok: false, error: "invalid_range", pages: [] };
  for (const token of tokens) {
    let m;
    if ((m = /^(\d+)--(\d+)$/.exec(token))) {
      const start = Number(m[1]);
      const fromEnd = Number(m[2]);
      const end = total - fromEnd + 1;
      if (!Number.isInteger(start) || !Number.isInteger(fromEnd) || start < 1 || fromEnd < 1 || start > total || end < 1 || start > end) {
        return { ok: false, error: "invalid_range", pages: [] };
      }
      for (let p = start; p <= end; p += 1) pages.add(p);
    } else if ((m = /^(\d+)-(\d+)$/.exec(token))) {
      const start = Number(m[1]);
      const end = Number(m[2]);
      if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < 1 || start > total || end > total || start > end) {
        return { ok: false, error: "invalid_range", pages: [] };
      }
      for (let p = start; p <= end; p += 1) pages.add(p);
    } else if ((m = /^(\d+)$/.exec(token))) {
      const page = Number(m[1]);
      if (!Number.isInteger(page) || page < 1 || page > total) {
        return { ok: false, error: "invalid_range", pages: [] };
      }
      pages.add(page);
    } else {
      return { ok: false, error: "invalid_range", pages: [] };
    }
  }
  if (!pages.size) return { ok: false, error: "invalid_range", pages: [] };
  return { ok: true, pages: Array.from(pages).sort((a, b) => a - b) };
}

export function countEffectiveChars(text) {
  const matches = String(text ?? "").match(/[\p{L}\p{N}]/gu);
  return matches ? matches.length : 0;
}

export function isScannedText(effectiveChars, pageCount) {
  const pages = Math.max(1, Math.floor(Number(pageCount) || 1));
  return Number(effectiveChars || 0) < Math.max(20, pages * 10);
}

function normalizeBox(x, y, w, h, pageWidth, pageHeight) {
  const pw = Math.max(1, Number(pageWidth) || 1);
  const ph = Math.max(1, Number(pageHeight) || 1);
  const nx = Math.min(1, Math.max(0, x / pw));
  const ny = Math.min(1, Math.max(0, y / ph));
  const nw = Math.min(1 - nx, Math.max(0, w / pw));
  const nh = Math.min(1 - ny, Math.max(0, h / ph));
  return { x: nx, y: ny, w: nw, h: nh };
}

function median(values) {
  if (!values.length) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function joinLineItems(items) {
  const sorted = items.slice().sort((a, b) => a.x - b.x);
  let text = "";
  let lastEnd = null;
  let lastFont = 0;
  for (const item of sorted) {
    const chunk = String(item.str || "");
    if (!chunk.trim()) continue;
    if (text && lastEnd !== null) {
      const gap = item.x - lastEnd;
      const fontSize = Math.max(item.fontSize || item.height || 10, lastFont || 0);
      const prevChar = text.slice(-1);
      const nextChar = chunk.trim().slice(0, 1);
      const cjkAdjacent = CJK_RE.test(prevChar) && CJK_RE.test(nextChar);
      if (gap > fontSize * 0.22 && !/\s$/.test(text) && !/^\s/.test(chunk) && !cjkAdjacent) {
        text += " ";
      }
    }
    text += chunk;
    lastEnd = item.x + Math.max(0, Number(item.width) || 0);
    lastFont = item.fontSize || item.height || lastFont;
  }
  return text.replace(/\s+/g, " ").trim();
}

function detectColumnGutters(lines, pageWidth) {
  if (!lines.length) return [];
  const width = Math.max(1, Number(pageWidth) || 1);
  const minGap = Math.max(8, width * 0.04);
  const edges = [];
  for (const line of lines) {
    edges.push({ x: line.x, type: "start" });
    edges.push({ x: line.x + line.width, type: "end" });
  }
  edges.sort((a, b) => a.x - b.x);
  const gutters = [];
  for (let i = 0; i < edges.length - 1; i += 1) {
    const a = edges[i].x;
    const b = edges[i + 1].x;
    if (b - a < minGap) continue;
    const mid = (a + b) / 2;
    let left = 0;
    let right = 0;
    let crossing = 0;
    for (const line of lines) {
      const l = line.x;
      const r = line.x + line.width;
      if (r <= a + 0.5) left += 1;
      else if (l >= b - 0.5) right += 1;
      else if (l < mid && r > a && r < b) crossing += 0; // inside gutter is still right/left by center below
      else if (l < mid && r > mid) crossing += 1;
      else if (r <= mid) left += 1;
      else if (l >= mid) right += 1;
    }
    if (left >= 2 && right >= 2 && crossing === 0 && left + right >= Math.ceil(lines.length * 0.8)) {
      // Merge adjacent candidate bands from the same empty region.
      const last = gutters[gutters.length - 1];
      if (last && Math.abs(last.end - a) < 1) {
        last.end = b;
      } else {
        gutters.push({ start: a, end: b });
      }
    }
  }
  gutters.sort((g1, g2) => (g2.end - g2.start) - (g1.end - g1.start));
  return gutters.slice(0, 2).sort((g1, g2) => g1.start - g2.start);
}

function columnIndexForLine(line, gutters) {
  if (!gutters.length) return 0;
  const center = line.x + line.width / 2;
  let index = 0;
  for (const gutter of gutters) {
    if (center > gutter.start && center < gutter.end) {
      // Center lies inside a gutter: decide by nearest edge.
      index += center > (gutter.start + gutter.end) / 2 ? 1 : 0;
    } else if (center >= gutter.end) {
      index += 1;
    }
  }
  return Math.min(index, gutters.length);
}

/**
 * Build paragraph blocks from raw page items.
 * Items use page CSS pixel coordinates with top-left origin:
 *   { str, x, y, width, height, fontSize }
 * Returns blocks [{ kind, text, box:{x,y,w,h}, lines:[{text,box}] }].
 */
export function buildPdfBlocks({ items = [], pageWidth = 1, pageHeight = 1, lineSpacing = 0 } = {}) {
  const rawItems = [];
  for (const item of Array.isArray(items) ? items : []) {
    const str = String(item?.str ?? "");
    if (!str.trim()) continue;
    const fontSize = Math.max(1, Number(item.fontSize) || Number(item.height) || 10);
    rawItems.push({
      str,
      x: Number(item.x) || 0,
      y: Number(item.y) || 0,
      width: Math.max(0, Number(item.width) || 0),
      height: Math.max(1, Number(item.height) || fontSize),
      fontSize,
    });
  }
  if (!rawItems.length) return [];

  rawItems.sort((a, b) => a.y - b.y || a.x - b.x);
  const lines = [];
  for (const item of rawItems) {
    const tolerance = Math.max(2, 0.45 * item.fontSize);
    let target = null;
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      const line = lines[i];
      if (Math.abs(item.y - line.y) <= Math.max(tolerance, 0.45 * line.fontSize)) {
        target = line;
        break;
      }
      if (item.y - line.y > 40) break;
    }
    if (!target) {
      lines.push({ y: item.y, fontSize: item.fontSize, items: [item] });
    } else {
      target.items.push(item);
      target.y = Math.min(target.y, item.y);
      target.fontSize = Math.max(target.fontSize, item.fontSize);
    }
  }
  const builtLines = [];
  for (const line of lines) {
    const itemsSorted = line.items.slice().sort((a, b) => a.x - b.x);
    const gapThreshold = Math.max(line.fontSize * 2.5, (Number(pageWidth) || 1) * 0.03);
    let segment = [];
    let segmentRight = null;
    const flushSegment = () => {
      if (!segment.length) return;
      const x = Math.min(...segment.map((it) => it.x));
      const right = Math.max(...segment.map((it) => it.x + it.width));
      const top = Math.min(...segment.map((it) => it.y));
      const height = Math.max(line.fontSize, ...segment.map((it) => it.height));
      const text = joinLineItems(segment);
      if (text) {
        builtLines.push({
          text,
          x,
          y: top,
          width: Math.max(1, right - x),
          height,
          fontSize: line.fontSize,
          raw: segment,
        });
      }
      segment = [];
      segmentRight = null;
    };
    for (const item of itemsSorted) {
      if (segment.length && item.x - segmentRight > gapThreshold) flushSegment();
      segment.push(item);
      segmentRight = Math.max(segmentRight === null ? -Infinity : segmentRight, item.x + item.width);
    }
    flushSegment();
  }
  const filteredLines = builtLines.filter((line) => {
    const nearEdge = line.y < pageHeight * 0.08 || line.y + line.height > pageHeight * 0.92;
    if (nearEdge && PAGE_NUMBER_RE.test(line.text)) return false;
    return true;
  });
  builtLines.length = 0;
  builtLines.push(...filteredLines);

  if (!builtLines.length) return [];
  const pageMedianFont = median(builtLines.map((l) => l.fontSize)) || 12;
  const medianHeight = median(builtLines.map((l) => l.height)) || pageMedianFont;

  const gutters = detectColumnGutters(builtLines, pageWidth);
  const ordered = builtLines
    .map((line, index) => ({ line, index, column: columnIndexForLine(line, gutters) }))
    .sort((a, b) => a.column - b.column || a.line.y - b.line.y || a.line.x - b.line.x)
    .map((entry) => ({ ...entry.line, column: entry.column }));

  const blocks = [];
  let current = null;
  let prev = null;
  for (const line of ordered) {
    let newBlock = false;
    if (!current) newBlock = true;
    else {
      const gap = line.y - (prev.y + prev.height);
      const threshold = 1.8 * medianHeight + Math.max(0, Number(lineSpacing) || 0) * 0.1;
      if (line.column !== prev.column) newBlock = true;
      else if (gap > threshold) newBlock = true;
      else if (Math.abs(line.fontSize - prev.fontSize) / Math.max(prev.fontSize, 1) > 0.25) newBlock = true;
      else if (BULLET_RE.test(line.text)) newBlock = true;
      else if (TERMINAL_RE.test(prev.text) && /^[\p{Lu}\p{Lt}\u4e00-\u9fff]|\d+[.)]\s/.test(line.text)) newBlock = true;
    }
    if (newBlock) {
      if (current) blocks.push(current);
      current = { lines: [line], fontSize: line.fontSize, column: line.column };
    } else {
      current.lines.push(line);
      current.fontSize = Math.max(current.fontSize, line.fontSize);
    }
    prev = line;
  }
  if (current) blocks.push(current);

  return blocks.map((block) => {
    const x = Math.min(...block.lines.map((l) => l.x));
    const y = Math.min(...block.lines.map((l) => l.y));
    const right = Math.max(...block.lines.map((l) => l.x + l.width));
    const bottom = Math.max(...block.lines.map((l) => l.y + l.height));
    const text = block.lines.map((l) => l.text).join(" ").replace(/\s+/g, " ").trim();
    const kind = block.fontSize >= pageMedianFont * 1.25 ? "heading" : "paragraph";
    return {
      kind,
      text,
      box: normalizeBox(x, y, right - x, bottom - y, pageWidth, pageHeight),
      lines: block.lines.map((l) => ({
        text: l.text,
        box: normalizeBox(l.x, l.y, l.width, l.height, pageWidth, pageHeight),
      })),
    };
  }).filter((block) => block.text);
}

/** Group OCR lines (pixel bbox {x0,y0,x1,y1}) into PDF-like blocks. */
export function buildBlocksFromOcrLines(lines, width, height, options = {}) {
  const items = [];
  for (const line of Array.isArray(lines) ? lines : []) {
    if (!line || !line.bbox) continue;
    const { x0, y0, x1, y1 } = line.bbox;
    const lineHeight = Math.max(1, y1 - y0);
    items.push({
      str: line.text,
      x: x0,
      y: y0,
      width: Math.max(1, x1 - x0),
      height: lineHeight,
      fontSize: lineHeight * 0.85,
    });
  }
  return buildPdfBlocks({ items, pageWidth: width, pageHeight: height, lineSpacing: options.lineSpacing || 0 });
}
