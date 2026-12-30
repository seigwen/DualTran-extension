"use strict";

import { markTextWrite } from "./extensionTextWrites.js";
import { AI_ENGINE_LABEL } from "./engineLabels.js";
import { AI_ENGINE_COLORS } from "../lib/engineColors.js";
import { getMessageWithFallback } from "./i18n.js";
import {
  getTranslatedContainerForSpan,
  setEngineSpanVisible,
  showTranslatedElement,
} from "./translatedLayout.js";
import { ensureReplaceModeAiSpan } from "./replaceOriginalSpan.js";

// State semantics, not engine identity: success green / failure red describe
// the OUTCOME and are shared by both engines' state faces. Engine identity
// (the per-engine color every surface must wear) lives in lib/engineColors.js.
export const SUCCESS_CHECK_COLOR = "#16a34a";
export const ERROR_CROSS_COLOR = "#dc2626";
export const AI_SUCCESS_CHECK_CLASS = "dualtran-ai-success-check";
export const AI_ERROR_CROSS_CLASS = "dualtran-ai-error-cross";

export function applyAiTranslatedTextColor(btnAi, translatedTextColor) {
  const aiTranslatedColor = translatedTextColor;
  if (["", "rgba(0, 0, 0, 1)", undefined, null].includes(aiTranslatedColor)) {
    return;
  }

  // Dual-span mode: apply AI color to aiSpan directly
  if (btnAi?.aiSpan) {
    btnAi.aiSpan.style.color = aiTranslatedColor;
    return;
  }

  // In replaceOriginal mode, AI translation should use original text color, not the configured translation color
  const translatedTextNode = btnAi?.translatedTextNode;
  if (!translatedTextNode) {
    return;
  }

  // Check if in replaceOriginal mode
  // In replaceOriginal mode, the AI span's parent (or ancestor) will have data-dualtran-block attribute
  let checkElement = translatedTextNode;
  while (checkElement) {
    if (checkElement.dataset?.dualtranBlock) {
      // In replaceOriginal mode, don't apply color; use original text color
      return;
    }
    checkElement = checkElement.parentElement || checkElement.parentNode;
    // Only check up to the body element
    if (checkElement === document.body) break;
  }

  if (translatedTextNode.nodeType === 3 && translatedTextNode.parentNode?.style) {
    translatedTextNode.parentNode.style.color = aiTranslatedColor;
    return;
  }

  if (translatedTextNode.style) {
    translatedTextNode.style.color = aiTranslatedColor;
  }
}

function updateInlineBtnStateClass(btnAi, state) {
  if (!btnAi || !btnAi.classList) return;
  btnAi.classList.remove("dualtran-ai-loading", "dualtran-ai-success", "dualtran-ai-error");
  if (state) {
    btnAi.classList.add("dualtran-ai-" + state);
  }
}

/**
 * Render the AI success state on a button: declare the state, keep the label
 * a plain "AI".
 *
 * #83: the ✓ glyph that used to be appended next to the label was removed by
 * user request — the highlighted (active) button already communicates the
 * state, and the glyph made the label width jump. The `dualtran-ai-success`
 * class marker stays: tests, the auto-improve gate, and future styling rely
 * on it as the state's semantic marker. Only the visible decoration goes.
 *
 * @param {Object} btnAi — BtnAiProxy-like object
 */
export function renderAiSuccessIndicator(btnAi) {
  if (!btnAi || !btnAi.btnAiTxtNode) return;
  btnAi.btnAiTxtNode.textContent = AI_ENGINE_LABEL;
  updateInlineBtnStateClass(btnAi, "success");
}

export function renderAiErrorIndicator(btnAi) {
  if (!btnAi || !btnAi.btnAiTxtNode) return;
  btnAi.btnAiTxtNode.textContent = AI_ENGINE_LABEL;
  updateInlineBtnStateClass(btnAi, "error");
  const crossSpan = btnAi.ownerDocument.createElement("span");
  crossSpan.textContent = "\u2715";
  crossSpan.className = AI_ERROR_CROSS_CLASS;
  crossSpan.style.marginLeft = "4px";
  crossSpan.style.color = ERROR_CROSS_COLOR;
  crossSpan.style.fontWeight = "600";
  btnAi.btnAiTxtNode.appendChild(crossSpan);
}

