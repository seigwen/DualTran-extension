/**
 * Unit tests for the <translated> bilingual line-break DOM helper.
 *
 * Block form: <translated data-dualtran-layout="block"> contains a first-child
 * <br class="dualtran-layout-br"> followed by a <span class="dualtran-layout-box">
 * (display:inline-block; margin:8px 0; padding:0) that hosts the engine spans.
 *
 * Inline form: <translated data-dualtran-layout="inline"> contains a gap span
 * with two NBSP chars followed by an inline box (display:inline, no margin).
 */

import { beforeEach, describe, expect, it } from "vitest";
import {
  getOrCreateEngineSpans,
  getTranslatedContainerForSpan,
  getTranslatedLayoutBox,
  hideTranslatedElement,
  prepareTranslatedLayout,
  setEngineSpanVisible,
  showTranslatedElement,
} from "../../src/contentScript/translatedLayout.js";

function createFlatBlock() {
  const translated = document.createElement("translated");
  const google = document.createElement("span");
  google.className = "dualtran-google";
  google.textContent = "Google译文";
  const ai = document.createElement("span");
  ai.className = "dualtran-ai";
  ai.textContent = "AI译文";
  ai.style.display = "none";
  translated.appendChild(google);
  translated.appendChild(ai);
  document.body.appendChild(translated);
  return { translated, google, ai };
}

describe("prepareTranslatedLayout — block form", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("creates <br> + inline-block box with 8px vertical margins and no padding", () => {
    const translated = document.createElement("translated");
    document.body.appendChild(translated);

    const box = prepareTranslatedLayout(translated, { inline: false });

    expect(translated.dataset.dualtranLayout).toBe("block");
    expect(translated.children).toHaveLength(2);
    expect(translated.children[0].className).toBe("dualtran-layout-br");
    expect(translated.children[0].tagName.toLowerCase()).toBe("br");
    expect(translated.children[1]).toBe(box);
    expect(box.classList.contains("dualtran-layout-box")).toBe(true);
    expect(box.style.display).toBe("inline-block");
    expect(box.style.marginTop).toBe("8px");
    expect(box.style.marginBottom).toBe("8px");
    expect(parseFloat(box.style.marginLeft)).toBe(0);
    expect(parseFloat(box.style.marginRight)).toBe(0);
    expect(parseFloat(box.style.paddingTop)).toBe(0);
    expect(box.style.padding).toBe("0px");
    expect(translated.style.display).toBe("");
  });

  it("does not touch the outer display style", () => {
    const translated = document.createElement("translated");
    translated.style.display = "none";
    document.body.appendChild(translated);

    prepareTranslatedLayout(translated, { inline: false });

    expect(translated.style.display).toBe("none");
  });

  it("migrates legacy flat engine spans into the box, preserving node identity and text", () => {
    const { translated, google, ai } = createFlatBlock();

    const box = prepareTranslatedLayout(translated, { inline: false });

    expect(box.contains(google)).toBe(true);
    expect(box.contains(ai)).toBe(true);
    expect(getTranslatedLayoutBox(translated)).toBe(box);
    expect(translated.querySelector(".dualtran-google")).toBe(google);
    expect(translated.querySelector(".dualtran-ai")).toBe(ai);
    expect(google.textContent).toBe("Google译文");
    expect(translated.children[0].className).toBe("dualtran-layout-br");
    expect(translated.children[1]).toBe(box);
  });

  it("is idempotent", () => {
    const { translated, google, ai } = createFlatBlock();

    const box1 = prepareTranslatedLayout(translated, { inline: false });
    const box2 = prepareTranslatedLayout(translated, { inline: false });

    expect(box2).toBe(box1);
    expect(translated.children).toHaveLength(2);
    expect(box1.contains(google)).toBe(true);
    expect(box1.contains(ai)).toBe(true);
    expect(translated.querySelectorAll(".dualtran-layout-box")).toHaveLength(1);
    expect(translated.querySelectorAll(".dualtran-layout-br")).toHaveLength(1);
  });
});

