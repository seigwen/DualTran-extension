/**
 * Shared helpers for document format adapters (plan 180 P1).
 */

export function decodeText(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  let text = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  return text.replace(/\r\n?/g, "\n");
}

export function escapeHtml(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function stripExtension(fileName) {
  const name = String(fileName || "document");
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(0, dot) : name;
}

export function exportedFileName(baseName, mode, extension) {
  const suffix = mode === "translation" ? "translation" : "bilingual";
  return `${stripExtension(baseName)}.${suffix}.${extension}`;
}

export function translationMap(segments) {
  const map = new Map();
  for (const segment of Array.isArray(segments) ? segments : []) {
    if (segment && segment.translation) map.set(segment.id, segment.translation);
  }
  return map;
}

export function textOfSegment(segment, fallback = "") {
  if (!segment) return fallback;
  if (segment.status === "failed" || !segment.translation) return fallback;
  return segment.translation;
}

export function safeBlob(parts, type) {
  return new Blob(parts, { type });
}

export function wrapHtmlDocument(title, bodyHtml, extraStyle = "") {
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title || "Document")}</title>
<style>
body{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;line-height:1.65;max-width:860px;margin:24px auto;padding:0 20px;color:#111827;background:#fff;}
.dt-src{margin:0 0 .2em;}
.dt-trans{margin:0 0 1.1em;color:#4b5563;}
.dt-trans-only{margin:0 0 1em;}
h1,h2,h3,h4,h5,h6{margin:1.2em 0 .4em;line-height:1.3;}
pre{background:#f3f4f6;padding:12px;border-radius:6px;overflow:auto;}
code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;}
table{border-collapse:collapse;width:100%;margin:1em 0;}
th,td{border:1px solid #d1d5db;padding:6px 8px;vertical-align:top;text-align:left;}
blockquote{border-left:3px solid #d1d5db;margin:.6em 0;padding:.1em 1em;color:#374151;}
${extraStyle}
@media print{body{max-width:none;margin:0;padding:12mm;}}
</style>
</head>
<body>
${bodyHtml}
</body>
</html>`;
}
