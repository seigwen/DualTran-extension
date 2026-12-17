/**
 * Bug ledger guard (plan 83, P0; schema v2 cross-repo guards, plan 100).
 *
 * Enforces the rule that made four escaped defects possible to ship: a fix without a
 * regression test. Every bug recorded in docs/bugs/ledger.json must name the test(s)
 * that would catch it, and a pull request that references a bug must touch one of them.
 *
 * Schema v2 (backward compatible): a regressionTests entry is either
 *   - a string: shorthand for { repo: "dualtran-extension", path: <string>, planned: false }
 *   - an object: { repo, path, run?, planned? }
 * `guarded: true` must point at existing files (when the repo root is available) and
 * may not contain planned entries. `guarded: false` entries must be empty or planned.
 *
 * Usage:
 *   node scripts/check-bug-ledger.mjs                      # PR mode (reads PR body + git diff)
 *   node scripts/check-bug-ledger.mjs --release            # release mode (open bugs block)
 *   node scripts/check-bug-ledger.mjs --body-file pr.md --changed-files a.js,b.js
 *
 * Exit codes: 0 = ok, 1 = violations, 2 = usage/IO error.
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const LEDGER_PATH = path.join(ROOT, "docs", "bugs", "ledger.json");

/**
 * Single source of truth for repo names and their roots relative to this repo.
 * Exported so other scripts (monthly-report) resolve guards the same way.
 */
export const REPO_ROOT_MAP = Object.freeze({
  "dualtran-extension": ".",
  "dualtran-utools": "../DualTran-hosts/dualtran-utools",
  "dualtran-manage": "../DualTran-manage",
});

const KNOWN_REPOS = Object.keys(REPO_ROOT_MAP);

/**
 * Resolve all repo roots for a given extension repo root.
 * @param {string} [root]
 * @returns {Record<string, string>}
 */
export function defaultRepoRoots(root = ROOT) {
  const roots = {};
  for (const [repo, rel] of Object.entries(REPO_ROOT_MAP)) {
    roots[repo] = path.resolve(root, rel);
  }
  return roots;
}

function isDirectory(candidate) {
  if (typeof candidate !== "string" || !candidate) return false;
  try {
    return fs.statSync(candidate).isDirectory();
  } catch {
    return false;
  }
}

function availableRoot(repoRoots, repo) {
  const roots = repoRoots ?? defaultRepoRoots();
  const root = roots[repo];
  return isDirectory(root) ? root : null;
}

function regressionPathError(relPath) {
  if (typeof relPath !== "string" || relPath.length === 0) return "path must be a non-empty string";
  if (relPath.startsWith("/") || path.posix.isAbsolute(relPath)) {
    return "path must be relative (absolute paths are not allowed)";
  }
  if (relPath.includes("\\")) return "path must use POSIX separators (backslashes are not allowed)";
  if (relPath.includes("\0")) return "path contains a NUL byte";
  if (relPath.split("/").includes("..")) return 'path must not contain a ".." segment';
  return null;
}

function fileState(root, relPath) {
  const full = path.join(root, relPath);
  const stat = fs.statSync(full, { throwIfNoEntry: false });
  if (!stat) return { exists: false, isFile: false };
  return { exists: true, isFile: stat.isFile() };
}

/**
 * Normalize one regressionTests entry into the canonical shape.
 * @param {string|object} entry
 */
export function normalizeRegressionTest(entry) {
  if (typeof entry === "string") {
    return {
      isObject: false,
      malformed: false,
      repo: "dualtran-extension",
      path: entry,
      run: null,
      planned: false,
      valid: true,
      raw: entry,
    };
  }
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
    return {
      isObject: true,
      malformed: true,
      repo: null,
      path: null,
      run: null,
      planned: false,
      valid: false,
      raw: entry,
    };
  }
  const run = typeof entry.run === "string" && entry.run.trim() ? entry.run.trim() : null;
  return {
    isObject: true,
    malformed: false,
    repo: entry.repo,
    path: entry.path,
    run,
    planned: entry.planned === true,
    plannedValue: entry.planned,
    valid: true,
    raw: entry,
  };
}

