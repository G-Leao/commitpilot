import { basename, extname } from "node:path";
import type { FileChange } from "../analyzer/types";
import { categorize } from "../analyzer/summary";
import { detectManifestScope, type WorkspacePackage } from "../monorepo/scopes";

export type CommitType =
  | "feat"
  | "fix"
  | "docs"
  | "style"
  | "refactor"
  | "perf"
  | "test"
  | "build"
  | "ci"
  | "chore"
  | "revert";

export interface CommitSuggestion {
  type: CommitType;
  scope: string | null;
  description: string;
  message: string;
  breaking: boolean;
  rationale: string;
}

export interface GenerateOptions {
  /** Current branch name — a `fix/…` or `feat/…` prefix is evidence of intent. */
  branch?: string | null;
  /** Staged diff text, used only for breaking-change evidence. */
  diffText?: string;
  /** Description language: "en" (default) or "pt-BR". Type/scope stay Conventional. */
  language?: string;
  /** Workspace packages from manifests; their scope wins over directory names. */
  packages?: WorkspacePackage[];
}

const normalize = (p: string) => p.replace(/\\/g, "/");

function humanize(path: string): string {
  const base = basename(normalize(path), extname(path));
  return base
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[-_]+/g, " ")
    .replace(/\.(test|spec)$/, "")
    .toLowerCase()
    .trim();
}

export function detectScope(changes: FileChange[]): string | null {
  const segments: string[] = [];
  for (const c of changes) {
    const parts = normalize(c.path).split("/").filter(Boolean);
    if (parts.length < 2) continue;
    if ((parts[0] === "packages" || parts[0] === "apps") && parts[1]) {
      segments.push(parts[1]);
      continue;
    }
    const meaningful = parts.slice(0, -1).filter((s) => s !== "src" && s !== "lib");
    if (meaningful.length > 0) segments.push(meaningful[meaningful.length - 1]);
  }
  if (segments.length === 0) return null;
  const counts = new Map<string, number>();
  for (const s of segments) counts.set(s, (counts.get(s) ?? 0) + 1);
  const [top, n] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
  return n / changes.length >= 0.5 ? top.toLowerCase().replace(/[^a-z0-9-]/g, "-") : null;
}

/**
 * Breaking-change evidence, never a guess: an explicit BREAKING CHANGE
 * marker in the diff, or a removed exported symbol from a source file.
 */
export function detectBreaking(diffText?: string): { breaking: boolean; evidence?: string } {
  if (!diffText) return { breaking: false };
  if (/^\+.*BREAKING[ -]CHANGE:/m.test(diffText))
    return { breaking: true, evidence: "diff declares BREAKING CHANGE" };
  const removedExport = diffText.match(
    /^-\s*export\s+(?:default\s+)?(?:async\s+)?(?:function|class|const|let|interface|type|enum)\s+([A-Za-z_$][\w$]*)/m,
  );
  if (removedExport)
    return { breaking: true, evidence: `exported symbol "${removedExport[1]}" was removed` };
  return { breaking: false };
}

function typeFromBranch(branch?: string | null): CommitType | null {
  if (!branch) return null;
  const prefix = branch.toLowerCase().split(/[/_-]/)[0];
  const map: Record<string, CommitType> = {
    feat: "feat",
    feature: "feat",
    fix: "fix",
    bugfix: "fix",
    hotfix: "fix",
    perf: "perf",
    docs: "docs",
    refactor: "refactor",
    test: "test",
    chore: "chore",
    ci: "ci",
    build: "build",
    revert: "revert",
  };
  return map[prefix] ?? null;
}

function detectType(
  changes: FileChange[],
  options: GenerateOptions,
): { type: CommitType; rationale: string } {
  const categories = changes.map((c) => categorize(c.path));
  const all = (cat: string) => categories.every((c) => c === cat);
  if (all("ci")) return { type: "ci", rationale: "only CI workflow files changed" };
  if (all("docs")) return { type: "docs", rationale: "only documentation changed" };
  if (all("tests")) return { type: "test", rationale: "only test files changed" };
  if (all("build")) return { type: "build", rationale: "only build/dependency files changed" };
  if (all("styles")) return { type: "style", rationale: "only stylesheet files changed" };

  const branchType = typeFromBranch(options.branch);
  if (branchType) return { type: branchType, rationale: `branch name signals ${branchType}` };

  if (changes.every((c) => c.status === "deleted"))
    return { type: "chore", rationale: "files were only removed" };
  const added = changes.filter((c) => c.status === "added" || c.status === "untracked");
  const sourceAdded = added.filter((c) => categorize(c.path) === "source");
  if (sourceAdded.length > 0) return { type: "feat", rationale: "new source files were added" };
  if (added.length > 0) return { type: "feat", rationale: "new files were added" };
  if (changes.some((c) => c.status === "renamed"))
    return { type: "refactor", rationale: "files were renamed/moved" };
  // Mostly deletions of code with small additions reads as a refactor, and a
  // small focused source edit is more often a fix than a refactor — but both
  // are weak signals, so the alternative suggestion covers the other intent.
  const additions = changes.reduce((s, c) => s + c.additions, 0);
  const deletions = changes.reduce((s, c) => s + c.deletions, 0);
  if (deletions > additions * 2 && deletions >= 20)
    return { type: "refactor", rationale: "change mostly removes code" };
  if (changes.length <= 2 && additions + deletions <= 30 && all("source"))
    return { type: "fix", rationale: "small focused source change (edit if it is a feature)" };
  return { type: "refactor", rationale: "existing files were modified" };
}

