import type { SimpleGit } from "simple-git";

export interface CommitRecord {
  hash: string;
  subject: string;
  author: string;
  conventional: boolean;
  type: string | null;
  vague: boolean;
}

export interface HistoryReport {
  total: number;
  conventional: number;
  compliancePercent: number;
  types: Record<string, number>;
  authors: Record<string, number>;
  vague: CommitRecord[];
  commits: CommitRecord[];
  suggestions: string[];
}

export const CONVENTIONAL_RE =
  /^(feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert)(\([^)]+\))?!?: .+/;

const VAGUE = new Set([
  "update",
  "fix",
  "changes",
  "misc",
  "wip",
  "test",
  "stuff",
  "commit",
  "updates",
  "fix bug",
  "minor changes",
  "changes made",
  ".",
]);

export function analyzeSubjects(
  rows: Array<{ hash: string; subject: string; author: string }>,
): HistoryReport {
  const commits: CommitRecord[] = rows.map((r) => {
    const match = r.subject.match(CONVENTIONAL_RE);
    return {
      ...r,
      conventional: Boolean(match),
      type: match ? match[1] : null,
      vague: VAGUE.has(r.subject.trim().toLowerCase()) || r.subject.trim().length < 8,
    };
  });
  const types: Record<string, number> = {};
  const authors: Record<string, number> = {};
  for (const c of commits) {
    if (c.type) types[c.type] = (types[c.type] ?? 0) + 1;
    authors[c.author] = (authors[c.author] ?? 0) + 1;
  }
  const conventional = commits.filter((c) => c.conventional).length;
  const compliancePercent =
    commits.length === 0 ? 100 : Math.round((conventional / commits.length) * 100);
  const vague = commits.filter((c) => c.vague);

  const suggestions: string[] = [];
  if (compliancePercent < 80)
    suggestions.push("Adopt Conventional Commits (type(scope): description) for new commits.");
  if (vague.length > 0)
    suggestions.push(`Avoid vague subjects like "${vague[0].subject}" — say what changed and why.`);
  if (suggestions.length === 0 && commits.length > 0)
    suggestions.push("History looks consistent. Keep it up.");

  return {
    total: commits.length,
    conventional,
    compliancePercent,
    types,
    authors,
    vague,
    commits,
    suggestions,
  };
}

export async function analyzeHistory(git: SimpleGit, limit: number): Promise<HistoryReport> {
  const raw = await git
    .raw(["log", `-n`, String(limit), "--pretty=format:%H%x1f%s%x1f%an%x1e"])
    .catch(() => "");
  const rows = raw
    .split("\x1e")
    .map((r) => r.trim())
    .filter(Boolean)
    .map((r) => {
      const [hash, subject, author] = r.split("\x1f");
      return { hash: hash ?? "", subject: subject ?? "", author: author ?? "" };
    });
  return analyzeSubjects(rows);
}
