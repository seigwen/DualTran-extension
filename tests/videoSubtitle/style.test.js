import { describe, expect, it } from "vitest";
import {
  DEFAULT_VIDEO_SUBTITLE_STYLE,
  VIDEO_SUBTITLE_WINDOW_LIMITS,
  buildSubtitleCssVariables,
  computeBaseFontSize,
  computeDraggedWindowPosition,
  fontFamilyValue,
  getTextShadowValue,
  hexToRgba,
  normalizeVideoSubtitleStyle,
  normalizeVideoSubtitleWindowPosition,
  resolveDisplayMode,
  resolveSubtitleWindowCss,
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

describe("videoSubtitle style — draggable window position (P3)", () => {
  it("returns null for unset or malformed positions and clamps stored values", () => {
    expect(normalizeVideoSubtitleWindowPosition(null)).toBeNull();
    expect(normalizeVideoSubtitleWindowPosition(undefined)).toBeNull();
    expect(normalizeVideoSubtitleWindowPosition("left")).toBeNull();
    expect(normalizeVideoSubtitleWindowPosition({ leftPct: "x", bottomPct: 5 })).toBeNull();
    expect(normalizeVideoSubtitleWindowPosition({ leftPct: 5 })).toBeNull();
    expect(normalizeVideoSubtitleWindowPosition({ leftPct: 999, bottomPct: -4 })).toEqual({
      leftPct: VIDEO_SUBTITLE_WINDOW_LIMITS.maxLeftPct,
      bottomPct: 0,
    });
    expect(normalizeVideoSubtitleWindowPosition({ leftPct: 3.333, bottomPct: 12.555 })).toEqual({
      leftPct: 3.33,
      bottomPct: 12.56,
    });
  });

  it("resolves default CSS when no position is stored", () => {
    expect(resolveSubtitleWindowCss(null)).toEqual({ left: "5%", bottom: "8%" });
    expect(resolveSubtitleWindowCss({ leftPct: 2, bottomPct: 20 })).toEqual({ left: "2%", bottom: "20%" });
    expect(resolveSubtitleWindowCss({ leftPct: 50, bottomPct: 200 })).toEqual({
      left: `${VIDEO_SUBTITLE_WINDOW_LIMITS.maxLeftPct}%`,
      bottom: `${VIDEO_SUBTITLE_WINDOW_LIMITS.maxBottomPct}%`,
    });
  });

  it("converts pointer drag deltas into clamped percentage positions", () => {
    const moved = computeDraggedWindowPosition({
      startLeftPct: 5,
      startBottomPct: 8,
      deltaX: -50,
      deltaY: -100,
      playerWidth: 1000,
      playerHeight: 500,
    });
    expect(moved.leftPct).toBe(0);
    expect(moved.bottomPct).toBe(28);

    const clamped = computeDraggedWindowPosition({
      startLeftPct: 5,
      startBottomPct: 80,
      deltaX: 500,
      deltaY: -500,
      playerWidth: 1000,
      playerHeight: 500,
    });
    expect(clamped).toEqual({
      leftPct: VIDEO_SUBTITLE_WINDOW_LIMITS.maxLeftPct,
      bottomPct: VIDEO_SUBTITLE_WINDOW_LIMITS.maxBottomPct,
    });

    expect(
      computeDraggedWindowPosition({
        startLeftPct: 4,
        startBottomPct: 10,
        deltaX: 100,
        deltaY: 0,
        playerWidth: 0,
        playerHeight: 0,
      })
    ).toEqual({ leftPct: 4, bottomPct: 10 });
  });
});
