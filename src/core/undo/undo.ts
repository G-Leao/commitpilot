import type { SimpleGit } from "simple-git";

/**
 * Guided undo of the last commit.
 *
 * Undoing a commit is where people reach for `reset --hard` and lose work,
 * so this only ever runs `reset --soft` (changes stay staged) or
 * `reset --mixed` (changes stay in the working tree, unstaged). It refuses
 * the cases where a plain reset is the wrong tool: no commits, the root
 * commit, a merge commit, and a commit that already exists on a
 * remote-tracking branch, unless the caller explicitly forces that last
 * one after seeing the warning. Planning is read-only; executing re-plans
 * first, so a stale plan can never run.
 */

export type UndoMode = "soft" | "mixed";

export interface UndoOptions {
  mode?: UndoMode;
  /** Allow undoing a commit that is already on a remote-tracking branch. */
  force?: boolean;
}

export interface UndoPlan {
  canUndo: boolean;
  /** Why undo is refused. Empty when canUndo is true. */
  reasons: string[];
  warnings: string[];
  branch: string | null;
  head: { sha: string; subject: string; parents: number } | null;
  /** Remote-tracking branches that already contain HEAD. */
  pushedTo: string[];
  /** Unstaged or untracked files currently in the working tree. */
  dirtyFiles: number;
  mode: UndoMode;
  /** The exact command executeUndo would run. Never a hard reset. */
  command: string;
}

async function raw(git: SimpleGit, args: string[]): Promise<string> {
  return (await git.raw(args).catch(() => "")).trim();
}

export async function planUndo(git: SimpleGit, options: UndoOptions = {}): Promise<UndoPlan> {
  const mode = options.mode ?? "soft";
  const command = `git reset --${mode} HEAD~1`;
  const branch = (await raw(git, ["branch", "--show-current"])) || null;
  const sha = await raw(git, ["rev-parse", "--verify", "HEAD"]);
  const status = await raw(git, ["status", "--porcelain"]);
  const dirtyFiles = status ? status.split("\n").length : 0;

  if (!sha) {
    return {
      canUndo: false,
      reasons: ["There are no commits to undo yet."],
      warnings: [],
      branch,
      head: null,
      pushedTo: [],
      dirtyFiles,
      mode,
      command,
    };
  }

  const subject = await raw(git, ["log", "-1", "--pretty=%s"]);
  const parentLine = await raw(git, ["rev-list", "--parents", "-n", "1", "HEAD"]);
  const parents = Math.max(0, parentLine.split(/\s+/).filter(Boolean).length - 1);
  const pushedTo = (await raw(git, ["branch", "-r", "--contains", "HEAD"]))
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.includes("->"));

  const reasons: string[] = [];
  const warnings: string[] = [];
  if (parents === 0)
    reasons.push(
      "HEAD is the root commit, so there is no parent to reset to. " +
        "To start over, remove the commit yourself or delete the branch.",
    );
  if (parents > 1)
    reasons.push(
      "HEAD is a merge commit. A plain reset would drop the merge; " +
        "use git revert for merges that others may already have.",
    );
  if (pushedTo.length > 0 && !options.force)
    reasons.push(
      `HEAD already exists on ${pushedTo.join(", ")}. Undoing it locally ` +
        "would require a force-push to publish. Pass --force if that is really what you want.",
    );
  if (pushedTo.length > 0 && options.force)
    warnings.push(
      `HEAD already exists on ${pushedTo.join(", ")}: publishing this undo needs a force-push, ` +
        "which rewrites history for everyone who pulled it.",
    );
  if (!branch)
    warnings.push("Detached HEAD: the undone commit will only be reachable from the reflog.");
  if (dirtyFiles > 0)
    warnings.push(
      `${dirtyFiles} unstaged or untracked file(s) in the working tree stay untouched; ` +
        (mode === "soft"
          ? "the undone changes come back staged, next to them."
          : "the undone changes come back unstaged, mixed with them."),
    );

  return {
    canUndo: reasons.length === 0,
    reasons,
    warnings,
    branch,
    head: { sha, subject, parents },
    pushedTo,
    dirtyFiles,
    mode,
    command,
  };
}

export interface UndoResult {
  plan: UndoPlan;
  undone: { sha: string; subject: string };
}

/** Re-plan, then reset. Throws with the refusal reasons when unsafe. */
export async function executeUndo(git: SimpleGit, options: UndoOptions = {}): Promise<UndoResult> {
  const plan = await planUndo(git, options);
  if (!plan.canUndo || !plan.head) throw new Error(plan.reasons.join(" "));
  await git.raw(["reset", `--${plan.mode}`, "HEAD~1"]);
  return { plan, undone: { sha: plan.head.sha, subject: plan.head.subject } };
}

export function formatUndoPlan(plan: UndoPlan): string {
  const lines = ["UNDO LAST COMMIT"];
  if (plan.head)
    lines.push(
      `HEAD: ${plan.head.sha.slice(0, 7)} ${plan.head.subject}` +
        (plan.branch ? ` (on ${plan.branch})` : " (detached)"),
    );
  lines.push(
    plan.mode === "soft"
      ? "Mode: soft. The commit goes away, its changes stay staged."
      : "Mode: mixed. The commit goes away, its changes stay in the working tree, unstaged.",
    `Command: ${plan.command}`,
  );
  for (const warning of plan.warnings) lines.push(`Warning: ${warning}`);
  for (const reason of plan.reasons) lines.push(`Refused: ${reason}`);
  return lines.join("\n");
}
