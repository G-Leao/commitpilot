import { basename, dirname, extname } from "node:path";
import type { FileChange } from "../analyzer/types";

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

const DOC_EXT = new Set(["md", "mdx", "txt", "rst"]);
const isDoc = (p: string) =>
  DOC_EXT.has(extname(p).slice(1).toLowerCase()) || /(^|\/)docs?\//.test(p);
const isTest = (p: string) =>
  /(^|\/)(tests?|__tests__|spec)\//.test(p) || /\.(test|spec)\.[tj]sx?$/.test(p);
const isCi = (p: string) => p.startsWith(".github/workflows/") || /^\.gitlab-ci/.test(p);
const isBuild = (p: string) =>
  /(^|\/)(package(-lock)?\.json|tsconfig.*\.json|vite\.config\.|webpack\.config\.|Dockerfile|docker-compose.*|Makefile)$/.test(
    p,
  ) || /(^|\/)(package\.json|tsconfig[^/]*\.json)$/.test(p);
const isStyle = (p: string) => /\.(css|scss|sass|less)$/.test(p);

function humanize(path: string): string {
  const base = basename(path, extname(path));
  return base
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[-_]+/g, " ")
    .toLowerCase()
    .trim();
}

function detectScope(changes: FileChange[]): string | null {
  const dirs = changes.map((c) => dirname(c.path)).filter((d) => d !== "." && d !== "");
  if (dirs.length === 0) return null;
  const firstSegments = dirs.map((d) => d.split("/").filter((s) => s !== "src")[0]).filter(Boolean);
  if (firstSegments.length === 0) return null;
  const counts = new Map<string, number>();
  for (const s of firstSegments) counts.set(s, (counts.get(s) ?? 0) + 1);
  const [top, n] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
  return n / changes.length >= 0.5 ? top.toLowerCase().replace(/[^a-z0-9-]/g, "-") : null;
}

function detectType(changes: FileChange[]): { type: CommitType; rationale: string } {
  const paths = changes.map((c) => c.path);
  if (paths.every(isCi)) return { type: "ci", rationale: "only CI workflow files changed" };
  if (paths.every(isDoc)) return { type: "docs", rationale: "only documentation changed" };
  if (paths.every(isTest)) return { type: "test", rationale: "only test files changed" };
  if (paths.every(isBuild))
    return { type: "build", rationale: "only build/dependency files changed" };
  if (paths.every(isStyle)) return { type: "style", rationale: "only stylesheet files changed" };
  if (changes.every((c) => c.status === "deleted"))
    return { type: "chore", rationale: "files were only removed" };
  if (changes.some((c) => c.status === "added" || c.status === "untracked"))
    return { type: "feat", rationale: "new files were added" };
  if (changes.some((c) => c.status === "renamed"))
    return { type: "refactor", rationale: "files were renamed/moved" };
  return { type: "refactor", rationale: "existing files were modified" };
}

function describe(changes: FileChange[], type: CommitType): string {
  const names = [...new Set(changes.map((c) => humanize(c.path)))].filter(Boolean);
  const added = changes.filter((c) => c.status === "added" || c.status === "untracked");
  const deleted = changes.filter((c) => c.status === "deleted");
  const verb =
    deleted.length === changes.length
      ? "remove"
      : added.length > 0 && type === "feat"
        ? "add"
        : type === "docs"
          ? "update"
          : "update";
  if (names.length === 1) return `${verb} ${names[0]}`;
  if (names.length === 2) return `${verb} ${names[0]} and ${names[1]}`;
  return `${verb} ${names[0]} and ${names.length - 1} related files`;
}

export function generateSuggestions(changes: FileChange[]): CommitSuggestion[] {
  if (changes.length === 0) return [];
  const { type, rationale } = detectType(changes);
  const scope = detectScope(changes);
  const description = describe(changes, type);
  const build = (t: CommitType, s: string | null, d: string, r: string): CommitSuggestion => ({
    type: t,
    scope: s,
    description: d,
    message: `${t}${s ? `(${s})` : ""}: ${d}`,
    breaking: false,
    rationale: r,
  });

  const suggestions = [build(type, scope, description, rationale)];
  if (scope) suggestions.push(build(type, null, description, "same change, without scope"));
  const alt: CommitType = type === "feat" ? "refactor" : type === "refactor" ? "feat" : "chore";
  suggestions.push(build(alt, scope, description, "alternative type if the intent differs"));
  return suggestions;
}
