import type { SimpleGit } from "simple-git";
import { suggestMessages } from "../../ai/suggest";
import type { CommitPilotConfig } from "../../config/schema";
import { bold, formatAnalysis, formatFindings, green, red, yellow } from "../../formatters/text";
import { analyzeWithGit } from "../analyzer/analyze";
import { validateMessage } from "../generator/generate";
import { hasCritical, scanStaged } from "../security/scan";
import type { WorkspacePackage } from "../monorepo/scopes";
import { applyBodyTemplate } from "../templates/body";

export type CommitOutcome =
  | { status: "committed"; message: string; commit: string }
  | { status: "cancelled"; reason: string }
  | { status: "blocked"; reason: string }
  | { status: "nothing-staged" }
  | { status: "conflict"; files: string[] };

export interface CommitWorkflowDeps {
  git: SimpleGit;
  root: string;
  config: CommitPilotConfig;
  ask: (question: string) => Promise<string>;
  log: (line: string) => void;
  /** Skip suggestion picking and use this message (still confirms). */
  message?: string;
  /** Workspace packages for manifest scopes, discovered by the caller. */
  packages?: WorkspacePackage[];
}

/**
 * The interactive commit workflow, extracted from the CLI so cancellation,
 * blocking and confirmation are unit-testable. Invariants: never stages,
 * never commits without explicit confirmation, cancellation commits nothing.
 */
export async function runCommitWorkflow(deps: CommitWorkflowDeps): Promise<CommitOutcome> {
  const { git, root, config, ask, log } = deps;
  const analysis = await analyzeWithGit(git, root);
  log(formatAnalysis(analysis));

  const staged = analysis.changes.filter((c) => c.area === "staged");
  if (staged.length === 0) {
    log(
      yellow(
        "\nNothing is staged. Stage files yourself first (git add …) — CommitPilot never stages for you.",
      ),
    );
    return { status: "nothing-staged" };
  }
  if (analysis.summary.conflicted.length > 0) {
    log(red("\nResolve merge conflicts before committing."));
    return { status: "conflict", files: analysis.summary.conflicted };
  }

  if (config.security.enabled) {
    const findings = await scanStaged(git, analysis.changes, config.security);
    log(`\n${formatFindings(findings)}`);
    if (hasCritical(findings) && config.security.blockOnCritical) {
      log(red("\nBlocked by security.blockOnCritical. Nothing was committed."));
      return { status: "blocked", reason: "critical security findings" };
    }
  }

  let message = deps.message;
  if (!message) {
    const diffText = await git.raw(["diff", "--cached"]).catch(() => "");
    const result = await suggestMessages(staged, diffText, config, {
      branch: analysis.branch,
      diffText,
      language: config.defaultLanguage,
      packages: deps.packages,
    });
    log(`\n${bold("SUGGESTED COMMIT MESSAGES")}`);
    result.messages.forEach((m, i) => log(`  ${i + 1}. ${green(m)}`));
    if (result.source === "local" && config.ai.enabled && result.fallbackReason)
      log(yellow(`Local generator used: ${result.fallbackReason}.`));
    const choice = await ask("\nPick a suggestion number, or type your own message: ");
    const index = Number(choice) - 1;
    message = Number.isInteger(index) && result.messages[index] ? result.messages[index] : choice;
    if (message) {
      const edited = await ask(`Edit message (Enter to keep "${message}"): `);
      if (edited) message = edited;
    }
  }
  if (!message) {
    log(yellow("Empty message. Cancelled — nothing was committed."));
    return { status: "cancelled", reason: "empty message" };
  }
  // A configured body template fills in the body, but only when the chosen
  // message has none: a body written by hand always wins.
  message = applyBodyTemplate(message, config.commit.bodyTemplate, {
    branch: analysis.branch,
    files: staged.map((c) => c.path),
    additions: staged.reduce((sum, c) => sum + c.additions, 0),
    deletions: staged.reduce((sum, c) => sum + c.deletions, 0),
  });

  for (const issue of validateMessage(message)) log(yellow(`  ${issue.level}: ${issue.message}`));
  const confirm = await ask(`\nCommit with message:\n  ${message}\nConfirm? [y/N] `);
  if (!/^y(es)?$/i.test(confirm)) {
    log(yellow("Cancelled — nothing was committed."));
    return { status: "cancelled", reason: "not confirmed" };
  }
  const result = await git.commit(message);
  log(green(`Committed ${result.commit} — ${message}`));
  return { status: "committed", message, commit: result.commit };
}
