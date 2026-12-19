import { describe, expect, it } from "vitest";
import {
  DEFAULT_VIDEO_SUBTITLE_STYLE,
  buildSubtitleCssVariables,
  computeBaseFontSize,
  fontFamilyValue,
  getTextShadowValue,
  hexToRgba,
  normalizeVideoSubtitleStyle,
  resolveDisplayMode,
  resolveTranslationPosition,
  resolveVideoSubtitleService,
} from "../../src/core/videoSubtitle/style.js";

describe("videoSubtitle style — defaults and normalization", () => {
  it("falls back to the Immersive Translate defaults on empty input", () => {
    expect(normalizeVideoSubtitleStyle(undefined)).toEqual(DEFAULT_VIDEO_SUBTITLE_STYLE);
    expect(DEFAULT_VIDEO_SUBTITLE_STYLE).toMatchObject({
      backgroundColor: "#080808",
      backgroundOpacity: 75,
      sourceTextColor: "#FFFFFF",
      translationTextColor: "#FFFFFF",
      sourceFontSize: 100,
      sourceFontWeight: "400",
      textShadowType: "shadow",
    });
  });

  it("clamps sizes and opacity, validates enums and colors", () => {
    const style = normalizeVideoSubtitleStyle({
      sourceFontSize: 999,
      translationFontSize: 1,
      backgroundOpacity: -5,
      sourceFontWeight: "999",
      sourceFontFamily: "comic-sans",
      textShadowType: "neon",
      sourceTextColor: "red",
      backgroundColor: "#abcdef",
    });
    expect(style.sourceFontSize).toBe(200);
    expect(style.translationFontSize).toBe(50);
    expect(style.backgroundOpacity).toBe(0);
    expect(style.sourceFontWeight).toBe("400");
    expect(style.sourceFontFamily).toBe("none");
    expect(style.textShadowType).toBe("shadow");
    expect(style.sourceTextColor).toBe("#FFFFFF");
    expect(style.backgroundColor).toBe("#ABCDEF");
  });
});

describe("videoSubtitle style — resolution helpers", () => {
  it("maps display modes including the page-translation inherit mapping", () => {
    expect(resolveDisplayMode("dual")).toBe("dual");
    expect(resolveDisplayMode("translation")).toBe("translation");
    expect(resolveDisplayMode("inherit", "newLine")).toBe("dual");
    expect(resolveDisplayMode("inherit", "replaceOriginal")).toBe("translation");
    expect(resolveDisplayMode(undefined)).toBe("dual");
  });

  it("normalizes position and service values", () => {
    expect(resolveTranslationPosition("top")).toBe("top");
    expect(resolveTranslationPosition("bottom")).toBe("bottom");
    expect(resolveTranslationPosition("sideways")).toBe("bottom");
    expect(resolveVideoSubtitleService("ai")).toBe("ai");
    expect(resolveVideoSubtitleService("google")).toBe("google");
    expect(resolveVideoSubtitleService("deepl")).toBe("google");
  });
});

describe("videoSubtitle style — css values", () => {
  it("converts hex + opacity to rgba", () => {
    expect(hexToRgba("#080808", 75)).toBe("rgba(8, 8, 8, 0.75)");
    expect(hexToRgba("#ffffff", 100)).toBe("rgba(255, 255, 255, 1)");
    expect(hexToRgba("#000000", 150)).toBe("rgba(0, 0, 0, 1)");
  });

  it("maps font families and text shadow presets", () => {
    expect(fontFamilyValue("none")).toBe("inherit");
    expect(fontFamilyValue("serif")).toContain("serif");
    expect(fontFamilyValue("monospace")).toContain("monospace");
    expect(getTextShadowValue("none")).toBe("none");
    expect(getTextShadowValue("shadow")).toContain("rgba");
    expect(getTextShadowValue("outline")).toContain("-1px -1px 0 #000");
    expect(getTextShadowValue("raised")).not.toBe(getTextShadowValue("depressed"));
  });

  it("computes the base font size from the player height within 14-32px", () => {
    expect(computeBaseFontSize(0)).toBe(20);
    expect(computeBaseFontSize(200)).toBe(14);
    expect(computeBaseFontSize(720)).toBe(22);
    expect(computeBaseFontSize(2000)).toBe(32);
  });

  it("builds the overlay CSS variable map", () => {
    const vars = buildSubtitleCssVariables({ ...DEFAULT_VIDEO_SUBTITLE_STYLE, sourceFontSize: 150, translationTextColor: "#ff0" }, 20);
    expect(vars["--dt-sub-bg"]).toBe("rgba(8, 8, 8, 0.75)");
    expect(vars["--dt-sub-source-size"]).toBe("30px");
    expect(vars["--dt-sub-translation-color"]).toBe("#FFFFFF");
    expect(vars["--dt-sub-text-shadow"]).toContain("rgba");
    expect(vars["--dt-sub-source-family"]).toBe("inherit");
  });

  it("ignores invalid style input without throwing", () => {
    expect(() => normalizeVideoSubtitleStyle("not an object")).not.toThrow();
    expect(() => buildSubtitleCssVariables(null, 0)).not.toThrow();
  });
});
