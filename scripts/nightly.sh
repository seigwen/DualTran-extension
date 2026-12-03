#!/usr/bin/env bash
# nightly.sh — plan 87 (P4): the checks that are too slow for every PR.
#
# Runs the dual-engine conformance matrix and the store audit, and speaks only when
# something is wrong (watchdog pattern: empty output means all good).
set -uo pipefail
# Run in the checkout this script belongs to, not a hard-coded working copy: the cron
# wrapper points at a pinned master worktree (/root/DualTran-nightly), and a `cd` into the
# developer's tree would silently test whatever branch they left checked out.
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT" || exit 1
LOG="${NIGHTLY_CONFORMANCE_LOG:-/root/.hermes/logs/nightly-conformance.log}"
# Test seam: the regression suite swaps in a stub so it can assert what the
# failure mail says without touching the real notification channel.
NOTIFY="${NIGHTLY_NOTIFY:-/root/.hermes/scripts/notify.sh}"
mkdir -p "$(dirname "$LOG")"

say() { printf '[%s] %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >>"$LOG"; }

# CI tests a fresh clone; this tree persists between nights. A stale dist/firefox
# from the previous release makes `npm run build`'s postbuild manifest guards
# compare the old artifact against a bumped src/manifest.json, and that runs
# before `build:firefox` can refresh it — so the nightly stays red every night
# (2026-12-01: dist/firefox 2.3.0 vs src 2.4.0). Always build from a clean dist.
rm -rf "$ROOT/dist"

BUILD_OUT="$(mktemp)"
trap 'rm -f "$BUILD_OUT"' EXIT

# Include the real error tail: the previous one-line "构建失败" mail hid which
# assertion broke and cost a diagnosis round-trip.
fail_build() {
  local label="$1"
  say "$label failed"
  "$NOTIFY" "夜间矩阵：${label}失败（构建/产物校验，rc≠0）。
$(tail -n 15 "$BUILD_OUT")

日志：${LOG}" "夜间矩阵构建失败" "任务受阻"
  exit 1
}

npm run build >"$BUILD_OUT" 2>&1 || fail_build "Chrome 构建/产物校验"
npm run build:firefox >"$BUILD_OUT" 2>&1 || fail_build "Firefox 构建/产物校验"

CONF_OUT="$(xvfb-run -a --server-args="-screen 0 1280x900x24" node tests/conformance/run.mjs --engine=all 2>&1)"
CONF_RC=$?
say "conformance rc=$CONF_RC"
printf '%s\n' "$CONF_OUT" >>"$LOG"

STORE_OUT="$(node scripts/store/audit.mjs 2>&1)"
STORE_RC=$?
say "store rc=$STORE_RC"
printf '%s\n' "$STORE_OUT" >>"$LOG"

if [ "$CONF_RC" -ne 0 ] || [ "$STORE_RC" -ne 0 ]; then
  SUMMARY="$(printf '%s\n' "$CONF_OUT" | grep -E '^\[conformance\] [0-9]+/' | tail -1)
$(printf '%s\n' "$CONF_OUT" | grep -E '^    (FAIL|diag) ' | head -8)
$(printf '%s\n' "$STORE_OUT" | grep -E '^FAIL|^\[store-audit\]' | tail -5)"
  "$NOTIFY" "夜间检查未通过（conformance rc=${CONF_RC}, store rc=${STORE_RC}）：
${SUMMARY}

日志：${LOG}" "夜间矩阵失败" "任务受阻"
  exit 1
fi

say "all green"
exit 0
