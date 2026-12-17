import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  REPO_ROOT_MAP,
  checkPullRequest,
  defaultRepoRoots,
  parseBugIds,
  validateLedger,
} from "../../scripts/check-bug-ledger.mjs";

let tmp;
let repoRoots;

function writeRepoFile(repo, relPath, content = "// fixture\n") {
  const full = path.join(repoRoots[repo], relPath);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
  return full;
}

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bug-ledger-"));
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

function localLedger() {
  writeRepoFile("dualtran-extension", "tests/options/providerSort.test.js");
  return {
    version: 2,
    bugs: [
      {
        id: "BUG-003",
        title: "provider order",
        regressionTests: ["tests/options/providerSort.test.js"],
        guarded: true,
      },
      {
        id: "BUG-004",
        title: "missing guard",
        regressionTests: [],
        guarded: false,
      },
    ],
  };
}

describe("parseBugIds", () => {
  it("extracts unique ids in first-seen order", () => {
    expect(parseBugIds("Fixes BUG-003 and BUG-001, again BUG-003")).toEqual(["BUG-003", "BUG-001"]);
  });

  it("ignores lookalikes", () => {
    expect(parseBugIds("BUG-3 ABUG-004 bug-004")).toEqual([]);
  });
});

describe("repo root mapping", () => {
  it("exports the policy mapping as a single source", () => {
    expect(REPO_ROOT_MAP).toEqual({
      "dualtran-extension": ".",
      "dualtran-utools": "../DualTran-hosts/dualtran-utools",
      "dualtran-manage": "../DualTran-manage",
    });
  });

  it("resolves default roots relative to the extension root", () => {
    const roots = defaultRepoRoots(path.join(tmp, "extension"));
    expect(roots["dualtran-extension"]).toBe(path.join(tmp, "extension"));
    expect(roots["dualtran-utools"]).toBe(path.join(tmp, "DualTran-hosts", "dualtran-utools"));
    expect(roots["dualtran-manage"]).toBe(path.join(tmp, "DualTran-manage"));
  });
});

