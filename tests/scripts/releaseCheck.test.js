import fs from "node:fs";
import { describe, expect, it, vi } from "vitest";
import {
  BROWSER_E2E_MAX_ATTEMPTS,
  BROWSER_E2E_TIMEOUT_MS,
  RELEASE_CHECK_PLAN,
  browserE2eInvocation,
  checkTag,
  playwrightChromiumAvailable,
} from "../../scripts/release-check.mjs";

describe("checkTag", () => {
  it("passes when HEAD carries the tag for the manifest version", () => {
    expect(checkTag(["v2.2.4"], { version: "2.2.4" })).toMatchObject({ status: "pass", detail: "v2.2.4" });
  });

  it("fails when HEAD is tagged with a different version", () => {
    const result = checkTag(["v2.2.3"], { version: "2.2.4" });
    expect(result.status).toBe("fail");
    expect(result.detail).toContain("v2.2.3");
  });

  it("warns on an untagged HEAD during development", () => {
    expect(checkTag([], { version: "2.2.4" })).toMatchObject({ status: "warn" });
  });

  it("fails on an untagged HEAD when the release requires a tag", () => {
    expect(checkTag([], { version: "2.2.4", requireTag: true }).status).toBe("fail");
  });

  it("ignores unrelated tags when the expected one is present", () => {
    expect(checkTag(["nightly", "v2.2.4"], { version: "2.2.4" }).status).toBe("pass");
  });
});

describe("release check plan", () => {
  const names = RELEASE_CHECK_PLAN.map((check) => check.name);

  it("keeps browser-e2e in the plan as a required check", () => {
    // DUAA-12: browser-e2e is a hard release gate; removing or downgrading it silently
    // would let a release ship without a browser run on the release commit.
    expect(names).toContain("browser-e2e");
    expect(RELEASE_CHECK_PLAN.find((check) => check.name === "browser-e2e")?.required).toBe(true);
  });

  it("builds dist/chrome fresh before browser-e2e and keeps store-audit last", () => {
    expect(names).toContain("build-chrome");
    expect(RELEASE_CHECK_PLAN.find((check) => check.name === "build-chrome")?.required).toBe(true);
    expect(names.indexOf("conformance")).toBeLessThan(names.indexOf("build-chrome"));
    expect(names.indexOf("build-chrome")).toBeLessThan(names.indexOf("browser-e2e"));
    expect(names.indexOf("browser-e2e")).toBeLessThan(names.indexOf("store-audit"));
  });

  it("runs the CI e2e command under xvfb when no DISPLAY is available, with 45 min and 1 retry", () => {
    expect(browserE2eInvocation({})).toEqual({
      command: "xvfb-run",
      args: ["-a", "node", "tests/browser-e2e/run-all.mjs"],
    });
    expect(browserE2eInvocation({ DISPLAY: ":99" })).toEqual({
      command: "node",
      args: ["tests/browser-e2e/run-all.mjs"],
    });
    expect(BROWSER_E2E_TIMEOUT_MS).toBe(2_700_000);
    expect(BROWSER_E2E_MAX_ATTEMPTS).toBe(2);
  });

  it("fails with the install command when Playwright Chromium is missing (never auto-downloads)", () => {
    const spy = vi.spyOn(fs, "existsSync").mockReturnValue(false);
    try {
      const result = playwrightChromiumAvailable();
      expect(result.ok).toBe(false);
      expect(result.detail).toContain("npx playwright install chromium");
    } finally {
      spy.mockRestore();
    }
  });
});