export function applyAiTranslatingState(btnAi, {
  translatedText,
  translatedTextColor,
  labelText = "translating...",
  tooltipText = "translating...",
  // Engine identity, not state decoration: the AI button and its tooltip wear
  // the shared AI palette color (they used to be "darkgreen" — the old Google
  // color, left behind by the button recolour).
  tooltipColor = AI_ENGINE_COLORS.text,
  buttonColor = AI_ENGINE_COLORS.text,
} = {}) {
  if (!btnAi) return;

  updateInlineBtnStateClass(btnAi, "loading");

  // replaceOriginal mode: clear original text nodes when AI translation starts.
  // Only clear text content — do NOT hide parent elements, as restoration may
  // fail to find matching nodesToRestore entries, leaving parents permanently hidden.
  try {
    const blockState = btnAi._st ? btnAi._st() : null;
    if (blockState && Array.isArray(blockState.nodesToClear) && blockState.nodesToClear.length > 0) {
      blockState.nodesToClear.forEach((node) => {
        try {
          if (node.nodeType === 3) {
            node.textContent = "";
            markTextWrite(node);
          } else if (node.nodeType === 1 && node.style) {
            node.style.display = "none";
          }
        } catch (_) {}
      });
    }
  } catch (_) {}

  try {
    if (btnAi.translatedTextNode && btnAi.translatedTextNode.classList) {
      btnAi.translatedTextNode.classList.remove("dualtran-loading");
    }
    // Dual-span mode: write AI translation to aiSpan, toggle visibility
    if (btnAi.aiSpan) {
      // #73: this state claims the display (displayMode = "ai" below) and
      // toggles the spans — so it must also un-hide a container hidden by a
      // prior O restore, or the claim outruns the display (M4 / #70 family).
      const container = getTranslatedContainerForSpan(btnAi.googleSpan || btnAi.aiSpan);
      if (container && container.style && container.style.display === "none") {
        showTranslatedElement(container);
      }
      if (typeof translatedText === "string") {
        btnAi.aiSpan.textContent = translatedText;
      }
      setEngineSpanVisible(btnAi.aiSpan, true, container);
      if (btnAi.googleSpan) {
        setEngineSpanVisible(btnAi.googleSpan, false, container);
      }
    } else if (typeof translatedText === "string" && btnAi.translatedTextNode) {
      // Legacy single-span mode
      btnAi.translatedTextNode.textContent = translatedText;
    }
    applyAiTranslatedTextColor(btnAi, translatedTextColor);
  } catch (_) {
  }

  btnAi.translationStatus = "translating";
  // Keep the hover-button display state machine in sync: AI takes over the display
  try {
    const st = btnAi._st ? btnAi._st() : null;
    if (st && st.displayMode !== undefined) {
      st.displayMode = "ai";
    }
  } catch (_) {}
  if (btnAi.btnAiTxtNode) {
    btnAi.btnAiTxtNode.textContent = labelText;
  }
  if (btnAi.tooltip) {
    btnAi.tooltip.textContent = tooltipText;
    btnAi.tooltip.style.color = tooltipColor;
  }
  if (btnAi.style) {
    btnAi.style.color = buttonColor;
  }
}

/**
 * Apply the AI translation result to a block WITHOUT switching the display.
 * Writes text + status only. Display switching is switchToAiDisplay's job.
 * This split enables Q5/Q22: when the user switched away from AI while a
 * request was in-flight, the result is kept (newLine) without stealing the
 * display; a later AI click re-shows it locally with zero requests.
 */
/**
 * Q5 fix (ghost span): return a LIVE AI text target for the block.
 *
 * The registry's `translatedTextNode` can become DETACHED: restorePage removes
 * the `.dualtran-aitranslatedtext-replacemode` spans from the DOM without
 * touching the registry, and a subsequent pass that does not re-register the
 * block leaves a ghost reference. Writing into the ghost kept the live DOM
 * empty while the engine reported success — button AI / content unchanged
 * (the desync family's signature; cold external-op repro: floating-btn-three-
 * state in replaceOriginal mode, step 7). Re-resolve the live span under the
 * block element, or re-create it, and repair the registry reference so every
 * later pass sees the same live node.
 */