const VERBS_PT: Record<string, string> = {
  add: "adiciona",
  remove: "remove",
  rename: "renomeia",
  fix: "corrige",
  update: "atualiza",
};

function describe(changes: FileChange[], type: CommitType, language = "en"): string {
  const pt = language.toLowerCase().startsWith("pt");
  const names = [...new Set(changes.map((c) => humanize(c.path)))].filter(Boolean);
  const added = changes.filter((c) => c.status === "added" || c.status === "untracked");
  const deleted = changes.filter((c) => c.status === "deleted");
  const renamed = changes.filter((c) => c.status === "renamed");
  const verb =
    deleted.length === changes.length
      ? "remove"
      : renamed.length === changes.length
        ? "rename"
        : added.length > 0 && (type === "feat" || type === "test")
          ? "add"
          : type === "fix"
            ? "fix"
            : "update";
  const localizedVerb = pt ? (VERBS_PT[verb] ?? verb) : verb;
  const and = pt ? "e" : "and";
  const subject = (name: string) =>
    verb === "rename" && renamed[0]?.previousPath
      ? `${humanize(renamed[0].previousPath)} ${pt ? "para" : "to"} ${name}`
      : name;
  if (names.length === 1) return `${localizedVerb} ${subject(names[0])}`;
  if (names.length === 2) return `${localizedVerb} ${names[0]} ${and} ${names[1]}`;
  return pt
    ? `${localizedVerb} ${names[0]} e mais ${names.length - 1} arquivos relacionados`
    : `${localizedVerb} ${names[0]} and ${names.length - 1} related files`;
}

export function generateSuggestions(
  changes: FileChange[],
  options: GenerateOptions = {},
): CommitSuggestion[] {
  if (changes.length === 0) return [];
  const { type, rationale } = detectType(changes, options);
  const scope =
    (options.packages ? detectManifestScope(changes, options.packages) : null) ??
    detectScope(changes);
  const description = describe(changes, type, options.language);
  const { breaking, evidence } = detectBreaking(options.diffText);
  const build = (
    t: CommitType,
    s: string | null,
    d: string,
    r: string,
    b = breaking,
  ): CommitSuggestion => ({
    type: t,
    scope: s,
    description: d,
    message: `${t}${s ? `(${s})` : ""}${b ? "!" : ""}: ${d}`,
    breaking: b,
    rationale: b && evidence ? `${r}; breaking: ${evidence}` : r,
  });

  const suggestions = [build(type, scope, description, rationale)];
  if (scope) suggestions.push(build(type, null, description, "same change, without scope"));
  const alt: CommitType =
    type === "feat"
      ? "refactor"
      : type === "fix"
        ? "refactor"
        : type === "refactor"
          ? "feat"
          : "chore";
  const altDescription = describe(changes, alt, options.language);
  suggestions.push(build(alt, scope, altDescription, "alternative type if the intent differs"));
  // Deduplicate identical messages while keeping order.
  return suggestions.filter((s, i) => suggestions.findIndex((o) => o.message === s.message) === i);
}

export interface MessageIssue {
  level: "error" | "warning";
  message: string;
}

const CONVENTIONAL =
  /^(feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert)(\(([a-z0-9][a-z0-9-]*)\))?(!)?: (.+)$/;

/** Lint a commit message against Conventional Commits and basic hygiene. */
export function validateMessage(message: string): MessageIssue[] {
  const issues: MessageIssue[] = [];
  const subject = message.split("\n")[0].trim();
  if (!subject) return [{ level: "error", message: "Message is empty." }];
  const match = subject.match(CONVENTIONAL);
  if (!match) {
    issues.push({
      level: "warning",
      message: "Subject does not follow Conventional Commits (type(scope): description).",
    });
  } else {
    const description = match[5];
    if (/^[A-Z]/.test(description))
      issues.push({ level: "warning", message: "Description should start lowercase." });
    if (description.endsWith("."))
      issues.push({ level: "warning", message: "Description should not end with a period." });
    if (description.length < 8)
      issues.push({ level: "warning", message: "Description is very short — say what changed." });
  }
  if (subject.length > 72)
    issues.push({
      level: "warning",
      message: `Subject is ${subject.length} characters; keep it under 72.`,
    });
  if (/^(wip|update|fix|changes|misc|stuff)\.?$/i.test(subject))
    issues.push({ level: "warning", message: "Subject is vague — future you will not thank you." });
  return issues;
}
