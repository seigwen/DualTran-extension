/**
 * Overlay re-draw layout for image translation (plan 152 P1).
 *
 * Mirrors Immersive Translate's client-side re-draw algorithm: pick the bubble's
 * dominant background + secondary text color, fill the box, fit a font size,
 * wrap text (CJK per character, Latin per word, punctuation line-start/end
 * avoidance) and draw centered (right-aligned for RTL text).
 *
 * Pure helpers + a `drawImageBlocks(ctx, …)` that only calls standard canvas
 * 2D methods, so tests can inject a recording fake context. Host-free
 * (lint:core-boundary).
 */

import { boxToPixelRect } from "./blocks.js";

export const TEXT_LAYOUT = Object.freeze({
  minFontSize: 12,
  maxFontSize: 256,
  fontStep: 2,
  lineHeightRatio: 1.2,
  contrastThreshold: 50,
  sampleLimit: 4096,
  padding: 2,
  fontFamily: "sans-serif",
});

export const NO_LINE_START = "，。、！？：；）】》」』〕〉…—,.!?:;)]}%";
export const NO_LINE_END = "（【《「『〔〈([{";

const CJK_RE = /[\u2E80-\u2EFF\u3000-\u303F\u3040-\u30FF\u3100-\u312F\u31A0-\u31BF\u3200-\u32FF\u3400-\u4DBF\u4E00-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF]/;
const RTL_RE = /[\u0590-\u05FF\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;

export function isCjkChar(ch) {
  return typeof ch === "string" && ch.length > 0 && CJK_RE.test(ch);
}

/** True when the first strong directional character is RTL (Hebrew/Arabic). */
export function isRtlText(text) {
  if (typeof text !== "string") return false;
  for (const ch of text) {
    if (RTL_RE.test(ch)) return true;
    if (/[A-Za-z0-9]/.test(ch) || CJK_RE.test(ch)) return false;
  }
  return false;
}

export function relativeLuminance(r, g, b) {
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

export function rgbToHex(r, g, b) {
  const toHex = (v) =>
    Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0");
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

/** Black or white text, whichever contrasts with the given background. */
export function contrastTextColor([r, g, b]) {
  return relativeLuminance(r, g, b) > 140 ? "#000000" : "#ffffff";
}

function clampRect(rect, width, height) {
  const x = Math.max(0, Math.min(width, Math.floor(rect.x)));
  const y = Math.max(0, Math.min(height, Math.floor(rect.y)));
  const x2 = Math.max(x, Math.min(width, Math.ceil(rect.x + rect.w)));
  const y2 = Math.max(y, Math.min(height, Math.ceil(rect.y + rect.h)));
  return { x, y, w: Math.max(1, x2 - x), h: Math.max(1, y2 - y) };
}

/**
 * Quantize a pixel region into 16 levels per channel, take the two most
 * frequent colors; background = dominant, text = secondary. When the two are
 * too close in luminance the text color falls back to black/white.
 *
 * @param {{data: ArrayLike<number>, width: number, height: number}} imageData
 * @param {{x:number,y:number,w:number,h:number}} rect
 */
export function pickColors(imageData, rect) {
  const fallback = {
    background: "#ffffff",
    text: "#000000",
    backgroundRgb: [255, 255, 255],
    textRgb: [0, 0, 0],
  };
  if (!imageData || !imageData.data || !(imageData.width > 0) || !(imageData.height > 0)) {
    return fallback;
  }
  const { data, width, height } = imageData;
  const r = clampRect(rect || { x: 0, y: 0, w: width, h: height }, width, height);
  const area = r.w * r.h;
  const step = Math.max(1, Math.floor(Math.sqrt(area / TEXT_LAYOUT.sampleLimit)));
  const buckets = new Map();
  for (let y = r.y; y < r.y + r.h; y += step) {
    for (let x = r.x; x < r.x + r.w; x += step) {
      const idx = (y * width + x) * 4;
      if (idx + 2 >= data.length) continue;
      const pr = data[idx];
      const pg = data[idx + 1];
      const pb = data[idx + 2];
      const key = ((pr >> 4) << 8) | ((pg >> 4) << 4) | (pb >> 4);
      let bucket = buckets.get(key);
      if (!bucket) {
        bucket = { count: 0, r: 0, g: 0, b: 0 };
        buckets.set(key, bucket);
      }
      bucket.count += 1;
      bucket.r += pr;
      bucket.g += pg;
      bucket.b += pb;
    }
  }
  if (buckets.size === 0) return fallback;
  const sorted = Array.from(buckets.values()).sort((a, b) => b.count - a.count);
  const avg = (bucket) => [
    Math.round(bucket.r / bucket.count),
    Math.round(bucket.g / bucket.count),
    Math.round(bucket.b / bucket.count),
  ];
  const backgroundRgb = avg(sorted[0]);
  let textRgb = sorted[1] ? avg(sorted[1]) : null;
  if (textRgb) {
    const diff = Math.abs(
      relativeLuminance(...backgroundRgb) - relativeLuminance(...textRgb)
    );
    if (diff < TEXT_LAYOUT.contrastThreshold) {
      textRgb = contrastTextColor(backgroundRgb) === "#000000" ? [0, 0, 0] : [255, 255, 255];
    }
  } else {
    textRgb = contrastTextColor(backgroundRgb) === "#000000" ? [0, 0, 0] : [255, 255, 255];
  }
  return {
    background: rgbToHex(...backgroundRgb),
    text: rgbToHex(...textRgb),
    backgroundRgb,
    textRgb,
  };
}

function tokenizeParagraph(text) {
  const tokens = [];
  let buf = "";
  for (const ch of text) {
    if (isCjkChar(ch)) {
      if (buf) {
        tokens.push(buf);
        buf = "";
      }
      tokens.push(ch);
    } else if (/\s/.test(ch)) {
      if (buf) {
        tokens.push(`${buf} `);
        buf = "";
      }
    } else {
      buf += ch;
    }
  }
  if (buf) tokens.push(buf);
  return tokens;
}

function hardBreakLongToken(token, maxWidth, measure) {
  const pieces = [];
  let chunk = "";
  for (const ch of token) {
    if (chunk && measure((chunk + ch).trimEnd()) > maxWidth) {
      pieces.push(chunk.trimEnd());
      chunk = ch.trimStart();
    } else {
      chunk += ch;
    }
  }
  if (chunk) pieces.push(chunk.trimEnd());
  return pieces;
}

/**
 * Wrap `text` into lines that fit `maxWidth` according to `measure`.
 * CJK breaks per character, Latin per word; closing punctuation never starts
 * a line and opening punctuation never ends one.
 */
export function wrapText(text, maxWidth, measure) {
  const maxW = Math.max(1, Number(maxWidth) || 1);
  const paragraphs = String(text ?? "").split(/\r?\n/);
  const lines = [];
  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (!trimmed) {
      lines.push("");
      continue;
    }
    const tokens = tokenizeParagraph(trimmed);
    let line = "";
    for (const token of tokens) {
      const candidate = line + token;
      if (!line || measure(candidate.trimEnd()) <= maxW) {
        if (!line && measure(token.trimEnd()) > maxW && !isCjkChar(token.trim())) {
          const pieces = hardBreakLongToken(token, maxW, measure);
          if (pieces.length > 1) {
            for (let i = 0; i < pieces.length - 1; i++) lines.push(pieces[i]);
            line = pieces[pieces.length - 1];
          } else {
            line = candidate;
          }
        } else {
          line = candidate;
        }
        continue;
      }
      const core = token.trim();
      if (core.length === 1 && NO_LINE_START.includes(core)) {
        line += core;
        continue;
      }
      let carry = "";
      let trimmedLine = line.trimEnd();
      if (trimmedLine && NO_LINE_END.includes(trimmedLine.slice(-1))) {
        carry = trimmedLine.slice(-1);
        trimmedLine = trimmedLine.slice(0, -1);
      }
      if (trimmedLine.trim()) lines.push(trimmedLine);
      line = carry + token.trimStart();
      while (line.length > 1 && measure(line.trimEnd()) > maxW) {
        let cut = line.length - 1;
        while (cut > 1 && measure(line.slice(0, cut)) > maxW) cut -= 1;
        if (cut < line.length && NO_LINE_START.includes(line[cut])) cut += 1;
        if (cut > 1 && NO_LINE_END.includes(line[cut - 1])) cut -= 1;
        lines.push(line.slice(0, cut).trimEnd());
        line = line.slice(cut).trimStart();
      }
    }
    if (line.trim()) lines.push(line.trimEnd());
  }
  return lines.length ? lines : [""];
}

function visibleCharCount(text) {
  return Array.from(String(text || "").replace(/\s+/g, "")).length;
}

/**
 * Pick the font size (12–256, step 2) that fits the translated text into the
 * box from the IT starting estimate `sqrt(area / chars) * 0.7`, shrinking until
 * the wrapped lines fit both width and height.
 *
 * `measure(text, fontSize)` returns the rendered text width in px at that size.
 */
export function fitFontSize({
  text,
  width,
  height,
  measure,
  min = TEXT_LAYOUT.minFontSize,
  max = TEXT_LAYOUT.maxFontSize,
}) {
  const boxW = Math.max(1, Number(width) || 1);
  const boxH = Math.max(1, Number(height) || 1);
  const chars = Math.max(1, visibleCharCount(text));
  let size = Math.round(Math.sqrt((boxW * boxH) / chars) * 0.7);
  size = Math.min(max, Math.max(min, size));
  size = Math.max(min, Math.round(size / TEXT_LAYOUT.fontStep) * TEXT_LAYOUT.fontStep);
  const measureAt = (value, fontSize) => measure(value, fontSize);
  for (;;) {
    const lines = wrapText(text, boxW, (value) => measureAt(value, size));
    const widest = lines.reduce((maxW, line) => Math.max(maxW, measureAt(line, size)), 0);
    const totalHeight = lines.length * size * TEXT_LAYOUT.lineHeightRatio;
    if ((widest <= boxW + 0.5 && totalHeight <= boxH + 0.5) || size <= min) {
      return { fontSize: size, lines, lineHeight: size * TEXT_LAYOUT.lineHeightRatio };
    }
    size = Math.max(min, size - TEXT_LAYOUT.fontStep);
  }
}

/**
 * Re-draw every translated block onto a 2D context that already holds the
 * source image. Returns the number of drawn blocks.
 *
 * @param {object} ctx — CanvasRenderingContext2D (or a recording fake).
 * @param {{blocks: Array, imageData: object, width: number, height: number}} params
 */
export function drawImageBlocks(ctx, { blocks, imageData, width, height }) {
  if (!ctx || !Array.isArray(blocks)) return 0;
  const pad = TEXT_LAYOUT.padding;
  let drawn = 0;
  for (const block of blocks) {
    if (!block || !Array.isArray(block.box)) continue;
    const text = typeof block.translation === "string" ? block.translation.trim() : "";
    if (!text) continue;
    const rect = boxToPixelRect(block.box, width, height);
    const colors = pickColors(imageData, rect);
    ctx.fillStyle = colors.background;
    ctx.fillRect(rect.x, rect.y, rect.w, rect.h);

    const innerW = Math.max(1, rect.w - pad * 2);
    const innerH = Math.max(1, rect.h - pad * 2);
    const measure = (value, size) => {
      ctx.font = `${size}px ${TEXT_LAYOUT.fontFamily}`;
      return ctx.measureText(value).width;
    };
    const layout = fitFontSize({
      text,
      width: innerW,
      height: innerH,
      measure,
    });
    const rtl = isRtlText(text);
    ctx.font = `${layout.fontSize}px ${TEXT_LAYOUT.fontFamily}`;
    ctx.textBaseline = "middle";
    ctx.fillStyle = colors.text;
    ctx.textAlign = rtl ? "right" : "center";
    const x = rtl ? rect.x + rect.w - pad : rect.x + rect.w / 2;
    const blockTop =
      rect.y + Math.max(pad, (rect.h - layout.lines.length * layout.lineHeight) / 2);
    for (let i = 0; i < layout.lines.length; i++) {
      const line = layout.lines[i];
      if (!line) continue;
      const y = blockTop + i * layout.lineHeight + layout.lineHeight / 2;
      ctx.fillText(line, x, y);
    }
    drawn += 1;
  }
  return drawn;
}
