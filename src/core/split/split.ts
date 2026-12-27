import { categorize, type ChangeCategory } from "../analyzer/summary";
import type { FileChange } from "../analyzer/types";
import { detectScope, generateSuggestions } from "../generator/generate";
import { isNoisePath } from "../ignore/ignore";
import { detectManifestScope, packageForPath, type WorkspacePackage } from "../monorepo/scopes";

export interface CommitGroup {
  /** Grouping key, e.g. "auth:source" or "docs". */
  key: string;
  scope: string | null;
  category: ChangeCategory;
  files: string[];
  additions: number;
  deletions: number;
  /** Suggested Conventional Commit message for this group alone. */
  suggestedMessage: string;
  /** Copy-paste staging command. CommitPilot never runs it for you. */
  stageCommand: string;
}

export interface SplitReport {
  totalFiles: number;
  /** Untracked dependency/build noise excluded from the groups. */
  excludedNoise: string[];
  groups: CommitGroup[];
  /** True when the changes already look like one atomic commit. */
  atomic: boolean;
  advice: string;
}

function quote(path: string): string {
  return /[\s"'$`\\]/.test(path) ? `'${path.replace(/'/g, "'\\''")}'` : path;
}

/**
 * Group changes into atomic-commit candidates by scope + category, so a
 * mixed working tree (feature + docs + CI tweak) can become clean,
 * reviewable commits instead of one "update stuff". Pure analysis:
 * nothing is staged or committed.
 */
export function suggestSplit(
  changes: FileChange[],
  options: { branch?: string | null; packages?: WorkspacePackage[] } = {},
): SplitReport {
  const excludedNoise = changes
    .filter((c) => c.area === "untracked" && isNoisePath(c.path))
    .map((c) => c.path);
  const usable = changes.filter((c) => c.status !== "unmerged" && !excludedNoise.includes(c.path));
  const byKey = new Map<string, FileChange[]>();
  for (const change of usable) {
    const scope =
      (options.packages ? packageForPath(change.path, options.packages)?.scope : null) ??
      detectScope([change]);
    const category = categorize(change.path);
    // Docs/tests/ci/build travel together regardless of scope; source and
    // config split by scope so unrelated features stay apart.
    const key =
      category === "source" || category === "config" || category === "styles"
        ? `${scope ?? "root"}:${category}`
        : category;
    const group = byKey.get(key) ?? [];
    group.push(change);
    byKey.set(key, group);
  }

  const groups: CommitGroup[] = [...byKey.entries()]
    .map(([key, files]) => {
      const category = categorize(files[0].path);
      const scope =
        (options.packages ? detectManifestScope(files, options.packages) : null) ??
        detectScope(files);
      const suggestion = generateSuggestions(files, {
        branch: options.branch,
        packages: options.packages,
      })[0];
      return {
        key,
        scope,
        category,
        files: files.map((f) => f.path),
        additions: files.reduce((s, f) => s + f.additions, 0),
        deletions: files.reduce((s, f) => s + f.deletions, 0),
        suggestedMessage: suggestion?.message ?? "chore: update files",
        stageCommand: `git add -- ${files.map((f) => quote(f.path)).join(" ")}`,
      };
    })
    .sort((a, b) => b.files.length - a.files.length || a.key.localeCompare(b.key));

  const atomic = groups.length <= 1;
  return {
    totalFiles: usable.length,
    excludedNoise,
    groups,
    atomic,
    advice:
      usable.length === 0
        ? "No changes to split."
        : atomic
          ? "These changes already look like one atomic commit."
          : `These changes span ${groups.length} unrelated areas — consider ${groups.length} atomic commits, staging each group yourself.`,
  };
}

export function formatSplit(report: SplitReport): string {
  const lines = ["ATOMIC COMMIT SPLIT", report.advice];
  if (report.excludedNoise.length > 0)
    lines.push(
      `Excluded ${report.excludedNoise.length} untracked noise file(s) (dependencies/build output) — see commitpilot ignore.`,
    );
  lines.push("");
  report.groups.forEach((group, i) => {
    lines.push(`${i + 1}. ${group.suggestedMessage}  (+${group.additions} -${group.deletions})`);
    for (const file of group.files) lines.push(`     ${file}`);
    lines.push(`   ${group.stageCommand}`, "");
  });
  return lines.join("\n").trimEnd();
}
