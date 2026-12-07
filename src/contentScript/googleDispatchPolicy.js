/**
 * Pure selection logic for the Google page-translation batches.
 *
 * The content script used to send every piece in one call (and the Google
 * transport sent one request per piece). This module selects a budgeted batch
 * instead: visible pieces first, then pieces with unknown layout, then the
 * rest in DOM order. The transport groups the same way, so one selected batch
 * normally maps to one HTTP request.
 */

export const GOOGLE_BATCH_MAX_CHARS = 4000;
export const GOOGLE_BATCH_MAX_PIECES = 24;
export const GOOGLE_MAX_IN_FLIGHT_BATCHES = 2;

/**
 * @param {*} piece
 * @returns {number} source characters in the piece
 */
export function pieceSourceLength(piece) {
  const nodes = piece?.nodes;
  if (!Array.isArray(nodes)) return 0;
  let total = 0;
  for (const node of nodes) {
    total += (node?.textContent || "").length;
  }
  return total;
}

/**
 * Classify a piece against the viewport.
 * @param {*} piece
 * @param {number} viewportHeight
 * @returns {"visible"|"offscreen"|"unknown"}
 */
export function pieceVisibility(piece, viewportHeight) {
  const top = piece?.topElement;
  const bottom = piece?.bottomElement;
  if (!top && !bottom) return "unknown";

  const elements = top && bottom && bottom !== top ? [top, bottom] : [top || bottom];
  const limit = Number.isFinite(viewportHeight) ? viewportHeight : 0;
  let measured = false;

  for (const element of elements) {
    if (!element || typeof element.getBoundingClientRect !== "function") continue;
    try {
      const rect = element.getBoundingClientRect();
      measured = true;
      if (rect && rect.bottom > 0 && rect.top < limit) return "visible";
    } catch (_) {
      // A detached element has no usable layout; treat it as unknown below.
    }
  }

  return measured ? "offscreen" : "unknown";
}

/**
 * Select the next Google batch.
 *
 * @param {Array<*>} pieces
 * @param {{viewportHeight?: number, maxChars?: number, maxPieces?: number}} [options]
 * @returns {Array<*>}
 */
export function selectGoogleBatch(pieces, options = {}) {
  const viewportHeight = options.viewportHeight ?? 0;
  const maxChars = options.maxChars ?? GOOGLE_BATCH_MAX_CHARS;
  const maxPieces = options.maxPieces ?? GOOGLE_BATCH_MAX_PIECES;

  const buckets = { visible: [], unknown: [], offscreen: [] };
  for (const piece of pieces || []) {
    if (!piece || piece.isTranslated) continue;
    if (!Array.isArray(piece.nodes) || piece.nodes.length === 0) continue;
    buckets[pieceVisibility(piece, viewportHeight)].push(piece);
  }

  const ordered = [...buckets.visible, ...buckets.unknown, ...buckets.offscreen];
  const selected = [];
  let chars = 0;

  for (const piece of ordered) {
    const size = pieceSourceLength(piece);
    if (
      selected.length > 0 &&
      (chars + size > maxChars || selected.length >= maxPieces)
    ) {
      break;
    }
    selected.push(piece);
    chars += size;
    if (selected.length >= maxPieces || chars >= maxChars) break;
  }

  return selected;
}
