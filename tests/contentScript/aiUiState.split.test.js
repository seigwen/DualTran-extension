/**
 * Tests for the applyAiSuccessState split (Q22/Q23):
 *   - applyAiResult: write AI text + status, NO display switch
 *   - switchToAiDisplay: toggle span visibility (newLine) / clear original (replaceOriginal)
 *
 * Mode asymmetry (Q23):
 *   - newLine: discard = keep result (applyAiResult only)
 *   - replaceOriginal: discard = fully discard (neither — result goes to cache only)
 */

import { describe, expect, it } from "vitest";
import { applyAiResult, applyAiSuccessWithModeCheck, switchToAiDisplay, applyShowAiOnlyState, applyAiTranslatingState, applyAiErrorState, applyAiSuccessState } from "../../src/contentScript/aiUiState.js";

function makeNewLineBtnAi() {
  const googleSpan = document.createElement("span");
  googleSpan.style.display = "block";
  const aiSpan = document.createElement("span");
  aiSpan.style.display = "none";
  const state = { displayMode: "google", googleBtnState: "success" };
  return {
    googleSpan,
    aiSpan,
    translationStatus: "translating",
    translationId: "t1",
    _st: () => state,
    classList: { remove: () => {} },
    style: {},
    setAttribute: () => {},
  };
}

function makeReplaceOriginalBtnAi() {
  const textNode = document.createTextNode("original text");
  const translatedTextNode = document.createElement("span");
  translatedTextNode.textContent = "";
  const state = { displayMode: "google", googleBtnState: "success", nodesToClear: [textNode] };
  return {
    translatedTextNode,
    translationStatus: "translating",
    translationId: "t1",
    _st: () => state,
    classList: { remove: () => {} },
    style: {},
    setAttribute: () => {},
  };
}

describe("applyAiResult — writes result without switching display", () => {
  it("newLine: writes AI text to aiSpan, sets status, does NOT change visibility", () => {
    const btnAi = makeNewLineBtnAi();
    applyAiResult(btnAi, { translatedText: "AI translation" });
    expect(btnAi.aiSpan.textContent).toBe("AI translation");
    expect(btnAi.translationStatus).toBe("translated");
    // Display untouched: googleSpan still visible, aiSpan still hidden
    expect(btnAi.googleSpan.style.display).toBe("block");
    expect(btnAi.aiSpan.style.display).toBe("none");
  });

  it("replaceOriginal: writes AI text to translatedTextNode, does NOT clear original nodes", () => {
    const btnAi = makeReplaceOriginalBtnAi();
    applyAiResult(btnAi, { translatedText: "AI translation" });
    expect(btnAi.translatedTextNode.textContent).toBe("AI translation");
    expect(btnAi.translationStatus).toBe("translated");
    // Original text node untouched (clearing is switchToAiDisplay's job)
    expect(btnAi._st().nodesToClear[0].textContent).toBe("original text");
  });
});

describe("switchToAiDisplay — switches display only", () => {
  it("newLine: shows aiSpan, hides googleSpan", () => {
    const btnAi = makeNewLineBtnAi();
    switchToAiDisplay(btnAi);
    expect(btnAi.aiSpan.style.display).toBe("block");
    expect(btnAi.googleSpan.style.display).toBe("none");
  });

  it("replaceOriginal: clears original text nodes (the physical 'switch to AI' act)", () => {
    const btnAi = makeReplaceOriginalBtnAi();
    switchToAiDisplay(btnAi);
    expect(btnAi._st().nodesToClear[0].textContent).toBe("");
  });

  it("replaceOriginal: does not touch translatedTextNode content", () => {
    const btnAi = makeReplaceOriginalBtnAi();
    btnAi.translatedTextNode.textContent = "AI translation";
    switchToAiDisplay(btnAi);
    expect(btnAi.translatedTextNode.textContent).toBe("AI translation");
  });
});

describe("composed: applyAiResult + switchToAiDisplay === old applyAiSuccessState", () => {
  it("newLine: both steps together produce the full success state", () => {
    const btnAi = makeNewLineBtnAi();
    applyAiResult(btnAi, { translatedText: "AI translation" });
    switchToAiDisplay(btnAi);
    expect(btnAi.aiSpan.textContent).toBe("AI translation");
    expect(btnAi.aiSpan.style.display).toBe("block");
    expect(btnAi.googleSpan.style.display).toBe("none");
    expect(btnAi.translationStatus).toBe("translated");
    expect(btnAi._st().displayMode).toBe("ai");
  });

  it("replaceOriginal: both steps together clear original and show AI text", () => {
    const btnAi = makeReplaceOriginalBtnAi();
    applyAiResult(btnAi, { translatedText: "AI translation" });
    switchToAiDisplay(btnAi);
    expect(btnAi._st().nodesToClear[0].textContent).toBe("");
    expect(btnAi.translatedTextNode.textContent).toBe("AI translation");
    expect(btnAi.translationStatus).toBe("translated");
  });
});

