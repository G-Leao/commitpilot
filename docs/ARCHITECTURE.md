# Architecture and design decisions

## Environment inspected

- Node.js 24 / npm 10 / Git 2.43 on the development machine; the package
  targets Node ≥ 20 for users.
- No existing project files — greenfield, so nothing was overwritten.

## MVP scope (Phase 1 + early core)

Delivered: TypeScript project, Commander CLI (`scan`, `generate`, `commit`,
`security`, `history`, `config`, `init`, `--version`, `--json`), repository
detection, staged/unstaged/untracked analysis with renames, deletions,
binary files and line counts, Zod-validated `.commitpilot.json`, Vitest
suites over temporary repositories, README, MIT license and GitHub Actions
CI. Basic deterministic versions of the generator, security scan and history
report shipped early because the interactive workflow needs them.

Phases 2–6 (0.2.0) added change summaries, an evidence-based smarter
generator with message editing/validation, configurable security rules,
complete history insights, optional AI providers with redacted context and
local fallback, and release hardening (workflow extraction, expanded tests,
npm packaging). Remaining: actually publishing to npm.

0.3.0 (workflow expansion) added changelog/release notes with semver bump
suggestion, a commit-message lint gate for CI, atomic split suggestions,
safe Git hook management, large/binary staged guards, .gitignore
suggestions, a doctor command and pt-BR description localization. All of
them preserve the invariants: analysis is read-only unless the user passes
an explicit write flag (`ignore --write`, `hook install`), foreign hooks
are never overwritten, and nothing stages or commits automatically.

The next release (workflow depth) adds commit body templates
(`commit.bodyTemplate`, applied only to messages without a body),
monorepo scopes read from workspace manifests (npm/yarn workspaces,
pnpm-workspace.yaml, lerna.json), CODEOWNERS reviewer suggestions with
GitHub last-match-wins semantics, and guided undo that only ever runs a
soft or mixed reset after a shown plan and confirmation, refusing root,
merge and already-pushed commits. The same invariants hold: templates and
manifests are read-only inputs, reviewers only reports, and undo never
discards working-tree changes.

## Technical decisions

1. **Git porcelain formats are the source of truth.** `status --porcelain=v1 -z`
   plus `diff --numstat -z` handle renames, spaces and non-ASCII paths
   correctly on all platforms. simple-git wraps execution; parsing is ours.
2. **Deterministic before AI.** The generator infers type/scope from change
   kinds and paths only. It cannot hallucinate features because it never
   claims more than the file list supports.
3. **Security scan is read-only and redacted.** It reads the staged diff,
   reports rule/path/line and a redacted preview, and never modifies,
   unstages or deletes anything.
4. **No staging, no silent commits.** `commit` requires staged changes made
   by the user and an explicit confirmation prompt.
5. **Minimal dependencies.** Commander, simple-git and Zod at runtime.

## Risks

- Pattern-based secret detection misses novel formats and can flag fixtures.
  Mitigation: configurable rules/ignore paths, fixture downgrade, honest README.
- Message quality from file names is limited for large mixed diffs.
  Mitigation: change summaries, branch-intent signals, optional AI with
  redacted context and local fallback.
- Windows path handling. Mitigation: `-z` porcelain output, CI matrix
  including Windows.
- Large diffs. Mitigation: numstat instead of full diff except for the
  security scan, which only reads the staged diff.

## Implementation sequence

Phase 1 foundation → Phase 2 core intelligence → Phase 3 security rules →
Phase 4 history insights → Phase 5 optional AI → Phase 6 release.
