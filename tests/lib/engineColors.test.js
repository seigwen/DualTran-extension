/**
 * Engine color single source — Google = blue, AI = violet.
 *
 * The palette is what every engine-scoped surface must paint: buttons,
 * translated text defaults, block loading spinners, block error glyphs.
 * These cells are the literal anchor — when the palette changes, this file
 * changes with it and every surface parity cell in the suite goes red until
 * the surface follows.
 */

import { describe, expect, it } from "vitest";
import {
  AI_ENGINE_COLORS,
  ENGINE_COLORS,
  GOOGLE_ENGINE_COLORS,
  engineColorToRgb,
} from "../../src/lib/engineColors.js";

describe("engineColors", () => {
  it("locks the palette: Google blue #1d4ed8, AI violet #7c3aed", () => {
    expect(GOOGLE_ENGINE_COLORS).toEqual({
      text: "#1d4ed8",
      tint: "#eff6ff",
      border: "#bfdbfe",
    });
    expect(AI_ENGINE_COLORS).toEqual({
      text: "#7c3aed",
      tint: "#f5f3ff",
      border: "#ddd6fe",
    });
  });

  it("keys the palette by the engine/type tokens the surfaces use", () => {
    expect(ENGINE_COLORS.google).toBe(GOOGLE_ENGINE_COLORS);
    expect(ENGINE_COLORS.ai).toBe(AI_ENGINE_COLORS);
    expect(Object.keys(ENGINE_COLORS).sort()).toEqual(["ai", "google"]);
  });

  it("is frozen — a surface cannot mutate the shared palette", () => {
    expect(Object.isFrozen(ENGINE_COLORS)).toBe(true);
    expect(Object.isFrozen(GOOGLE_ENGINE_COLORS)).toBe(true);
    expect(Object.isFrozen(AI_ENGINE_COLORS)).toBe(true);
    expect(() => {
      GOOGLE_ENGINE_COLORS.text = "#16a34a";
    }).toThrow(TypeError);
  });

  it("normalizes a hex color to the rgb() form the DOM serializes inline styles into", () => {
    expect(engineColorToRgb("#1d4ed8")).toBe("rgb(29, 78, 216)");
    expect(engineColorToRgb("#7c3aed")).toBe("rgb(124, 58, 237)");
    expect(engineColorToRgb("1d4ed8")).toBe("rgb(29, 78, 216)");
  });
});
