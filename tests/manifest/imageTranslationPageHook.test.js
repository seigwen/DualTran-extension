import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "../..");
const require = createRequire(import.meta.url);
const variant = require(path.join(ROOT, "scripts/manifest-variant.js"));
const raw = readFileSync(path.join(ROOT, "src/manifest.json"), "utf8");

function imageHookEntry(manifest) {
  return (manifest.content_scripts || []).find((entry) =>
    (entry.js || []).some((file) => file.includes("imageTranslation/pageHook.js"))
  );
}

describe("manifest — image translation MAIN-world canvas hook (plan 152 P2)", () => {
  const chrome = variant.buildManifest(raw, "chrome");
  const firefox = variant.buildManifest(raw, "firefox");
  const entry = imageHookEntry(chrome);

  it("declares a document_start MAIN-world hook on all frames", () => {
    expect(entry).toBeTruthy();
    expect(entry.world).toBe("MAIN");
    expect(entry.run_at).toBe("document_start");
    expect(entry.all_frames).toBe(true);
    expect(entry.js).toEqual(["/imageTranslation/pageHook.js"]);
    expect(entry.matches).toEqual(["<all_urls>"]);
  });

  it("keeps the hook in the Firefox manifest with the same shape", () => {
    const ffEntry = imageHookEntry(firefox);
    expect(ffEntry).toBeTruthy();
    expect(ffEntry.world).toBe("MAIN");
    expect(ffEntry.run_at).toBe("document_start");
    expect(ffEntry.all_frames).toBe(true);
    expect(ffEntry.matches).toEqual(["<all_urls>"]);
  });

  it("adds no new permissions (optional host permissions unchanged)", () => {
    const permissions = chrome.permissions || [];
    expect(permissions).not.toContain("scripting");
    expect(permissions).not.toContain("<all_urls>");
    expect(chrome.optional_host_permissions).toEqual(["https://*/*", "http://*/*"]);
  });
});