export function ensureLiveAiTextTarget(btnAi) {
  if (!btnAi) return null;
  let st = null;
  try { st = btnAi._st ? btnAi._st() : null; } catch (_) { st = null; }
  if (!st) return null;
  const node = st.translatedTextNode;
  if (node && node.isConnected) return node;
  let live = null;
  try {
    const el = btnAi._el;
    live = el && el.querySelector ? el.querySelector(".dualtran-aitranslatedtext-replacemode") : null;
    if (!live && el && el.appendChild && typeof document !== "undefined") {
      // Plan 179 (F2): place the healed span at the source text position so
      // trailing icons keep their side (e.g. "Next<svg/>" stays label + icon).
      live = ensureReplaceModeAiSpan(el, st.nodesToClear);
    }
  } catch (_) { live = null; }
  if (live) st.translatedTextNode = live;
  return live || null;
}

export function applyAiResult(btnAi, {
  translatedText,
  translatedTextColor,
  tooltipText = "AI translated successfully!",
  tooltipColor = AI_ENGINE_COLORS.text,
  titleText = "AI translated successfully!",
  buttonColor = AI_ENGINE_COLORS.text,
} = {}) {
  if (!btnAi) return;

  try {
    if (btnAi.translatedTextNode && btnAi.translatedTextNode.classList) {
      btnAi.translatedTextNode.classList.remove("dualtran-loading");
    }
    // Dual-span mode: write AI translation to aiSpan (visibility untouched)
    if (btnAi.aiSpan) {
      if (typeof translatedText === "string") {
        btnAi.aiSpan.textContent = translatedText;
      }
    } else if (typeof translatedText === "string") {
      // Legacy single-span / replaceOriginal mode: write AI text.
      // Q5 fix (ghost span): heal a detached registry ref before writing —
      // see ensureLiveAiTextTarget. Without this the AI result landed in a
      // ghost node and never became visible (cold external-op repro).
      const target = ensureLiveAiTextTarget(btnAi) || btnAi.translatedTextNode;
      if (target) {
        target.textContent = translatedText;
        if (target.style) {
          target.style.display = "";
        }
      }
    }
    applyAiTranslatedTextColor(btnAi, translatedTextColor);
  } catch (_) {
  }

  btnAi.translationStatus = "translated";
  // NOTE: displayMode is NOT written here — applyAiResult only writes text +
  // status. Only the actual display switch (switchToAiDisplay /
  // applyAiSuccessState / applyShowAiOnlyState) may claim displayMode = "ai".
  // Claiming it here desynced the hover state machine: the user kept seeing
  // Google while displayMode said "ai", so the next A click no-op'd (#70).
  btnAi.classList?.remove?.("dualtran-hide");
  if (btnAi.style) {
    btnAi.style.color = buttonColor;
  }
  renderAiSuccessIndicator(btnAi);
  if (btnAi.tooltip) {
    btnAi.tooltip.textContent = tooltipText;
    btnAi.tooltip.style.color = tooltipColor;
  }
  if (titleText !== undefined && titleText !== null && typeof btnAi.setAttribute === "function") {
    try {
      btnAi.setAttribute("title", titleText);
    } catch (_) {
    }
  }
}

/**
 * Switch the block's display to the AI translation (visibility only).
 * newLine: show aiSpan, hide googleSpan.
 * replaceOriginal: clear the original/Google text nodes — the physical act
 * of "showing AI" in this mode (the AI text is already in translatedTextNode).
 */
