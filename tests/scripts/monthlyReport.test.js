import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildReport } from "../../scripts/bugs/monthly-report.mjs";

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
