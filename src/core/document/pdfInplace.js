/**
 * Pure text-layout helpers for in-place PDF translation pages (plan 180 P2).
 * The host layer measures text (canvas measureText) and draws the lines.
 */

const CJK_RE = /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef]/;

export function tokenizeForWrap(text) {
  const raw = String(text ?? "");
  const tokens = [];
  let buffer = "";
  const flush = () => {
    if (buffer) {
      tokens.push(buffer);
      buffer = "";
    }
  };
  for (const ch of raw) {
    if (ch === "\n") {
      flush();
      tokens.push("\n");
    } else if (/\s/.test(ch)) {
      flush();
      tokens.push(" ");
    } else if (CJK_RE.test(ch)) {
      flush();
      tokens.push(ch);
    } else {
      buffer += ch;
    }
  }
  flush();
  return tokens;
}

export function wrapTextLines(text, maxWidth, fontPx, measureText, { firstLineIndent = 0 } = {}) {
  const tokens = tokenizeForWrap(text);
  const lines = [];
  let current = "";
  let lineIndex = 0;
  const limitFor = () => Math.max(8, maxWidth - (lineIndex === 0 ? firstLineIndent : 0));
  const pushLine = () => {
    lines.push(current.replace(/\s+$/g, ""));
    current = "";
    lineIndex += 1;
  };
  for (const token of tokens) {
    if (token === "\n") {
      pushLine();
      continue;
    }
    if (token === " " && current === "") continue;
    const candidate = current + token;
    if (measureText(candidate, fontPx) <= limitFor() || current === "") {
      if (current === "" && token !== " " && measureText(token, fontPx) > limitFor()) {
        // A single token longer than the line: hard-break by characters.
        let chunk = "";
        for (const ch of token) {
          if (chunk && measureText(chunk + ch, fontPx) > limitFor()) {
            lines.push(chunk);
            lineIndex += 1;
            chunk = ch;
          } else {
            chunk += ch;
          }
        }
        current = chunk;
      } else {
        current = candidate;
      }
    } else {
      pushLine();
      if (token !== " ") current = token;
    }
  }
  if (current.trim() || !lines.length) lines.push(current.replace(/\s+$/g, ""));
  return { lines, firstLineIndent };
}

export function layoutBlockText({
  text,
  boxPx,
  style = {},
  measureText,
  minFontPx = 6,
  maxFontPx = 28,
  scale = 1,
}) {
  const width = Math.max(8, Number(boxPx?.width) || 8);
  const height = Math.max(8, Number(boxPx?.height) || 8);
  const adjustFontSize = Number(style.adjustFontSize) || 100;
  const indentFlag = Boolean(style.firstLineIndent);
  const overflowRestriction = style.overflowRestriction !== false;
  const compact = Boolean(style.compactSpacing);
  const paddingY = compact ? 0 : 2;

  let fontPx = Math.min(maxFontPx * scale, Math.max(minFontPx, (height / 1.6) * 0.82)) * (adjustFontSize / 100);
  const floor = Math.max(4, minFontPx * (scale || 1) * 0.8);
  let lines = [];
  let lineHeight = fontPx * 1.28;
  let firstLineIndent = 0;

  for (let attempt = 0; attempt < 48; attempt += 1) {
    firstLineIndent = indentFlag ? fontPx * 2 : 0;
    const wrapped = wrapTextLines(text, width - 4, fontPx, measureText, { firstLineIndent });
    lines = wrapped.lines;
    lineHeight = fontPx * 1.28;
    const total = lines.length * lineHeight + paddingY * 2;
    if (total <= height + 1 || fontPx <= floor) break;
    fontPx = Math.max(floor, fontPx - Math.max(0.5, fontPx * 0.08));
  }

  const totalHeight = lines.length * lineHeight + paddingY * 2;
  const overflow = totalHeight > height + 1;
  return {
    lines,
    fontPx,
    lineHeight,
    firstLineIndent,
    paddingY,
    overflow,
    clipped: overflow && overflowRestriction,
    extendHeight: overflow && !overflowRestriction ? Math.min(totalHeight, height * 1.6) : height,
  };
}

export function drawTextLines(ctx, layout, { x, y, color = "#111827", maxHeight = null }) {
  ctx.save();
  if (maxHeight !== null) {
    ctx.beginPath();
    ctx.rect(x - 2, y - layout.paddingY, 100000, maxHeight + layout.paddingY * 2);
    ctx.clip();
  }
  ctx.fillStyle = color;
  ctx.textBaseline = "top";
  ctx.font = `${Math.max(4, layout.fontPx)}px system-ui, -apple-system, "Segoe UI", "Noto Sans", sans-serif`;
  let cursorY = y;
  layout.lines.forEach((line, index) => {
    const indent = index === 0 ? layout.firstLineIndent : 0;
    ctx.fillText(line, x + indent, cursorY);
    cursorY += layout.lineHeight;
  });
  ctx.restore();
}