export function switchToAiDisplay(btnAi) {
  if (!btnAi) return;

  // The actual display switch — claim the display for AI here (and only here).
  // #70: applyAiResult no longer writes displayMode, so a kept-but-not-shown
  // result leaves the state machine on its previous mode.
  try {
    const st = btnAi._st ? btnAi._st() : null;
    if (st && st.displayMode !== undefined) {
      st.displayMode = "ai";
      st.googleBtnState = st.googleBtnState || "idle";
    }
  } catch (_) {}

  // replaceOriginal mode: clear original text nodes when AI translation succeeds.
  // Only clear text content — do NOT hide parent elements, as restoration may
  // fail to find matching nodesToRestore entries, leaving parents permanently hidden.
  try {
    const blockState = btnAi._st ? btnAi._st() : null;
    if (blockState && Array.isArray(blockState.nodesToClear) && blockState.nodesToClear.length > 0) {
      blockState.nodesToClear.forEach((node) => {
        try {
          if (node.nodeType === 3) {
            node.textContent = "";
            markTextWrite(node);
          } else if (node.nodeType === 1 && node.style) {
            node.style.display = "none";
          }
        } catch (_) {}
      });
    }
  } catch (_) {}

  try {
    // Dual-span mode: toggle visibility
    if (btnAi.aiSpan) {
      // #73: a prior O restore hides the whole <translated> container (that
      // hiding IS how the original text shows again). Claiming the AI display
      // must undo it — the mirror of the Google acts (writeGoogleIntoBlock /
      // showBlockGoogleOnly), which already un-hide. Without this the state
      // says "ai" while the user still reads the original text (#70 family).
      const container = getTranslatedContainerForSpan(btnAi.googleSpan || btnAi.aiSpan);
      if (container && container.style && container.style.display === "none") {
        showTranslatedElement(container);
      }
      setEngineSpanVisible(btnAi.aiSpan, true, container);
      if (btnAi.googleSpan) {
        setEngineSpanVisible(btnAi.googleSpan, false, container);
      }
    }
  } catch (_) {
  }
}

/**
 * Per-block "show AI only" logic. Called by pageTranslator.showAiOnly() for
 * each registered block (Q10a/Q17). Local switch only — zero network requests.
 *
 * newLine mode (googleSpan/aiSpan present):
 *   - show aiSpan, hide googleSpan
 *   - sync displayMode to "ai" (hover-button state machine)
 *
 * replaceOriginal mode: NOT supported here — AI text was cleared by
 * applyShowGoogleOnlyState, so re-showing requires a re-request
 * (pageTranslator.showAiOnly branches to translatePageAi in that mode).
 *
 * Does NOT reset aiStatus — the AI result is already available locally and
 * must stay reusable (a reset would re-admit the block to the AI loop).
 */
export function applyShowAiOnlyState(btnAi) {
  if (!btnAi) return;

  try {
    if (btnAi.aiSpan) {
      // #73: same un-hide guard as switchToAiDisplay — a block restored to
      // original (container display:none) must become visible again when the
      // user switches the page back to AI display.
      const container = getTranslatedContainerForSpan(btnAi.googleSpan || btnAi.aiSpan);
      if (container && container.style && container.style.display === "none") {
        showTranslatedElement(container);
      }
      setEngineSpanVisible(btnAi.aiSpan, true, container);
      if (btnAi.googleSpan) {
        setEngineSpanVisible(btnAi.googleSpan, false, container);
      }
    }
  } catch (_) {}

  // Keep the hover-button display state machine in sync: AI takes over the display
  try {
    const st = btnAi._st ? btnAi._st() : null;
    if (st && st.displayMode !== undefined) {
      st.displayMode = "ai";
      st.googleBtnState = st.googleBtnState || "idle";
    }
  } catch (_) {}
}

export function applyAiSuccessState(btnAi, options = {}) {
  applyAiResult(btnAi, options);
  switchToAiDisplay(btnAi);
}

/**
 * Q5 arrival-time check: apply an AI success with knowledge of whether the
 * user is still in AI mode. Called by the engine when an AI response arrives.
 *
 * - aiModeActive=true  → full success (result + display switch)
 * - aiModeActive=false + newLine → result kept (aiSpan text + status), display
 *   NOT switched — a later AI click re-shows it locally with zero requests (Q22)
 * - aiModeActive=false + replaceOriginal → fully discarded: original/Google
 *   text untouched, status reset to idle so a later AI click re-requests
 *   (cache-backed, zero token cost) (Q23)
 */
// [intent-gate:ai-apply-param]
export function applyAiSuccessWithModeCheck(btnAi, options = {}, aiModeActive, arrivalAllowed) {
  if (!btnAi) return;
  // #70: the caller may override the legacy flag read with the epoch-based
  // arrival gate (see pageTranslator.shouldApplyAiArrival). Defaults to the
  // legacy flag so existing callers/tests are unaffected.
  const allowed = arrivalAllowed === undefined ? !!aiModeActive : !!arrivalAllowed;
  if (allowed) {
    applyAiSuccessState(btnAi, options);
    return;
  }
  // User switched away from AI while the request was in-flight.
  const isNewLine = !!btnAi.aiSpan;
  if (isNewLine) {
    // Keep the result, don't switch the display (Q22).
    applyAiResult(btnAi, options);
  } else {
    // replaceOriginal: fully discard — result goes to cache only (Q23).
    // Reset status so the block is re-requestable (cache hit = zero tokens).
    btnAi.translationStatus = "idle";
    btnAi.translationId = "";
  }
}

