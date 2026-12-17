/**
 * Release evidence (plan 83, P0).
 *
 * "Shipping" must be a claim backed by a file, not by memory. This script runs the
 * checks that a release depends on, records each result with its duration, and writes
 * release-evidence.json. Publishing scripts refuse to run without an all-pass bundle.
 *
 * Checks whose tooling does not exist yet (P1 conformance, P2 store audit) are recorded
 * as "skipped" and marked pending, so the gap is visible instead of silently absent.
 *
 * Usage: node scripts/release-check.mjs [--allow-pending]
 * Exit codes: 0 = pass, 1 = blockers, 2 = usage/IO error.
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EVIDENCE_PATH = path.join(ROOT, "release-evidence.json");
const requireFromRoot = createRequire(import.meta.url);

export const BROWSER_E2E_MAX_ATTEMPTS = 2;
export const BROWSER_E2E_TIMEOUT_MS = 45 * 60 * 1000;
export const PLAYWRIGHT_CHROMIUM_FIX = "npx playwright install chromium";

/**
 * Ordered release gate plan (DUAA-12). Exported so tests can pin the hard gates
 * (build-chrome + browser-e2e) without running the suite. `required: true` means a
 * failure blocks the release; there is deliberately no CLI flag to bypass a check.
 */
export const RELEASE_CHECK_PLAN = Object.freeze(
  [
    { name: "versions", required: true },
    { name: "tag", required: false },
    { name: "unit-tests", required: true },
    { name: "bug-ledger", required: true },
    { name: "lint-i18n-writes", required: true },
    { name: "lint-core-boundary", required: true },
    { name: "build-firefox", required: true },
    { name: "conformance", required: true },
    { name: "build-chrome", required: true },
    { name: "browser-e2e", required: true },
    { name: "store-audit", required: true },
  ].map((entry) => Object.freeze(entry))
);

const readJson = (file) => JSON.parse(fs.readFileSync(path.join(ROOT, file), "utf8"));

/** Version in src/manifest.json (tolerates the file's // comments). */
export function manifestVersion() {
  const raw = fs.readFileSync(path.join(ROOT, "src", "manifest.json"), "utf8");
  const match = raw.match(/"version"\s*:\s*"([^"]+)"/);
  return match ? match[1] : "";
}

