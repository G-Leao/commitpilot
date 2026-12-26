import type { SimpleGit } from "simple-git";

export interface CommitRecord {
  hash: string;
  subject: string;
  author: string;
  date: string | null;
  conventional: boolean;
  type: string | null;
  scope: string | null;
  breaking: boolean;
  merge: boolean;
  vague: boolean;
}

export interface AuthorStats {
  commits: number;
  compliancePercent: number;
}

export interface HistoryReport {
  total: number;
  conventional: number;
  compliancePercent: number;
  types: Record<string, number>;
  scopes: Record<string, number>;
  authors: Record<string, number>;
  authorStats: Record<string, AuthorStats>;
  breaking: number;
  merges: number;
  vague: CommitRecord[];
  nonConventional: CommitRecord[];
  /** Commits per ISO week (YYYY-Www), oldest first. */
  frequencyByWeek: Record<string, number>;
  /** Days between oldest and newest analyzed commit. */
  spanDays: number;
  averagePerDay: number;
  averageSubjectLength: number;
  commits: CommitRecord[];
  suggestions: string[];
}

export const CONVENTIONAL_RE =
  /^(feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert)(?:\(([^)]+)\))?(!)?: (.+)/;

const VAGUE = new Set([
  "update", "fix", "changes", "misc", "wip", "test", "stuff", "commit",
  "updates", "fix bug", "minor changes", "changes made", ".", "asdf", "temp",
]);

function isoWeek(date: Date): string {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

export function analyzeSubjects(
  rows: Array<{ hash: string; subject: string; author: string; date?: string }>,
): HistoryReport {
  const commits: CommitRecord[] = rows.map((r) => {
    const match = r.subject.match(CONVENTIONAL_RE);
    const merge = /^Merge (branch|pull request|remote)/.test(r.subject);
    return {
      hash: r.hash,
      subject: r.subject,
      author: r.author,
      date: r.date ?? null,
      conventional: Boolean(match),
      type: match ? match[1] : null,
      scope: match?.[2] ?? null,
      breaking: Boolean(match?.[3]),
      merge,
      vague:
        !merge &&
        (VAGUE.has(r.subject.trim().toLowerCase()) || r.subject.trim().length < 8),
    };
  });

  const types: Record<string, number> = {};
  const scopes: Record<string, number> = {};
  const authors: Record<string, number> = {};
  const authorConventional: Record<string, number> = {};
  const frequencyByWeek: Record<string, number> = {};
  const dates: number[] = [];

  for (const c of commits) {
    if (c.type) types[c.type] = (types[c.type] ?? 0) + 1;
    if (c.scope) scopes[c.scope] = (scopes[c.scope] ?? 0) + 1;
    authors[c.author] = (authors[c.author] ?? 0) + 1;
    if (c.conventional)
      authorConventional[c.author] = (authorConventional[c.author] ?? 0) + 1;
    if (c.date) {
      const parsed = new Date(c.date);
      if (!Number.isNaN(parsed.getTime())) {
        dates.push(parsed.getTime());
        const week = isoWeek(parsed);
        frequencyByWeek[week] = (frequencyByWeek[week] ?? 0) + 1;
      }
    }
  }

  const authorStats: Record<string, AuthorStats> = {};
  for (const [author, n] of Object.entries(authors)) {
    authorStats[author] = {
      commits: n,
      compliancePercent: Math.round(((authorConventional[author] ?? 0) / n) * 100),
    };
  }

  const conventional = commits.filter((c) => c.conventional).length;
  const compliancePercent =
    commits.length === 0 ? 100 : Math.round((conventional / commits.length) * 100);
  const vague = commits.filter((c) => c.vague);
  const nonConventional = commits.filter((c) => !c.conventional && !c.merge);
  const spanDays =
    dates.length > 1 ? Math.max(1, Math.round((Math.max(...dates) - Math.min(...dates)) / 86400000)) : 0;
  const averagePerDay = spanDays > 0 ? Math.round((commits.length / spanDays) * 100) / 100 : commits.length;
  const averageSubjectLength =
    commits.length === 0
      ? 0
      : Math.round(commits.reduce((s, c) => s + c.subject.length, 0) / commits.length);

  const suggestions: string[] = [];
  if (commits.length > 0 && compliancePercent < 80)
    suggestions.push(
      `Adopt Conventional Commits (type(scope): description) — currently ${compliancePercent}% compliant. Run "commitpilot generate" before committing.`,
    );
  if (vague.length > 0)
    suggestions.push(
      `${vague.length} vague subject(s) like "${vague[0].subject}" — say what changed and why.`,
    );
  const topType = Object.entries(types).sort((a, b) => b[1] - a[1])[0];
  if (topType && commits.length >= 10 && topType[1] / commits.length > 0.6)
    suggestions.push(
      `"${topType[0]}" is ${Math.round((topType[1] / commits.length) * 100)}% of history — check whether other types (fix, refactor, test) are being mislabeled.`,
    );
  if (commits.length >= 20 && !types.test)
    suggestions.push("No test commits in this window — consider committing tests with the change they cover.");
  if (commits.length >= 20 && !types.docs)
    suggestions.push("No docs commits in this window — documentation may be drifting from the code.");
  if (averageSubjectLength > 72)
    suggestions.push(`Average subject is ${averageSubjectLength} characters — keep subjects under 72 and move detail to the body.`);
  const lowCompliance = Object.entries(authorStats).filter(
    ([, s]) => s.commits >= 5 && s.compliancePercent < 50,
  );
  for (const [author, s] of lowCompliance)
    suggestions.push(`${author} is at ${s.compliancePercent}% Conventional Commits compliance — share the format with the team.`);
  if (suggestions.length === 0 && commits.length > 0)
    suggestions.push("History looks consistent. Keep it up.");

  return {
    total: commits.length,
    conventional,
    compliancePercent,
    types,
    scopes,
    authors,
    authorStats,
    breaking: commits.filter((c) => c.breaking).length,
    merges: commits.filter((c) => c.merge).length,
    vague,
    nonConventional,
    frequencyByWeek: Object.fromEntries(
      Object.entries(frequencyByWeek).sort(([a], [b]) => a.localeCompare(b)),
    ),
    spanDays,
    averagePerDay,
    averageSubjectLength,
    commits,
    suggestions,
  };
}

export async function analyzeHistory(git: SimpleGit, limit: number): Promise<HistoryReport> {
  const raw = await git
    .raw(["log", "-n", String(limit), "--pretty=format:%H%x1f%s%x1f%an%x1f%aI%x1e"])
    .catch(() => "");
  const rows = raw
    .split("\x1e")
    .map((r) => r.trim())
    .filter(Boolean)
    .map((r) => {
      const [hash, subject, author, date] = r.split("\x1f");
      return { hash: hash ?? "", subject: subject ?? "", author: author ?? "", date: date ?? "" };
    });
  return analyzeSubjects(rows);
}