export function applyAiErrorState(btnAi, {
  errorText,
  translatedText = errorText,
  tooltipColor = ERROR_CROSS_COLOR,
  buttonColor = ERROR_CROSS_COLOR,
  titleText = errorText,
} = {}) {
  if (!btnAi) return;

  btnAi.translationStatus = "translationError";
  btnAi.classList?.remove?.("dualtran-hide");
  if (btnAi.style) {
    btnAi.style.color = buttonColor;
  }
  renderAiErrorIndicator(btnAi);

  try {
    if (btnAi.translatedTextNode && btnAi.translatedTextNode.classList) {
      btnAi.translatedTextNode.classList.remove("dualtran-loading");
    }
    // Dual-span mode: the registry's `translatedTextNode` aliases the GOOGLE span
    // (pageTranslator keeps that alias for backward compat), so writing the error
    // message there destroyed the Google translation and left "No response from AI
    // provider" under the sentence even after a successful retry. The error belongs
    // to the AI line: claim it the same way the translating state does.
    if (btnAi.aiSpan) {
      if (typeof translatedText === "string") btnAi.aiSpan.textContent = translatedText;
      const container = getTranslatedContainerForSpan(btnAi.googleSpan || btnAi.aiSpan);
      setEngineSpanVisible(btnAi.aiSpan, true, container);
      if (btnAi.googleSpan) setEngineSpanVisible(btnAi.googleSpan, false, container);
    } else if (translatedText !== undefined && translatedText !== null && btnAi.translatedTextNode) {
      btnAi.translatedTextNode.textContent = translatedText;
    }
  } catch (_) {
  }

  if (btnAi.tooltip) {
    btnAi.tooltip.textContent = errorText || "";
    btnAi.tooltip.style.color = tooltipColor;
  }
  if (titleText !== undefined && titleText !== null && typeof btnAi.setAttribute === "function") {
    try {
      btnAi.setAttribute("title", titleText);
    } catch (_) {
    }
  }
}

export function formatAiTranslationError(err) {
  // Timeout from aiProxy
  if (err?.error?.type === "timeout") {
    return (
      "AI translation error: " +
      getMessageWithFallback("errorTranslationTimeout", "Translation request timed out")
    );
  }
  const code = String(err?.error?.code ?? err?.code ?? "");
  const msg = String(err?.error?.message || err?.message || "");
  // Transport failures carry no status code and no provider text worth showing: the
  // browser's own exception ("Failed to fetch") is English and tells the user nothing.
  if (code === "network" || /Failed to fetch|NetworkError|net::ERR_/i.test(msg)) {
    return (
      "AI translation error: " +
      getMessageWithFallback(
        "errorTranslationNetwork",
        "Cannot reach the AI service — check the API endpoint and network"
      )
    );
  }
  if (msg) {
    // The background already reduced this to a safe hint (status code + reason); adding
    // the raw code prefix ("http_401 - …") reads worse than the hint alone.
    return "AI translation error: " + msg;
  }
  // Fallback for unexpected error shapes
  const fallback = err?.error || err?.message || err || "unknown error";
  const fallbackStr = typeof fallback === "object" ? JSON.stringify(fallback) : String(fallback);
  return "AI translation error: " + fallbackStr;
}

/**
 * Per-block "show Google only" logic. Called by pageTranslator.showGoogleOnly()
 * for each registered block. Centralised here so the replaceOriginal-mode
 * restoration bug is locked down by a test at the same seam the bug occurs.
 *
 * newLine mode (googleSpan/aiSpan present):
 *   - show googleSpan, hide aiSpan
 *
 * replaceOriginal mode (nodesToClear present):
 *   - text nodes were CLEARED by applyAiSuccessState when AI finished;
 *     restore the Google translation from nodesToRestore[].translatedText
 *     (NOT originalText — that would revert to the source language)
 *   - restore parent elements hidden by AI translation
 *   - clear the AI translatedTextNode
 *
 * Both modes: reset aiStatus to "idle" and clear translationId so the block
 * can be AI-translated again.
 *
 * @param {Object} btnAi — BtnAiProxy-like object
 * @param {Array} nodesToRestore — pageTranslator's nodesToRestore array
 *   entries: { node, originalText, translatedText }
 */
