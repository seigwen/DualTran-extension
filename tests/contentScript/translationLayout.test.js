/**
 * Unit tests for translation block layout relocation.
 *
 * A <translated> element inserted into a horizontal flex/grid container is
 * laid out as a flex/grid item and squeezed into the row's leftover width.
 * These tests lock the relocation rule (move after the offending container
 * until a safe block / vertical-flex ancestor is reached) plus the safety
 * boundaries: vertical flex is untouched, block parents are untouched, tiny
 * icon/avatar boxes are untouched, order is preserved, and source typography
 * is carried over.
 */

import { beforeEach, describe, expect, it } from "vitest";
import { relocateTranslatedElementForLayout } from "../../src/contentScript/translationLayout.js";

function setRect(el, { width, height }) {
  el.getBoundingClientRect = () => ({
    x: 0,
    y: 0,
    width,
    height,
    top: 0,
    left: 0,
    right: width,
    bottom: height,
    toJSON() {},
  });
}

function buildRowWithTranslation({
  display = "flex",
  flexDirection = "",
  wrapperStyle = "",
  rowStyle = "",
} = {}) {
  const wrapper = document.createElement("div");
  wrapper.style.cssText = wrapperStyle;
  const row = document.createElement("div");
  const declarations = [`display: ${display}`];
  if (flexDirection) declarations.push(`flex-direction: ${flexDirection}`);
  if (rowStyle) declarations.push(rowStyle);
  row.style.cssText = declarations.join("; ");
  const text = document.createElement("span");
  text.textContent = "Source label";
  const translated = document.createElement("translated");
  translated.textContent = "译文";
  row.appendChild(text);
  row.appendChild(translated);
  wrapper.appendChild(row);
  document.body.appendChild(wrapper);
  return { wrapper, row, translated };
}

