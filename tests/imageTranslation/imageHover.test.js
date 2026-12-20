import { afterEach, describe, expect, it, vi } from "vitest";
import {
  findHoveredImage,
  setImageHoverHandler,
  tryTranslateHoveredImage,
} from "../../src/contentScript/imageTranslation/imageHover.js";

function makeImg(w, h) {
  const img = { tagName: "IMG", naturalWidth: w, naturalHeight: h };
  return img;
}

afterEach(() => {
  setImageHoverHandler(null);
});

describe("imageTranslation hover shortcut", () => {
  it("finds the hovered image or its closest image ancestor when large enough", () => {
    const large = makeImg(150, 150);
    const small = makeImg(90, 120);
    expect(findHoveredImage([{ tagName: "BODY" }, large], 100)).toBe(large);
    expect(findHoveredImage([{ tagName: "BODY" }, small], 100)).toBeNull();
    const wrapper = { tagName: "DIV", closest: () => large };
    expect(findHoveredImage([wrapper], 100)).toBe(large);
    const textSpan = { tagName: "SPAN", closest: () => null };
    expect(findHoveredImage([{ tagName: "BODY" }, textSpan], 100)).toBeNull();
    expect(findHoveredImage([], 100)).toBeNull();
    expect(findHoveredImage(null, 100)).toBeNull();
  });

  it("routes the gesture only while a handler is registered", () => {
    const large = makeImg(150, 150);
    expect(tryTranslateHoveredImage([large])).toBe(false);
    const handler = vi.fn(() => true);
    setImageHoverHandler(handler);
    expect(tryTranslateHoveredImage([large])).toBe(true);
    expect(handler).toHaveBeenCalledWith([large]);

    setImageHoverHandler(() => {
      throw new Error("boom");
    });
    expect(tryTranslateHoveredImage([large])).toBe(false);
    setImageHoverHandler(() => false);
    expect(tryTranslateHoveredImage([large])).toBe(false);
  });
});
