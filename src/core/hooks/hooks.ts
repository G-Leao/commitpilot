import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import type { SimpleGit } from "simple-git";

export const HOOK_MARKER = "# commitpilot-hook v1";
export const HOOK_NAMES = ["prepare-commit-msg", "commit-msg"] as const;
export type HookName = (typeof HOOK_NAMES)[number];

export interface HookStatus {
  name: HookName;
  path: string;
  installed: boolean;
  /** A hook file exists but was not written by CommitPilot. */
  foreign: boolean;
}

export interface HookInstallResult {
  hooksDir: string;
  installed: HookName[];
  skipped: Array<{ name: HookName; reason: string }>;
}

function hookScript(name: HookName): string {
  const invocation =
    name === "prepare-commit-msg"
      ? 'commitpilot hook prepare "$1" "$2"'
      : 'commitpilot lint --file "$1"';
  return [
    "#!/bin/sh",
    HOOK_MARKER,
    "# Installed by `commitpilot hook install`. Remove with `commitpilot hook uninstall`.",
    "# If CommitPilot is not on PATH the hook is a no-op, never a blocker.",
    "command -v commitpilot >/dev/null 2>&1 || exit 0",
    `exec ${invocation}`,
    "",
  ].join("\n");
}

/** Resolve the effective hooks directory, honoring core.hooksPath. */
export async function resolveHooksDir(git: SimpleGit, root: string): Promise<string> {
  const configured = (await git.raw(["config", "--get", "core.hooksPath"]).catch(() => "")).trim();
  if (configured) return isAbsolute(configured) ? configured : join(root, configured);
  const gitDir = (await git.revparse(["--git-dir"])).trim();
  const absoluteGitDir = isAbsolute(gitDir) ? gitDir : join(root, gitDir);
  return join(absoluteGitDir, "hooks");
}

export interface HookOptions {
  /** Explicit hooks directory, overriding core.hooksPath resolution. */
  hooksDir?: string;
}

export async function hookStatus(
  git: SimpleGit,
  root: string,
  options: HookOptions = {},
): Promise<HookStatus[]> {
  const dir = options.hooksDir ?? (await resolveHooksDir(git, root));
  return HOOK_NAMES.map((name) => {
    const path = join(dir, name);
    if (!existsSync(path)) return { name, path, installed: false, foreign: false };
    const ours = readFileSync(path, "utf8").includes(HOOK_MARKER);
    return { name, path, installed: ours, foreign: !ours };
  });
}

/**
 * Install prepare-commit-msg (fills an empty message with a suggestion)
 * and commit-msg (lints the final message). A pre-existing hook that
 * CommitPilot did not write is never overwritten — it is reported as
 * skipped so the user can merge it manually.
 */
export async function installHooks(
  git: SimpleGit,
  root: string,
  options: HookOptions = {},
): Promise<HookInstallResult> {
  const hooksDir = options.hooksDir ?? (await resolveHooksDir(git, root));
  try {
    mkdirSync(hooksDir, { recursive: true });
  } catch {
    throw new Error(
      `Hooks directory is not writable: ${hooksDir}. Check core.hooksPath (git config --get core.hooksPath).`,
    );
  }
  const installed: HookName[] = [];
  const skipped: HookInstallResult["skipped"] = [];
  for (const status of await hookStatus(git, root, { hooksDir })) {
    if (status.foreign) {
      skipped.push({
        name: status.name,
        reason: `existing hook not written by CommitPilot: ${status.path}`,
      });
      continue;
    }
    writeFileSync(status.path, hookScript(status.name), "utf8");
    try {
      chmodSync(status.path, 0o755);
    } catch {
      // Windows: executable bit is best-effort; Git for Windows runs sh hooks anyway.
    }
    installed.push(status.name);
  }
  return { hooksDir, installed, skipped };
}

/** Remove only hooks CommitPilot wrote; foreign hooks are left untouched. */
export async function uninstallHooks(
  git: SimpleGit,
  root: string,
  options: HookOptions = {},
): Promise<{ removed: HookName[]; kept: HookName[] }> {
  const removed: HookName[] = [];
  const kept: HookName[] = [];
  for (const status of await hookStatus(git, root, options)) {
    if (status.installed) {
      rmSync(status.path, { force: true });
      removed.push(status.name);
    } else if (status.foreign) {
      kept.push(status.name);
    }
  }
  return { removed, kept };
}

/**
 * prepare-commit-msg logic: fill the message file with the top suggestion
 * only when the user has not already written a message (empty file or
 * comments only) and Git is not reusing one (source: message/merge/squash/
 * commit). Returns true when the file was filled. The user still edits and
 * confirms in their editor — nothing is committed by the hook.
 */
export function prepareCommitMessage(
  fileContent: string,
  source: string | undefined,
  suggestion: string | null,
): { content: string; filled: boolean } {
  if (!suggestion) return { content: fileContent, filled: false };
  if (source && source !== "template") return { content: fileContent, filled: false };
  const meaningful = fileContent
    .split("\n")
    .filter((line) => line.trim() && !line.trim().startsWith("#"));
  if (meaningful.length > 0) return { content: fileContent, filled: false };
  const comments = fileContent
    .split("\n")
    .filter((line) => line.trim().startsWith("#"))
    .join("\n");
  return {
    content: `${suggestion}\n${comments ? `\n${comments}\n` : ""}`,
    filled: true,
  };
}
