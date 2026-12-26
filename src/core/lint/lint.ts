import type { SimpleGit } from "simple-git";
import { validateMessage, type MessageIssue } from "../generator/generate";
import { fetchCommits } from "../changelog/changelog";

export interface LintResult {
  /** Commit hash, "message" or a file path, depending on the source. */
  id: string;
  subject: string;
  ok: boolean;
  issues: MessageIssue[];
}

export interface LintReport {
  total: number;
  passed: number;
  failed: number;
  /** True when every message passed (warnings allowed unless strict). */
  ok: boolean;
  strict: boolean;
  results: LintResult[];
}

export interface LintOptions {
  /** Treat warnings as failures (CI gate). */
  strict?: boolean;
  /** Require Conventional Commits format (default true). */
  conventional?: boolean;
}

const MERGE_OR_REVERT = /^(Merge (branch|pull request|remote)|Revert ")/;
const CONVENTIONAL =
  /^(feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert)(\([a-z0-9][a-z0-9-]*\))?!?: .+/;

/** Lint one commit message. Merge/revert subjects Git generates are exempt. */
export function lintMessage(
  message: string,
  id = "message",
  options: LintOptions = {},
): LintResult {
  const subject = message.split("\n")[0].trim();
  if (MERGE_OR_REVERT.test(subject)) return { id, subject, ok: true, issues: [] };
  const issues = validateMessage(message);
  if (options.conventional !== false && subject && !CONVENTIONAL.test(subject)) {
    // validateMessage already warns; in lint mode non-conventional is an error.
    const rest = issues.filter((i) => !i.message.includes("does not follow"));
    issues.length = 0;
    issues.push(
      {
        level: "error",
        message:
          "Subject is not a Conventional Commit (type(scope): description). " +
          "Types: feat, fix, docs, style, refactor, perf, test, build, ci, chore, revert.",
      },
      ...rest,
    );
  }
  const failed = issues.some(
    (i) => i.level === "error" || (options.strict && i.level === "warning"),
  );
  return { id, subject, ok: !failed, issues };
}

export function lintMessages(
  messages: Array<{ id: string; message: string }>,
  options: LintOptions = {},
): LintReport {
  const results = messages.map((m) => lintMessage(m.message, m.id, options));
  const failed = results.filter((r) => !r.ok).length;
  return {
    total: results.length,
    passed: results.length - failed,
    failed,
    ok: failed === 0,
    strict: Boolean(options.strict),
    results,
  };
}

/**
 * Lint every commit in a ref range — the CI check for pull requests:
 *   commitpilot lint --range origin/main..HEAD
 */
export async function lintRange(
  git: SimpleGit,
  range: string,
  options: LintOptions = {},
): Promise<LintReport> {
  const normalized = range.replace("...", "..");
  const [from, to] = normalized.includes("..")
    ? normalized.split("..")
    : [null, normalized];
  const commits = await fetchCommits(git, {
    from: from || null,
    to: to || "HEAD",
  });
  return lintMessages(
    commits.map((c) => ({
      id: c.hash.slice(0, 7),
      message: c.body ? `${c.subject}\n\n${c.body}` : c.subject,
    })),
    options,
  );
}

export function formatLintReport(report: LintReport): string {
  if (report.total === 0) return "No commits to lint.";
  const lines: string[] = [];
  for (const result of report.results) {
    if (result.ok && result.issues.length === 0) {
      lines.push(`  ok    ${result.id} ${result.subject}`);
    } else {
      lines.push(`  ${result.ok ? "warn " : "FAIL "} ${result.id} ${result.subject}`);
      for (const issue of result.issues)
        lines.push(`        ${issue.level}: ${issue.message}`);
    }
  }
  lines.push(
    "",
    `${report.passed}/${report.total} commit message(s) passed${report.strict ? " (strict)" : ""}.`,
  );
  return lines.join("\n");
}
