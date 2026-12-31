import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(__dirname, "../..");
const html = readFileSync(path.join(root, "src/options/options.html"), "utf8");
const optionsJs = readFileSync(path.join(root, "src/options/options.js"), "utf8");

describe("options document translation section", () => {
  it("has a sidebar entry, section and controls", () => {
    const doc = new DOMParser().parseFromString(html, "text/html");
    expect(doc.querySelector('nav a[href="#documentTranslation"]')).not.toBeNull();
    const section = doc.getElementById("documentTranslation");
    expect(section).not.toBeNull();
    for (const id of [
      "documentTranslationOpen",
      "documentTranslationDefaultService",
      "documentTranslationDefaultDisplay",
      "documentTranslationJobCache",
      "documentJobCacheClear",
      "documentJobCacheStats",
      "documentGlossary",
      "documentCustomPrompt",
      "documentTranslationContext",
      "documentGlossarySave",
      "documentHistoryClear",
    ]) {
      expect(doc.getElementById(id), id).not.toBeNull();
    }
    expect(section.querySelectorAll("h4.dt-sub-group-title")).toHaveLength(0);
  });

  it("registers the section for mobile navigation", () => {
    expect(optionsJs).toContain('"documentTranslation"');
  });
});
