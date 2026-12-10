/**
 * Feedback-channel gate (FEEDBACK SPEC 1.0.0, rules F1–F4).
 *
 * The extension shipped its channel in plan 35 without a gate. This test applies
 * the shared contract to the real `feedbackLink.js`, the shipped field-shaped
 * issue form and the 38 locale files, and runs the validator's own six negative
 * controls first. `scripts/feedback/check.mjs` runs the same payload from
 * pre-push verify; this file puts it inside the CI unit suite.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { buildIssueUrl, buildMailtoUrl } from "../../src/lib/feedbackLink.js";
import {
  FEEDBACK_SPEC_VERSION,
  feedbackSelfTest,
  validateFeedback,
} from "../../scripts/feedback/validate.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
const LOCALES_DIR = path.join(ROOT, "src/_locales");
const LOCALE_CODES = fs
  .readdirSync(LOCALES_DIR)
  .filter((code) => fs.existsSync(path.join(LOCALES_DIR, code, "messages.json")));
const KEYS = ["lblReport", "lblFeedbackIntro"];
const localeMessages = (code) => JSON.parse(fs.readFileSync(path.join(LOCALES_DIR, code, "messages.json"), "utf8"));

function payload() {
  const en = localeMessages("en");
  const info = {
    version: pkg.version,
    userAgent:
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36",
    serviceType: "ai",
    providerId: "openai",
    hostname: "example.com",
    sourceLang: "en",
    targetLang: "zh-CN",
    errorText: "Provider returned 429",
  };
  return {
    spec: FEEDBACK_SPEC_VERSION,
    host: "DualTran-extension",
    displayName: "DualTran extension",
    repo: "seigwen/DualTran-extension",
    email: "seigwen@gmail.com",
    version: pkg.version,
    issueShape: "form",
    entries: [
      { kind: "popup", label: en.lblReport.message, labelKey: "lblReport", actions: 1 },
      { kind: "error-icon", label: en.lblReport.message, labelKey: "lblReport", actions: 1 },
      { kind: "settings", label: en.lblReport.message, labelKey: "lblReport", actions: 2 },
    ],
    destinations: {
      issue: buildIssueUrl(info),
      mailto: buildMailtoUrl({ version: pkg.version, body: "### Diagnostics\n- Host: DualTran extension\n- Platform: Linux" }),
    },
    i18n: {
      localeCount: LOCALE_CODES.length,
      keys: KEYS,
      labelKey: "lblReport",
      introKey: "lblFeedbackIntro",
      missing: LOCALE_CODES.filter((code) => KEYS.some((key) => !localeMessages(code)[key]?.message?.trim())),
    },
    platformLimits: [],
    silent: false,
  };
}

describe("feedback channel gate", () => {
  it("caught all negative controls before validating", () => {
    expect(feedbackSelfTest()).toBe(6);
  });

  it("builds a field-shaped pre-filled form for this repository", () => {
    const url = new URL(buildIssueUrl({ version: pkg.version, userAgent: "Chrome/126.0", providerId: "openai", serviceType: "ai" }));
    expect(url.pathname).toBe("/seigwen/DualTran-extension/issues/new");
    expect(url.searchParams.get("template")).toBe("bug_report.yml");
    expect(url.searchParams.get("extension-version")).toBe(pkg.version);
  });

  it("ships the label and intro keys in every locale", () => {
    expect(LOCALE_CODES).toHaveLength(38);
    const missing = LOCALE_CODES.flatMap((code) =>
      KEYS.filter((key) => !localeMessages(code)[key]?.message?.trim()).map((key) => `${code}:${key}`)
    );
    expect(missing).toEqual([]);
    // Only Chinese/Japanese catalogues may contain CJK; every other locale is a
    // translation, not the English/Chinese source pasted in.
    const cjkLeaks = LOCALE_CODES.filter((code) => {
      const text = KEYS.map((key) => localeMessages(code)[key].message).join(" ");
      return !/^zh|^ja/.test(code) && /[\u4e00-\u9fff]/.test(text);
    });
    expect(cjkLeaks).toEqual([]);
  });

  it("validates the payload projected from the real module", () => {
    expect(validateFeedback(payload())).toMatchObject({ host: "DualTran-extension", entries: 3, locales: 38 });
  });
});
