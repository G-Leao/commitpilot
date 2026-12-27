#!/usr/bin/env node
import { Command } from "commander";
import { createInterface } from "node:readline/promises";
import { analyzeRepository, analyzeWithGit } from "../core/analyzer/analyze";
import { openRepository } from "../core/git/repository";
import { scanStaged } from "../core/security/scan";
import { runCommitWorkflow } from "../core/workflow/commit";
import { analyzeHistory } from "../core/history/history";
import { generateChangelog } from "../core/changelog/changelog";
import { formatLintReport, lintMessages, lintRange } from "../core/lint/lint";
import { formatSplit, suggestSplit } from "../core/split/split";
import {
  hookStatus,
  installHooks,
  prepareCommitMessage,
  uninstallHooks,
} from "../core/hooks/hooks";
import { generateSuggestions } from "../core/generator/generate";
import { appendGitignore, readGitignore, suggestGitignore } from "../core/ignore/ignore";
import { formatDoctor, runDoctor } from "../core/doctor/doctor";
import { discoverWorkspacePackages } from "../core/monorepo/scopes";
import { applyBodyTemplate } from "../core/templates/body";
import { findCodeowners, formatReviewers, suggestReviewers } from "../core/reviewers/codeowners";
import { executeUndo, formatUndoPlan, planUndo } from "../core/undo/undo";
import { writeFileSync } from "node:fs";
import { readFileSync } from "node:fs";
import { initConfig, loadConfig } from "../config/load";
import { suggestMessages } from "../ai/suggest";
import {
  bold,
  dim,
  formatAnalysis,
  formatFindings,
  formatHistory,
  green,
  red,
  yellow,
} from "../formatters/text";

const VERSION = "0.3.0";

function printJson(value: unknown): void {
  console.log(JSON.stringify(value, null, 2));
}

// Lazily-created shared readline with a line queue, so piped stdin
// (echo "1\ny" | commitpilot commit) is not lost between prompts.
let rl: ReturnType<typeof createInterface> | null = null;
const lineQueue: string[] = [];
const waiters: Array<(line: string) => void> = [];
let stdinClosed = false;

function ensureReadline(): void {
  if (rl) return;
  rl = createInterface({ input: process.stdin, output: process.stdout });
  rl.on("line", (line) => {
    const waiter = waiters.shift();
    if (waiter) waiter(line);
    else lineQueue.push(line);
  });
  rl.on("close", () => {
    stdinClosed = true;
    while (waiters.length > 0) waiters.shift()?.("");
  });
}

async function ask(question: string): Promise<string> {
  ensureReadline();
  process.stdout.write(question);
  const queued = lineQueue.shift();
  if (queued !== undefined) return queued.trim();
  if (stdinClosed) return "";
  return (await new Promise<string>((resolve) => waiters.push(resolve))).trim();
}

const program = new Command();
program
  .name("commitpilot")
  .description("Understand your changes. Commit with confidence.")
  .version(VERSION);

program
  .command("scan")
  .description("Analyze staged, unstaged and untracked changes")
  .option("--json", "machine-readable output")
  .action(async (opts: { json?: boolean }) => {
    const analysis = await analyzeRepository();
    if (opts.json) printJson(analysis);
    else console.log(formatAnalysis(analysis));
  });

program
  .command("generate")
  .description("Generate Conventional Commit message suggestions (staged first)")
  .option("--json", "machine-readable output")
  .option("--all", "consider all changes, not only staged")
  .option("--ai", "use the configured AI provider (falls back to local)")
  .option("--body", "apply the configured commit.bodyTemplate to each suggestion")
  .action(async (opts: { json?: boolean; all?: boolean; ai?: boolean; body?: boolean }) => {
    const { git, root } = await openRepository();
    const analysis = await analyzeWithGit(git, root);
    const staged = analysis.changes.filter((c) => c.area === "staged");
    const basis = opts.all || staged.length === 0 ? analysis.changes : staged;
    const diffText = await git.raw(["diff", "--cached"]).catch(() => "");
    const config = loadConfig(root);
    if (opts.ai) config.ai.enabled = true;
    const result = await suggestMessages(basis, diffText, config, {
      branch: analysis.branch,
      diffText,
      language: config.defaultLanguage,
      packages: discoverWorkspacePackages(root),
    });
    const messages = opts.body
      ? result.messages.map((m) =>
          applyBodyTemplate(m, config.commit.bodyTemplate, {
            branch: analysis.branch,
            files: basis.map((c) => c.path),
            additions: basis.reduce((sum, c) => sum + c.additions, 0),
            deletions: basis.reduce((sum, c) => sum + c.deletions, 0),
          }),
        )
      : result.messages;
    if (opts.body && !config.commit.bodyTemplate)
      console.log(yellow("No commit.bodyTemplate configured; showing subjects only."));
    if (opts.json) printJson({ basis: basis.length, source: result.source, suggestions: messages });
    else {
      if (staged.length === 0 && analysis.changes.length > 0)
        console.log(yellow("Nothing staged — suggestions based on all changes."));
      console.log(bold("SUGGESTED COMMIT MESSAGES"));
      messages.forEach((m, i) => console.log(`  ${i + 1}. ${green(m)}`));
      if (result.source === "local" && opts.ai && result.fallbackReason)
        console.log(yellow(`Local generator used: ${result.fallbackReason}.`));
    }
  });

