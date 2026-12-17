/**
 * Monthly escape review stats (plan 87, P4; verified guard ratio, plan 100).
 *
 * Prints the numbers the review needs: how many defects escaped per channel, where they
 * were caught, and whether each one has a regression test yet. The prose still has to be
 * written by a human — this only removes the counting.
 *
 * `guardedRatio` counts only verified guards (guarded=true and at least one non-planned
 * entry exists under an available repo root); `selfReportedGuarded` is kept for contrast
 * and `unverified` lists the guarded=true bugs whose test could not be verified.
 *
 * `--month YYYY-MM` scopes the report to bugs whose `createdAt` (UTC date string) starts
 * with that month. Without `--month` the report keeps the full ledger scope for backward
 * compatibility. Both modes add `window` (the effective createdAt range) and `byMonth`
 * buckets; the guard numbers always come from buildReport()/inspectBug() so they cannot
 * drift from the ledger gate's "verified" definition.
 *
 * Usage: node scripts/bugs/monthly-report.mjs [--json] [--month YYYY-MM]
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { inspectBug } from "../check-bug-ledger.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const LEDGER_PATH = path.join(ROOT, "docs", "bugs", "ledger.json");

/**
 * Build the monthly report from a ledger. Reuses check-bug-ledger's entry parsing and
 * existence checks so the report and the gate can never disagree on "verified".
 * @param {object} ledger
 * @param {{repoRoots?: Record<string, string>}} [options]
 */
export function buildReport(ledger, { repoRoots } = {}) {
  const bugs = Array.isArray(ledger?.bugs) ? ledger.bugs : [];
  const byChannel = {};
  const byDetection = {};
  for (const bug of bugs) {
    byChannel[bug.channel] = (byChannel[bug.channel] || 0) + 1;
    byDetection[bug.detectedBy] = (byDetection[bug.detectedBy] || 0) + 1;
  }

  const unguarded = bugs.filter((bug) => bug.guarded === false);
  const selfReportedGuarded = bugs.filter((bug) => bug.guarded === true).length;
  const unverified = [];
  let verifiedCount = 0;
  for (const bug of bugs) {
    if (bug.guarded !== true) continue;
    const analysis = inspectBug(bug, { repoRoots, release: false });
    if (analysis.verified) {
      verifiedCount += 1;
      continue;
    }
    const reasons = [...analysis.errors, ...analysis.warnings];
    if (!reasons.length) reasons.push("no non-planned regression test exists under an available repo root");
    unverified.push({ id: bug.id, title: bug.title, reasons });
  }

  return {
    at: new Date().toISOString(),
    total: bugs.length,
    byChannel,
    byDetection,
    unguarded: unguarded.map((bug) => bug.id),
    selfReportedGuarded,
    guardedRatio: `${verifiedCount}/${bugs.length}`,
    unverified,
  };
}

export const USAGE = "用法：node scripts/bugs/monthly-report.mjs [--json] [--month YYYY-MM]";

/**
 * @param {unknown} value
 * @returns {boolean} true for a calendar month in YYYY-MM form (01–12)
 */
export function isValidMonth(value) {
  if (typeof value !== "string") return false;
  const match = /^(\d{4})-(\d{2})$/.exec(value);
  if (!match) return false;
  const month = Number(match[2]);
  return month >= 1 && month <= 12;
}

/**
 * Parse CLI arguments. Returns `{ok:false, error}` instead of exiting so tests and main()
 * can share the exact same validation.
 * @param {string[]} argv
 */
export function parseArgs(argv = []) {
  let json = false;
  let month = null;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--json") {
      json = true;
      continue;
    }
    if (arg === "--month" || arg.startsWith("--month=")) {
      let value;
      if (arg === "--month") {
        value = argv[i + 1];
        if (value === undefined || value.startsWith("--")) {
          return { ok: false, json, month: null, error: "--month 需要一个 YYYY-MM 参数" };
        }
        i += 1;
      } else {
        value = arg.slice("--month=".length);
      }
      if (!isValidMonth(value)) {
        return {
          ok: false,
          json,
          month: null,
          error: `非法月份 ${JSON.stringify(value)}（要求 YYYY-MM，月份 01–12）`,
        };
      }
      month = value;
      continue;
    }
    return { ok: false, json, month: null, error: `未知参数 ${JSON.stringify(arg)}` };
  }
  return { ok: true, json, month, error: null };
}

function monthKeyOf(createdAt) {
  if (typeof createdAt !== "string") return null;
  const match = /^(\d{4}-\d{2})/.exec(createdAt);
  return match ? match[1] : null;
}

function dateOf(createdAt) {
  if (typeof createdAt !== "string") return null;
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(createdAt);
  return match ? match[1] : null;
}

/**
 * Calendar-month bounds in UTC, e.g. 2026-02 → [2026-02-01, 2026-02-28].
 * @param {string} month
 */
export function monthBounds(month) {
  const [year, monthNumber] = month.split("-").map(Number);
  const lastDay = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  return {
    from: `${month}-01`,
    to: `${month}-${String(lastDay).padStart(2, "0")}`,
  };
}

