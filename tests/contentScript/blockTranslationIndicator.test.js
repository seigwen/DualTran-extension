/**
 * Tests for block-level translation loading/error indicators.
 *
 * The indicator function `setBlockTranslationIndicator` manages small inline
 * spinners/error icons next to each paragraph being translated.
 *
 * - "google" type: Google-blue (#1d4ed8) spinner
 * - "ai" type: purple (#7c3aed) spinner
 * - state: "loading" | "error" | "done"
 * - Indicators are inserted as inline <span> elements after the target node
 * - Each (targetNode, translationType) pair is idempotent — no duplicate DOM
 * - position (5th arg): "after" (default) | "before" | "append"
 *   * "after"  — immediately after the target node (Google's anchor)
 *   * "before" — immediately before the target node (AI anchor in newLine:
 *                the target is the <translated> container, so the spinner
 *                tails the source text the user is reading)
 *   * "append" — last child of the target node (AI anchor in replaceOriginal:
 *                the target IS the block, so the spinner trails its text)
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  setBlockTranslationIndicator,
  clearLoadingBlockIndicators,
  clearAllBlockIndicators,
  getIndicatorAudit,
  sweepDetachedIndicators,
  enableIndicatorReaper,
  stopIndicatorReaper,
  TYPE_COLORS,
} from "../../src/contentScript/blockTranslationIndicator.js";
import { ENGINE_COLORS } from "../../src/lib/engineColors.js";

function createParagraph(text) {
  const p = document.createElement("p");
  p.textContent = text;
  document.body.appendChild(p);
  return p;
}

function getSpinnerAfter(node) {
  let sibling = node.nextSibling;
  while (sibling) {
    if (
      sibling.nodeType === 1 &&
      sibling.classList &&
      sibling.classList.contains("dualtran-block-spinner")
    ) {
      return sibling;
    }
    sibling = sibling.nextSibling;
  }
  return null;
}

function getIndicatorAfter(node, type) {
  let sibling = node.nextSibling;
  while (sibling) {
    if (
      sibling.nodeType === 1 &&
      sibling.classList &&
      sibling.classList.contains("dualtran-block-indicator") &&
      sibling.dataset.type === type
    ) {
      return sibling;
    }
    sibling = sibling.nextSibling;
  }
  return null;
}

function getIndicatorBefore(node, type) {
  let sibling = node.previousSibling;
  while (sibling) {
    if (
      sibling.nodeType === 1 &&
      sibling.classList &&
      sibling.classList.contains("dualtran-block-indicator") &&
      sibling.dataset.type === type
    ) {
      return sibling;
    }
    sibling = sibling.previousSibling;
  }
  return null;
}

function getIndicatorInside(node, type) {
  const children = node.children || [];
  for (let i = children.length - 1; i >= 0; i--) {
    const child = children[i];
    if (
      child.classList &&
      child.classList.contains("dualtran-block-indicator") &&
      child.dataset.type === type
    ) {
      return child;
    }
  }
  return null;
}

describe("setBlockTranslationIndicator", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("inserts a Google-blue loading spinner for Google translation", () => {
    const p = createParagraph("Hello world");
    setBlockTranslationIndicator(p, "google", "loading");

    const indicator = getIndicatorAfter(p, "google");
    expect(indicator).not.toBeNull();
    expect(indicator.classList.contains("dualtran-block-spinner")).toBe(true);
    expect(indicator.dataset.type).toBe("google");
    expect(indicator.dataset.state).toBe("loading");
    // Google engine identity is blue — the same #1d4ed8 as the Google button.
    expect(indicator.style.color).toContain("29, 78, 216"); // Google blue
  });

  it("inserts a purple loading spinner for AI translation", () => {
    const p = createParagraph("Hello world");
    setBlockTranslationIndicator(p, "ai", "loading");

    const indicator = getIndicatorAfter(p, "ai");
    expect(indicator).not.toBeNull();
    expect(indicator.classList.contains("dualtran-block-spinner")).toBe(true);
    expect(indicator.dataset.type).toBe("ai");
    expect(indicator.dataset.state).toBe("loading");
    expect(indicator.style.color).toContain("124, 58, 237"); // purple
  });

  it("removes spinner when state changes to done", () => {
    const p = createParagraph("Hello world");
    setBlockTranslationIndicator(p, "google", "loading");
    expect(getIndicatorAfter(p, "google")).not.toBeNull();

    setBlockTranslationIndicator(p, "google", "done");
    expect(getIndicatorAfter(p, "google")).toBeNull();
  });

  it("replaces spinner with error icon when state changes to error", () => {
    const p = createParagraph("Hello world");
    setBlockTranslationIndicator(p, "ai", "loading");
    expect(getIndicatorAfter(p, "ai")).not.toBeNull();

    setBlockTranslationIndicator(p, "ai", "error", "API key missing");
    const indicator = getIndicatorAfter(p, "ai");
    expect(indicator).not.toBeNull();
    expect(indicator.classList.contains("dualtran-block-error")).toBe(true);
    expect(indicator.classList.contains("dualtran-block-spinner")).toBe(false);
    expect(indicator.title).toBe("API key missing");
    expect(indicator.dataset.type).toBe("ai");
    expect(indicator.dataset.state).toBe("error");
  });

  it("is idempotent — repeated loading calls do not create duplicate indicators", () => {
    const p = createParagraph("Hello world");
    setBlockTranslationIndicator(p, "google", "loading");
    setBlockTranslationIndicator(p, "google", "loading");
    setBlockTranslationIndicator(p, "google", "loading");

    // Count indicators of type "google" after p
    let count = 0;
    let sibling = p.nextSibling;
    while (sibling) {
      if (
        sibling.nodeType === 1 &&
        sibling.classList &&
        sibling.classList.contains("dualtran-block-indicator") &&
        sibling.dataset.type === "google"
      ) {
        count++;
      }
      sibling = sibling.nextSibling;
    }
    expect(count).toBe(1);
  });

  it("allows two independent indicators (green + purple) on the same node", () => {
    const p = createParagraph("Hello world");
    setBlockTranslationIndicator(p, "google", "loading");
    setBlockTranslationIndicator(p, "ai", "loading");

    const google = getIndicatorAfter(p, "google");
    const ai = getIndicatorAfter(p, "ai");
    expect(google).not.toBeNull();
    expect(ai).not.toBeNull();
    expect(google).not.toBe(ai);
  });

  it("removes Google indicator independently while AI indicator remains", () => {
    const p = createParagraph("Hello world");
    setBlockTranslationIndicator(p, "google", "loading");
    setBlockTranslationIndicator(p, "ai", "loading");

    setBlockTranslationIndicator(p, "google", "done");

    expect(getIndicatorAfter(p, "google")).toBeNull();
    expect(getIndicatorAfter(p, "ai")).not.toBeNull();
  });

  it("removes AI indicator independently while Google indicator remains", () => {
    const p = createParagraph("Hello world");
    setBlockTranslationIndicator(p, "google", "loading");
    setBlockTranslationIndicator(p, "ai", "loading");

    setBlockTranslationIndicator(p, "ai", "done");

    expect(getIndicatorAfter(p, "google")).not.toBeNull();
    expect(getIndicatorAfter(p, "ai")).toBeNull();
  });

  it("calling done on a node with no existing indicator is a no-op", () => {
    const p = createParagraph("Hello world");
    // Should not throw
    expect(() => setBlockTranslationIndicator(p, "google", "done")).not.toThrow();
    expect(getIndicatorAfter(p, "google")).toBeNull();
  });

  it("calling error on a node with no existing indicator creates error icon directly", () => {
    const p = createParagraph("Hello world");
    setBlockTranslationIndicator(p, "ai", "error", "timeout");

    const indicator = getIndicatorAfter(p, "ai");
    expect(indicator).not.toBeNull();
    expect(indicator.classList.contains("dualtran-block-error")).toBe(true);
    expect(indicator.title).toBe("timeout");
  });

  it("error icon wears its engine color (Google blue, AI purple)", () => {
    const p = createParagraph("Hello world");
    setBlockTranslationIndicator(p, "google", "error", "network error");
    const googleErr = getIndicatorAfter(p, "google");
    expect(googleErr.style.color).toContain("29, 78, 216"); // Google blue

    const p2 = createParagraph("Another paragraph");
    setBlockTranslationIndicator(p2, "ai", "error", "API error");
    const aiErr = getIndicatorAfter(p2, "ai");
    expect(aiErr.style.color).toContain("124, 58, 237"); // AI purple
  });

  it("indicator colors stay locked to the engine palette (SSOT)", async () => {
    // The type→color map is the palette itself, not a copy: a surface that
    // re-introduces its own hex would fail here.
    expect(TYPE_COLORS).toEqual({
      google: ENGINE_COLORS.google.text,
      ai: ENGINE_COLORS.ai.text,
    });

    const { engineColorToRgb } = await import("../../src/lib/engineColors.js");

    const p = createParagraph("Hello world");
    setBlockTranslationIndicator(p, "google", "loading");
    expect(getIndicatorAfter(p, "google").style.color).toBe(
      engineColorToRgb(ENGINE_COLORS.google.text)
    );

    const p2 = createParagraph("Another paragraph");
    setBlockTranslationIndicator(p2, "ai", "loading");
    expect(getIndicatorAfter(p2, "ai").style.color).toBe(
      engineColorToRgb(ENGINE_COLORS.ai.text)
    );
  });
});

// ──────────────────────────────────────────────────────────────
// position support ("before" / "append") — added for the AI block
// indicator inline anchor. The AI spinner must sit inline at the end of the
// text the user is reading instead of on its own line below the block.
// ──────────────────────────────────────────────────────────────

describe("setBlockTranslationIndicator — position support", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  /** Mirrors the newLine DOM: <p> original text + <translated> block. */
  function createParagraphWithTranslated(text) {
    const p = document.createElement("p");
    p.appendChild(document.createTextNode(text));
    const translated = document.createElement("translated");
    translated.style.display = "block";
    p.appendChild(translated);
    document.body.appendChild(p);
    return { p, translated };
  }

  it('position="before": spinner is inserted immediately before the target node', () => {
    const { p, translated } = createParagraphWithTranslated("Hello world");

    setBlockTranslationIndicator(translated, "ai", "loading", undefined, "before");

    const indicator = getIndicatorBefore(translated, "ai");
    expect(indicator).not.toBeNull();
    expect(indicator.classList.contains("dualtran-block-spinner")).toBe(true);
    expect(indicator.dataset.state).toBe("loading");
    expect(indicator.nextSibling).toBe(translated);
    expect(indicator.parentNode).toBe(p);
    // Must NOT fall back to the default "after" anchor
    expect(getIndicatorAfter(translated, "ai")).toBeNull();
  });

  it('position="before": done removes the before-anchored indicator', () => {
    const { translated } = createParagraphWithTranslated("Hello world");
    setBlockTranslationIndicator(translated, "ai", "loading", undefined, "before");
    expect(getIndicatorBefore(translated, "ai")).not.toBeNull();

    setBlockTranslationIndicator(translated, "ai", "done", undefined, "before");
    expect(getIndicatorBefore(translated, "ai")).toBeNull();
  });

  it('position="before": error replaces the before-anchored spinner with the error icon', () => {
    const { translated } = createParagraphWithTranslated("Hello world");
    setBlockTranslationIndicator(translated, "ai", "loading", undefined, "before");

    setBlockTranslationIndicator(translated, "ai", "error", "stream died", "before");
    const indicator = getIndicatorBefore(translated, "ai");
    expect(indicator).not.toBeNull();
    expect(indicator.classList.contains("dualtran-block-error")).toBe(true);
    expect(indicator.title).toBe("stream died");
  });

  it('position="before": is idempotent across repeated loading calls', () => {
    const { p, translated } = createParagraphWithTranslated("Hello world");
    setBlockTranslationIndicator(translated, "ai", "loading", undefined, "before");
    setBlockTranslationIndicator(translated, "ai", "loading", undefined, "before");
    setBlockTranslationIndicator(translated, "ai", "loading", undefined, "before");

    expect(p.querySelectorAll(':scope > .dualtran-block-indicator[data-type="ai"]').length).toBe(1);
  });

  it('position="append": spinner becomes the last child of the target node', () => {
    const p = createParagraph("Hello world");
    const aiSpan = document.createElement("span");
    aiSpan.className = "dualtran-aitranslatedtext-replacemode";
    p.appendChild(aiSpan);

    setBlockTranslationIndicator(p, "ai", "loading", undefined, "append");

    const indicator = getIndicatorInside(p, "ai");
    expect(indicator).not.toBeNull();
    expect(indicator.parentNode).toBe(p);
    expect(indicator.previousSibling).toBe(aiSpan);
    expect(p.lastElementChild).toBe(indicator);
    // Must NOT be anchored after the block
    expect(getIndicatorAfter(p, "ai")).toBeNull();
  });

  it('position="append": done removes the appended indicator', () => {
    const p = createParagraph("Hello world");
    setBlockTranslationIndicator(p, "ai", "loading", undefined, "append");
    expect(getIndicatorInside(p, "ai")).not.toBeNull();

    setBlockTranslationIndicator(p, "ai", "done", undefined, "append");
    expect(getIndicatorInside(p, "ai")).toBeNull();
    // The removal must not disturb the block's own children
    expect(p.textContent).toBe("Hello world");
  });

  it('position="append": error replaces the appended spinner with the error icon', () => {
    const p = createParagraph("Hello world");
    setBlockTranslationIndicator(p, "ai", "loading", undefined, "append");

    setBlockTranslationIndicator(p, "ai", "error", "provider 503", "append");
    const indicator = getIndicatorInside(p, "ai");
    expect(indicator).not.toBeNull();
    expect(indicator.classList.contains("dualtran-block-error")).toBe(true);
    expect(indicator.title).toBe("provider 503");
  });

  it('negative control: the default "after" anchor stays unchanged (Google path)', () => {
    const p = createParagraph("Hello world");
    setBlockTranslationIndicator(p, "google", "loading");

    const indicator = getIndicatorAfter(p, "google");
    expect(indicator).not.toBeNull();
    expect(indicator.previousSibling).toBe(p);
    expect(getIndicatorInside(p, "google")).toBeNull();
    // And the "before" lookup must not see it
    expect(getIndicatorBefore(p, "google")).toBeNull();
  });

  it('cross-position isolation: done with "before" does not remove an "after" indicator', () => {
    const p = createParagraph("Hello world");
    // Two indicators on the same target with different anchors (defensive:
    // position-scoped lookup must not over-delete).
    setBlockTranslationIndicator(p, "ai", "loading"); // default "after"
    setBlockTranslationIndicator(p, "ai", "loading", undefined, "before");

    setBlockTranslationIndicator(p, "ai", "done", undefined, "before");

    expect(getIndicatorBefore(p, "ai")).toBeNull();
    expect(getIndicatorAfter(p, "ai")).not.toBeNull();
  });

  it('mixed types and positions: google(after) + ai(before) coexist with independent lifecycles', () => {
    const { translated } = createParagraphWithTranslated("Hello world");
    setBlockTranslationIndicator(translated, "google", "loading"); // after (Google's anchor)
    setBlockTranslationIndicator(translated, "ai", "loading", undefined, "before");

    expect(getIndicatorAfter(translated, "google")).not.toBeNull();
    expect(getIndicatorBefore(translated, "ai")).not.toBeNull();

    setBlockTranslationIndicator(translated, "ai", "done", undefined, "before");
    expect(getIndicatorBefore(translated, "ai")).toBeNull();
    expect(getIndicatorAfter(translated, "google")).not.toBeNull();
  });

  it("insertion is a no-op when the target has no parent node", () => {
    const orphan = document.createElement("translated");
    expect(() => setBlockTranslationIndicator(orphan, "ai", "loading", undefined, "before")).not.toThrow();
    expect(orphan.childNodes.length).toBe(0);
  });

  it("done removes a before-anchored spinner after the target was detached by a host re-render", () => {
    const { p, translated } = createParagraphWithTranslated("Hello world");
    setBlockTranslationIndicator(translated, "ai", "loading", undefined, "before");
    const spinner = getIndicatorBefore(translated, "ai");
    expect(spinner).not.toBeNull();

    // GitHub Actions auto-refresh replaces the translated node; our spinner is
    // a sibling in the old parent and therefore survives the replacement.
    p.removeChild(translated);
    expect(spinner.parentNode).toBe(p);

    setBlockTranslationIndicator(translated, "ai", "done", undefined, "before");
    expect(spinner.parentNode).toBeNull();
  });

  it("clearLoadingBlockIndicators removes only loading indicators of the requested type", () => {
    const first = createParagraph("first");
    const second = createParagraph("second");
    setBlockTranslationIndicator(first, "google", "loading");
    setBlockTranslationIndicator(second, "google", "error", "boom");
    setBlockTranslationIndicator(first, "ai", "loading");

    clearLoadingBlockIndicators("google");

    expect(document.querySelectorAll('.dualtran-block-indicator[data-type="google"][data-state="loading"]')).toHaveLength(0);
    expect(document.querySelectorAll('.dualtran-block-indicator[data-type="google"][data-state="error"]')).toHaveLength(1);
    expect(document.querySelectorAll('.dualtran-block-indicator[data-type="ai"][data-state="loading"]')).toHaveLength(1);
  });
});