/** Top-most released heading in CHANGELOG.md. */
export function changelogVersion() {
  const raw = fs.readFileSync(path.join(ROOT, "CHANGELOG.md"), "utf8");
  const match = raw.match(/^##\s*\[(\d+\.\d+\.\d+)\]/m);
  return match ? match[1] : "";
}

/** Tags pointing at HEAD (empty when the release has not been tagged yet). */
export function tagsAtHead() {
  try {
    return execFileSync("git", ["tag", "--points-at", "HEAD"], { cwd: ROOT, encoding: "utf8" })
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
  } catch {
    return [];
  }
}

/**
 * The version in the manifest must agree with the tag on HEAD.
 *
 * A store can serve a version that the repository never tagged — that is how 2.2.1–2.2.4
 * shipped without a traceable release. Untagged HEAD is a warning during development and a
 * failure when `--require-tag` is passed (release pipeline).
 *
 * @param {string[]} tags
 * @param {{requireTag?: boolean, version?: string}} [options]
 */
export function checkTag(tags, { requireTag = false, version = manifestVersion() } = {}) {
  const expected = `v${version}`;
  if (!tags.length) {
    return {
      status: requireTag ? "fail" : "warn",
      detail: requireTag ? `HEAD is not tagged ${expected}` : "HEAD is not tagged (fine before a release)",
    };
  }
  if (!tags.includes(expected)) {
    return { status: "fail", detail: `HEAD is tagged ${tags.join(",")} but the manifest says ${version}` };
  }
  return { status: "pass", detail: expected };
}

export function checkVersions() {
  const manifest = manifestVersion();
  const changelog = changelogVersion();
  if (!manifest) return { status: "fail", detail: "src/manifest.json has no version" };
  if (!changelog) return { status: "fail", detail: "CHANGELOG.md has no version heading" };
  if (manifest !== changelog) {
    return { status: "fail", detail: `manifest ${manifest} != changelog ${changelog}` };
  }
  return { status: "pass", detail: manifest };
}

function run(name, command, args, { required = true, timeout = 900000 } = {}) {
  const started = Date.now();
  const result = spawnSync(command, args, { cwd: ROOT, encoding: "utf8", timeout, env: process.env });
  const durationMs = Date.now() - started;
  if (result.status === 0) return { name, status: "pass", durationMs, detail: tail(result.stdout) };
  const detail = tail(`${result.stdout || ""}\n${result.stderr || ""}`);
  return { name, status: required ? "fail" : "warn", durationMs, detail };
}

const tail = (text) =>
  String(text || "")
    .trim()
    .split("\n")
    .slice(-3)
    .join(" | ")
    .slice(0, 300);

const spawnOutput = (result) =>
  [result.error?.message, result.stdout, result.stderr].filter(Boolean).join("\n");

/**
 * Playwright's Chromium binary must already be on disk. A release check must never
 * download browsers; a missing binary is a hard failure with an explicit fix hint.
 */
export function playwrightChromiumAvailable() {
  try {
    const { chromium } = requireFromRoot("playwright");
    const executablePath = chromium.executablePath();
    if (!executablePath || !fs.existsSync(executablePath)) {
      return {
        ok: false,
        detail: `Playwright Chromium missing at ${executablePath || "(no executable path)"} — run: ${PLAYWRIGHT_CHROMIUM_FIX}`,
      };
    }
    return { ok: true, executablePath };
  } catch (err) {
    return {
      ok: false,
      detail: `Playwright Chromium unavailable (${err.message}) — run: ${PLAYWRIGHT_CHROMIUM_FIX}`,
    };
  }
}

/** Same `!process.env.DISPLAY` detection as the conformance check above. */
export function browserE2eInvocation(env = process.env) {
  return env.DISPLAY
    ? { command: "node", args: ["tests/browser-e2e/run-all.mjs"] }
    : { command: "xvfb-run", args: ["-a", "node", "tests/browser-e2e/run-all.mjs"] };
}

function runBuildChrome({ required }) {
  // browser-e2e loads dist/chrome, which release-check never built before DUAA-12.
  // Clear any previous artifact first so a partial/failed build cannot leave a stale
  // extension behind for the suite to pass against.
  const distChrome = path.join(ROOT, "dist", "chrome");
  try {
    fs.rmSync(distChrome, { recursive: true, force: true });
  } catch (err) {
    return {
      status: "fail",
      durationMs: 0,
      detail: `cannot clear dist/chrome before fresh build: ${err.message}`,
    };
  }
  return run("build-chrome", "npm", ["run", "build"], { required, timeout: 900000 });
}

/**
 * Full browser-e2e suite with CI-aligned retry: one automatic retry, fail only when
 * both attempts fail. Single-attempt timeout is 45 minutes.
 */
function runBrowserE2e() {
  const playwright = playwrightChromiumAvailable();
  if (!playwright.ok) {
    return {
      status: "fail",
      durationMs: 0,
      attempts: 0,
      maxAttempts: BROWSER_E2E_MAX_ATTEMPTS,
      detail: playwright.detail,
    };
  }

  const { command, args } = browserE2eInvocation();
  const started = Date.now();
  let attempts = 0;
  let output = "";
  let lastTimedOut = false;

  for (let attempt = 1; attempt <= BROWSER_E2E_MAX_ATTEMPTS; attempt++) {
    attempts = attempt;
    const result = spawnSync(command, args, {
      cwd: ROOT,
      encoding: "utf8",
      timeout: BROWSER_E2E_TIMEOUT_MS,
      // The full 39-scenario suite prints ~0.5 MB; keep headroom so a chatty
      // failure log cannot turn into an ENOBUFS false negative.
      maxBuffer: 64 * 1024 * 1024,
      env: process.env,
    });
    lastTimedOut = result.error?.code === "ETIMEDOUT";
    output = spawnOutput(result);
    if (result.status === 0) {
      return {
        status: "pass",
        durationMs: Date.now() - started,
        attempts,
        maxAttempts: BROWSER_E2E_MAX_ATTEMPTS,
        detail: `attempt ${attempt}/${BROWSER_E2E_MAX_ATTEMPTS} passed | ${tail(output)}`,
      };
    }
  }

  const failure = lastTimedOut
    ? `attempt ${attempts}/${BROWSER_E2E_MAX_ATTEMPTS} failed (timed out after ${BROWSER_E2E_TIMEOUT_MS}ms)`
    : `attempt ${attempts}/${BROWSER_E2E_MAX_ATTEMPTS} failed`;
  return {
    status: "fail",
    durationMs: Date.now() - started,
    attempts,
    maxAttempts: BROWSER_E2E_MAX_ATTEMPTS,
    detail: `${failure} | ${tail(output)}`,
  };
}

function sha256(file) {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

function collectArtifacts() {
  const artifacts = [];
  const outDir = path.join(ROOT, "..", "DualTran-manage", "out");
  const version = manifestVersion();
  for (const name of [`DualTran-v${version}-firefox.zip`, `DualTran-v${version}.zip`]) {
    const file = path.join(outDir, name);
    if (fs.existsSync(file)) artifacts.push({ path: file, sha256: sha256(file), bytes: fs.statSync(file).size });
  }
  return artifacts;
}

function main(argv) {
  const allowPending = argv.includes("--allow-pending");
  const checks = [];

  const producers = {
    versions: () => checkVersions(),
    tag: () => checkTag(tagsAtHead(), { requireTag: argv.includes("--require-tag") }),
    "unit-tests": ({ required }) => run("unit-tests", "npx", ["vitest", "run"], { required, timeout: 1800000 }),
    "bug-ledger": ({ required }) =>
      run("bug-ledger", "node", ["scripts/check-bug-ledger.mjs", "--release"], { required, timeout: 60000 }),
    "lint-i18n-writes": ({ required }) =>
      run("lint-i18n-writes", "npm", ["run", "lint:i18n-writes"], { required, timeout: 300000 }),
    "lint-core-boundary": ({ required }) =>
      run("lint-core-boundary", "npm", ["run", "lint:core-boundary"], { required, timeout: 300000 }),
    "build-firefox": ({ required }) =>
      run("build-firefox", "npm", ["run", "build:firefox"], { required, timeout: 900000 }),
    conformance: ({ required }) => {
      const conformance = path.join(ROOT, "tests", "conformance", "run.mjs");
      if (!fs.existsSync(conformance)) {
        return { status: "skipped", detail: "tests/conformance not implemented yet (P1)" };
      }
      // Both engines run headed (extensions need a real window), so a display is required.
      const needsDisplay = !process.env.DISPLAY;
      const command = needsDisplay ? "xvfb-run" : "node";
      const args = needsDisplay
        ? ["-a", "--server-args=-screen 0 1280x900x24", "node", "tests/conformance/run.mjs", "--engine=all"]
        : ["tests/conformance/run.mjs", "--engine=all"];
      return run("conformance", command, args, { required, timeout: 1200000 });
    },
    "build-chrome": ({ required }) => runBuildChrome({ required }),
    "browser-e2e": () => {
      // Never let e2e pass on an extension the current tree did not just build.
      const build = checks.find((check) => check.name === "build-chrome");
      if (!build || build.status !== "pass") {
        return {
          status: "fail",
          durationMs: 0,
          attempts: 0,
          maxAttempts: BROWSER_E2E_MAX_ATTEMPTS,
          detail: "build-chrome did not pass — refusing to run browser-e2e against a stale or missing dist/chrome",
        };
      }
      return runBrowserE2e();
    },
    "store-audit": ({ required }) => {
      const storeAudit = path.join(ROOT, "scripts", "store", "audit.mjs");
      if (!fs.existsSync(storeAudit)) {
        return { status: "skipped", detail: "scripts/store/audit.mjs not implemented yet (P2)" };
      }
      return run("store-audit", "node", ["scripts/store/audit.mjs"], { required, timeout: 600000 });
    },
  };

  for (const { name, required } of RELEASE_CHECK_PLAN) {
    const producer = producers[name];
    if (typeof producer !== "function") {
      throw new Error(`release check plan entry "${name}" has no implementation`);
    }
    checks.push({ name, ...producer({ required, checks }) });
  }

  const blockers = checks.filter((check) => check.status === "fail").map((check) => check.name);
  const pending = checks.filter((check) => check.status === "skipped").map((check) => check.name);
  const overall = blockers.length === 0 && (allowPending || pending.length === 0) ? "pass" : "fail";

  const evidence = {
    version: manifestVersion(),
    gitSha: execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim(),
    at: new Date().toISOString(),
    checks,
    artifacts: collectArtifacts(),
    pending,
    blockers,
    overall,
  };
  fs.writeFileSync(EVIDENCE_PATH, `${JSON.stringify(evidence, null, 2)}\n`);

  const summary = checks.map((check) => `${check.status.padEnd(7)} ${check.name}`).join("\n");
  console.log(`[release-check] ${overall.toUpperCase()} — v${evidence.version} (${evidence.gitSha.slice(0, 7)})`);
  console.log(summary);
  if (pending.length) console.log(`[release-check] pending tooling: ${pending.join(", ")}`);
  if (blockers.length) console.error(`[release-check] blockers: ${blockers.join(", ")}`);
  console.log(`[release-check] evidence -> ${EVIDENCE_PATH}`);
  return overall === "pass" ? 0 : 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  process.exit(main(process.argv.slice(2)));
}