describe("validateLedger", () => {
  it("accepts a well-formed ledger with injected repo roots", () => {
    expect(validateLedger(localLedger(), { repoRoots })).toEqual({ errors: [], warnings: [] });
  });

  it("reports duplicates and missing arrays", () => {
    const broken = { bugs: [{ id: "BUG-001", title: "x", guarded: true }, { id: "BUG-001", title: "y", guarded: true }] };
    const { errors } = validateLedger(broken, { repoRoots });
    expect(errors.some((p) => p.includes("duplicate"))).toBe(true);
    expect(errors.some((p) => p.includes("regressionTests"))).toBe(true);
  });

  it("reports a guarded=true local test path that does not exist", () => {
    const ledger = {
      bugs: [
        {
          id: "BUG-101",
          title: "local missing",
          regressionTests: ["tests/missing/ghost.test.js"],
          guarded: true,
        },
      ],
    };
    const { errors } = validateLedger(ledger, { repoRoots });
    expect(errors.join("\n")).toContain("BUG-101");
    expect(errors.join("\n")).toContain("dualtran-extension:tests/missing/ghost.test.js");
    expect(errors.join("\n")).toContain("missing");
  });

  it("accepts a guarded=true external test that exists under the injected root", () => {
    writeRepoFile("dualtran-utools", "tests/unit/preloadBoot.test.js");
    const ledger = {
      bugs: [
        {
          id: "BUG-102",
          title: "external ok",
          regressionTests: [
            {
              repo: "dualtran-utools",
              path: "tests/unit/preloadBoot.test.js",
              run: "npx vitest run tests/unit/preloadBoot.test.js",
            },
          ],
          guarded: true,
        },
      ],
    };
    expect(validateLedger(ledger, { repoRoots })).toEqual({ errors: [], warnings: [] });
  });

  it("reports a guarded=true external test that is missing", () => {
    const ledger = {
      bugs: [
        {
          id: "BUG-103",
          title: "external missing",
          regressionTests: [
            {
              repo: "dualtran-manage",
              path: "tests/edgeReview.test.mjs",
              run: "node --test tests/edgeReview.test.mjs",
            },
          ],
          guarded: true,
        },
      ],
    };
    const { errors } = validateLedger(ledger, { repoRoots });
    expect(errors.join("\n")).toContain("dualtran-manage:tests/edgeReview.test.mjs");
    expect(errors.join("\n")).toContain("missing");
  });

  it("rejects a path that exists but is a directory", () => {
    fs.mkdirSync(path.join(repoRoots["dualtran-extension"], "tests/dir.test.js"), { recursive: true });
    const ledger = {
      bugs: [{ id: "BUG-104", title: "dir", regressionTests: ["tests/dir.test.js"], guarded: true }],
    };
    const { errors } = validateLedger(ledger, { repoRoots });
    expect(errors.join("\n")).toContain("dualtran-extension:tests/dir.test.js");
  });

  it("requires run on external repo entries", () => {
    writeRepoFile("dualtran-utools", "tests/unit/preloadBoot.test.js");
    const ledger = {
      bugs: [
        {
          id: "BUG-105",
          title: "external without run",
          regressionTests: [{ repo: "dualtran-utools", path: "tests/unit/preloadBoot.test.js" }],
          guarded: true,
        },
      ],
    };
    const { errors } = validateLedger(ledger, { repoRoots });
    expect(errors.join("\n")).toContain("BUG-105");
    expect(errors.join("\n")).toContain("run");
  });

  it("rejects unknown and missing repos", () => {
    writeRepoFile("dualtran-extension", "tests/options/providerSort.test.js");
    const ledger = {
      bugs: [
        {
          id: "BUG-106",
          title: "unknown repo",
          regressionTests: [{ repo: "dualtran-nowhere", path: "tests/a.test.js", run: "npm test" }],
          guarded: true,
        },
        {
          id: "BUG-107",
          title: "missing repo",
          regressionTests: [{ path: "tests/options/providerSort.test.js" }],
          guarded: true,
        },
      ],
    };
    const { errors } = validateLedger(ledger, { repoRoots });
    expect(errors.join("\n")).toContain("unknown repo");
    expect(errors.join("\n")).toContain("dualtran-nowhere");
    expect(errors.join("\n")).toContain("BUG-107");
  });

  it("rejects parent segments, absolute paths and backslashes", () => {
    writeRepoFile("dualtran-extension", "tests/options/providerSort.test.js");
    const ledger = {
      bugs: [
        { id: "BUG-108", title: "dotdot", regressionTests: ["../outside.test.js"], guarded: true },
        { id: "BUG-109", title: "absolute", regressionTests: ["/etc/passwd"], guarded: true },
        { id: "BUG-110", title: "backslash", regressionTests: ["tests\\options\\providerSort.test.js"], guarded: true },
      ],
    };
    const { errors } = validateLedger(ledger, { repoRoots });
    const text = errors.join("\n");
    expect(text).toContain("BUG-108");
    expect(text).toContain("..");
    expect(text).toContain("BUG-109");
    expect(text).toContain("absolute");
    expect(text).toContain("BUG-110");
    expect(text).toContain("POSIX");
  });

  it("rejects duplicate (repo, path) entries inside one bug", () => {
    writeRepoFile("dualtran-extension", "tests/options/providerSort.test.js");
    const ledger = {
      bugs: [
        {
          id: "BUG-111",
          title: "dup",
          regressionTests: [
            "tests/options/providerSort.test.js",
            { repo: "dualtran-extension", path: "tests/options/providerSort.test.js" },
          ],
          guarded: true,
        },
      ],
    };
    const { errors } = validateLedger(ledger, { repoRoots });
    expect(errors.join("\n")).toContain("duplicate");
  });

  it("rejects non-planned entries on guarded=false", () => {
    const ledger = {
      bugs: [
        {
          id: "BUG-112",
          title: "string path unguarded",
          regressionTests: ["tests/options/providerSort.test.js"],
          guarded: false,
        },
        {
          id: "BUG-113",
          title: "object path unguarded",
          regressionTests: [{ repo: "dualtran-extension", path: "tests/options/other.test.js" }],
          guarded: false,
        },
      ],
    };
    const { errors } = validateLedger(ledger, { repoRoots });
    const text = errors.join("\n");
    expect(text).toContain("BUG-112");
    expect(text).toContain("BUG-113");
    expect(text).toContain("planned");
  });

  it("accepts guarded=false planned paths that do not exist yet", () => {
    const ledger = {
      bugs: [
        {
          id: "BUG-114",
          title: "planned missing",
          regressionTests: [
            { repo: "dualtran-utools", path: "tests/unit/preloadBoot.test.js", planned: true },
            { repo: "dualtran-extension", path: "tests/scripts/future.test.js", planned: true },
          ],
          guarded: false,
        },
        { id: "BUG-115", title: "empty", regressionTests: [], guarded: false },
      ],
    };
    expect(validateLedger(ledger, { repoRoots })).toEqual({ errors: [], warnings: [] });
  });

  it("rejects guarded=false planned paths that already exist on disk", () => {
    writeRepoFile("dualtran-utools", "tests/unit/preloadBoot.test.js");
    const ledger = {
      bugs: [
        {
          id: "BUG-116",
          title: "planned exists",
          regressionTests: [{ repo: "dualtran-utools", path: "tests/unit/preloadBoot.test.js", planned: true }],
          guarded: false,
        },
      ],
    };
    const { errors } = validateLedger(ledger, { repoRoots });
    expect(errors.join("\n")).toContain("BUG-116");
    expect(errors.join("\n")).toContain("already exists");
  });

  it("rejects planned entries on guarded=true", () => {
    const ledger = {
      bugs: [
        {
          id: "BUG-117",
          title: "guarded planned",
          regressionTests: [
            { repo: "dualtran-utools", path: "tests/unit/preloadBoot.test.js", run: "npm test", planned: true },
          ],
          guarded: true,
        },
      ],
    };
    const { errors } = validateLedger(ledger, { repoRoots });
    expect(errors.join("\n")).toContain("BUG-117");
    expect(errors.join("\n")).toContain("planned");
  });

  it("errors on unavailable repo roots in release mode and only warns in PR mode", () => {
    const ledger = {
      bugs: [
        {
          id: "BUG-118",
          title: "external unavailable",
          regressionTests: [
            {
              repo: "dualtran-utools",
              path: "tests/unit/preloadBoot.test.js",
              run: "npx vitest run tests/unit/preloadBoot.test.js",
            },
          ],
          guarded: true,
        },
      ],
    };
    const partialRoots = { "dualtran-extension": repoRoots["dualtran-extension"] };

    const pr = validateLedger(ledger, { repoRoots: partialRoots });
    expect(pr.errors).toEqual([]);
    expect(pr.warnings.join("\n")).toContain("dualtran-utools");
    expect(pr.warnings.join("\n")).toContain("unverifiable");

    const release = validateLedger(ledger, { repoRoots: partialRoots, release: true });
    expect(release.errors.join("\n")).toContain("dualtran-utools");
  });
});