function validateEntry(id, raw, guarded) {
  const entry = normalizeRegressionTest(raw);
  const errors = [];
  if (entry.malformed) {
    errors.push(`${id}: regressionTests entry must be a string or an object: ${JSON.stringify(raw)}`);
    return { entry, errors };
  }
  const label = `${entry.repo ?? "(missing repo)"}:${entry.path ?? "(missing path)"}`;
  let valid = true;
  if (typeof entry.repo !== "string" || entry.repo.length === 0) {
    errors.push(`${id}: regressionTests entry is missing "repo": ${JSON.stringify(raw)}`);
    valid = false;
  } else if (!KNOWN_REPOS.includes(entry.repo)) {
    errors.push(`${id}: unknown repo "${entry.repo}" in regressionTests entry ${label}`);
    valid = false;
  }
  if (typeof entry.path !== "string" || entry.path.length === 0) {
    errors.push(`${id}: regressionTests entry is missing "path": ${JSON.stringify(raw)}`);
    valid = false;
  } else {
    const pathError = regressionPathError(entry.path);
    if (pathError) {
      errors.push(`${id}: invalid regression test path "${entry.path}": ${pathError}`);
      valid = false;
    }
  }
  if (entry.isObject && "planned" in entry.raw && typeof entry.raw.planned !== "boolean") {
    errors.push(`${id}: regressionTests entry "planned" must be a boolean: ${label}`);
    valid = false;
  }
  if (entry.isObject && "run" in entry.raw && entry.raw.run !== undefined && entry.run === null) {
    errors.push(`${id}: regressionTests entry "run" must be a non-empty string: ${label}`);
    valid = false;
  }
  if (valid && entry.repo !== "dualtran-extension" && !entry.planned && !entry.run) {
    errors.push(`${id}: external regression test ${label} requires "run"`);
    valid = false;
  }
  entry.valid = valid;
  if (guarded === true && entry.planned) {
    errors.push(`${id}: guarded is true but regression test is marked planned: ${label}`);
  }
  return { entry, errors };
}

/**
 * Inspect one ledger bug: structural entry checks, guarded semantics and on-disk existence.
 * Shared by validateLedger and monthly-report so both use one notion of "verified".
 * @param {object} bug
 * @param {{repoRoots?: Record<string, string>, release?: boolean}} [options]
 * @returns {{id: string, errors: string[], warnings: string[], entries: object[], verified: boolean}}
 */
export function inspectBug(bug, { repoRoots, release = false } = {}) {
  const id = bug?.id ?? "(unknown)";
  const errors = [];
  const warnings = [];
  const entries = [];
  if (!bug || typeof bug !== "object") {
    errors.push(`invalid bug entry: ${JSON.stringify(bug)}`);
    return { id, errors, warnings, entries, verified: false };
  }
  if (!Array.isArray(bug.regressionTests)) {
    errors.push(`${id}: regressionTests must be an array`);
    return { id, errors, warnings, entries, verified: false };
  }

  const guarded = bug.guarded;
  const seen = new Set();
  for (const raw of bug.regressionTests) {
    const { entry, errors: entryErrors } = validateEntry(id, raw, guarded);
    errors.push(...entryErrors);
    if (entry.valid) {
      const key = `${entry.repo}\0${entry.path}`;
      if (seen.has(key)) {
        errors.push(`${id}: duplicate regression test entry ${entry.repo}:${entry.path}`);
      }
      seen.add(key);
    }
    entries.push(entry);
  }

  const label = (entry) => `${entry.repo}:${entry.path}`;
  if (guarded === true) {
    if (bug.regressionTests.length === 0) {
      errors.push(`${id}: guarded is true but regressionTests is empty`);
    }
    for (const entry of entries) {
      if (!entry.valid || entry.planned) continue;
      const root = availableRoot(repoRoots, entry.repo);
      if (!root) {
        entry.rootAvailable = false;
        if (release) {
          errors.push(`${id}: cannot verify ${label(entry)} — repo root for ${entry.repo} is unavailable`);
        } else {
          warnings.push(`${id}: unverifiable regression test ${label(entry)} (repo root for ${entry.repo} is unavailable)`);
        }
        continue;
      }
      entry.rootAvailable = true;
      const state = fileState(root, entry.path);
      entry.exists = state.exists;
      entry.isFile = state.isFile;
      if (!state.isFile) {
        errors.push(
          `${id}: guarded regression test ${state.exists ? "is not a file" : "missing"}: ${label(entry)}`
        );
      }
    }
  } else if (guarded === false) {
    for (const entry of entries) {
      if (!entry.valid) continue;
      if (!entry.planned) {
        errors.push(
          `${id}: guarded is false but regression test is not marked planned: ${label(entry)} (mark it planned or set guarded true)`
        );
        continue;
      }
      const root = availableRoot(repoRoots, entry.repo);
      if (!root) {
        entry.rootAvailable = false;
        if (release) {
          errors.push(`${id}: cannot verify planned regression test ${label(entry)} — repo root for ${entry.repo} is unavailable`);
        } else {
          warnings.push(`${id}: unverifiable planned regression test ${label(entry)} (repo root for ${entry.repo} is unavailable)`);
        }
        continue;
      }
      entry.rootAvailable = true;
      const state = fileState(root, entry.path);
      entry.exists = state.exists;
      if (state.exists) {
        errors.push(`${id}: planned regression test already exists: ${label(entry)} (set guarded true)`);
      }
    }
  }

  const verified =
    guarded === true &&
    entries.some((entry) => entry.valid && !entry.planned && entry.rootAvailable === true && entry.isFile === true);
  return { id, errors, warnings, entries, verified };
}

