import type { FileChange } from "./types";

export type ChangeCategory =
  | "source"
  | "tests"
  | "docs"
  | "styles"
  | "ci"
  | "build"
  | "config"
  | "assets"
  | "other";

export interface ChangeNarrative {
  /** One-line headline, e.g. "3 added, 2 modified across auth and api". */
  headline: string;
  /** Human-readable bullets derived only from the file list. */
  bullets: string[];
  categories: Record<ChangeCategory, number>;
  areas: string[];
}

export function categorize(path: string): ChangeCategory {
  const p = path.replace(/\\/g, "/");
  if (p.startsWith(".github/workflows/") || /^\.gitlab-ci/.test(p)) return "ci";
  if (/(^|\/)(tests?|__tests__|spec|e2e)\//.test(p) || /\.(test|spec)\.[tj]sx?$/.test(p))
    return "tests";
  if (/\.(md|mdx|txt|rst)$/i.test(p) || /(^|\/)docs?\//.test(p)) return "docs";
  if (/\.(css|scss|sass|less)$/i.test(p)) return "styles";
  if (
    /(^|\/)(package(-lock)?\.json|pnpm-lock\.yaml|yarn\.lock|tsconfig[^/]*\.json|vite\.config\..*|webpack\.config\..*|Dockerfile|docker-compose.*|Makefile|Cargo\.toml|go\.mod)$/.test(
      p,
    )
  )
    return "build";
  if (/\.(json|ya?ml|toml|ini|env\.example)$/i.test(p) || /(^|\/)\.[^/]+rc/.test(p))
    return "config";
  if (/\.(png|jpe?g|gif|svg|webp|ico|woff2?|ttf|mp4)$/i.test(p)) return "assets";
  if (/\.(ts|tsx|js|jsx|mjs|cjs|py|go|rs|java|rb|php|c|cpp|h|cs|swift|kt)$/i.test(p))
    return "source";
  return "other";
}

const CATEGORY_LABEL: Record<ChangeCategory, string> = {
  source: "source code",
  tests: "tests",
  docs: "documentation",
  styles: "styles",
  ci: "CI workflows",
  build: "build/dependencies",
  config: "configuration",
  assets: "assets",
  other: "other files",
};

function areaOf(path: string): string | null {
  const parts = path.replace(/\\/g, "/").split("/").filter(Boolean);
  if (parts.length < 2) return null;
  if ((parts[0] === "packages" || parts[0] === "apps") && parts[1]) return parts[1];
  const meaningful = parts.filter((s) => s !== "src" && s !== "lib");
  return meaningful.length > 1 ? meaningful[0] : null;
}

/**
 * Build a readable summary from the actual change list. Every bullet is
 * grounded in file names/statuses — nothing is invented about behavior.
 */
export function summarizeChanges(changes: FileChange[]): ChangeNarrative {
  const categories = {
    source: 0,
    tests: 0,
    docs: 0,
    styles: 0,
    ci: 0,
    build: 0,
    config: 0,
    assets: 0,
    other: 0,
  } satisfies Record<ChangeCategory, number>;
  for (const c of changes) categories[categorize(c.path)] += 1;

  const areaCounts = new Map<string, number>();
  for (const c of changes) {
    const area = areaOf(c.path);
    if (area) areaCounts.set(area, (areaCounts.get(area) ?? 0) + 1);
  }
  const areas = [...areaCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([a]) => a);

  if (changes.length === 0) {
    return { headline: "No changes", bullets: [], categories, areas };
  }

  const count = (statuses: string[]) => changes.filter((c) => statuses.includes(c.status)).length;
  const parts: string[] = [];
  const added = count(["added", "untracked"]);
  const modified = count(["modified", "typechange"]);
  const deleted = count(["deleted"]);
  const renamed = count(["renamed", "copied"]);
  if (added) parts.push(`${added} added`);
  if (modified) parts.push(`${modified} modified`);
  if (deleted) parts.push(`${deleted} deleted`);
  if (renamed) parts.push(`${renamed} renamed`);
  const headline =
    parts.join(", ") + (areas.length ? ` across ${areas.join(", ")}` : "");

  const bullets: string[] = [];
  const byCategory = (Object.entries(categories) as Array<[ChangeCategory, number]>)
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1]);
  for (const [category, n] of byCategory) {
    const files = changes.filter((c) => categorize(c.path) === category);
    const names = files.slice(0, 3).map((c) => c.path);
    const more = files.length > 3 ? ` and ${files.length - 3} more` : "";
    bullets.push(`${CATEGORY_LABEL[category]}: ${n} file${n === 1 ? "" : "s"} (${names.join(", ")}${more})`);
  }
  const additions = changes.reduce((s, c) => s + c.additions, 0);
  const deletions = changes.reduce((s, c) => s + c.deletions, 0);
  bullets.push(`Net line change: +${additions} / -${deletions}`);
  if (changes.some((c) => c.binary)) bullets.push("Includes binary files.");
  return { headline, bullets, categories, areas };
}