program
  .command("security")
  .description("Inspect staged changes for sensitive files and secrets")
  .option("--json", "machine-readable output")
  .action(async (opts: { json?: boolean }) => {
    const { git, root } = await openRepository();
    const config = loadConfig(root);
    if (!config.security.enabled) {
      console.log(yellow("Security scan disabled in .commitpilot.json."));
      return;
    }
    const analysis = await analyzeWithGit(git, root);
    const findings = await scanStaged(git, analysis.changes, config.security);
    if (opts.json) printJson({ findings });
    else console.log(formatFindings(findings));
    if (findings.some((f) => f.severity === "critical")) process.exitCode = 1;
  });

program
  .command("history")
  .description("Analyze recent commit history")
  .option("--json", "machine-readable output")
  .option("-n, --limit <number>", "number of commits to analyze")
  .action(async (opts: { json?: boolean; limit?: string }) => {
    const { git, root } = await openRepository();
    const config = loadConfig(root);
    const limit = opts.limit ? Number(opts.limit) : config.history.defaultLimit;
    if (!Number.isInteger(limit) || limit < 1)
      throw new Error("--limit must be a positive integer.");
    const report = await analyzeHistory(git, limit);
    if (opts.json) printJson(report);
    else console.log(formatHistory(report));
  });

program
  .command("changelog")
  .description("Generate release notes from Conventional Commits in a ref range")
  .option("--from <ref>", "exclusive start ref/tag (e.g. v0.2.0)")
  .option("--to <ref>", "end ref", "HEAD")
  .option("--release <version>", "version heading", "Unreleased")
  .option("--date <date>", "release date (YYYY-MM-DD)")
  .option("-n, --limit <number>", "max commits to read")
  .option("--json", "machine-readable output")
  .action(
    async (opts: {
      from?: string;
      to: string;
      release: string;
      date?: string;
      limit?: string;
      json?: boolean;
    }) => {
      const { git } = await openRepository();
      const limit = opts.limit ? Number(opts.limit) : undefined;
      if (limit !== undefined && (!Number.isInteger(limit) || limit < 1))
        throw new Error("--limit must be a positive integer.");
      const report = await generateChangelog(git, {
        from: opts.from ?? null,
        to: opts.to,
        version: opts.release,
        date: opts.date ?? null,
        limit,
      });
      if (opts.json) printJson(report);
      else {
        process.stdout.write(report.markdown);
        console.log(dim(`Suggested version bump: ${report.suggestedBump}`));
      }
    },
  );

program
  .command("lint")
  .description("Validate commit messages (CI gate for pull requests)")
  .option("--range <range>", "git range to check, e.g. origin/main..HEAD")
  .option("-m, --message <message>", "lint a single message")
  .option("--file <path>", "lint the message in a file (commit-msg hook)")
  .option("--strict", "treat warnings as failures")
  .option("--json", "machine-readable output")
  .action(
    async (opts: {
      range?: string;
      message?: string;
      file?: string;
      strict?: boolean;
      json?: boolean;
    }) => {
      const { git, root } = await openRepository();
      const config = loadConfig(root);
      const options = { strict: opts.strict, conventional: config.conventionalCommits };
      let report;
      if (opts.range) report = await lintRange(git, opts.range, options);
      else if (opts.message)
        report = lintMessages([{ id: "message", message: opts.message }], options);
      else if (opts.file) {
        const text = readFileSync(opts.file, "utf8")
          .split("\n")
          .filter((line) => !line.startsWith("#"))
          .join("\n")
          .trim();
        report = lintMessages([{ id: opts.file, message: text }], options);
      } else {
        throw new Error("Pass --range <a..b>, --message <text> or --file <path>.");
      }
      if (opts.json) printJson(report);
      else console.log(formatLintReport(report));
      if (!report.ok) process.exitCode = 1;
    },
  );