describe("checkPullRequest", () => {
  it("passes when the referenced bug's regression test is in the diff", () => {
    const result = checkPullRequest({
      ledger: localLedger(),
      body: "Fixes BUG-003",
      changedFiles: ["src/options/options.js", "tests/options/providerSort.test.js"],
      repoRoots,
    });
    expect(result.ok).toBe(true);
    expect(result.warnings.join()).toContain("BUG-004");
  });

  it("fails when the fix does not touch the regression test", () => {
    const result = checkPullRequest({
      ledger: localLedger(),
      body: "Fixes BUG-003",
      changedFiles: ["src/options/options.js"],
      repoRoots,
    });
    expect(result.ok).toBe(false);
    expect(result.errors.join()).toContain("tests/options/providerSort.test.js");
  });

  it("fails when the id is unknown", () => {
    const result = checkPullRequest({ ledger: localLedger(), body: "Fixes BUG-999", changedFiles: [], repoRoots });
    expect(result.ok).toBe(false);
    expect(result.errors.join()).toContain("missing from docs/bugs/ledger.json");
  });

  it("blocks a release while any bug is unguarded", () => {
    const result = checkPullRequest({ ledger: localLedger(), body: "", changedFiles: [], release: true, repoRoots });
    expect(result.ok).toBe(false);
    expect(result.errors.join()).toContain("release blocked");
  });

  it("only warns outside release mode", () => {
    const result = checkPullRequest({ ledger: localLedger(), body: "", changedFiles: [], release: false, repoRoots });
    expect(result.ok).toBe(true);
  });

  it("warns in PR mode when a referenced bug only has external-repo tests", () => {
    writeRepoFile("dualtran-utools", "tests/unit/preloadBoot.test.js");
    const ledger = {
      bugs: [
        {
          id: "BUG-005",
          title: "utools boot",
          regressionTests: [
            {
              repo: "dualtran-utools",
              path: "tests/unit/preloadBoot.test.js",
              run: "npx vitest run tests/unit/preloadBoot.test.js",
            },
          ],
          guarded: true,
        },
      ],
    };
    const result = checkPullRequest({
      ledger,
      body: "Fixes BUG-005",
      changedFiles: ["src/background.js"],
      release: false,
      repoRoots,
    });
    expect(result.ok).toBe(true);
    expect(result.warnings.join("\n")).toContain("BUG-005");
    expect(result.warnings.join("\n")).toContain("dualtran-utools");
    expect(result.warnings.join("\n")).toContain("diff");
  });

  it("only matches dualtran-extension entries against changed files", () => {
    writeRepoFile("dualtran-extension", "tests/options/local.test.js");
    writeRepoFile("dualtran-utools", "tests/unit/preloadBoot.test.js");
    const ledger = {
      bugs: [
        {
          id: "BUG-006",
          title: "mixed",
          regressionTests: [
            { repo: "dualtran-utools", path: "tests/unit/preloadBoot.test.js", run: "npm test" },
            "tests/options/local.test.js",
          ],
          guarded: true,
        },
      ],
    };
    const touchedExternalOnly = checkPullRequest({
      ledger,
      body: "Fixes BUG-006",
      changedFiles: ["tests/unit/preloadBoot.test.js"],
      repoRoots,
    });
    expect(touchedExternalOnly.ok).toBe(false);

    const touchedLocal = checkPullRequest({
      ledger,
      body: "Fixes BUG-006",
      changedFiles: ["tests/options/local.test.js"],
      repoRoots,
    });
    expect(touchedLocal.ok).toBe(true);
  });

  it("blocks release when a repo root is unavailable, but PR mode only warns", () => {
    const ledger = {
      bugs: [
        {
          id: "BUG-119",
          title: "external release",
          regressionTests: [
            { repo: "dualtran-manage", path: "tests/edge.test.mjs", run: "node --test tests/edge.test.mjs" },
          ],
          guarded: true,
        },
      ],
    };
    const partialRoots = { "dualtran-extension": repoRoots["dualtran-extension"] };
    const release = checkPullRequest({ ledger, body: "", changedFiles: [], release: true, repoRoots: partialRoots });
    expect(release.ok).toBe(false);
    expect(release.errors.join("\n")).toContain("dualtran-manage");

    const pr = checkPullRequest({ ledger, body: "", changedFiles: [], release: false, repoRoots: partialRoots });
    expect(pr.ok).toBe(true);
    expect(pr.warnings.join("\n")).toContain("dualtran-manage");
  });
});
