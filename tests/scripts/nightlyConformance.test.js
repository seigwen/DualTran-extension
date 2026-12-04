/**
 * Nightly conformance wrapper — regression guards (BUG-008).
 *
 * The nightly runs from a persistent checkout, unlike CI's fresh clone. On
 * 2026-12-01 the checkout still carried dist/firefox from the previous release,
 * so `npm run build`'s postbuild manifest guards compared version 2.3.0 against
 * a freshly bumped 2.4.0 src/manifest.json. The chrome build died before
 * `build:firefox` could refresh the artifact, and every following night failed
 * the same way.
 *
 * These tests drive scripts/nightly.sh with stubbed npm/node/xvfb-run and lock
 * the two properties that keep the watchdog honest:
 *   1. every run starts from a clean dist, so no previous night's artifact can
 *      poison the postbuild guards;
 *   2. a failed build reports the failing stage AND the real error tail instead
 *      of a one-line "构建失败" that hides which assertion broke.
 */
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const SCRIPT = join(REPO_ROOT, "scripts", "nightly.sh");

function writeExecutable(file, source) {
  writeFileSync(file, source);
  chmodSync(file, 0o755);
}

function createSandbox({ failStep = "" } = {}) {
  const root = mkdtempSync(join(tmpdir(), "dualtran-nightly-"));
  mkdirSync(join(root, "scripts"), { recursive: true });
  copyFileSync(SCRIPT, join(root, "scripts", "nightly.sh"));

  // The incident shape: the checkout still carries the previous release's
  // firefox artifact when the next nightly starts.
  mkdirSync(join(root, "dist", "firefox"), { recursive: true });
  writeFileSync(
    join(root, "dist", "firefox", "manifest.json"),
    '{\n  "version": "2.3.0"\n}\n'
  );

  const bin = join(root, "bin");
  mkdirSync(bin);
  const calls = join(root, "calls.log");
  const notifyArgs = join(root, "notify.args");
  const log = join(root, "nightly.log");
  const notify = join(root, "notify.sh");

  writeExecutable(
    notify,
    `#!/usr/bin/env bash
printf '%s\\n---SUMMARY---\\n%s\\n' "$1" "$2" > "$NOTIFY_ARGS"
`
  );

  writeExecutable(
    join(bin, "npm"),
    `#!/usr/bin/env bash
dist_state=absent
[ -d "$FAKE_ROOT/dist" ] && dist_state=present
printf 'npm %s dist=%s\\n' "$*" "$dist_state" >> "$CALLS"
if [ "$1 $2" = "run build" ] && [ "$FAIL_STEP" = "chrome" ]; then
  echo "webpack 5.109.2 compiled with 4 warnings"
  echo "FAIL  tests/manifest/firefoxBuild.test.js > dist/firefox manifest.json > keeps version and name in sync with src/manifest.json (single source)"
  echo "AssertionError: expected '2.3.0' to be '2.4.0'"
  exit 1
fi
if [ "$1 $2" = "run build:firefox" ] && [ "$FAIL_STEP" = "firefox" ]; then
  echo "FAIL  tests/manifest/firefoxBuild.test.js > dist/firefox webpack entry points present"
  exit 1
fi
if [ "$1 $2" = "run build" ]; then mkdir -p "$FAKE_ROOT/dist/chrome"; fi
if [ "$1 $2" = "run build:firefox" ]; then mkdir -p "$FAKE_ROOT/dist/firefox"; fi
exit 0
`
  );

  writeExecutable(
    join(bin, "xvfb-run"),
    `#!/usr/bin/env bash
if [ "$FAIL_STEP" = "conformance" ]; then
  echo "[conformance] page-translate @ firefox ... FAIL"
  echo "    FAIL translated nodes appear — 0 node(s)"
  echo "    FAIL translation is Chinese — []"
  echo '    diag {"visibility":"visible","translated":0,"spinners":0,"errors":[{"type":"google","message":"Google returned 429"}]}'
  echo "[conformance] 5/6 passed — report: /tmp/report.json"
  exit 1
fi
echo "[conformance] 6/6 passed"
exit 0
`
  );

  writeExecutable(
    join(bin, "node"),
    `#!/usr/bin/env bash
echo "[store-audit] 15 pass, 1 warn, 0 fail"
exit 0
`
  );

  const env = {
    ...process.env,
    PATH: `${bin}:${process.env.PATH}`,
    FAKE_ROOT: root,
    CALLS: calls,
    NOTIFY_ARGS: notifyArgs,
    NIGHTLY_CONFORMANCE_LOG: log,
    NIGHTLY_NOTIFY: notify,
    FAIL_STEP: failStep,
  };
  const result = spawnSync("bash", [join(root, "scripts", "nightly.sh")], {
    env,
    encoding: "utf8",
  });
  const callLines = existsSync(calls)
    ? readFileSync(calls, "utf8")
        .split("\n")
        .filter(Boolean)
    : [];
  const notification = existsSync(notifyArgs)
    ? readFileSync(notifyArgs, "utf8")
    : "";
  const logText = existsSync(log) ? readFileSync(log, "utf8") : "";
  return { result, callLines, notification, logText };
}

describe("scripts/nightly.sh — clean build + honest failure mail", () => {
  it("removes a stale dist before the chrome build so the previous release's firefox artifact cannot fail the postbuild guards", () => {
    const { result, callLines, notification, logText } = createSandbox();
    expect(result.status).toBe(0);
    expect(callLines[0]).toBe("npm run build dist=absent");
    expect(callLines).toContain("npm run build:firefox dist=present");
    expect(notification).toBe("");
    expect(logText).toContain("all green");
  });

  it("reports the failing test tail and the failing stage when the chrome postbuild guards fail", () => {
    const { result, callLines, notification, logText } = createSandbox({
      failStep: "chrome",
    });
    expect(result.status).toBe(1);
    expect(notification).toContain("Chrome 构建/产物校验失败");
    expect(notification).toContain(
      "AssertionError: expected '2.3.0' to be '2.4.0'"
    );
    expect(notification).not.toContain("Chromium 构建失败");
    expect(callLines).not.toContain("npm run build:firefox dist=present");
    expect(logText).toContain("Chrome 构建/产物校验 failed");
  });

  it("names the firefox stage when the firefox build fails", () => {
    const { result, notification, logText } = createSandbox({
      failStep: "firefox",
    });
    expect(result.status).toBe(1);
    expect(notification).toContain("Firefox 构建/产物校验失败");
    expect(logText).toContain("Firefox 构建/产物校验 failed");
  });

  it("includes the failing check and its diagnostics when the conformance matrix fails", () => {
    const { result, notification, logText } = createSandbox({
      failStep: "conformance",
    });
    expect(result.status).toBe(1);
    // The summary used to carry only "5/6 passed"; the person reading the mail had to
    // open the report to learn which scenario broke and why.
    expect(notification).toContain("FAIL translated nodes appear — 0 node(s)");
    expect(notification).toContain("Google returned 429");
    expect(notification).toContain("conformance rc=1");
    expect(logText).toContain('diag {"visibility":"visible"');
  });
});