describe("relocateTranslatedElementForLayout", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
    document.body.removeAttribute("style");
  });

  it("moves a translation out of a horizontal flex row into the surrounding block", () => {
    const { wrapper, row, translated } = buildRowWithTranslation({
      display: "flex",
      flexDirection: "row",
    });

    expect(relocateTranslatedElementForLayout(translated)).toBe(true);

    expect(row.contains(translated)).toBe(false);
    expect(translated.parentElement).toBe(wrapper);
    expect(wrapper.children[0]).toBe(row);
    expect(wrapper.children[1]).toBe(translated);
  });

  it("treats inline-flex without an explicit direction as a row container", () => {
    const { wrapper, row, translated } = buildRowWithTranslation({
      display: "inline-flex",
    });

    expect(relocateTranslatedElementForLayout(translated)).toBe(true);
    expect(row.contains(translated)).toBe(false);
    expect(translated.parentElement).toBe(wrapper);
  });

  it("does not move a translation out of a vertical flex container", () => {
    const { row, translated } = buildRowWithTranslation({
      display: "flex",
      flexDirection: "column",
    });

    expect(relocateTranslatedElementForLayout(translated)).toBe(false);
    expect(translated.parentElement).toBe(row);
  });

  it("does not move a translation inside an ordinary block parent", () => {
    const p = document.createElement("p");
    const translated = document.createElement("translated");
    p.appendChild(translated);
    document.body.appendChild(p);

    expect(relocateTranslatedElementForLayout(translated)).toBe(false);
    expect(translated.parentElement).toBe(p);
  });

  it("climbs nested horizontal flex containers until a safe block ancestor", () => {
    const wrapper = document.createElement("div");
    const outerRow = document.createElement("div");
    outerRow.style.display = "flex";
    outerRow.style.flexDirection = "row";
    const innerRow = document.createElement("div");
    innerRow.style.display = "flex";
    innerRow.style.flexDirection = "row";
    const translated = document.createElement("translated");
    innerRow.appendChild(translated);
    outerRow.appendChild(innerRow);
    wrapper.appendChild(outerRow);
    document.body.appendChild(wrapper);

    expect(relocateTranslatedElementForLayout(translated)).toBe(true);
    expect(translated.parentElement).toBe(wrapper);
    expect(wrapper.children[0]).toBe(outerRow);
    expect(wrapper.children[1]).toBe(translated);
  });

  it("climbs through a display:contents ancestor and a flex row above it", () => {
    const wrapper = document.createElement("div");
    const contents = document.createElement("div");
    contents.style.display = "contents";
    const row = document.createElement("div");
    row.style.display = "flex";
    row.style.flexDirection = "row";
    const translated = document.createElement("translated");
    row.appendChild(translated);
    contents.appendChild(row);
    wrapper.appendChild(contents);
    document.body.appendChild(wrapper);

    expect(relocateTranslatedElementForLayout(translated)).toBe(true);
    expect(translated.parentElement).toBe(wrapper);
    expect(wrapper.children[1]).toBe(translated);
  });

  it("moves a translation out of a grid container", () => {
    const wrapper = document.createElement("div");
    const grid = document.createElement("div");
    grid.style.display = "grid";
    const translated = document.createElement("translated");
    grid.appendChild(translated);
    wrapper.appendChild(grid);
    document.body.appendChild(wrapper);

    expect(relocateTranslatedElementForLayout(translated)).toBe(true);
    expect(grid.contains(translated)).toBe(false);
    expect(translated.parentElement).toBe(wrapper);
  });

  it("preserves the relative order of multiple translations moved after the same row", () => {
    const wrapper = document.createElement("div");
    const row = document.createElement("div");
    row.style.display = "flex";
    row.style.flexDirection = "row";
    const first = document.createElement("translated");
    first.textContent = "first";
    const second = document.createElement("translated");
    second.textContent = "second";
    row.appendChild(first);
    row.appendChild(second);
    wrapper.appendChild(row);
    document.body.appendChild(wrapper);

    relocateTranslatedElementForLayout(first);
    relocateTranslatedElementForLayout(second);

    expect(wrapper.children.length).toBe(3);
    expect(wrapper.children[1]).toBe(first);
    expect(wrapper.children[2]).toBe(second);
  });

  it("carries source typography over but does not copy text-align or padding", () => {
    const { translated } = buildRowWithTranslation({
      display: "flex",
      flexDirection: "row",
      rowStyle: [
        "font-size: 12px",
        "font-weight: 700",
        "line-height: 18px",
        "text-align: center",
        "padding-left: 9px",
        "padding-right: 11px",
      ].join("; "),
    });

    expect(relocateTranslatedElementForLayout(translated)).toBe(true);
    expect(translated.style.fontSize).toBe("12px");
    expect(translated.style.fontWeight).toBe("700");
    expect(translated.style.lineHeight).toBe("18px");
    expect(translated.style.textAlign).toBe("");
    expect(translated.style.paddingLeft).toBe("");
    expect(translated.style.paddingRight).toBe("");
  });

  it("leaves translations inside tiny fixed icon/avatar boxes untouched", () => {
    const { row, translated } = buildRowWithTranslation({
      display: "flex",
      flexDirection: "row",
    });
    setRect(row, { width: 24, height: 24 });

    expect(relocateTranslatedElementForLayout(translated)).toBe(false);
    expect(translated.parentElement).toBe(row);
  });

  it("returns false safely for null or parentless elements", () => {
    expect(relocateTranslatedElementForLayout(null)).toBe(false);
    const orphan = document.createElement("translated");
    expect(relocateTranslatedElementForLayout(orphan)).toBe(false);
  });

  it("does not move a translation out of the body element", () => {
    document.body.style.display = "flex";
    document.body.style.flexDirection = "row";
    const translated = document.createElement("translated");
    document.body.appendChild(translated);

    expect(relocateTranslatedElementForLayout(translated)).toBe(false);
    expect(translated.parentElement).toBe(document.body);
  });
});