/**
 * Extract BUG-<digits> references from free text.
 * @param {string} text
 * @returns {string[]} unique ids, in first-seen order
 */
export function parseBugIds(text) {
  const ids = [];
  for (const match of String(text || "").matchAll(/\bBUG-(\d{3,})\b/g)) {
    const id = `BUG-${match[1]}`;
    if (!ids.includes(id)) ids.push(id);
  }
  return ids;
}

/**
 * Structural + guard validation of the ledger itself.
 * @param {object} ledger
 * @param {{repoRoots?: Record<string, string>, release?: boolean}} [options]
 * @returns {{errors: string[], warnings: string[]}}
 */
export function validateLedger(ledger, { repoRoots, release = false } = {}) {
  const errors = [];
  const warnings = [];
  if (!ledger || !Array.isArray(ledger.bugs)) return { errors: ["ledger.bugs must be an array"], warnings };
  const seen = new Set();
  for (const bug of ledger.bugs) {
    if (!bug?.id || !/^BUG-\d{3,}$/.test(bug.id)) errors.push(`invalid or missing id: ${JSON.stringify(bug?.id)}`);
    if (seen.has(bug?.id)) errors.push(`duplicate id: ${bug?.id}`);
    seen.add(bug?.id);
    if (!bug?.title) errors.push(`${bug?.id}: missing title`);
    if (typeof bug?.guarded !== "boolean") errors.push(`${bug?.id}: guarded must be a boolean`);
    const analysis = inspectBug(bug, { repoRoots, release });
    errors.push(...analysis.errors);
    warnings.push(...analysis.warnings);
  }
  return { errors, warnings };
}

/**
 * Decide whether the PR honours the ledger rule.
 * @param {{ledger: object, body?: string, changedFiles?: string[], release?: boolean, repoRoots?: Record<string, string>}} input
 * @returns {{ok: boolean, errors: string[], warnings: string[]}}
 */
