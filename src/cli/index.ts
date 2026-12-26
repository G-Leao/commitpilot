#!/usr/bin/env node
import { Command } from "commander";
import { createInterface } from "node:readline/promises";
import { analyzeRepository, analyzeWithGit } from "../core/analyzer/analyze";
import { openRepository } from "../core/git/repository";
import { validateMessage } from "../core/generator/generate";
import { hasCritical, scanStaged } from "../core/security/scan";
import { analyzeHistory } from "../core/history/history";
import { initConfig, loadConfig } from "../config/load";
import { suggestMessages } from "../ai/suggest";
import {
  bold,
  formatAnalysis,
  formatFindings,
  formatHistory,
  green,
  red,
  yellow,
} from "../formatters/text";

const VERSION = "0.1.0";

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
  .action(async (opts: { json?: boolean; all?: boolean; ai?: boolean }) => {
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
    });
    if (opts.json)
      printJson({ basis: basis.length, source: result.source, suggestions: result.messages });
    else {
      if (staged.length === 0 && analysis.changes.length > 0)
        console.log(yellow("Nothing staged — suggestions based on all changes."));
      console.log(bold("SUGGESTED COMMIT MESSAGES"));
      result.messages.forEach((m, i) => console.log(`  ${i + 1}. ${green(m)}`));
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
    const analysis = await analyzeWithGit(git, root);
    console.log(formatAnalysis(analysis));

    const staged = analysis.changes.filter((c) => c.area === "staged");
    if (staged.length === 0) {
      console.log(
        yellow(
          "\nNothing is staged. Stage files yourself first (git add …) — CommitPilot never stages for you.",
        ),
      );
      process.exitCode = 1;
      return;
    }
    if (analysis.summary.conflicted.length > 0) {
      console.log(red("\nResolve merge conflicts before committing."));
      process.exitCode = 1;
      return;
    }

    if (config.security.enabled) {
      const findings = await scanStaged(git, analysis.changes, config.security);
      console.log(`\n${formatFindings(findings)}`);
      if (hasCritical(findings) && config.security.blockOnCritical) {
        console.log(red("\nBlocked by security.blockOnCritical. Nothing was committed."));
        process.exitCode = 1;
        return;
      }
    }

    let message = opts.message;
    if (!message) {
      const diffText = await git.raw(["diff", "--cached"]).catch(() => "");
      const result = await suggestMessages(staged, diffText, config, {
        branch: analysis.branch,
        diffText,
      });
      console.log(`\n${bold("SUGGESTED COMMIT MESSAGES")}`);
      result.messages.forEach((m, i) => console.log(`  ${i + 1}. ${green(m)}`));
      if (result.source === "local" && config.ai.enabled && result.fallbackReason)
        console.log(yellow(`Local generator used: ${result.fallbackReason}.`));
      const choice = await ask("\nPick a suggestion number, or type your own message: ");
      const index = Number(choice) - 1;
      message = Number.isInteger(index) && result.messages[index] ? result.messages[index] : choice;
      if (message) {
        const edited = await ask(`Edit message (Enter to keep "${message}"): `);
        if (edited) message = edited;
      }
    }
    if (!message) {
      console.log(yellow("Empty message. Cancelled — nothing was committed."));
      return;
    }

    for (const issue of validateMessage(message))
      console.log(yellow(`  ${issue.level}: ${issue.message}`));
    const confirm = await ask(`\nCommit with message:\n  ${message}\nConfirm? [y/N] `);
    if (!/^y(es)?$/i.test(confirm)) {
      console.log(yellow("Cancelled — nothing was committed."));
      return;
    }
    const result = await git.commit(message);
    console.log(green(`Committed ${result.commit} — ${message}`));
  });

program
  .parseAsync(process.argv)
  .catch((error: unknown) => {
    console.error(red(error instanceof Error ? error.message : String(error)));
    process.exitCode = 1;
  })
  .finally(() => rl?.close());