describe("prepareTranslatedLayout — inline form", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("creates a two-NBSP gap span + inline box without <br> or margins", () => {
    const translated = document.createElement("translated");
    document.body.appendChild(translated);

    const box = prepareTranslatedLayout(translated, { inline: true });

    expect(translated.dataset.dualtranLayout).toBe("inline");
    expect(translated.children).toHaveLength(2);
    const gap = translated.children[0];
    expect(gap.classList.contains("dualtran-inline-gap")).toBe(true);
    expect(gap.textContent).toBe("\u00a0\u00a0");
    expect(gap.getAttribute("aria-hidden")).toBe("true");
    expect(translated.children[1]).toBe(box);
    expect(box.style.display).toBe("inline");
    expect(box.style.marginTop).toBe("");
    expect(box.style.marginBottom).toBe("");
    expect(parseFloat(box.style.marginLeft || "0")).toBe(0);
    expect(parseFloat(box.style.paddingTop || "0")).toBe(0);
    expect(translated.querySelector(".dualtran-layout-br")).toBeNull();
  });

  it("switches block → inline and inline → block in place, preserving engine spans", () => {
    const { translated, google, ai } = createFlatBlock();

    prepareTranslatedLayout(translated, { inline: false });
    prepareTranslatedLayout(translated, { inline: true });
    expect(translated.dataset.dualtranLayout).toBe("inline");
    expect(translated.querySelector(".dualtran-layout-br")).toBeNull();
    expect(translated.querySelector(".dualtran-inline-gap").textContent).toBe("\u00a0\u00a0");
    expect(google.parentElement.classList.contains("dualtran-layout-box")).toBe(true);
    expect(ai.parentElement.classList.contains("dualtran-layout-box")).toBe(true);

    const box = prepareTranslatedLayout(translated, { inline: false });
    expect(translated.dataset.dualtranLayout).toBe("block");
    expect(translated.querySelector(".dualtran-inline-gap")).toBeNull();
    expect(translated.children[0].className).toBe("dualtran-layout-br");
    expect(translated.children[1]).toBe(box);
    expect(box.style.display).toBe("inline-block");
    expect(box.style.marginTop).toBe("8px");
    expect(box.style.marginBottom).toBe("8px");
    expect(box.querySelector(".dualtran-google")).toBe(google);
    expect(box.querySelector(".dualtran-ai")).toBe(ai);
  });
});

describe("getOrCreateEngineSpans", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("creates google + hidden ai spans inside a box when the block is bare", () => {
    const translated = document.createElement("translated");
    document.body.appendChild(translated);

    const { googleSpan, aiSpan, box } = getOrCreateEngineSpans(translated);

    expect(box).toBe(getTranslatedLayoutBox(translated));
    expect(googleSpan.className).toBe("dualtran-google");
    expect(aiSpan.className).toBe("dualtran-ai");
    expect(aiSpan.style.display).toBe("none");
    expect(googleSpan.parentElement).toBe(box);
    expect(aiSpan.parentElement).toBe(box);
  });

  it("reuses existing spans (flat or boxed) without duplicating", () => {
    const { translated, google, ai } = createFlatBlock();

    const first = getOrCreateEngineSpans(translated);
    const second = getOrCreateEngineSpans(translated);

    expect(first.googleSpan).toBe(google);
    expect(first.aiSpan).toBe(ai);
    expect(second.googleSpan).toBe(google);
    expect(second.aiSpan).toBe(ai);
    expect(translated.querySelectorAll(".dualtran-google")).toHaveLength(1);
    expect(translated.querySelectorAll(".dualtran-ai")).toHaveLength(1);
  });
});

describe("container + visibility helpers", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("getTranslatedContainerForSpan returns the enclosing <translated> through the box", () => {
    const { translated, google } = createFlatBlock();
    prepareTranslatedLayout(translated, { inline: false });

    expect(getTranslatedContainerForSpan(google)).toBe(translated);
    expect(getTranslatedContainerForSpan(null)).toBeNull();
  });

  it("showTranslatedElement / hideTranslatedElement set inline / none", () => {
    const translated = document.createElement("translated");
    document.body.appendChild(translated);

    showTranslatedElement(translated);
    expect(translated.style.display).toBe("inline");
    hideTranslatedElement(translated);
    expect(translated.style.display).toBe("none");
  });

  it("setEngineSpanVisible uses block for block layout, inline for inline layout, none when hidden", () => {
    const { translated, google, ai } = createFlatBlock();

    prepareTranslatedLayout(translated, { inline: false });
    setEngineSpanVisible(google, true, translated);
    expect(google.style.display).toBe("block");

    prepareTranslatedLayout(translated, { inline: true });
    setEngineSpanVisible(google, true, translated);
    expect(google.style.display).toBe("inline");

    setEngineSpanVisible(ai, true, translated);
    expect(ai.style.display).toBe("inline");

    setEngineSpanVisible(ai, false, translated);
    expect(ai.style.display).toBe("none");
  });

  it("setEngineSpanVisible infers the layout from the closest <translated> when not passed", () => {
    const { translated, google } = createFlatBlock();
    prepareTranslatedLayout(translated, { inline: true });

    setEngineSpanVisible(google, true);
    expect(google.style.display).toBe("inline");
  });

  it("setEngineSpanVisible defaults to block for legacy flat markup without layout metadata", () => {
    const { google } = createFlatBlock();
    setEngineSpanVisible(google, true);
    expect(google.style.display).toBe("block");
  });
});