// ──────────────────────────────────────────────────────────────
// Error-icon clickable contract (plan 35 — user feedback channel)
//
// The error icon is the only "just got hit by a bug" signal in the
// extension. It is now the dynamic entry point into the prefilled issue
// form: the icon must LOOK clickable (cursor:pointer — it used to be
// cursor:help) and carry a stable machine-readable marker
// (data-dualtran-report="issue", role="button") for the delegated
// reporter; its `title` must stay the PURE error text (the reporter
// sends it as the issue's Error line — hint suffixes would pollute it).
// ──────────────────────────────────────────────────────────────

describe("error icon — feedback click contract", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("carries the clickable contract: cursor:pointer, role=button, data-dualtran-report", () => {
    const p = createParagraph("Hello world");
    setBlockTranslationIndicator(p, "ai", "error", "provider 503");

    const icon = getIndicatorAfter(p, "ai");
    expect(icon).not.toBeNull();
    expect(icon.style.cursor).toBe("pointer");
    expect(icon.getAttribute("role")).toBe("button");
    expect(icon.dataset.dualtranReport).toBe("issue");
  });

  it("keeps the title as the pure error text (no hint suffix mixed in)", () => {
    const p = createParagraph("Hello world");
    setBlockTranslationIndicator(p, "google", "error", "429 quota exceeded");

    const icon = getIndicatorAfter(p, "google");
    expect(icon.title).toBe("429 quota exceeded");
  });
});

