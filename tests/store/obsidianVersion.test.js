import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { localObsidianVersion } from "../../scripts/store/obsidianVersion.mjs";

function git(cwd, args) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@example.com",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.com",
    },
  });
}

function writeManifest(dir, version) {
  writeFileSync(
    join(dir, "manifest.json"),
    JSON.stringify({ id: "dualtran-translate", version }, null, 2),
  );
}

/**
 * A clone whose origin/main manifest is 0.9.0 while the checked-out branch carries an
 * unreleased 0.9.1 bump — the exact shape that turned the 2026-12-17 nightly red.
 */
function makeObsidianRepo() {
  const root = mkdtempSync(join(tmpdir(), "dualtran-obsidian-version-"));
  const seed = join(root, "seed");
  const remote = join(root, "remote.git");
  const work = join(root, "work");
  mkdirSync(seed);
  git(seed, ["init", "-q"]);
  git(seed, ["checkout", "-q", "-b", "main"]);
  writeManifest(seed, "0.9.0");
  git(seed, ["add", "manifest.json"]);
  git(seed, ["commit", "-q", "-m", "release 0.9.0"]);
  git(root, ["init", "-q", "--bare", remote]);
  git(seed, ["remote", "add", "origin", remote]);
  git(seed, ["push", "-q", "origin", "main"]);
  git(root, ["clone", "-q", "-b", "main", remote, work]);
  git(work, ["checkout", "-q", "-b", "fix/language-names-ui-lang"]);
  writeManifest(work, "0.9.1");
  git(work, ["commit", "-q", "-am", "fix: bump version for the open PR"]);
  return { root, seed, remote, work };
}

const dirs = [];
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop(), { recursive: true, force: true });
});

describe("obsidianVersion.localObsidianVersion (DUAA-21)", () => {
  it("reads origin/main, not an unreleased version bump on the checked-out branch", () => {
    const repo = makeObsidianRepo();
    dirs.push(repo.root);
    expect(JSON.parse(readFileSync(join(repo.work, "manifest.json"), "utf8")).version).toBe("0.9.1");
    expect(localObsidianVersion({ repoDir: repo.work })).toBe("0.9.0");
  });

  it("fetches origin/main before reading so a stale clone does not pin an old version", () => {
    const repo = makeObsidianRepo();
    dirs.push(repo.root);
    writeManifest(repo.seed, "0.9.2");
    git(repo.seed, ["commit", "-q", "-am", "release 0.9.2"]);
    git(repo.seed, ["push", "-q", "origin", "main"]);
    expect(localObsidianVersion({ repoDir: repo.work, fetch: false })).toBe("0.9.0");
    expect(localObsidianVersion({ repoDir: repo.work })).toBe("0.9.2");
  });

  it("returns an empty string when the clone does not exist", () => {
    expect(
      localObsidianVersion({
        repoDir: join(tmpdir(), "definitely-missing-dualtran-obsidian"),
        fetch: false,
      }),
    ).toBe("");
  });
});