describe("applyAiSuccessWithModeCheck — Q5 arrival-time check", () => {
  it("aiModeActive=true → full success state (result + display switch)", () => {
    const btnAi = makeNewLineBtnAi();
    applyAiSuccessWithModeCheck(btnAi, { translatedText: "AI translation" }, true);
    expect(btnAi.aiSpan.textContent).toBe("AI translation");
    expect(btnAi.aiSpan.style.display).toBe("block");
    expect(btnAi.googleSpan.style.display).toBe("none");
    expect(btnAi.translationStatus).toBe("translated");
  });

  it("aiModeActive=false + newLine → result kept, display NOT switched (Q22)", () => {
    const btnAi = makeNewLineBtnAi();
    applyAiSuccessWithModeCheck(btnAi, { translatedText: "AI translation" }, false);
    expect(btnAi.aiSpan.textContent).toBe("AI translation");
    expect(btnAi.translationStatus).toBe("translated");
    // Display untouched: googleSpan still visible
    expect(btnAi.googleSpan.style.display).toBe("block");
    expect(btnAi.aiSpan.style.display).toBe("none");
  });

  it("aiModeActive=false + replaceOriginal → fully discarded, status reset to idle (Q23)", () => {
    const btnAi = makeReplaceOriginalBtnAi();
    applyAiSuccessWithModeCheck(btnAi, { translatedText: "AI translation" }, false);
    // Original text untouched (Google display preserved)
    expect(btnAi._st().nodesToClear[0].textContent).toBe("original text");
    // Status reset so a later AI click re-requests (cache-backed)
    expect(btnAi.translationStatus).toBe("idle");
  });
});

describe("display-state ownership — only the actual display switch claims displayMode (issue #70)", () => {
  it("applyAiResult alone does NOT claim displayMode 'ai' (display untouched)", () => {
    const btnAi = makeNewLineBtnAi();
    applyAiResult(btnAi, { translatedText: "AI translation" });
    expect(btnAi.aiSpan.textContent).toBe("AI translation");
    expect(btnAi._st().displayMode).toBe("google");
  });

  it("switchToAiDisplay claims displayMode 'ai' (the actual display switch)", () => {
    const btnAi = makeNewLineBtnAi();
    switchToAiDisplay(btnAi);
    expect(btnAi._st().displayMode).toBe("ai");
  });

  it("arrived-but-kept (showAiDisplay=false, newLine) leaves displayMode on 'google' (Q22)", () => {
    const btnAi = makeNewLineBtnAi();
    applyAiSuccessWithModeCheck(btnAi, { translatedText: "AI translation" }, false);
    expect(btnAi.aiSpan.textContent).toBe("AI translation");
    expect(btnAi.translationStatus).toBe("translated");
    expect(btnAi.aiSpan.style.display).toBe("none");
    expect(btnAi._st().displayMode).toBe("google");
  });
});

describe("display-claim completeness — a claimed AI display must be physically visible (issue #73)", () => {
  // A prior O restore hides the whole <translated> container; that hiding IS
  // how the original text shows again. Every AI act that claims the display
  // must therefore also undo the container hiding — otherwise the state says
  // "ai" while the user still reads the original (the #70 family of desync;
  // #73 was the O→A round trip on newLine).
  function makeRestoredNewLineBtnAi() {
    const translatedEl = document.createElement("translated");
    translatedEl.style.display = "none"; // hidden by restoreBlockOriginal
    const googleSpan = document.createElement("span");
    googleSpan.style.display = "none";
    const aiSpan = document.createElement("span");
    aiSpan.style.display = "none";
    aiSpan.textContent = "AI translation";
    translatedEl.append(googleSpan, aiSpan);
    document.body.appendChild(translatedEl);
    const state = { displayMode: "original", googleBtnState: "idle" };
    return {
      _container: translatedEl,
      googleSpan,
      aiSpan,
      translationStatus: "translated",
      translationId: "",
      _st: () => state,
      classList: { remove: () => {}, add: () => {}, contains: () => false },
      style: {},
      setAttribute: () => {},
    };
  }

  it("switchToAiDisplay un-hides a container hidden by a prior O restore", () => {
    const btnAi = makeRestoredNewLineBtnAi();
    switchToAiDisplay(btnAi);
    expect(btnAi._container.style.display).toBe("inline");
    expect(btnAi.aiSpan.style.display).toBe("block");
    expect(btnAi.googleSpan.style.display).toBe("none");
    expect(btnAi._st().displayMode).toBe("ai");
  });

  it("applyShowAiOnlyState un-hides a container hidden by a prior O restore", () => {
    const btnAi = makeRestoredNewLineBtnAi();
    applyShowAiOnlyState(btnAi);
    expect(btnAi._container.style.display).toBe("inline");
    expect(btnAi.aiSpan.style.display).toBe("block");
    expect(btnAi._st().displayMode).toBe("ai");
  });

  it("applyAiTranslatingState (stream mid-flight claim) un-hides the same way", () => {
    const btnAi = makeRestoredNewLineBtnAi();
    applyAiTranslatingState(btnAi, { translatedText: "AI stream chunk" });
    expect(btnAi._container.style.display).toBe("inline");
    expect(btnAi.aiSpan.style.display).toBe("block");
    expect(btnAi._st().displayMode).toBe("ai");
  });

  it("an already-visible container is left untouched (no spurious writes)", () => {
    const btnAi = makeRestoredNewLineBtnAi();
    btnAi._container.style.display = "block";
    switchToAiDisplay(btnAi);
    expect(btnAi._container.style.display).toBe("block");
  });
});