export function applyShowGoogleOnlyState(btnAi, nodesToRestore = []) {
  if (!btnAi) return;

  if (btnAi.googleSpan) {
    // newLine mode (dual-span): show Google, hide AI
    const container = getTranslatedContainerForSpan(btnAi.googleSpan);
    setEngineSpanVisible(btnAi.googleSpan, true, container);
    if (btnAi.aiSpan) {
      setEngineSpanVisible(btnAi.aiSpan, false, container);
    }
  } else if (btnAi.nodesToClear) {
    // replaceOriginal mode: restore Google translation into cleared text nodes
    const restoreList = Array.isArray(nodesToRestore) ? nodesToRestore : [];
    btnAi.nodesToClear.forEach((n) => {
      try {
        const restored = restoreList.find((r) => r && r.node === n);
        if (restored) {
          if (n.nodeType === 3) {
            // Google translation was stored in translatedText; originalText is the source language
            n.textContent = restored.translatedText;
            markTextWrite(n);
          } else if (n.nodeType === 1) {
            n.style.display = "";
            n.textContent = restored.translatedText;
            markTextWrite(n);
          }
        }
        // Restore hidden parent elements (e.g., <code>, <a>) hidden by AI translation
        const parent = n.parentNode;
        if (parent && parent.nodeType === 1 && parent.style?.display === "none") {
          parent.style.display = "";
        }
      } catch (_) {}
    });
    // Clear the AI translatedTextNode
    if (btnAi.translatedTextNode) {
      try { btnAi.translatedTextNode.textContent = ""; } catch (_) {}
    }
  }

  // Reset AI translation state so blocks can be re-translated
  btnAi.translationStatus = "idle";
  btnAi.translationId = "";
  // Keep the hover-button display state machine in sync: page now shows Google
  try {
    const st = btnAi._st ? btnAi._st() : null;
    if (st) {
      st.displayMode = "google";
      st.googleBtnState = "success";
    }
  } catch (_) {}
}

// ── Block state transition pure functions ─────────────────────
// These are the single authority for displayMode/googleBtnState transitions.
// pageTranslator.js calls these instead of directly mutating state fields.

/**
 * Reset a block to "original" display state.
 * Used when the user manually restores original text (showOriginalText).
 * Sets aiStatus to "userPinned" so AI auto-cycles won't touch this block.
 * @param {{ displayMode: string, googleBtnState: string, aiStatus: string, translationId: string }} state
 */
export function resetBlockState(state) {
  state.displayMode = "original";
  state.googleBtnState = "idle";
  state.aiStatus = "userPinned";
  state.translationId = "";
}

/**
 * Mark a block as showing Google translation (success).
 * @param {{ displayMode: string, googleBtnState: string }} state
 */
export function applyGoogleSuccess(state, { preserveAiDisplay = false } = {}) {
  // Arrival writers must not steal an AI display that already claimed the
  // block (source-derived block registration: AI may arrive before Google).
  if (!preserveAiDisplay || state.displayMode !== "ai") {
    state.displayMode = "google";
  }
  state.googleBtnState = "success";
  state.googleError = "";
}

/**
 * Mark a block's Google translation as in-flight.
 * @param {{ googleBtnState: string }} state
 */
export function applyGoogleTranslating(state) {
  state.googleBtnState = "translating";
}

/**
 * Mark a block's Google channel as failed (plan 118 / P3). Unlike
 * applyGoogleIdle, this records the failure so the page/UI can tell a failure
 * from "not translated yet". The source text stays visible.
 * @param {{ googleBtnState: string, googleError?: string }} state
 */
export function applyGoogleErrorState(state, { errorText = "" } = {}) {
  state.googleBtnState = "error";
  state.googleError = errorText || "";
}

/**
 * Reset a block's Google button state to idle (e.g. after translation failure).
 * Does NOT change displayMode — the block may still show whatever was there.
 * @param {{ googleBtnState: string }} state
 */
export function applyGoogleIdle(state) {
  state.googleBtnState = "idle";
  state.googleError = "";
}
