import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildMonthlyReport, buildReport, main } from "../../scripts/bugs/monthly-report.mjs";

const SCRIPT_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../scripts/bugs/monthly-report.mjs");

let tmp;
let repoRoots;

function writeRepoFile(repo, relPath, content = "// fixture\n") {
  const full = path.join(repoRoots[repo], relPath);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
}

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "monthly-report-"));
  repoRoots = {
    "dualtran-extension": path.join(tmp, "extension"),
    "dualtran-utools": path.join(tmp, "utools"),
    "dualtran-manage": path.join(tmp, "manage"),
  };
  for (const root of Object.values(repoRoots)) fs.mkdirSync(root, { recursive: true });
});

afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe("buildReport", () => {
  it("counts only verified guarded bugs in guardedRatio and lists unverified ones with reasons", () => {
    writeRepoFile("dualtran-extension", "tests/local/exists.test.js");
    writeRepoFile("dualtran-utools", "tests/unit/preloadBoot.test.js");

    const ledger = {
      version: 2,
      bugs: [
        {
          id: "BUG-001",
          title: "verified local",
          channel: "amo",
          detectedBy: "user",
          regressionTests: ["tests/local/exists.test.js"],
          guarded: true,
        },
        {
          id: "BUG-002",
          title: "missing local",
          channel: "extension",
          detectedBy: "user",
          regressionTests: ["tests/local/ghost.test.js"],
          guarded: true,
        },
        {
          id: "BUG-003",
          title: "verified external",
          channel: "utools",
          detectedBy: "reviewer",
          regressionTests: [
            { repo: "dualtran-utools", path: "tests/unit/preloadBoot.test.js", run: "npm test" },
          ],
          guarded: true,
        },
        {
          id: "BUG-004",
          title: "unverifiable root",
          channel: "edge",
          detectedBy: "ci",
          regressionTests: [{ repo: "dualtran-manage", path: "tests/edge.test.mjs", run: "node --test tests/edge.test.mjs" }],
          guarded: true,
        },
        {
          id: "BUG-005",
          title: "only planned",
          channel: "utools",
          detectedBy: "reviewer",
          regressionTests: [{ repo: "dualtran-utools", path: "tests/unit/planned.test.js", planned: true }],
          guarded: true,
        },
        {
          id: "BUG-006",
          title: "unguarded",
          channel: "extension",
          detectedBy: "user",
          regressionTests: [],
          guarded: false,
        },
      ],
    };

    const partialRoots = {
      "dualtran-extension": repoRoots["dualtran-extension"],
      "dualtran-utools": repoRoots["dualtran-utools"],
    };
    const report = buildReport(ledger, { repoRoots: partialRoots });
    expect(report.total).toBe(6);
    expect(report.selfReportedGuarded).toBe(5);
    expect(report.guardedRatio).toBe("2/6");
    expect(report.unguarded).toEqual(["BUG-006"]);
    expect(report.byChannel).toEqual({ amo: 1, extension: 2, utools: 2, edge: 1 });
    expect(report.byDetection).toEqual({ user: 3, reviewer: 2, ci: 1 });

    const unverifiedIds = report.unverified.map((item) => item.id);
    expect(unverifiedIds).toEqual(["BUG-002", "BUG-004", "BUG-005"]);
    const byId = Object.fromEntries(report.unverified.map((item) => [item.id, item.reasons.join("\n")]));
    expect(byId["BUG-002"]).toContain("tests/local/ghost.test.js");
    expect(byId["BUG-002"]).toContain("missing");
    expect(byId["BUG-004"]).toContain("dualtran-manage");
    expect(byId["BUG-004"]).toContain("unverifiable");
    expect(byId["BUG-005"]).toContain("planned");
  });

  it("reports every guarded bug as unverified when no repo root is available", () => {
    const ledger = {
      bugs: [
        {
          id: "BUG-007",
          title: "local unavailable",
          channel: "extension",
          detectedBy: "user",
          regressionTests: ["tests/local/exists.test.js"],
          guarded: true,
        },
      ],
    };
    const report = buildReport(ledger, { repoRoots: {} });
    expect(report.selfReportedGuarded).toBe(1);
    expect(report.guardedRatio).toBe("0/1");
    expect(report.unverified).toHaveLength(1);
    expect(report.unverified[0].id).toBe("BUG-007");
    expect(report.unverified[0].reasons.join("\n")).toContain("unverifiable");
  });
});