describe("applyAiResult — ghost-span heal (Q5 cold external-op fix)", () => {
  // 背景：restorePage 从 DOM 移除 .dualtran-aitranslatedtext-replacemode span，
  // 但注册表可能仍持有脱连引用（其后一趟不重注册的 pass 留下幽灵）。AI 结果写入
  // 幽灵 → 活 DOM 永远为空，而引擎报 success（按钮 AI / 内容不变的家族签名）。
  function makeGhostBtnAi() {
    const parent = document.createElement("div");
    document.body.appendChild(parent);
    const detached = document.createElement("span");
    detached.classList.add("dualtran-aitranslatedtext-replacemode");
    detached.textContent = "";
    const state = {
      displayMode: "google",
      googleBtnState: "success",
      nodesToClear: [],
      translatedTextNode: detached,
    };
    return {
      parent,
      detached,
      _el: parent,
      _st: () => state,
      get translatedTextNode() { return state.translatedTextNode; },
      translationStatus: "translating",
      classList: { remove: () => {} },
      style: {},
      setAttribute: () => {},
    };
  }

  it("replaceOriginal: a DETACHED registry span is healed — live span re-created under the block element, registry ref repaired", () => {
    const btnAi = makeGhostBtnAi();
    applyAiResult(btnAi, { translatedText: "AI translation" });
    // 活 DOM 里出现带文的 replacemode span（等待/显示都能看到它）
    const live = btnAi.parent.querySelector(".dualtran-aitranslatedtext-replacemode");
    expect(live).toBeTruthy();
    expect(live.textContent).toBe("AI translation");
    // 注册表引用被修复到活节点；幽灵保持脱连、未被写入
    expect(btnAi._st().translatedTextNode).toBe(live);
    expect(btnAi._st().translatedTextNode.isConnected).toBe(true);
    expect(btnAi.detached.isConnected).toBe(false);
    expect(btnAi.detached.textContent).toBe("");
  });

  it("replaceOriginal: a healthy live span is reused as-is (heal is a no-op)", () => {
    const btnAi = makeGhostBtnAi();
    const live = document.createElement("span");
    live.classList.add("dualtran-aitranslatedtext-replacemode");
    btnAi.parent.appendChild(live);
    btnAi._st().translatedTextNode = live;
    const childrenBefore = btnAi.parent.childElementCount;
    applyAiResult(btnAi, { translatedText: "Bonjour" });
    expect(live.textContent).toBe("Bonjour");
    expect(btnAi.parent.childElementCount).toBe(childrenBefore); // 未新建节点
    expect(btnAi._st().translatedTextNode).toBe(live);
  });
});

/**
 * Dual-span registry invariant (regression): in newLine mode the block state's
 * `translatedTextNode` is the GOOGLE span (pageTranslator keeps that alias for
 * backward compat). The AI error state used to write its message there, so a
 * failed AI attempt destroyed the Google translation and left "No response from
 * AI provider" visible underneath the sentence even after a successful retry.
 */
function makeDualSpanBtnAi() {
  const googleSpan = document.createElement("span");
  googleSpan.textContent = "谷歌译文";
  googleSpan.style.display = "block";
  const aiSpan = document.createElement("span");
  aiSpan.style.display = "none";
  return {
    googleSpan,
    aiSpan,
    translatedTextNode: googleSpan,
    translationStatus: "translating",
    translationId: "t1",
    _st: () => ({ displayMode: "google" }),
    classList: { remove: () => {} },
    style: {},
    setAttribute: () => {},
  };
}

describe("AI error text stays on the AI channel", () => {
  it("writes the error into aiSpan, not over the Google translation", () => {
    const btnAi = makeDualSpanBtnAi();
    applyAiErrorState(btnAi, { errorText: "No response from AI provider", titleText: null });
    expect(btnAi.aiSpan.textContent).toBe("No response from AI provider");
    expect(btnAi.googleSpan.textContent).toBe("谷歌译文");
  });

  it("a successful retry replaces the error and leaves no error text behind", () => {
    const btnAi = makeDualSpanBtnAi();
    applyAiErrorState(btnAi, { errorText: "No response from AI provider", titleText: null });
    applyAiSuccessState(btnAi, { translatedText: "敏捷的棕色狐狸跳过了懒狗。" });
    expect(btnAi.aiSpan.textContent).toBe("敏捷的棕色狐狸跳过了懒狗。");
    expect(btnAi.googleSpan.textContent).toBe("谷歌译文");
    expect(btnAi.googleSpan.textContent).not.toContain("No response");
  });
});
