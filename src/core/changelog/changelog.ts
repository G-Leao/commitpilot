import type { SimpleGit } from "simple-git";
import { CONVENTIONAL_RE } from "../history/history";

export interface ChangelogCommit {
  hash: string;
  subject: string;
  body?: string;
  author?: string;
  date?: string | null;
}

export interface ChangelogEntry {
  hash: string;
  shortHash: string;
  type: string | null;
  scope: string | null;
  description: string;
  breaking: boolean;
  breakingNote: string | null;
}

export type VersionBump = "major" | "minor" | "patch" | "none";

export interface ChangelogReport {
  version: string;
  date: string | null;
  from: string | null;
  to: string;
  total: number;
  breaking: ChangelogEntry[];
  /** Section title -> entries, in display order. Empty sections omitted. */
  sections: Record<string, ChangelogEntry[]>;
  suggestedBump: VersionBump;
  markdown: string;
}

const SECTION_ORDER: Array<[string, string[]]> = [
  ["Features", ["feat"]],
  ["Bug Fixes", ["fix"]],
  ["Performance", ["perf"]],
  ["Refactoring", ["refactor"]],
  ["Documentation", ["docs"]],
  ["Tests", ["test"]],
  ["Build & CI", ["build", "ci"]],
  ["Styles", ["style"]],
  ["Chores", ["chore"]],
  ["Reverts", ["revert"]],
  ["Other Changes", []],
];

const MERGE_RE = /^Merge (branch|pull request|remote)/;

export function parseChangelogCommit(commit: ChangelogCommit): ChangelogEntry | null {
  if (MERGE_RE.test(commit.subject)) return null;
  const match = commit.subject.match(CONVENTIONAL_RE);
  const body = commit.body ?? "";
  const footer = body.match(/BREAKING[ -]CHANGE:\s*(.+)/);
  const breaking = Boolean(match?.[3]) || Boolean(footer);
  return {
    hash: commit.hash,
    shortHash: commit.hash.slice(0, 7),
    type: match ? match[1] : null,
    scope: match?.[2] ?? null,
    description: match ? match[4] : commit.subject,
    breaking,
    breakingNote: footer ? footer[1].trim() : null,
  };
}

/**
 * Semantic-version bump implied by the commits, by the Conventional
 * Commits rules: breaking -> major, feat -> minor, fix/perf -> patch.
 */
export function suggestVersionBump(entries: ChangelogEntry[]): VersionBump {
  if (entries.some((e) => e.breaking)) return "major";
  if (entries.some((e) => e.type === "feat")) return "minor";
  if (entries.some((e) => e.type === "fix" || e.type === "perf")) return "patch";
  return "none";
}

function formatEntry(entry: ChangelogEntry): string {
  const scope = entry.scope ? `**${entry.scope}:** ` : "";
  const breaking = entry.breaking ? " ⚠ BREAKING" : "";
  return `- ${scope}${entry.description} (${entry.shortHash})${breaking}`;
}

export interface BuildChangelogOptions {
  version?: string;
  /** ISO date (YYYY-MM-DD). Omit for an Unreleased section. */
  date?: string | null;
  from?: string | null;
  to?: string;
}

/** Build release notes / a changelog section from commit records. Pure. */
export function buildChangelog(
  commits: ChangelogCommit[],
  options: BuildChangelogOptions = {},
): ChangelogReport {
  const version = options.version ?? "Unreleased";
  const date = options.date ?? null;
  const entries = commits
    .map(parseChangelogCommit)
    .filter((e): e is ChangelogEntry => e !== null);

  const sections: Record<string, ChangelogEntry[]> = {};
  for (const [title, types] of SECTION_ORDER) {
    const inSection =
      types.length > 0
        ? entries.filter((e) => e.type !== null && types.includes(e.type))
        : entries.filter((e) => e.type === null);
    if (inSection.length > 0) sections[title] = inSection;
  }
  const breaking = entries.filter((e) => e.breaking);
  const suggestedBump = suggestVersionBump(entries);

  const lines: string[] = [`## [${version}]${date ? ` - ${date}` : ""}`, ""];
  if (entries.length === 0) {
    lines.push("No changes.", "");
  }
  if (breaking.length > 0) {
    lines.push("### ⚠ Breaking Changes", "");
    for (const entry of breaking) {
      lines.push(formatEntry(entry));
      if (entry.breakingNote) lines.push(`  - ${entry.breakingNote}`);
    }
    lines.push("");
  }
  for (const [title, sectionEntries] of Object.entries(sections)) {
    lines.push(`### ${title}`, "");
    for (const entry of sectionEntries) lines.push(formatEntry(entry));
    lines.push("");
  }

  return {
    version,
    date,
    from: options.from ?? null,
    to: options.to ?? "HEAD",
    total: entries.length,
    breaking,
    sections,
    suggestedBump,
    markdown: lines.join("\n").trimEnd() + "\n",
  };
}

export interface FetchCommitsOptions {
  /** Exclusive start ref/tag, e.g. "v0.2.0". Omit for full history up to `to`. */
  from?: string | null;
  to?: string;
  limit?: number;
}

/** Read commits (subject + body) for a ref range using Git's own log. */
export async function fetchCommits(
  git: SimpleGit,
  options: FetchCommitsOptions = {},
): Promise<ChangelogCommit[]> {
  const to = options.to ?? "HEAD";
  const range = options.from ? `${options.from}..${to}` : to;
  const args = ["log", range, "--pretty=format:%H%x1f%s%x1f%an%x1f%aI%x1f%b%x1e"];
  if (options.limit && options.limit > 0) args.splice(1, 0, "-n", String(options.limit));
  let raw: string;
  try {
    raw = await git.raw(args);
  } catch {
    throw new Error(
      `Could not read commits for range "${range}". Check that the refs exist (tags: git tag).`,
    );
  }
  return raw
    .split("\x1e")
    .map((r) => r.replace(/^\n+/, ""))
    .filter((r) => r.trim().length > 0)
    .map((r) => {
      const [hash, subject, author, date, ...bodyParts] = r.split("\x1f");
      return {
        hash: (hash ?? "").trim(),
        subject: subject ?? "",
        author: author ?? "",
        date: date ?? null,
        body: bodyParts.join("\x1f").trim(),
      };
    });
}

export async function generateChangelog(
  git: SimpleGit,
  options: FetchCommitsOptions & BuildChangelogOptions = {},
): Promise<ChangelogReport> {
  const commits = await fetchCommits(git, options);
  return buildChangelog(commits, options);
}