program
  .command("split")
  .description("Suggest atomic commit groups for unrelated changes (never stages)")
  .option("--staged", "only consider staged changes")
  .option("--json", "machine-readable output")
  .action(async (opts: { staged?: boolean; json?: boolean }) => {
    const { git, root } = await openRepository();
    const analysis = await analyzeWithGit(git, root);
    const basis = opts.staged
      ? analysis.changes.filter((c) => c.area === "staged")
      : analysis.changes;
    const report = suggestSplit(basis, {
      branch: analysis.branch,
      packages: discoverWorkspacePackages(root),
    });
    if (opts.json) printJson(report);
    else console.log(formatSplit(report));
  });

const hook = program
  .command("hook")
  .description("Manage Git hooks (prepare-commit-msg suggestion + commit-msg lint)");

hook
  .command("install")
  .description("Install CommitPilot hooks (never overwrites foreign hooks)")
  .option("--dir <path>", "hooks directory (default: core.hooksPath or .git/hooks)")
  .action(async (opts: { dir?: string }) => {
    const { git, root } = await openRepository();
    const result = await installHooks(git, root, { hooksDir: opts.dir });
    for (const name of result.installed) console.log(green(`Installed ${name}`));
    for (const skip of result.skipped) console.log(yellow(`Skipped ${skip.name}: ${skip.reason}`));
    if (result.skipped.length > 0) process.exitCode = 1;
  });

hook
  .command("uninstall")
  .description("Remove hooks CommitPilot installed (foreign hooks stay)")
  .option("--dir <path>", "hooks directory (default: core.hooksPath or .git/hooks)")
  .action(async (opts: { dir?: string }) => {
    const { git, root } = await openRepository();
    const { removed, kept } = await uninstallHooks(git, root, { hooksDir: opts.dir });
    for (const name of removed) console.log(green(`Removed ${name}`));
    for (const name of kept) console.log(yellow(`Kept foreign hook ${name}`));
    if (removed.length === 0 && kept.length === 0)
      console.log(yellow("No CommitPilot hooks installed."));
  });

hook
  .command("status")
  .description("Show hook installation status")
  .option("--dir <path>", "hooks directory (default: core.hooksPath or .git/hooks)")
  .option("--json", "machine-readable output")
  .action(async (opts: { dir?: string; json?: boolean }) => {
    const { git, root } = await openRepository();
    const statuses = await hookStatus(git, root, { hooksDir: opts.dir });
    if (opts.json) printJson({ hooks: statuses });
    else
      for (const status of statuses)
        console.log(
          `${status.name}: ${status.installed ? green("installed") : status.foreign ? yellow("foreign hook present") : "not installed"} (${status.path})`,
        );
  });

// Invoked by the prepare-commit-msg hook script, not meant for direct use.
hook
  .command("prepare <file> [source]")
  .description("Fill an empty commit message file with the top suggestion")
  .action(async (file: string, source?: string) => {
    try {
      const { git, root } = await openRepository();
      const analysis = await analyzeWithGit(git, root);
      const staged = analysis.changes.filter((c) => c.area === "staged");
      const diffText = await git.raw(["diff", "--cached"]).catch(() => "");
      const config = loadConfig(root);
      const top = generateSuggestions(staged, {
        branch: analysis.branch,
        diffText,
        language: config.defaultLanguage,
        packages: discoverWorkspacePackages(root),
      })[0]?.message;
      const suggestion = top
        ? applyBodyTemplate(top, config.commit.bodyTemplate, {
            branch: analysis.branch,
            files: staged.map((c) => c.path),
            additions: staged.reduce((sum, c) => sum + c.additions, 0),
            deletions: staged.reduce((sum, c) => sum + c.deletions, 0),
          })
        : null;
      const current = readFileSync(file, "utf8");
      const { content, filled } = prepareCommitMessage(current, source, suggestion);
      if (filled) writeFileSync(file, content, "utf8");
    } catch {
      // A hook must never block a commit because suggestion failed.
    }
  });

program
  .command("ignore")
  .description("Suggest .gitignore entries from untracked noise")
  .option("--write", "append the suggestions to .gitignore")
  .option("--json", "machine-readable output")
  .action(async (opts: { write?: boolean; json?: boolean }) => {
    const { git, root } = await openRepository();
    const analysis = await analyzeWithGit(git, root);
    const suggestions = suggestGitignore(analysis.changes, readGitignore(root));
    const added = opts.write ? appendGitignore(root, suggestions) : [];
    if (opts.json) printJson({ suggestions, added });
    else if (suggestions.length === 0)
      console.log(green("No .gitignore suggestions — untracked files look intentional."));
    else {
      console.log(bold("SUGGESTED .GITIGNORE ENTRIES"));
      for (const s of suggestions)
        console.log(`  ${s.pattern}  ${dim(`(${s.reason}; ${s.files.length} file(s))`)}`);
      console.log(
        added.length > 0
          ? green(`Added ${added.length} entr${added.length === 1 ? "y" : "ies"} to .gitignore.`)
          : yellow("Run with --write to append them to .gitignore."),
      );
    }
  });