export function checkPullRequest({ ledger, body = "", changedFiles = [], release = false, repoRoots }) {
  const errors = [];
  const warnings = [];
  const validation = validateLedger(ledger, { repoRoots, release });
  errors.push(...validation.errors);
  warnings.push(...validation.warnings);

  const bugs = Array.isArray(ledger?.bugs) ? ledger.bugs : [];
  const byId = new Map(bugs.map((bug) => [bug.id, bug]));
  const referenced = parseBugIds(body);

  for (const id of referenced) {
    const bug = byId.get(id);
    if (!bug) {
      errors.push(`${id} is referenced but missing from docs/bugs/ledger.json`);
      continue;
    }
    const rawEntries = Array.isArray(bug.regressionTests) ? bug.regressionTests : [];
    if (rawEntries.length === 0) {
      errors.push(`${id} has no regressionTests entry`);
      continue;
    }
    const entries = rawEntries
      .map(normalizeRegressionTest)
      .filter((entry) => !entry.malformed && typeof entry.repo === "string" && typeof entry.path === "string");
    const localEntries = entries.filter((entry) => entry.repo === "dualtran-extension");
    const externalRepos = [
      ...new Set(
        entries
          .filter((entry) => entry.repo !== "dualtran-extension" && KNOWN_REPOS.includes(entry.repo))
          .map((entry) => entry.repo)
      ),
    ];
    if (localEntries.length === 0) {
      if (externalRepos.length > 0) {
        const message = `${id}: guard lives in ${externalRepos.join(", ")}; this repo cannot verify the diff`;
        if (release) errors.push(message);
        else warnings.push(message);
      } else {
        errors.push(`${id} has no dualtran-extension regression test to match against the diff`);
      }
      continue;
    }
    const touched = localEntries.filter((entry) => changedFiles.includes(entry.path));
    if (touched.length === 0) {
      errors.push(
        `${id} is referenced but none of its regression tests changed in this PR (expected one of: ${localEntries
          .map((entry) => entry.path)
          .join(", ")})`
      );
    }
  }

  const unguarded = bugs.filter((bug) => bug.guarded === false).map((bug) => bug.id);
  if (unguarded.length) {
    const message = `${unguarded.length} bug(s) still unguarded: ${unguarded.join(", ")}`;
    if (release) errors.push(`release blocked — ${message}`);
    else warnings.push(message);
  }

  return { ok: errors.length === 0, errors, warnings };
}

function changedFilesFromGit() {
  const base = process.env.GITHUB_BASE_REF || "master";
  try {
    const out = execFileSync("git", ["diff", "--name-only", `origin/${base}...HEAD`], { cwd: ROOT, encoding: "utf8" });
    return out.split("\n").map((line) => line.trim()).filter(Boolean);
  } catch {
    // A shallow clone has no merge base; returning [] here would blame every BUG reference
    // instead of the actual problem, so say what happened.
    return null;
  }
}

function readBody(argv) {
  const fileIndex = argv.indexOf("--body-file");
  if (fileIndex !== -1 && argv[fileIndex + 1]) return fs.readFileSync(argv[fileIndex + 1], "utf8");
  if (process.env.PR_BODY) return process.env.PR_BODY;
  if (process.env.GITHUB_EVENT_PATH && fs.existsSync(process.env.GITHUB_EVENT_PATH)) {
    try {
      const event = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
      return `${event?.pull_request?.title || ""}\n${event?.pull_request?.body || ""}`;
    } catch {
      return "";
    }
  }
  return "";
}

function main(argv) {
  const release = argv.includes("--release");
  const filesIndex = argv.indexOf("--changed-files");
  const changedFiles =
    filesIndex !== -1 && argv[filesIndex + 1] ? argv[filesIndex + 1].split(",").map((f) => f.trim()) : changedFilesFromGit();

  if (changedFiles === null && parseBugIds(readBody(argv)).length > 0) {
    console.error(`[bug-ledger] cannot compute changed files (no merge base with origin/${process.env.GITHUB_BASE_REF || "master"}).`);
    console.error("[bug-ledger] in CI, check out with fetch-depth: 0 so the base branch is available.");
    return 2;
  }

  let ledger;
  try {
    ledger = JSON.parse(fs.readFileSync(LEDGER_PATH, "utf8"));
  } catch (error) {
    console.error(`[bug-ledger] cannot read ${LEDGER_PATH}: ${error.message}`);
    return 2;
  }

  const result = checkPullRequest({
    ledger,
    body: readBody(argv),
    changedFiles: changedFiles || [],
    release,
    repoRoots: defaultRepoRoots(),
  });
  for (const warning of result.warnings) console.warn(`[bug-ledger] warning: ${warning}`);
  for (const error of result.errors) console.error(`[bug-ledger] error: ${error}`);

  if (result.ok) {
    console.log(`[bug-ledger] ok — ${ledger.bugs.length} bug(s) tracked, ${result.warnings.length} warning(s)`);
    return 0;
  }
  return 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  process.exit(main(process.argv.slice(2)));
}
