import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { FileChange } from "../analyzer/types";

/**
 * Monorepo scopes from workspace manifests.
 *
 * Directory names are a weak scope signal in a monorepo: the package that
 * owns a file is declared in the workspace manifests, so I read those
 * instead. Supported declarations: npm/yarn `workspaces` in the root
 * package.json, `packages:` in pnpm-workspace.yaml and `packages` in
 * lerna.json. Everything is best-effort and read-only: a broken or missing
 * manifest simply means no manifest scopes, never an error.
 */

export interface WorkspacePackage {
  /** Package name as declared, for example "@acme/auth". */
  name: string;
  /** Conventional Commit scope derived from the name, for example "auth". */
  scope: string;
  /** Repository-relative directory with forward slashes, for example "packages/auth". */
  dir: string;
}

/** "@acme/auth-ui" becomes "auth-ui"; "My Lib" becomes "my-lib". */
export function scopeFromPackageName(name: string): string {
  const unscoped = name.startsWith("@") ? name.split("/").slice(1).join("-") : name;
  return unscoped
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function readJson(path: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

/** Workspace glob patterns declared by the manifests at the repository root. */
export function workspacePatterns(root: string): string[] {
  const patterns: string[] = [];
  const rootPackage = readJson(join(root, "package.json"));
  const workspaces = rootPackage?.workspaces;
  if (Array.isArray(workspaces)) patterns.push(...stringList(workspaces));
  else if (workspaces && typeof workspaces === "object")
    patterns.push(...stringList((workspaces as Record<string, unknown>).packages));

  const pnpmPath = join(root, "pnpm-workspace.yaml");
  if (existsSync(pnpmPath)) {
    let inPackages = false;
    for (const line of readFileSync(pnpmPath, "utf8").split("\n")) {
      if (/^packages\s*:/.test(line)) {
        inPackages = true;
        continue;
      }
      if (inPackages) {
        const item = line.match(/^\s+-\s*['"]?([^'"#]+?)['"]?\s*(?:#.*)?$/);
        if (item) patterns.push(item[1].trim());
        else if (/^\S/.test(line)) inPackages = false;
      }
    }
  }

  const lerna = readJson(join(root, "lerna.json"));
  if (lerna) {
    const declared = stringList(lerna.packages);
    patterns.push(...(declared.length > 0 ? declared : ["packages/*"]));
  }
  return [...new Set(patterns)];
}

function listDirs(root: string, relative: string): string[] {
  try {
    return readdirSync(join(root, relative), { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && entry.name !== "node_modules")
      .map((entry) => (relative ? `${relative}/${entry.name}` : entry.name));
  } catch {
    return [];
  }
}

/**
 * Expand one workspace pattern into candidate package directories.
 * Supports literal paths, a single `*` segment and a trailing `/**`.
 */
export function expandWorkspacePattern(root: string, pattern: string): string[] {
  const clean = pattern.replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/$/, "");
  if (!clean || clean.startsWith("!")) return [];
  const segments = clean.split("/");
  let dirs = [""];
  for (const segment of segments) {
    if (segment === "*") {
      dirs = dirs.flatMap((dir) => listDirs(root, dir));
    } else if (segment === "**") {
      const found: string[] = [];
      const walk = (dir: string, depth: number): void => {
        if (depth > 4) return;
        for (const child of listDirs(root, dir)) {
          found.push(child);
          walk(child, depth + 1);
        }
      };
      for (const dir of dirs) walk(dir, 0);
      dirs = found;
    } else if (segment.includes("*")) {
      const regex = new RegExp(
        `^${segment.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*")}$`,
      );
      dirs = dirs.flatMap((dir) =>
        listDirs(root, dir).filter((child) => regex.test(child.split("/").pop() ?? "")),
      );
    } else {
      dirs = dirs.map((dir) => (dir ? `${dir}/${segment}` : segment));
    }
    if (dirs.length === 0) return [];
  }
  return dirs;
}

/** All workspace packages declared at the root, deepest directory first. */
export function discoverWorkspacePackages(root: string): WorkspacePackage[] {
  const byDir = new Map<string, WorkspacePackage>();
  for (const pattern of workspacePatterns(root)) {
    for (const dir of expandWorkspacePattern(root, pattern)) {
      if (!dir || byDir.has(dir)) continue;
      const manifest = readJson(join(root, dir, "package.json"));
      const name = typeof manifest?.name === "string" ? manifest.name : null;
      if (!name) continue;
      const scope = scopeFromPackageName(name);
      if (scope) byDir.set(dir, { name, scope, dir });
    }
  }
  return [...byDir.values()].sort((a, b) => b.dir.length - a.dir.length);
}

/** The workspace package owning a path, longest directory prefix wins. */
export function packageForPath(
  path: string,
  packages: WorkspacePackage[],
): WorkspacePackage | null {
  const normalized = path.replace(/\\/g, "/");
  return (
    packages.find((pkg) => normalized === pkg.dir || normalized.startsWith(`${pkg.dir}/`)) ?? null
  );
}

/**
 * Majority scope from manifests, using the same bar as the directory-based
 * detector: at least half of the changes must belong to the top package.
 */
export function detectManifestScope(
  changes: FileChange[],
  packages: WorkspacePackage[],
): string | null {
  if (changes.length === 0 || packages.length === 0) return null;
  const counts = new Map<string, number>();
  for (const change of changes) {
    const pkg = packageForPath(change.path, packages);
    if (pkg) counts.set(pkg.scope, (counts.get(pkg.scope) ?? 0) + 1);
  }
  if (counts.size === 0) return null;
  const [top, count] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
  return count / changes.length >= 0.5 ? top : null;
}
