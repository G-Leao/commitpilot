# Changelog

All notable changes to CommitPilot are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/) and the project uses
[Semantic Versioning](https://semver.org/).

## [0.2.0] - 2026-12-26

Phases 2–6 of the project specification.

### Added

- **Change summaries** — `scan` now narrates main changes by category
  (source, tests, docs, CI, build, config, assets), area and net lines.
- **Smarter generator** — branch-name intent (`fix/…`, `feat/…`), monorepo
  package scopes, small-focused-change `fix` detection, and breaking-change
  marking (`!`) only with diff evidence (explicit `BREAKING CHANGE:` or a
  removed exported symbol). Message editing in the interactive workflow and
  Conventional Commits validation warnings before confirming.
- **Security completeness** — connection strings, JWTs, Slack/Google/Stripe
  keys, bearer tokens and credential directories; configurable
  `ignorePaths` globs, `disabledRules` and `customRules`; fixture/example
  findings downgraded to warnings instead of hidden.
- **History completeness** — scopes, breaking/merge counts, weekly frequency,
  span and commits/day, per-author compliance, and actionable suggestions
  (missing test/docs commits, mislabeled types, long subjects).
- **Optional AI** — provider abstraction with OpenAI-compatible and Gemini
  implementations. Keys come only from the environment
  (`COMMITPILOT_AI_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`); context is
  redacted and sensitive files are excluded; timeouts and failures fall back
  to the deterministic local generator. `commitpilot generate --ai`.
- **Release hardening** — interactive workflow extracted and unit-tested
  (cancellation, confirmation, blocking, conflicts), large-diff and
  spaced-path tests, npm packaging metadata and this changelog.

### Fixed

- `security.blockOnCritical` now blocks only on critical findings, not on
  warnings.

## [0.1.0] - 2026-12-26

### Added

- Phase 1 foundation: TypeScript CLI (`scan`, `generate`, `security`,
  `history`, `commit`, `init`, `config`, `--version`, `--json`), repository
  detection, staged/unstaged/untracked analysis with renames, deletions,
  binary files and line counts, Zod-validated `.commitpilot.json`, basic
  deterministic generator, security scan and history report, Vitest suites
  over temporary repositories, README, MIT license and CI workflow.
