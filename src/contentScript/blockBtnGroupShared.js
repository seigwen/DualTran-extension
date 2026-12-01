/**
 * Shared spec for the block-level paragraph button group (#57 family).
 *
 * Single source for the three-button palette (Original | Google | AI) used
 * by the surfaces that render the row for a paragraph:
 *   - the singleton hover / badge-popover group (singletonBtnGroup.js —
 *     re-exports BTN_COLORS so the existing import paths in tests keep
 *     working),
 *   - the always-visible inline three-button row (blockBtnGroupBadge.js).
 *
 * Colors are applied as JS inline styles (same #65 convention as the
 * floating group's BUTTON_STYLES); the panel twin (panelShared.js
 * PANEL_BTN_COLORS) stays locked verbatim by its cross-surface parity test.
 * The engine values themselves come from the one palette module
 * (lib/engineColors.js) that the spinners / error glyphs / text defaults read.
 */

import { ENGINE_COLORS } from "../lib/engineColors.js";

const BTN_COLORS = {
  original: {
    active: { color: "#ffffff", background: "#374151", borderColor: "#374151" },
    inactive: { color: "#6b7280", background: "#f3f4f6", borderColor: "#d1d5db" },
  },
  google: {
    active: { color: "#ffffff", background: ENGINE_COLORS.google.text, borderColor: ENGINE_COLORS.google.text },
    inactive: { color: ENGINE_COLORS.google.text, background: ENGINE_COLORS.google.tint, borderColor: ENGINE_COLORS.google.border },
  },
  ai: {
    active: { color: "#ffffff", background: ENGINE_COLORS.ai.text, borderColor: ENGINE_COLORS.ai.text },
    inactive: { color: ENGINE_COLORS.ai.text, background: ENGINE_COLORS.ai.tint, borderColor: ENGINE_COLORS.ai.border },
  },
};

export { BTN_COLORS };
