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
 * Usage: node scripts/bugs/monthly-report.mjs [--json]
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

function main(argv) {
  const ledger = JSON.parse(fs.readFileSync(LEDGER_PATH, "utf8"));
  const report = buildReport(ledger);
  if (argv.includes("--json")) {
    console.log(JSON.stringify(report, null, 2));
    return 0;
  }
  const titles = new Map((ledger.bugs || []).map((bug) => [bug.id, bug.title]));
  console.log(`逃逸缺陷总数：${report.total}`);
  console.log(`按渠道：${Object.entries(report.byChannel).map(([k, v]) => `${k}=${v}`).join("  ")}`);
  console.log(`发现方式：${Object.entries(report.byDetection).map(([k, v]) => `${k}=${v}`).join("  ")}`);
  console.log(`已有回归测试（verified）：${report.guardedRatio}`);
  console.log(`自报已有回归测试：${report.selfReportedGuarded}/${report.total}`);
  if (report.unverified.length) {
    console.log(`无法核验：${report.unverified.map((item) => `${item.id}(${item.reasons.join("; ")})`).join(" | ")}`);
  }
  if (report.unguarded.length) {
    console.log(`仍未守卫：${report.unguarded.map((id) => `${id}(${titles.get(id) ?? ""})`).join("; ")}`);
  }
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  process.exit(main(process.argv.slice(2)));
}
