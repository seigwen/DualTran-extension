import { describe, expect, it } from "vitest";
import {
  PHONE_MAX_WIDTH,
  TABLET_MAX_WIDTH,
  buildHomeEntries,
  isPhoneWidth,
  isTabletWidth,
  normalizeHash,
  resolveView,
} from "../../src/options/mobileLayout.js";

/**
 * Minimal stand-in for an anchor element. `buildHomeEntries` only reads
 * href, textContent and the desktopOnly class, so the real DOM is unnecessary.
 */
function navLink({ href, label, desktopOnly = false }) {
  return {
    getAttribute(name) {
      return name === "href" ? href : null;
    },
    textContent: label,
    classList: {
      contains(name) {
        return name === "desktopOnly" && desktopOnly;
      },
    },
  };
}

const SECTION_IDS = [
  "languages",
  "sites",
  "translations",
  "ai",
  "style",
  "hotkeys",
  "storage",
  "others",
  "feedback",
];

describe("mobileLayout viewport helpers", () => {
  it("pins the phone boundary at 600px", () => {
    expect(PHONE_MAX_WIDTH).toBe(600);
    expect(TABLET_MAX_WIDTH).toBe(992);
    expect(isPhoneWidth(360)).toBe(true);
    expect(isPhoneWidth(600)).toBe(true);
    expect(isPhoneWidth(601)).toBe(false);
    expect(isPhoneWidth(1280)).toBe(false);
  });

  it("keeps the tablet range exclusive of the phone and desktop ranges", () => {
    expect(isTabletWidth(600)).toBe(false);
    expect(isTabletWidth(601)).toBe(true);
    expect(isTabletWidth(992)).toBe(true);
    expect(isTabletWidth(993)).toBe(false);
  });

  it("normalizes hash values", () => {
    expect(normalizeHash("#ai")).toBe("ai");
    expect(normalizeHash("ai")).toBe("ai");
    expect(normalizeHash("")).toBe("");
    expect(normalizeHash(undefined)).toBe("");
  });
});

describe("resolveView", () => {
  it("opens the home list on a phone when no section is requested", () => {
    expect(resolveView({ hash: "", isPhone: true, sectionIds: SECTION_IDS })).toBe("home");
    expect(resolveView({ hash: "#home", isPhone: true, sectionIds: SECTION_IDS })).toBe("home");
  });

  it("opens a requested section on a phone", () => {
    expect(resolveView({ hash: "#ai", isPhone: true, sectionIds: SECTION_IDS })).toBe("ai");
    expect(resolveView({ hash: "ai", isPhone: true, sectionIds: SECTION_IDS })).toBe("ai");
  });

  it("falls back to home for unknown or unavailable phone sections", () => {
    expect(resolveView({ hash: "#missing", isPhone: true, sectionIds: SECTION_IDS })).toBe("home");
    expect(
      resolveView({ hash: "#hotkeys", isPhone: true, sectionIds: SECTION_IDS.filter((id) => id !== "hotkeys") })
    ).toBe("home");
  });

  it("keeps the legacy languages default on desktop", () => {
    expect(resolveView({ hash: "", isPhone: false, sectionIds: SECTION_IDS })).toBe("languages");
    expect(resolveView({ hash: "#missing", isPhone: false, sectionIds: SECTION_IDS })).toBe("languages");
    expect(resolveView({ hash: "#ai", isPhone: false, sectionIds: SECTION_IDS })).toBe("ai");
  });

  it("uses the first section when languages is unavailable", () => {
    expect(resolveView({ hash: "#missing", isPhone: false, sectionIds: ["sites", "ai"] })).toBe("sites");
    expect(resolveView({ hash: "#missing", isPhone: false, sectionIds: [] })).toBe("home");
  });
});

describe("buildHomeEntries", () => {
  it("preserves nav order and labels", () => {
    const entries = buildHomeEntries([
      navLink({ href: "#languages", label: " Languages " }),
      navLink({ href: "#ai", label: "AI" }),
    ]);
    expect(entries).toEqual([
      { id: "languages", href: "#languages", label: "Languages" },
      { id: "ai", href: "#ai", label: "AI" },
    ]);
  });

  it("drops desktop-only entries on a mobile user agent", () => {
    const links = [
      navLink({ href: "#languages", label: "Languages" }),
      navLink({ href: "#hotkeys", label: "Hotkeys", desktopOnly: true }),
    ];
    expect(buildHomeEntries(links, { isMobileUA: true }).map((entry) => entry.id)).toEqual(["languages"]);
    expect(buildHomeEntries(links, { isMobileUA: false }).map((entry) => entry.id)).toEqual([
      "languages",
      "hotkeys",
    ]);
  });

  it("ignores links without a hash, the home link, duplicates and empty labels", () => {
    const entries = buildHomeEntries([
      navLink({ href: "https://example.com", label: "External" }),
      navLink({ href: "#home", label: "Home" }),
      navLink({ href: "#ai", label: "AI" }),
      navLink({ href: "#ai", label: "AI again" }),
      navLink({ href: "#style", label: "   " }),
    ]);
    expect(entries).toEqual([{ id: "ai", href: "#ai", label: "AI" }]);
  });
});