/**
 * Build the monthly report with an explicit `window` and `byMonth` buckets.
 * Every guard number is delegated to buildReport() so the verified-guard definition
 * stays single-sourced with the ledger gate.
 * @param {object} ledger
 * @param {{month?: string|null, repoRoots?: Record<string, string>}} [options]
 */
export function buildMonthlyReport(ledger, { month = null, repoRoots } = {}) {
  if (month !== null && month !== undefined && !isValidMonth(month)) {
    throw new RangeError(`invalid month: ${JSON.stringify(month)}`);
  }
  const bugs = Array.isArray(ledger?.bugs) ? ledger.bugs : [];
  let scopedBugs;
  let window;
  if (month) {
    scopedBugs = bugs.filter((bug) => monthKeyOf(bug?.createdAt) === month);
    const { from, to } = monthBounds(month);
    window = { kind: "month", month, from, to };
  } else {
    scopedBugs = bugs;
    const dates = bugs.map((bug) => dateOf(bug?.createdAt)).filter(Boolean).sort();
    window = { kind: "all", from: dates[0] ?? null, to: dates[dates.length - 1] ?? null };
  }

  const scopedLedger = { ...(ledger ?? {}), bugs: scopedBugs };
  const base = buildReport(scopedLedger, { repoRoots });

  const buckets = new Map();
  for (const bug of scopedBugs) {
    const key = monthKeyOf(bug?.createdAt) ?? "unknown";
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(bug);
  }
  const byMonth = {};
  for (const key of [...buckets.keys()].sort()) {
    const bucketReport = buildReport({ ...scopedLedger, bugs: buckets.get(key) }, { repoRoots });
    // guardedRatio is "verified/total" from buildReport(); take the numerator verbatim.
    const guarded = Number(bucketReport.guardedRatio.split("/")[0]);
    byMonth[key] = {
      total: bucketReport.total,
      guarded,
      unguarded: bucketReport.unguarded,
    };
  }

  return { ...base, window, byMonth };
}

/**
 * Render the human-readable report. The first line is the fixed window declaration.
 * @param {ReturnType<typeof buildMonthlyReport>} report
 * @param {object} ledger
 */
export function formatReportText(report, ledger) {
  const { window } = report;
  const lines = [];
  if (window.kind === "month") {
    lines.push(`统计窗口：createdAt ∈ [${window.from}, ${window.to}]（UTC，YYYY-MM 月份口径）`);
  } else {
    lines.push(`统计窗口：全部台账（createdAt ${window.from ?? "null"} ~ ${window.to ?? "null"}）`);
  }
  const titles = new Map((Array.isArray(ledger?.bugs) ? ledger.bugs : []).map((bug) => [bug.id, bug.title]));
  lines.push(`逃逸缺陷总数：${report.total}`);
  lines.push(`按渠道：${Object.entries(report.byChannel).map(([k, v]) => `${k}=${v}`).join("  ")}`);
  lines.push(`发现方式：${Object.entries(report.byDetection).map(([k, v]) => `${k}=${v}`).join("  ")}`);
  lines.push(`已有回归测试（verified）：${report.guardedRatio}`);
  lines.push(`自报已有回归测试：${report.selfReportedGuarded}/${report.total}`);
  if (report.unverified.length) {
    lines.push(`无法核验：${report.unverified.map((item) => `${item.id}(${item.reasons.join("; ")})`).join(" | ")}`);
  }
  if (report.unguarded.length) {
    lines.push(`仍未守卫：${report.unguarded.map((id) => `${id}(${titles.get(id) ?? ""})`).join("; ")}`);
  }
  const monthSummary = Object.entries(report.byMonth)
    .map(([month, bucket]) => `${month}=${bucket.total}`)
    .join(" ");
  lines.push(`分月：${monthSummary || "无"}`);
  return lines.join("\n");
}

/**
 * @param {string[]} argv
 * @param {{ledgerPath?: string, repoRoots?: Record<string, string>, stdout?: Function, stderr?: Function}} [options]
 */
export function main(
  argv = [],
  {
    ledgerPath = LEDGER_PATH,
    repoRoots,
    stdout = console.log,
    stderr = console.error,
  } = {}
) {
  const parsed = parseArgs(argv);
  if (!parsed.ok) {
    stderr(USAGE);
    stderr(`[monthly-report] error: ${parsed.error}`);
    return 2;
  }

  let ledger;
  try {
    ledger = JSON.parse(fs.readFileSync(ledgerPath, "utf8"));
  } catch (error) {
    stderr(`[monthly-report] error: 无法读取台账 ${ledgerPath}: ${error.message}`);
    return 2;
  }

  const report = buildMonthlyReport(ledger, { month: parsed.month, repoRoots });
  if (parsed.json) {
    stdout(JSON.stringify(report, null, 2));
  } else {
    stdout(formatReportText(report, ledger));
  }
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  process.exit(main(process.argv.slice(2)));
}
