/**
 * Baseline version of the Obsidian plugin repo for the store audit.
 *
 * The audit used to read `~/DualTran-hosts/dualtran-obsidian/manifest.json` straight from
 * the working tree. That checkout is a developer tree, not a pinned ref: leaving it on a
 * WIP branch with a version bump (0.9.1 while main was still 0.9.0) turned the nightly
 * matrix red even though nothing had been published. Read `origin/main` instead — the
 * same pinned-remote baseline the nightly wrapper uses for the extension repo itself —
 * and fetch it first so a stale clone cannot pin an old version.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const OBSIDIAN_BRANCH = "main";
export const OBSIDIAN_REF = `origin/${OBSIDIAN_BRANCH}`;

export function defaultObsidianRepoDir(home = os.homedir()) {
  return path.join(home, "DualTran-hosts", "dualtran-obsidian");
}

/**
 * Manifest version at `ref` in the Obsidian clone; never reads the working tree.
 * Returns "" when the clone or ref is unavailable (the audit then skips the comparison).
 */
export function localObsidianVersion({
  repoDir = defaultObsidianRepoDir(),
  ref = OBSIDIAN_REF,
  branch = OBSIDIAN_BRANCH,
  fetch = true,
} = {}) {
  if (!fs.existsSync(path.join(repoDir, ".git"))) return "";
  if (fetch) {
    try {
      execFileSync("git", ["-C", repoDir, "fetch", "-q", "origin", branch], {
        stdio: "ignore",
        timeout: 15000,
      });
    } catch {
      // Network unavailable: fall back to the existing remote-tracking ref.
    }
  }
  try {
    const raw = execFileSync("git", ["-C", repoDir, "show", `${ref}:manifest.json`], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    return JSON.parse(raw).version || "";
  } catch {
    return "";
  }
}
