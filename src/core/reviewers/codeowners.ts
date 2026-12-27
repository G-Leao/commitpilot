import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { FileChange } from "../analyzer/types";

/**
 * Reviewer suggestions from CODEOWNERS.
 *
 * I follow the GitHub rules that matter here: the file is looked up in
 * `.github/CODEOWNERS`, then `CODEOWNERS`, then `docs/CODEOWNERS`, and for
 * each changed file the last matching pattern wins. A pattern with no
 * owners explicitly unsets ownership, so those files are reported as
 * uncovered instead of being silently assigned to an earlier rule.
 * Analysis only: nothing is requested, posted or sent anywhere.
 */

export interface CodeownersRule {
  pattern: string;
  owners: string[];
  /** 1-based line number in the CODEOWNERS file. */
  line: number;
}

export interface ReviewerSuggestion {
  owner: string;
  files: string[];
}

export interface ReviewersReport {
  /** Repository-relative CODEOWNERS path, or null when none exists. */
  source: string | null;
  totalFiles: number;
  coveredFiles: number;
  /** Files with no owner after last-match-wins, including explicit unsets. */
  uncoveredFiles: string[];
  reviewers: ReviewerSuggestion[];
}

const OWNER =
  /^(?:@[A-Za-z0-9][A-Za-z0-9-]*(?:\/[A-Za-z0-9][A-Za-z0-9-]*)?|[^@\s]+@[^@\s]+\.[^@\s]+)$/;

export function parseCodeowners(text: string): CodeownersRule[] {
  const rules: CodeownersRule[] = [];
  text.split("\n").forEach((raw, index) => {
    const line = raw.replace(/\s+#.*$/, "").trim();
    if (!line || line.startsWith("#")) return;
    const [pattern, ...owners] = line.split(/\s+/);
    rules.push({
      pattern,
      owners: owners.filter((owner) => OWNER.test(owner)),
      line: index + 1,
    });
  });
  return rules;
}

function segmentRegex(segment: string): string {
  return segment
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, "[^/]*")
    .replace(/\?/g, "[^/]");
}

function globToRegex(glob: string): RegExp {
  const joined = glob
    .split("/")
    .map((segment) => (segment === "**" ? "\uE000" : segmentRegex(segment)))
    .join("/");
  const body = joined
    .replace(/\uE000\//g, "(?:[^/]+/)*")
    .replace(/\/\uE000/g, "(?:/.*)?")
    .replace(/\uE000/g, ".*");
  return new RegExp(`^${body}$`);
}

/**
 * Gitignore-style matching, as GitHub applies it to CODEOWNERS:
 * a pattern without a slash matches at any depth, a leading slash anchors
 * to the root, a trailing slash matches a directory and everything under
 * it, and a plain directory name covers its whole subtree.
 */
export function matchesCodeownersPattern(pattern: string, path: string): boolean {
  const normalizedPath = path.replace(/\\/g, "/").replace(/^\.\//, "");
  let normalized = pattern.replace(/\\/g, "/");
  const directoryOnly = normalized.endsWith("/");
  if (directoryOnly) normalized = normalized.slice(0, -1);
  const anchored = normalized.startsWith("/") || normalized.slice(0, -1).includes("/");
  if (normalized.startsWith("/")) normalized = normalized.slice(1);
  if (!normalized) return false;

  const candidates = [normalizedPath];
  // A directory pattern also matches every file under that directory.
  const segments = normalizedPath.split("/");
  for (let i = 1; i < segments.length; i++) candidates.push(segments.slice(0, i).join("/"));

  if (anchored) {
    const regex = globToRegex(normalized);
    return candidates.some((candidate) => regex.test(candidate));
  }
  const regex = globToRegex(normalized);
  return candidates.some((candidate) =>
    candidate.split("/").some((segment) => regex.test(segment)),
  );
}

const CODEOWNERS_LOCATIONS = [".github/CODEOWNERS", "CODEOWNERS", "docs/CODEOWNERS"];

export function findCodeowners(
  root: string,
): { relativePath: string; rules: CodeownersRule[] } | null {
  for (const relativePath of CODEOWNERS_LOCATIONS) {
    const path = join(root, relativePath);
    if (existsSync(path))
      return { relativePath, rules: parseCodeowners(readFileSync(path, "utf8")) };
  }
  return null;
}

/** Last matching rule per file wins, exactly like GitHub. */
export function ownersForPath(path: string, rules: CodeownersRule[]): string[] {
  let owners: string[] = [];
  for (const rule of rules) if (matchesCodeownersPattern(rule.pattern, path)) owners = rule.owners;
  return owners;
}

export function suggestReviewers(
  changes: Array<FileChange | string>,
  rules: CodeownersRule[],
  source: string | null = null,
): ReviewersReport {
  const paths = [...new Set(changes.map((c) => (typeof c === "string" ? c : c.path)))];
  const byOwner = new Map<string, string[]>();
  const uncoveredFiles: string[] = [];
  for (const path of paths) {
    const owners = ownersForPath(path, rules);
    if (owners.length === 0) {
      uncoveredFiles.push(path);
      continue;
    }
    for (const owner of owners) {
      const files = byOwner.get(owner) ?? [];
      files.push(path);
      byOwner.set(owner, files);
    }
  }
  const reviewers = [...byOwner.entries()]
    .map(([owner, files]) => ({ owner, files }))
    .sort((a, b) => b.files.length - a.files.length || a.owner.localeCompare(b.owner));
  return {
    source,
    totalFiles: paths.length,
    coveredFiles: paths.length - uncoveredFiles.length,
    uncoveredFiles,
    reviewers,
  };
}

export function formatReviewers(report: ReviewersReport): string {
  if (!report.source)
    return "No CODEOWNERS file found (looked in .github/CODEOWNERS, CODEOWNERS, docs/CODEOWNERS).";
  if (report.totalFiles === 0) return `No changes to review. CODEOWNERS: ${report.source}.`;
  const lines = [
    "SUGGESTED REVIEWERS",
    `From ${report.source}: ${report.coveredFiles}/${report.totalFiles} changed file(s) covered.`,
    "",
  ];
  for (const reviewer of report.reviewers) {
    lines.push(`${reviewer.owner} (${reviewer.files.length} file(s))`);
    for (const file of reviewer.files) lines.push(`  ${file}`);
  }
  if (report.uncoveredFiles.length > 0) {
    lines.push("", "No owner for:");
    for (const file of report.uncoveredFiles) lines.push(`  ${file}`);
  }
  return lines.join("\n");
}
