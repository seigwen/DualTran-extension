/**
 * AI / Google span toggles on the bilingual line-break layouts.
 *
 * Block-form blocks keep the historical "block" span display; inline-form
 * blocks (smart short paragraphs / flex anchors) must keep spans "inline" or
 * they break the same-line layout. The container is always <translated>
 * (resolved through the layout box), and a hidden container is re-shown as
 * "inline".
 */

import { beforeEach, describe, expect, it } from "vitest";
import {
  applyAiTranslatingState,
  applyShowAiOnlyState,
  switchToAiDisplay,
} from "../../src/contentScript/aiUiState.js";
import {
  prepareTranslatedLayout,
} from "../../src/contentScript/translatedLayout.js";

function buildBlock({ inline }) {
  const translated = document.createElement("translated");
  const googleSpan = document.createElement("span");
  googleSpan.className = "dualtran-google";
  googleSpan.textContent = "Google译文";
  const aiSpan = document.createElement("span");
  aiSpan.className = "dualtran-ai";
  aiSpan.textContent = "";
  translated.appendChild(googleSpan);
  translated.appendChild(aiSpan);
  document.body.appendChild(translated);
  prepareTranslatedLayout(translated, { inline });

  const state = { displayMode: "google", googleBtnState: "idle" };
  const btnAi = {
    _el: translated,
    _st: () => state,
    googleSpan,
    aiSpan,
    translatedTextNode: googleSpan,
    translationStatus: "",
    translationId: "",
    classList: { remove: () => {}, add: () => {}, contains: () => false },
    style: {},
    setAttribute: () => {},
  };
  return { translated, googleSpan, aiSpan, state, btnAi };
}

describe("bilingual layout — AI state switches", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("inline layout: switchToAiDisplay re-shows the container as inline and keeps spans inline", () => {
    const { translated, googleSpan, aiSpan, btnAi } = buildBlock({ inline: true });
    translated.style.display = "none";

    switchToAiDisplay(btnAi);

    expect(translated.style.display).toBe("inline");
    expect(aiSpan.style.display).toBe("inline");
    expect(googleSpan.style.display).toBe("none");
    expect(btnAi._st().displayMode).toBe("ai");
  });

  it("inline layout: applyShowAiOnlyState re-shows the container as inline", () => {
    const { translated, googleSpan, aiSpan, btnAi } = buildBlock({ inline: true });
    translated.style.display = "none";

    applyShowAiOnlyState(btnAi);

    expect(translated.style.display).toBe("inline");
    expect(aiSpan.style.display).toBe("inline");
    expect(googleSpan.style.display).toBe("none");
  });

  it("inline layout: applyAiTranslatingState writes AI text, shows aiSpan inline and re-shows the container", () => {
    const { translated, googleSpan, aiSpan, btnAi } = buildBlock({ inline: true });
    translated.style.display = "none";

    applyAiTranslatingState(btnAi, { translatedText: "AI stream chunk" });

    expect(translated.style.display).toBe("inline");
    expect(aiSpan.textContent).toBe("AI stream chunk");
    expect(aiSpan.style.display).toBe("inline");
    expect(googleSpan.style.display).toBe("none");
    expect(btnAi._st().displayMode).toBe("ai");
  });

  it("block layout: span display stays block (historical behavior)", () => {
    const { translated, googleSpan, aiSpan, btnAi } = buildBlock({ inline: false });
    translated.style.display = "none";

    switchToAiDisplay(btnAi);

    expect(translated.style.display).toBe("inline");
    expect(aiSpan.style.display).toBe("block");
    expect(googleSpan.style.display).toBe("none");
  });
});
