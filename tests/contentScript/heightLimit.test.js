/**
 * Unit tests for height-limit release scope on translated ancestors.
 *
 * Locks the two safety stops (scroll containers and viewport-height app
 * shells) plus the positive path (clamped / overflowing ancestors still get
 * unlimit-height classes).
 */

import { beforeEach, describe, expect, it } from "vitest";
import { releaseAncestorHeightLimits } from "../../src/contentScript/heightLimit.js";

function setRectHeight(el, height) {
  el.getBoundingClientRect = () => ({
    x: 0,
    y: 0,
    width: 1200,
    height,
    top: 0,
    left: 0,
    right: 1200,
    bottom: height,
    toJSON() {},
  });
}

function setBox(el, { scrollHeight, clientHeight }) {
  Object.defineProperty(el, "scrollHeight", { value: scrollHeight, configurable: true });
  Object.defineProperty(el, "clientHeight", { value: clientHeight, configurable: true });
}

function appendTranslated(parent) {
  const host = document.createElement("p");
  const textNode = document.createTextNode("Source text");
  const translatedElement = document.createElement("translated");
  host.appendChild(textNode);
  host.appendChild(translatedElement);
  parent.appendChild(host);
  return translatedElement;
}

describe("releaseAncestorHeightLimits", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("does not class a scroll container or its ancestors", () => {
    const root = document.createElement("div");
    const scroller = document.createElement("div");
    scroller.style.overflowY = "auto";
    setRectHeight(scroller, 660);
    setBox(scroller, { scrollHeight: 2000, clientHeight: 660 });
    root.appendChild(scroller);
    document.body.appendChild(root);
    const translatedElement = appendTranslated(scroller);
    const host = translatedElement.parentNode;
    host.style.maxHeight = "20px";

    releaseAncestorHeightLimits(translatedElement, 720);

    expect(host.classList.contains("unlimit-height")).toBe(true);
    expect(scroller.classList.contains("unlimit-height")).toBe(false);
    expect(root.classList.contains("unlimit-height")).toBe(false);
  });

  it("releases an overflowing ancestor but stops at the viewport-height shell", () => {
    const root = document.createElement("div");
    const shell = document.createElement("div");
    shell.style.overflowY = "clip";
    setRectHeight(shell, 720);
    setBox(shell, { scrollHeight: 4000, clientHeight: 720 });
    const section = document.createElement("section");
    setRectHeight(section, 300);
    setBox(section, { scrollHeight: 420, clientHeight: 300 });
    shell.appendChild(section);
    root.appendChild(shell);
    document.body.appendChild(root);
    const translatedElement = appendTranslated(section);

    releaseAncestorHeightLimits(translatedElement, 720);

    expect(section.classList.contains("unlimit-height")).toBe(true);
    expect(section.classList.contains("unlimit-height-2")).toBe(true);
    expect(shell.classList.contains("unlimit-height")).toBe(false);
    expect(root.classList.contains("unlimit-height")).toBe(false);
  });

  it("treats a shell within 2px of the viewport as viewport-filling", () => {
    const shell = document.createElement("div");
    setRectHeight(shell, 722);
    setBox(shell, { scrollHeight: 4000, clientHeight: 722 });
    document.body.appendChild(shell);
    const translatedElement = appendTranslated(shell);

    releaseAncestorHeightLimits(translatedElement, 720);

    expect(shell.classList.contains("unlimit-height")).toBe(false);
  });

  it("releases a line-clamped ancestor", () => {
    const card = document.createElement("div");
    card.style.setProperty("-webkit-line-clamp", "3");
    document.body.appendChild(card);
    const translatedElement = appendTranslated(card);

    releaseAncestorHeightLimits(translatedElement, 720);

    expect(card.classList.contains("unlimit-height")).toBe(true);
    expect(card.classList.contains("unlimit-height-2")).toBe(true);
  });

  it("releases an ancestor with overflow-hidden overflowing content", () => {
    const card = document.createElement("div");
    card.style.overflowY = "hidden";
    setRectHeight(card, 120);
    setBox(card, { scrollHeight: 180, clientHeight: 120 });
    document.body.appendChild(card);
    const translatedElement = appendTranslated(card);

    releaseAncestorHeightLimits(translatedElement, 720);

    expect(card.classList.contains("unlimit-height")).toBe(true);
  });

  it("leaves auto-height ancestors untouched and stops before body", () => {
    const article = document.createElement("article");
    setRectHeight(article, 260);
    setBox(article, { scrollHeight: 260, clientHeight: 260 });
    document.body.appendChild(article);
    const translatedElement = appendTranslated(article);

    releaseAncestorHeightLimits(translatedElement, 720);

    expect(translatedElement.parentNode.classList.contains("unlimit-height")).toBe(false);
    expect(article.classList.contains("unlimit-height")).toBe(false);
    expect(document.body.classList.contains("unlimit-height")).toBe(false);
    expect(document.documentElement.classList.contains("unlimit-height")).toBe(false);
  });

  it("ignores a translated element without a parent", () => {
    const translatedElement = document.createElement("translated");
    expect(() => releaseAncestorHeightLimits(translatedElement, 720)).not.toThrow();
  });
});
