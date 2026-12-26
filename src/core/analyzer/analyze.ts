import { existsSync, readFileSync } from "node:fs";
import { extname, join } from "node:path";
import type { SimpleGit } from "simple-git";
import { openRepository } from "../git/repository";
import type { ChangeArea, ChangeStatus, FileChange, RepositoryAnalysis } from "./types";

interface Numstat {
  additions: number;
  deletions: number;
  binary: boolean;
}

function parseNumstat(raw: string): Map<string, Numstat> {
  const map = new Map<string, Numstat>();
  // Format with -z: "add\tdel\tpath\0" ; renames: "add\tdel\t\0old\0new\0"
  const parts = raw.split("\0").filter((p) => p.length > 0);
  for (let i = 0; i < parts.length; i++) {
    const match = parts[i].match(/^(\d+|-)\t(\d+|-)\t(.*)$/s);
    if (!match) continue;
    const [, add, del, path] = match;
    let finalPath = path;
    if (path === "" && i + 2 < parts.length + 1) {
      // rename: next two entries are old and new paths
      finalPath = parts[i + 2] ?? "";
      i += 2;
    }
    if (!finalPath) continue;
    map.set(finalPath, {
      additions: add === "-" ? 0 : Number(add),
      deletions: del === "-" ? 0 : Number(del),
      binary: add === "-" || del === "-",
    });
  }
  return map;
}

const STATUS_MAP: Record<string, ChangeStatus> = {
  A: "added",
  M: "modified",
  D: "deleted",
  R: "renamed",
  C: "copied",
  T: "typechange",
  U: "unmerged",
};

function extensionOf(path: string): string {
  const ext = extname(path).toLowerCase();
  return ext ? ext.slice(1) : "(none)";
}

function countLines(root: string, path: string): { lines: number; binary: boolean } {
  const full = join(root, path);
  if (!existsSync(full)) return { lines: 0, binary: false };
  try {
    const buf = readFileSync(full);
    if (buf.includes(0)) return { lines: 0, binary: true };
    if (buf.length === 0) return { lines: 0, binary: false };
    const text = buf.toString("utf8");
    return { lines: text.split("\n").length - (text.endsWith("\n") ? 1 : 0), binary: false };
  } catch {
    return { lines: 0, binary: false };
  }
}

export async function analyzeRepository(cwd: string = process.cwd()): Promise<RepositoryAnalysis> {
  const { git, root } = await openRepository(cwd);
  return analyzeWithGit(git, root);
}

export async function analyzeWithGit(git: SimpleGit, root: string): Promise<RepositoryAnalysis> {
  const [statusRaw, stagedNum, unstagedNum, branchRaw] = await Promise.all([
    git.raw(["status", "--porcelain=v1", "-z", "--untracked-files=all"]),
    git.raw(["diff", "--cached", "--numstat", "-z"]).catch(() => ""),
    git.raw(["diff", "--numstat", "-z"]).catch(() => ""),
    git.raw(["branch", "--show-current"]).catch(() => ""),
  ]);

  const stagedStats = parseNumstat(stagedNum);
  const unstagedStats = parseNumstat(unstagedNum);
  const changes: FileChange[] = [];
  const conflicted: string[] = [];

  const entries = statusRaw.split("\0").filter((e) => e.length > 0);
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    if (entry.length < 4) continue;
    const x = entry[0];
    const y = entry[1];
    const path = entry.slice(3);

    if (x === "?" && y === "?") {
      const { lines, binary } = countLines(root, path);
      changes.push({
        path,
        status: "untracked",
        area: "untracked",
        additions: lines,
        deletions: 0,
        binary,
        extension: extensionOf(path),
      });
      continue;
    }

    if (x === "U" || y === "U" || (x === "A" && y === "A") || (x === "D" && y === "D")) {
      conflicted.push(path);
    }

    const isRename = x === "R" || x === "C" || y === "R" || y === "C";
    let previousPath: string | undefined;
    if (isRename) {
      // In -z mode the original path is the next NUL-separated field.
      previousPath = entries[i + 1];
      i += 1;
    }

    const push = (code: string, area: ChangeArea, stats: Map<string, Numstat>) => {
      if (code === " " || code === "?") return;
      const stat = stats.get(path) ?? { additions: 0, deletions: 0, binary: false };
      changes.push({
        path,
        previousPath,
        status: STATUS_MAP[code] ?? "modified",
        area,
        additions: stat.additions,
        deletions: stat.deletions,
        binary: stat.binary,
        extension: extensionOf(path),
      });
    };

    push(x, "staged", stagedStats);
    push(y, "unstaged", unstagedStats);
  }

  const extensions: Record<string, number> = {};
  for (const c of changes) extensions[c.extension] = (extensions[c.extension] ?? 0) + 1;

  const count = (fn: (c: FileChange) => boolean) => changes.filter(fn).length;
  return {
    root,
    branch: branchRaw.trim() || null,
    clean: changes.length === 0,
    changes,
    summary: {
      totalFiles: new Set(changes.map((c) => c.path)).size,
      staged: count((c) => c.area === "staged"),
      unstaged: count((c) => c.area === "unstaged"),
      untracked: count((c) => c.area === "untracked"),
      added: count((c) => c.status === "added" || c.status === "untracked"),
      modified: count((c) => c.status === "modified"),
      deleted: count((c) => c.status === "deleted"),
      renamed: count((c) => c.status === "renamed"),
      additions: changes.reduce((s, c) => s + c.additions, 0),
      deletions: changes.reduce((s, c) => s + c.deletions, 0),
      extensions,
      conflicted,
    },
  };
}