// ─── #157 batch ①：指示器文案本地化（RED-first）──────────────────────
// The indicator's aria/title strings were hardcoded English ("google translation
// in progress" / "ai translation error" / "Translation error"). They must come
// from the locales via chrome.i18n.getMessage, with the English defaults kept
// ONLY as last-resort fallbacks for a missing i18n runtime.
describe("localized indicator text (#157 batch ①)", () => {
  const ORIGINAL_CHROME = globalThis.chrome;

  beforeEach(() => {
    document.body.innerHTML = "";
    globalThis.chrome = {
      i18n: {
        getMessage: vi.fn(
          (key) =>
            ({
              msgTranslationInProgress: "翻译进行中",
              msgTranslationError: "翻译错误",
            })[key] || ""
        ),
      },
    };
  });

  afterEach(() => {
    if (ORIGINAL_CHROME === undefined) delete globalThis.chrome;
    else globalThis.chrome = ORIGINAL_CHROME;
  });

  it("spinner aria-label carries the localized 'translation in progress' phrase", () => {
    const p = createParagraph("Hello world");
    setBlockTranslationIndicator(p, "google", "loading");

    const indicator = getIndicatorAfter(p, "google");
    expect(indicator.getAttribute("aria-label")).toBe("google 翻译进行中");
  });

  it("error icon aria-label carries the localized 'translation error' phrase", () => {
    const p = createParagraph("Hello world");
    setBlockTranslationIndicator(p, "ai", "error", "boom");

    const indicator = getIndicatorAfter(p, "ai");
    expect(indicator.getAttribute("aria-label")).toBe("ai 翻译错误");
  });

  it("error title falls back to the localized error text when no message is carried", () => {
    const p = createParagraph("Hello world");
    setBlockTranslationIndicator(p, "google", "error");

    const indicator = getIndicatorAfter(p, "google");
    expect(indicator.title).toBe("翻译错误");
  });

  it("carried error message still wins over the localized fallback (control)", () => {
    const p = createParagraph("Hello world");
    setBlockTranslationIndicator(p, "google", "error", "429 quota exceeded");

    const indicator = getIndicatorAfter(p, "google");
    expect(indicator.title).toBe("429 quota exceeded");
  });

  it("keeps the English defaults when no i18n runtime is present (content-script safety)", () => {
    delete globalThis.chrome;
    const p = createParagraph("Hello world");
    setBlockTranslationIndicator(p, "google", "loading");

    const indicator = getIndicatorAfter(p, "google");
    expect(indicator.getAttribute("aria-label")).toBe("google translation in progress");
  });
});

