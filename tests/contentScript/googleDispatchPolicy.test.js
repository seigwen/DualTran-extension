import { describe, expect, it } from "vitest";
import {
  GOOGLE_BATCH_MAX_CHARS,
  GOOGLE_BATCH_MAX_PIECES,
  pieceSourceLength,
  pieceVisibility,
  selectGoogleBatch,
} from "../../src/contentScript/googleDispatchPolicy.js";
import {
  GOOGLE_BATCH_MAX_CHARS as CORE_GOOGLE_BATCH_MAX_CHARS,
  GOOGLE_BATCH_MAX_PIECES as CORE_GOOGLE_BATCH_MAX_PIECES,
} from "../../src/core/engines/googleBatchTransport.js";

function makeElement(rect, throwOnRead = false) {
  return {
    getBoundingClientRect() {
      if (throwOnRead) throw new Error("detached");
      return rect;
    },
  };
}

function makePiece({ text = "x", top = null, bottom = null, isTranslated = false } = {}) {
  const node = { nodeType: 3, textContent: text };
  return {
    isTranslated,
    nodes: [node],
    topElement: top,
    bottomElement: bottom,
  };
}

describe("googleDispatchPolicy", () => {
  it("measures source characters across nodes", () => {
    const piece = {
      nodes: [{ textContent: "abc" }, { textContent: "de" }],
    };
    expect(pieceSourceLength(piece)).toBe(5);
    expect(pieceSourceLength(null)).toBe(0);
  });

  it("treats an element spanning the viewport as visible", () => {
    const piece = makePiece({
      top: makeElement({ top: -100, bottom: 100 }),
      bottom: makeElement({ top: 600, bottom: 900 }),
    });
    expect(pieceVisibility(piece, 720)).toBe("visible");
  });

  it("classifies offscreen and unknown layout", () => {
    const offscreen = makePiece({
      top: makeElement({ top: 900, bottom: 1000 }),
      bottom: makeElement({ top: 1000, bottom: 1100 }),
    });
    expect(pieceVisibility(offscreen, 720)).toBe("offscreen");
    expect(pieceVisibility(makePiece(), 720)).toBe("unknown");

    const detached = makePiece({
      top: makeElement({ top: 0, bottom: 10 }, true),
    });
    expect(pieceVisibility(detached, 720)).toBe("unknown");
  });

  it("selects visible, then unknown, then offscreen pieces", () => {
    const visible = makePiece({
      text: "v",
      top: makeElement({ top: 10, bottom: 60 }),
    });
    const unknown = makePiece({ text: "u" });
    const offscreen = makePiece({
      text: "o",
      top: makeElement({ top: 900, bottom: 960 }),
    });

    expect(
      selectGoogleBatch([offscreen, unknown, visible], {
        viewportHeight: 720,
        maxChars: 100,
        maxPieces: 10,
      })
    ).toEqual([visible, unknown, offscreen]);
  });

  it("skips translated pieces and empty pieces", () => {
    const translated = makePiece({ text: "done", isTranslated: true });
    const empty = { isTranslated: false, nodes: [] };
    const live = makePiece({ text: "live" });

    expect(
      selectGoogleBatch([translated, empty, live], {
        viewportHeight: 720,
        maxChars: 100,
        maxPieces: 10,
      })
    ).toEqual([live]);
  });

  it("stops at the character budget and preserves DOM order", () => {
    const first = makePiece({ text: "a".repeat(30) });
    const second = makePiece({ text: "b".repeat(30) });
    const third = makePiece({ text: "c".repeat(30) });

    expect(
      selectGoogleBatch([first, second, third], {
        viewportHeight: 720,
        maxChars: 65,
        maxPieces: 10,
      })
    ).toEqual([first, second]);
  });

  it("stops at the piece budget", () => {
    const pieces = Array.from({ length: 5 }, (_, i) =>
      makePiece({ text: `piece-${i}` })
    );
    expect(
      selectGoogleBatch(pieces, {
        viewportHeight: 720,
        maxChars: 4000,
        maxPieces: 3,
      })
    ).toHaveLength(3);
  });

  it("lets a single oversized piece occupy its own batch", () => {
    const huge = makePiece({ text: "x".repeat(GOOGLE_BATCH_MAX_CHARS + 1) });
    expect(
      selectGoogleBatch([huge], {
        viewportHeight: 720,
        maxChars: GOOGLE_BATCH_MAX_CHARS,
        maxPieces: GOOGLE_BATCH_MAX_PIECES,
      })
    ).toEqual([huge]);
  });

  it("keeps content and core batch limits in sync", () => {
    expect(GOOGLE_BATCH_MAX_CHARS).toBe(CORE_GOOGLE_BATCH_MAX_CHARS);
    expect(GOOGLE_BATCH_MAX_PIECES).toBe(CORE_GOOGLE_BATCH_MAX_PIECES);
  });
});
