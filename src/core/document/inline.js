/**
 * Inline-token protection for Markdown before translation (plan 180 P1).
 *
 * Protected spans (inline code, images, link URLs, HTML tags, template
 * placeholders) are swapped for ⟦n⟧ tokens and restored after translation.
 * If any token is lost the caller degrades to the source text for that
 * segment rather than shipping corrupted markup.
 */

const TOKEN_RE = /⟦\s*(\d+)\s*⟧/g;

function makeToken(index) {
  return `⟦${index}⟧`;
}

/** Protect inline Markdown constructs; returns { text, tokens }. */
export function protectInline(text) {
  const source = String(text ?? "");
  const tokens = [];
  let out = source;

  const stash = (match) => {
    const index = tokens.length;
    tokens.push(match);
    return makeToken(index);
  };

  // Order matters: fenced-less inline code first, then images, then link URLs.
  out = out.replace(/`[^`\n]*`/g, (m) => stash(m));
  out = out.replace(/!\[[^\]]*\]\([^)]*\)/g, (m) => stash(m));
  // Keep link text translatable, protect the URL inside the parentheses.
  out = out.replace(/\]\(([^)\s]+)(\s+"[^"]*")?\)/g, (m, url, title) => {
    const index = tokens.length;
    tokens.push(url);
    const titlePart = title || "";
    return `](${makeToken(index)}${titlePart})`;
  });
  out = out.replace(/<[^>]+>/g, (m) => stash(m));
  out = out.replace(/\{\{[^{}\n]*\}\}/g, (m) => stash(m));
  return { text: out, tokens };
}

/** Restore protected tokens; returns null when any token was lost. */
export function restoreInline(text, tokens) {
  const source = String(text ?? "");
  const list = Array.isArray(tokens) ? tokens : [];
  if (!list.length) return source;
  const seen = new Set();
  const result = source.replace(TOKEN_RE, (match, indexText) => {
    const index = Number(indexText);
    if (!Number.isInteger(index) || index < 0 || index >= list.length) return match;
    seen.add(index);
    return list[index];
  });
  if (seen.size !== list.length) return null;
  if (TOKEN_RE.test(result)) {
    TOKEN_RE.lastIndex = 0;
    return null;
  }
  TOKEN_RE.lastIndex = 0;
  return result;
}
