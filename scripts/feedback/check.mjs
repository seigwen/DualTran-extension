#!/usr/bin/env node
/**
 * Feedback-channel gate for the browser extension (FEEDBACK SPEC 1.0.0).
 *
 * plan 35 already shipped the channel; this gate applies the same contract the
 * other hosts use, so a refactor of `feedbackLink.js`, the issue-form fields or
 * the locale catalogue cannot silently break it. The extension's issue form is
 * field-shaped (`?template=bug_report.yml&extension-version=…`), which the
 * validator accepts via `issueShape: "form"`.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { FEEDBACK_SPEC_VERSION, feedbackSelfTest, validateFeedback } from "./validate.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

/**
 * The repo is CommonJS at the package boundary while `feedbackLink.js` uses ESM
 * syntax (the bundler consumes it). Bundle it to an in-memory ESM module so the
 * gate exercises the shipped source instead of a copy.
 */
const bundled = await build({
  entryPoints: [path.join(ROOT, "src/lib/feedbackLink.js")],
  bundle: true,
  format: "esm",
  write: false,
  logLevel: "silent",
});
const { buildIssueUrl, buildMailtoUrl } = await import(
  `data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString("base64")}`
);

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
const LOCALES_DIR = path.join(ROOT, "src/_locales");
const LOCALE_CODES = fs.readdirSync(LOCALES_DIR).filter((code) => fs.existsSync(path.join(LOCALES_DIR, code, "messages.json")));
const KEYS = ["lblReport", "lblFeedbackIntro"];

const localeMessages = (code) => JSON.parse(fs.readFileSync(path.join(LOCALES_DIR, code, "messages.json"), "utf8"));
const en = localeMessages("en");
const UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";
const data = {
  version: pkg.version,
  userAgent: UA,
  serviceType: "ai",
  providerId: "openai",
  hostname: "example.com",
  sourceLang: "en",
  targetLang: "zh-CN",
  errorText: "Provider returned 429",
};

const issue = buildIssueUrl(data);
const mailto = buildMailtoUrl({ version: pkg.version, body: "### Diagnostics\n- Host: DualTran extension\n- Platform: Linux" });

const payload = {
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
  destinations: { issue, mailto },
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

const summary = validateFeedback(payload);
const controls = feedbackSelfTest();
console.log(`feedback ok: ${summary.host} · ${summary.entries} entries · ${summary.locales} locales · self-test ${controls} controls`);