describe("indicator lifecycle audit", () => {
  beforeEach(() => {
    clearAllBlockIndicators();
    stopIndicatorReaper();
    document.body.innerHTML = "";
  });

  afterEach(() => {
    stopIndicatorReaper();
    clearAllBlockIndicators();
    vi.useRealTimers();
    document.body.innerHTML = "";
  });

  it("counts create and remove without leaking active records", () => {
    const p = createParagraph("audit");
    expect(getIndicatorAudit()).toMatchObject({
      active: 0,
      loading: 0,
      created: 0,
      removed: 0,
      detachedTargets: 0,
    });

    setBlockTranslationIndicator(p, "ai", "loading", undefined, "before");
    expect(getIndicatorAudit()).toMatchObject({
      active: 1,
      loading: 1,
      error: 0,
      created: 1,
      removed: 0,
      detachedTargets: 0,
    });

    setBlockTranslationIndicator(p, "ai", "done", undefined, "before");
    expect(getIndicatorAudit()).toMatchObject({
      active: 0,
      loading: 0,
      created: 1,
      removed: 1,
      detachedTargets: 0,
    });
  });

  it("sweeps a spinner whose target was detached by a host re-render", () => {
    const p = createParagraph("audit");
    const translated = document.createElement("translated");
    translated.textContent = "译文";
    p.appendChild(translated);
    setBlockTranslationIndicator(translated, "ai", "loading", undefined, "before");
    const spinner = getIndicatorBefore(translated, "ai");
    expect(spinner).not.toBeNull();

    // Host replaces <translated> but leaves the sibling spinner behind.
    p.removeChild(translated);
    expect(spinner.parentNode).toBe(p);
    expect(getIndicatorAudit()).toMatchObject({ active: 1, detachedTargets: 1 });

    const result = sweepDetachedIndicators();
    expect(result.swept).toBe(1);
    expect(spinner.parentNode).toBeNull();
    expect(getIndicatorAudit()).toMatchObject({
      active: 0,
      loading: 0,
      detachedTargets: 0,
      orphanSwept: 1,
    });
  });

  it("does not sweep a connected target or a connected error indicator", () => {
    const first = createParagraph("connected");
    const second = createParagraph("connected-error");
    setBlockTranslationIndicator(first, "google", "loading");
    setBlockTranslationIndicator(second, "google", "error", "boom");

    expect(sweepDetachedIndicators().swept).toBe(0);
    expect(getIndicatorAudit()).toMatchObject({
      active: 2,
      loading: 1,
      error: 1,
      detachedTargets: 0,
    });
  });

  it("reaps a detached target after the reaper interval", () => {
    vi.useFakeTimers();
    enableIndicatorReaper(50);
    const p = createParagraph("reaper");
    const translated = document.createElement("translated");
    translated.textContent = "译文";
    p.appendChild(translated);
    setBlockTranslationIndicator(translated, "ai", "loading", undefined, "before");
    const spinner = getIndicatorBefore(translated, "ai");

    p.removeChild(translated);
    vi.advanceTimersByTime(120);

    expect(spinner.parentNode).toBeNull();
    expect(getIndicatorAudit()).toMatchObject({
      active: 0,
      loading: 0,
      detachedTargets: 0,
      orphanSwept: 1,
    });
  });

  it("clearAllBlockIndicators clears both DOM and ledger", () => {
    const p = createParagraph("clear-all");
    setBlockTranslationIndicator(p, "google", "loading");
    setBlockTranslationIndicator(p, "ai", "error", "boom");
    expect(getIndicatorAudit().active).toBe(2);

    clearAllBlockIndicators();
    expect(document.querySelectorAll(".dualtran-block-indicator")).toHaveLength(0);
    expect(getIndicatorAudit()).toMatchObject({ active: 0, loading: 0, error: 0 });
  });
});