function makeBug(overrides = {}) {
  return {
    id: "BUG-001",
    title: "fixture bug",
    channel: "extension",
    detectedBy: "user",
    regressionTests: [],
    guarded: false,
    createdAt: "2026-12-01",
    ...overrides,
  };
}

function runMain(args, ledger, options = {}) {
  const ledgerPath = path.join(tmp, "ledger.json");
  fs.writeFileSync(ledgerPath, JSON.stringify(ledger));
  const out = [];
  const err = [];
  const code = main(args, {
    ledgerPath,
    repoRoots: options.repoRoots ?? repoRoots,
    stdout: (line) => out.push(line),
    stderr: (line) => err.push(line),
  });
  return { code, stdout: out.join("\n"), stderr: err.join("\n") };
}

describe("monthly report window and month filter", () => {
  it("filters bugs by the YYYY-MM prefix of createdAt (UTC) and reports the month window", () => {
    const ledger = {
      version: 2,
      bugs: [
        makeBug({ id: "BUG-001", createdAt: "2026-10-23", channel: "amo" }),
        makeBug({ id: "BUG-002", createdAt: "2026-12-01", channel: "extension" }),
        makeBug({ id: "BUG-007", createdAt: "2026-12-17T08:30:00Z", channel: "nightly", detectedBy: "ci" }),
        makeBug({ id: "BUG-008", createdAt: "2026-11-30", channel: "edge" }),
        makeBug({ id: "BUG-009", createdAt: "2026-12-31", channel: "extension" }),
      ],
    };

    const json = runMain(["--month", "2026-12", "--json"], ledger);
    expect(json.code).toBe(0);
    const report = JSON.parse(json.stdout);
    expect(report.total).toBe(3);
    expect(report.unguarded).toEqual(["BUG-002", "BUG-007", "BUG-009"]);
    expect(report.byChannel).toEqual({ extension: 2, nightly: 1 });
    expect(report.byDetection).toEqual({ user: 2, ci: 1 });
    expect(report.window).toEqual({
      kind: "month",
      month: "2026-12",
      from: "2026-12-01",
      to: "2026-12-31",
    });
    expect(Object.keys(report.byMonth)).toEqual(["2026-12"]);
    expect(report.byMonth["2026-12"]).toEqual({
      total: 3,
      guarded: 0,
      unguarded: ["BUG-002", "BUG-007", "BUG-009"],
    });

    const text = runMain(["--month", "2026-12"], ledger);
    expect(text.code).toBe(0);
    const lines = text.stdout.split("\n");
    expect(lines[0]).toBe("统计窗口：createdAt ∈ [2026-12-01, 2026-12-31]（UTC，YYYY-MM 月份口径）");
    expect(text.stdout).toContain("逃逸缺陷总数：3");
    expect(text.stdout).toContain("分月：2026-12=3");
    expect(text.stdout).not.toContain("2026-10");
  });

  it("keeps the full scope without --month, prints the all-ledger window and byMonth buckets", () => {
    writeRepoFile("dualtran-extension", "tests/local/guarded.test.js");
    const ledger = {
      version: 2,
      bugs: [
        makeBug({
          id: "BUG-001",
          createdAt: "2026-10-23",
          channel: "amo",
          guarded: true,
          regressionTests: ["tests/local/guarded.test.js"],
        }),
        makeBug({ id: "BUG-002", createdAt: "2026-12-01", channel: "extension" }),
        makeBug({ id: "BUG-003", createdAt: "2026-12-17", channel: "extension" }),
      ],
    };

    const json = runMain(["--json"], ledger);
    expect(json.code).toBe(0);
    const report = JSON.parse(json.stdout);
    expect(report.total).toBe(3);
    expect(report.window).toEqual({ kind: "all", from: "2026-10-23", to: "2026-12-17" });
    expect(report.window.month).toBeUndefined();
    expect(report.byMonth).toEqual({
      "2026-10": { total: 1, guarded: 1, unguarded: [] },
      "2026-12": { total: 2, guarded: 0, unguarded: ["BUG-002", "BUG-003"] },
    });

    const text = runMain([], ledger);
    expect(text.code).toBe(0);
    const lines = text.stdout.split("\n");
    expect(lines[0]).toBe("统计窗口：全部台账（createdAt 2026-10-23 ~ 2026-12-17）");
    expect(text.stdout).toContain("逃逸缺陷总数：3");
    expect(text.stdout).toContain("分月：2026-10=1 2026-12=2");
  });

  it("reports total=0 for an empty month while still printing the month window", () => {
    const ledger = { version: 2, bugs: [makeBug({ id: "BUG-001", createdAt: "2026-10-23" })] };

    const json = runMain(["--month", "2026-11", "--json"], ledger);
    expect(json.code).toBe(0);
    const report = JSON.parse(json.stdout);
    expect(report.total).toBe(0);
    expect(report.byChannel).toEqual({});
    expect(report.byDetection).toEqual({});
    expect(report.unguarded).toEqual([]);
    expect(report.guardedRatio).toBe("0/0");
    expect(report.byMonth).toEqual({});
    expect(report.window).toEqual({
      kind: "month",
      month: "2026-11",
      from: "2026-11-01",
      to: "2026-11-30",
    });

    const text = runMain(["--month", "2026-11"], ledger);
    expect(text.code).toBe(0);
    const lines = text.stdout.split("\n");
    expect(lines[0]).toBe("统计窗口：createdAt ∈ [2026-11-01, 2026-11-30]（UTC，YYYY-MM 月份口径）");
    expect(text.stdout).toContain("逃逸缺陷总数：0");
    expect(text.stdout).toContain("分月：无");

    const february = JSON.parse(runMain(["--month", "2026-02", "--json"], ledger).stdout);
    expect(february.window).toEqual({
      kind: "month",
      month: "2026-02",
      from: "2026-02-01",
      to: "2026-02-28",
    });
    const leap = JSON.parse(runMain(["--month", "2024-02", "--json"], ledger).stdout);
    expect(leap.window.to).toBe("2024-02-29");
  });

  it.each(["2026-13", "2026-00", "2026-1", "2026-12-01", "2026-1a", "abcd-12", ""])(
    "rejects invalid month %j with exit 2, usage on stderr and no report on stdout",
    (value) => {
      const res = runMain(["--month", value], { version: 2, bugs: [] });
      expect(res.code).toBe(2);
      expect(res.stderr).toContain("用法");
      expect(res.stdout).toBe("");
    }
  );

  it("rejects a missing --month value, an invalid --month= form and unknown flags with exit 2", () => {
    for (const args of [["--month"], ["--month", "--json"], ["--month=2026-13"], ["--bogus"]]) {
      const res = runMain(args, { version: 2, bugs: [] });
      expect(res.code).toBe(2);
      expect(res.stderr).toContain("用法");
      expect(res.stdout).toBe("");
    }
    const ok = runMain(["--month=2026-12", "--json"], {
      version: 2,
      bugs: [makeBug({ id: "BUG-001", createdAt: "2026-12-02" })],
    });
    expect(ok.code).toBe(0);
    expect(JSON.parse(ok.stdout).total).toBe(1);
  });

  it("exits 2 from the real CLI process for an invalid month without printing JSON", () => {
    const res = spawnSync(process.execPath, [SCRIPT_PATH, "--month", "2026-13", "--json"], {
      encoding: "utf8",
    });
    expect(res.status).toBe(2);
    expect(res.stdout).toBe("");
    expect(res.stderr).toContain("用法");
  });

  it("keeps the legacy JSON keys and adds window/byMonth in both modes", () => {
    const ledger = {
      version: 2,
      bugs: [
        makeBug({ id: "BUG-001", createdAt: "2026-10-23" }),
        makeBug({ id: "BUG-002", createdAt: "2026-12-05" }),
      ],
    };

    for (const args of [["--json"], ["--json", "--month", "2026-12"]]) {
      const res = runMain(args, ledger);
      expect(res.code).toBe(0);
      const report = JSON.parse(res.stdout);
      for (const key of ["at", "total", "byChannel", "byDetection", "unguarded", "guardedRatio"]) {
        expect(report).toHaveProperty(key);
      }
      expect(report).toHaveProperty("selfReportedGuarded");
      expect(report).toHaveProperty("unverified");
      expect(report.window).toEqual(
        expect.objectContaining({ kind: args.includes("--month") ? "month" : "all" })
      );
      expect(typeof report.window.from).toBe("string");
      expect(typeof report.window.to).toBe("string");
      for (const bucket of Object.values(report.byMonth)) {
        expect(Object.keys(bucket).sort()).toEqual(["guarded", "total", "unguarded"]);
        expect(Array.isArray(bucket.unguarded)).toBe(true);
      }
    }
  });

  it("derives guardedRatio and byMonth.guarded from buildReport (verified guard definition)", () => {
    writeRepoFile("dualtran-extension", "tests/local/guarded.test.js");
    const ledger = {
      version: 2,
      bugs: [
        makeBug({
          id: "BUG-101",
          createdAt: "2026-12-02",
          channel: "extension",
          detectedBy: "user",
          guarded: true,
          regressionTests: ["tests/local/guarded.test.js"],
        }),
        makeBug({
          id: "BUG-102",
          createdAt: "2026-12-03",
          channel: "extension",
          detectedBy: "reviewer",
          guarded: true,
          regressionTests: ["tests/local/missing.test.js"],
        }),
        makeBug({ id: "BUG-103", createdAt: "2026-12-04", channel: "amo", detectedBy: "ci", guarded: false }),
        makeBug({
          id: "BUG-104",
          createdAt: "2026-10-10",
          channel: "amo",
          detectedBy: "user",
          guarded: true,
          regressionTests: ["tests/local/guarded.test.js"],
        }),
      ],
    };

    const december = ledger.bugs.filter((bug) => bug.createdAt.startsWith("2026-12"));
    const expectedDecember = buildReport({ ...ledger, bugs: december }, { repoRoots });
    const decemberReport = buildMonthlyReport(ledger, { month: "2026-12", repoRoots });
    expect(decemberReport.guardedRatio).toBe(expectedDecember.guardedRatio);
    expect(decemberReport.guardedRatio).toBe("1/3");
    expect(decemberReport.byMonth["2026-12"]).toEqual({
      total: 3,
      guarded: 1,
      unguarded: ["BUG-103"],
    });
    expect(decemberReport.unverified.map((item) => item.id)).toEqual(["BUG-102"]);
    expect(decemberReport.selfReportedGuarded).toBe(2);

    const expectedAll = buildReport(ledger, { repoRoots });
    const allReport = buildMonthlyReport(ledger, { repoRoots });
    expect(allReport.guardedRatio).toBe(expectedAll.guardedRatio);
    expect(allReport.guardedRatio).toBe("2/4");
    expect(allReport.byMonth["2026-10"]).toEqual({ total: 1, guarded: 1, unguarded: [] });
    expect(allReport.byMonth["2026-12"]).toEqual({ total: 3, guarded: 1, unguarded: ["BUG-103"] });
  });

  it("reports null window bounds when the ledger is empty", () => {
    const res = runMain(["--json"], { version: 2, bugs: [] });
    expect(res.code).toBe(0);
    const report = JSON.parse(res.stdout);
    expect(report.total).toBe(0);
    expect(report.window).toEqual({ kind: "all", from: null, to: null });
    expect(report.byMonth).toEqual({});
  });
});
