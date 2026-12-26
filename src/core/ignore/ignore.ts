import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { FileChange } from "../analyzer/types";

export interface GitignoreSuggestion {
  pattern: string;
  reason: string;
  /** Untracked files that triggered the suggestion. */
  files: string[];
}

const RULES: Array<{ pattern: string; reason: string; test: (path: string) => boolean }> = [
  { pattern: "node_modules/", reason: "installed dependencies", test: (p) => /(^|\/)node_modules\//.test(p) },
  { pattern: "dist/", reason: "build output", test: (p) => /(^|\/)dist\//.test(p) },
  { pattern: "build/", reason: "build output", test: (p) => /(^|\/)build\//.test(p) },
  { pattern: "coverage/", reason: "test coverage output", test: (p) => /(^|\/)coverage\//.test(p) },
  { pattern: ".next/", reason: "Next.js build cache", test: (p) => /(^|\/)\.next\//.test(p) },
  { pattern: "target/", reason: "Rust/Java build output", test: (p) => /(^|\/)target\//.test(p) },
  { pattern: "__pycache__/", reason: "Python bytecode cache", test: (p) => /(^|\/)__pycache__\//.test(p) },
  { pattern: "*.pyc", reason: "Python bytecode", test: (p) => /\.pyc$/i.test(p) },
  { pattern: ".env", reason: "environment secrets — never commit", test: (p) => /(^|\/)\.env$/.test(p) },
  { pattern: ".env.*", reason: "environment secrets — never commit", test: (p) => /(^|\/)\.env\.(?!example|sample|template)/.test(p) },
  { pattern: "*.log", reason: "log files", test: (p) => /\.log$/i.test(p) },
  { pattern: ".DS_Store", reason: "macOS folder metadata", test: (p) => /(^|\/)\.DS_Store$/.test(p) },
  { pattern: ".idea/", reason: "IDE project files", test: (p) => /(^|\/)\.idea\//.test(p) },
  { pattern: "*.sqlite3", reason: "local database files", test: (p) => /\.sqlite3?$/i.test(p) },
];

/** True for dependency/build/cache noise that should never be committed. */
export function isNoisePath(path: string): boolean {
  return RULES.some((rule) => rule.test(path));
}

/**
 * Suggest .gitignore entries from untracked noise actually present in the
 * working tree. Patterns already in .gitignore are not suggested again.
 */
export function suggestGitignore(
  changes: FileChange[],
  existingGitignore = "",
): GitignoreSuggestion[] {
  const existing = new Set(
    existingGitignore
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith("#")),
  );
  const untracked = changes.filter((c) => c.area === "untracked");
  const suggestions: GitignoreSuggestion[] = [];
  for (const rule of RULES) {
    if (existing.has(rule.pattern)) continue;
    const files = untracked.filter((c) => rule.test(c.path)).map((c) => c.path);
    if (files.length > 0)
      suggestions.push({ pattern: rule.pattern, reason: rule.reason, files });
  }
  return suggestions;
}

export function readGitignore(root: string): string {
  const path = join(root, ".gitignore");
  return existsSync(path) ? readFileSync(path, "utf8") : "";
}

/**
 * Append suggestions to .gitignore under a marked section. Only called
 * when the user explicitly passes --write; returns patterns added.
 */
export function appendGitignore(root: string, suggestions: GitignoreSuggestion[]): string[] {
  if (suggestions.length === 0) return [];
  const path = join(root, ".gitignore");
  const current = readGitignore(root);
  const prefix = current && !current.endsWith("\n") ? "\n" : "";
  const block = [
    `${prefix}# Added by CommitPilot (commitpilot ignore --write)`,
    ...suggestions.map((s) => s.pattern),
    "",
  ].join("\n");
  appendFileSync(path, block, "utf8");
  return suggestions.map((s) => s.pattern);
}
