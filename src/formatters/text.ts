import type { RepositoryAnalysis } from "../core/analyzer/types";
import type { CommitSuggestion } from "../core/generator/generate";
import type { SecurityFinding } from "../core/security/scan";
import type { HistoryReport } from "../core/history/history";
import { summarizeChanges } from "../core/analyzer/summary";

const useColor = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code: string, s: string) => (useColor ? `\x1b[${code}m${s}\x1b[0m` : s);
export const bold = (s: string) => paint("1", s);
export const green = (s: string) => paint("32", s);
export const yellow = (s: string) => paint("33", s);
export const red = (s: string) => paint("31", s);
export const dim = (s: string) => paint("2", s);

export function formatAnalysis(a: RepositoryAnalysis): string {
  const lines: string[] = [];
  lines.push(bold("PROJECT SUMMARY"));
  lines.push(`Repository: ${a.root}`);
  lines.push(`Branch: ${a.branch ?? "(detached / none)"}`);
  if (a.clean) {
    lines.push(green("Working tree clean. Nothing to commit."));
    return lines.join("\n");
  }
  const s = a.summary;
  lines.push(
    `Files: ${s.totalFiles}  Staged: ${s.staged}  Unstaged: ${s.unstaged}  Untracked: ${s.untracked}`,
  );
  lines.push(
    `Added: ${s.added}  Modified: ${s.modified}  Deleted: ${s.deleted}  Renamed: ${s.renamed}`,
  );
  lines.push(`Lines: ${green(`+${s.additions}`)} ${red(`-${s.deletions}`)}`);
  const ext = Object.entries(s.extensions)
    .sort((x, y) => y[1] - x[1])
    .map(([e, n]) => `.${e} ×${n}`)
    .join("  ");
  if (ext) lines.push(`Extensions: ${ext}`);
  const narrative = summarizeChanges(a.changes);
  lines.push("", bold("MAIN CHANGES"), `  ${narrative.headline}`);
  for (const bullet of narrative.bullets) lines.push(`  - ${bullet}`);
  if (s.conflicted.length > 0) lines.push(red(`Merge conflicts: ${s.conflicted.join(", ")}`));
  lines.push("");
  for (const area of ["staged", "unstaged", "untracked"] as const) {
    const items = a.changes.filter((c) => c.area === area);
    if (items.length === 0) continue;
    lines.push(bold(area.toUpperCase()));
    for (const c of items) {
      const stats = c.binary ? "binary" : `+${c.additions} -${c.deletions}`;
      const from = c.previousPath ? ` (from ${c.previousPath})` : "";
      lines.push(`  ${c.status.padEnd(9)} ${c.path}${from}  ${dim(stats)}`);
    }
  }
  return lines.join("\n");
}

export function formatSuggestions(suggestions: CommitSuggestion[]): string {
  if (suggestions.length === 0) return yellow("No changes to describe.");
  const lines = [bold("SUGGESTED COMMIT MESSAGES")];
  suggestions.forEach((s, i) => {
    lines.push(`  ${i + 1}. ${green(s.message)}  ${dim(`(${s.rationale})`)}`);
  });
  return lines.join("\n");
}

export function formatFindings(findings: SecurityFinding[]): string {
  if (findings.length === 0)
    return green("Security scan: no sensitive content found in staged changes.");
  const lines = [bold("SECURITY FINDINGS")];
  for (const f of findings) {
    const where = f.line ? `${f.path}:${f.line}` : f.path;
    lines.push(`  ${red(f.severity.toUpperCase())} [${f.rule}] ${where} — ${f.message}`);
    if (f.preview) lines.push(`    ${dim(f.preview)}`);
    lines.push(`    ${dim(f.remediation)}`);
  }
  return lines.join("\n");
}

export function formatHistory(h: HistoryReport): string {
  const lines = [bold("COMMIT HISTORY REPORT")];
  lines.push(`Total commits analyzed: ${h.total}`);
  lines.push(`Conventional Commits compliance: ${h.compliancePercent}%`);
  if (h.spanDays > 0)
    lines.push(`Span: ${h.spanDays} day(s), ~${h.averagePerDay} commit(s)/day`);
  if (h.breaking > 0) lines.push(`Breaking changes: ${h.breaking}`);
  if (h.merges > 0) lines.push(`Merge commits: ${h.merges}`);
  const types = Object.entries(h.types).sort((a, b) => b[1] - a[1]);
  if (types.length > 0) {
    lines.push("", "Most common types:");
    for (const [t, n] of types) lines.push(`  ${t}: ${n}`);
  }
  const scopes = Object.entries(h.scopes).sort((a, b) => b[1] - a[1]);
  if (scopes.length > 0) {
    lines.push("", "Most common scopes:");
    for (const [scope, n] of scopes.slice(0, 8)) lines.push(`  ${scope}: ${n}`);
  }
  const weeks = Object.entries(h.frequencyByWeek);
  if (weeks.length > 0) {
    lines.push("", "Frequency by week:");
    for (const [week, n] of weeks.slice(-8)) lines.push(`  ${week}: ${"#".repeat(Math.min(n, 40))} ${n}`);
  }
  const authors = Object.entries(h.authors).sort((a, b) => b[1] - a[1]);
  if (authors.length > 0) {
    lines.push("", "Contributors:");
    for (const [name, n] of authors)
      lines.push(`  ${name}: ${n} (${h.authorStats[name]?.compliancePercent ?? 0}% conventional)`);
  }
  if (h.vague.length > 0) {
    lines.push("", yellow(`Vague messages: ${h.vague.length}`));
    for (const v of h.vague.slice(0, 5)) lines.push(`  ${v.hash.slice(0, 7)} ${v.subject}`);
  }
  if (h.suggestions.length > 0) {
    lines.push("", "Suggestions:");
    for (const s of h.suggestions) lines.push(`  - ${s}`);
  }
  return lines.join("\n");
}