program
  .command("doctor")
  .description("Diagnose runtime, Git identity, config, hooks and AI setup")
  .option("--json", "machine-readable output")
  .action(async (opts: { json?: boolean }) => {
    const { git, root } = await openRepository();
    const report = await runDoctor(git, root);
    if (opts.json) printJson(report);
    else console.log(formatDoctor(report));
    if (!report.ok) process.exitCode = 1;
  });

program
  .command("config")
  .description("Show the effective configuration")
  .option("--json", "machine-readable output")
  .action(async (opts: { json?: boolean }) => {
    const { root } = await openRepository();
    const config = loadConfig(root);
    if (opts.json) printJson(config);
    else {
      console.log(bold("CONFIGURATION"));
      console.log(JSON.stringify(config, null, 2));
    }
  });

program
  .command("init")
  .description("Create .commitpilot.json in the repository root")
  .action(async () => {
    const { root } = await openRepository();
    const { path, created } = initConfig(root);
    console.log(created ? green(`Created ${path}`) : yellow(`Already exists: ${path}`));
  });

program
  .command("commit")
  .description("Interactive commit workflow (staged changes only, always confirms)")
  .option("-m, --message <message>", "use this message instead of a suggestion")
  .action(async (opts: { message?: string }) => {
    const { git, root } = await openRepository();
    const config = loadConfig(root);
    const outcome = await runCommitWorkflow({
      git,
      root,
      config,
      ask,
      log: (line) => console.log(line),
      message: opts.message,
      packages: discoverWorkspacePackages(root),
    });
    if (
      outcome.status === "nothing-staged" ||
      outcome.status === "conflict" ||
      outcome.status === "blocked"
    )
      process.exitCode = 1;
  });

program
  .command("reviewers")
  .description("Suggest reviewers for the current changes from CODEOWNERS")
  .option("--staged", "only consider staged changes")
  .option("--json", "machine-readable output")
  .action(async (opts: { staged?: boolean; json?: boolean }) => {
    const { git, root } = await openRepository();
    const analysis = await analyzeWithGit(git, root);
    const basis = opts.staged
      ? analysis.changes.filter((c) => c.area === "staged")
      : analysis.changes;
    const codeowners = findCodeowners(root);
    const report = suggestReviewers(
      basis,
      codeowners?.rules ?? [],
      codeowners?.relativePath ?? null,
    );
    if (opts.json) printJson(report);
    else console.log(formatReviewers(report));
    if (!codeowners) process.exitCode = 1;
  });

program
  .command("undo")
  .description("Undo the last commit, keeping its changes (never a hard reset)")
  .option("--mixed", "keep changes unstaged instead of staged")
  .option("--force", "allow undoing a commit already on a remote-tracking branch")
  .option("--yes", "skip the confirmation prompt")
  .option("--json", "machine-readable output (plan only, unless --yes is also passed)")
  .action(async (opts: { mixed?: boolean; force?: boolean; yes?: boolean; json?: boolean }) => {
    const { git } = await openRepository();
    const options = {
      mode: opts.mixed ? ("mixed" as const) : ("soft" as const),
      force: opts.force,
    };
    const plan = await planUndo(git, options);
    if (!plan.canUndo) {
      if (opts.json) printJson(plan);
      else console.log(formatUndoPlan(plan));
      process.exitCode = 1;
      return;
    }
    if (opts.json && !opts.yes) {
      printJson(plan);
      return;
    }
    if (!opts.yes) {
      console.log(formatUndoPlan(plan));
      const confirm = await ask("\nUndo this commit? [y/N] ");
      if (!/^y(es)?$/i.test(confirm)) {
        console.log(yellow("Cancelled. Nothing was changed."));
        return;
      }
    }
    const result = await executeUndo(git, options);
    if (opts.json) printJson(result);
    else
      console.log(
        green(
          `Undid ${result.undone.sha.slice(0, 7)} ${result.undone.subject}. ` +
            (plan.mode === "soft"
              ? "Its changes are staged again."
              : "Its changes are back in the working tree, unstaged."),
        ),
      );
  });

program
  .parseAsync(process.argv)
  .catch((error: unknown) => {
    console.error(red(error instanceof Error ? error.message : String(error)));
    process.exitCode = 1;
  })
  .finally(() => rl?.close());
