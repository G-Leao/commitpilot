# CommitPilot

**Understand your changes. Commit with confidence.**

CommitPilot is a Git workflow assistant that analyzes what you actually
changed, suggests meaningful [Conventional Commit](https://www.conventionalcommits.org/)
messages, warns about sensitive files before they enter history, and reports
on the consistency of your commit log — all inside your existing repository,
without changing how you use Git.

It never stages files for you and never commits without your explicit
confirmation. AI is optional: the tool is fully usable offline with a
deterministic local generator, and no API key is required.

> Status: **0.3.0, six specification phases plus workflow expansion.**
> Analyzer, summaries, generator, security scan, history, changelog, CI lint
> gate, atomic split, Git hooks, staged guards, doctor and optional AI
> providers work today. The next release adds commit body templates,
> monorepo scopes from workspace manifests, CODEOWNERS reviewer suggestions
> and guided undo. Not yet published to npm; install from source.

## The problem

Commit history is documentation your future self actually reads. In practice
it fills up with `update`, `fix` and `wip`, secrets slip into staged diffs,
and nobody notices until the log is useless. CommitPilot inspects the real
diff — staged vs. unstaged vs. untracked — and helps you write the commit
the change deserves.

## Features

- **Change analyzer** — staged, unstaged and untracked files separated;
  added / modified / deleted / renamed detection; line counts from Git's own
  diff; extension breakdown; merge-conflict detection; binary awareness.
- **Change summary** — `scan` narrates the main changes by category
  (source, tests, docs, CI, build, config, assets), touched areas and net
  line change, grounded only in the actual file list.
- **Message generator** — Conventional Commit suggestions inferred from the
  change itself (docs-only → `docs:`, new files → `feat:`, workflows →
  `ci:`, scope from the touched directory or monorepo package, intent from
  the branch name). Breaking changes are marked (`!`) only with diff
  evidence. It never invents functionality that is not in the diff.
- **Security scan** — flags staged `.env` files, private keys, credential
  files/directories and database dumps, plus secret patterns in the staged
  diff (AWS/GitHub/Google/Slack/Stripe keys, JWTs, connection strings with
  embedded passwords, hardcoded assignments). Configurable via
  `ignorePaths`, `disabledRules` and `customRules`. Findings are always
  redacted; secret values are never printed, and the scan never deletes,
  modifies or unstages anything.
- **History report** — Conventional Commits compliance, types, scopes,
  breaking/merge counts, weekly frequency, per-author compliance,
  vague-message detection and actionable suggestions.
- **Interactive commit** — summary → security scan → pick or edit a message →
  validation warnings → explicit confirmation → commit. Cancellation
  commits nothing.
- **Optional AI** — OpenAI-compatible and Gemini providers behind one
  interface, with redacted context, timeouts and a deterministic local
  fallback. Fully usable with AI disabled; no API key required.
- **Changelog / release notes** — `changelog --from v0.2.0` groups
  Conventional Commits by type, surfaces breaking changes and suggests the
  semver bump.
- **CI lint gate** — `lint --range origin/main..HEAD` fails the build on
  non-conventional or vague commit messages (`--strict` for warnings too).
- **Atomic split** — `split` groups mixed changes into reviewable commit
  candidates with a suggested message and staging command per group.
- **Git hooks** — `hook install` adds `prepare-commit-msg` (fills an empty
  message with the top suggestion) and `commit-msg` (lints it). Foreign
  hooks are never overwritten.
- **Staged guards + .gitignore help** — large/binary staged files warn in
  the security scan; `ignore` suggests entries from untracked noise.
- **Doctor + pt-BR** — `doctor` diagnoses runtime/identity/config/hooks/AI
  with concrete fixes; `"defaultLanguage": "pt-BR"` localizes descriptions.
- **Commit body templates** (next release): set `commit.bodyTemplate` with
  `{{placeholder}}` slots (`{{description}}`, `{{files}}`, `{{branch}}`,
  `{{breakingFooter}}`, and more) and the interactive commit, the
  `prepare-commit-msg` hook and `generate --body` fill in the body. A body
  you wrote by hand always wins; the template only fills an empty one.
- **Monorepo scopes from manifests** (next release): workspace packages are
  discovered from npm/yarn `workspaces`, `pnpm-workspace.yaml` and
  `lerna.json`, and the owning package name (for example `@acme/identity`
  becomes scope `identity`) beats the directory-name guess in `generate`,
  `split`, `commit` and the hooks.
- **Reviewer suggestions** (next release): `reviewers` reads CODEOWNERS
  (`.github/CODEOWNERS`, then `CODEOWNERS`, then `docs/CODEOWNERS`), applies
  last-match-wins per changed file like GitHub, and lists who should review
  what, plus the files nobody owns. It only reports; it requests nothing.
- **Guided undo** (next release): `undo` removes the last commit with
  `git reset --soft` (changes stay staged) or `--mixed` (changes stay
  unstaged), after showing the exact plan and asking for confirmation. It
  refuses the root commit, merge commits and commits already on a
  remote-tracking branch (unless you pass `--force`), and it never runs a
  hard reset.
- **`--json` output** on `scan`, `generate`, `security`, `history`,
  `changelog`, `lint`, `split`, `ignore`, `doctor`, `reviewers`, `undo`
  (plan only, unless `--yes` is also passed) and `config`.

## Installation

Requires Node.js ≥ 20 and Git.

```bash
npm install -g commitpilot   # once published
```

From source:

```bash
git clone https://github.com/G-Leao/commitpilot.git
cd commitpilot
npm install
npm run build
node dist/cli/index.js --help
```

## Usage

```bash
commitpilot scan        # analyze staged / unstaged / untracked changes
commitpilot generate    # suggest messages (add --ai for the configured provider)
commitpilot security    # inspect staged changes for sensitive content
commitpilot history     # analyze recent commit history (-n <limit>)
commitpilot changelog   # release notes (--from <tag> --release <x.y.z>)
commitpilot lint        # CI gate: --range origin/main..HEAD (or --message/--file)
commitpilot split       # atomic commit groups for mixed changes
commitpilot hook install  # prepare-commit-msg + commit-msg hooks
commitpilot ignore      # .gitignore suggestions (--write to append)
commitpilot doctor      # diagnose runtime, identity, config, hooks, AI
commitpilot reviewers   # who should review these changes (CODEOWNERS)
commitpilot undo        # undo last commit, keep its changes (never --hard)
commitpilot commit      # interactive workflow (staged only, always confirms)
commitpilot init        # create .commitpilot.json
commitpilot config      # show effective configuration
commitpilot --version
```

Example session:

```text
$ git add src/auth/google-login.ts
$ commitpilot generate
SUGGESTED COMMIT MESSAGES
  1. feat(auth): add google login  (new files were added)
  2. feat: add google login  (same change, without scope)
  3. refactor(auth): add google login  (alternative type if the intent differs)

$ commitpilot scan
PROJECT SUMMARY
Branch: main
Files: 2  Staged: 1  Unstaged: 0  Untracked: 1
Lines: +1 -0
```

## Configuration

`commitpilot init` creates `.commitpilot.json` in the repository root,
validated with Zod. API keys are never stored in this file.

```json
{
  "conventionalCommits": true,
  "defaultLanguage": "en",
  "ai": {
    "enabled": false,
    "provider": null,
    "model": null,
    "baseUrl": null,
    "timeoutMs": 15000
  },
  "security": {
    "enabled": true,
    "blockOnCritical": false,
    "maxFileSizeKb": 1024,
    "warnOnBinary": true,
    "ignorePaths": [],
    "disabledRules": [],
    "customRules": []
  },
  "history": { "defaultLimit": 50 },
  "commit": { "bodyTemplate": null }
}
```

Set `commit.bodyTemplate` to a string with `{{placeholder}}` slots to give
every commit a body, for example
`"Why: {{description}}\n\nFiles:\n{{files}}\n\n{{breakingFooter}}"`.
Available placeholders: `type`, `scope`, `description`, `subject`, `branch`,
`files` (a bullet list), `fileList`, `fileCount`, `additions`, `deletions`,
`breaking` and `breakingFooter`. Unknown placeholders stay visible in the
confirmation prompt instead of disappearing, and a message that already has
a body is never rewritten.

Set `security.blockOnCritical: true` to make `commitpilot commit` refuse to
commit when the scan finds critical issues. `ignorePaths` accepts globs
(`tests/fixtures/**`), `disabledRules` turns rule ids off, and `customRules`
adds project patterns: `{ "id": "acme", "pattern": "ACME-\\d+", "severity": "critical" }`.

## AI integration

AI is an optional enhancement behind a provider interface
(`src/ai/interfaces/provider.ts`), with OpenAI-compatible and Gemini
implementations. Enable it in config (`"ai": { "enabled": true, "provider":
"gemini" }` or `"openai-compatible"`, optional `model`/`baseUrl`) and put the
key in the environment — `COMMITPILOT_AI_API_KEY`, `OPENAI_API_KEY` or
`GEMINI_API_KEY`. Keys are never read from the config file.

Guarantees: AI never executes Git commands, never commits, never receives
detected secrets (context is a redacted summary plus a truncated, redacted
diff excerpt with sensitive files removed), times out gracefully, and always
falls back to the local deterministic generator on any failure. The tool
works fully with AI disabled — that is the default.

## Architecture

```text
src/
├── cli/            Commander commands and the interactive workflow
├── core/
│   ├── git/        repository detection (simple-git)
│   ├── analyzer/   staged/unstaged/untracked analysis via git status + diff
│   ├── generator/  deterministic Conventional Commit suggestions
│   ├── security/   sensitive-path and secret-pattern scanning (redacted)
│   ├── history/    commit log analysis
│   ├── changelog/  release notes + semver bump from Conventional Commits
│   ├── lint/       commit-message CI gate
│   ├── split/      atomic commit group suggestions
│   ├── hooks/      prepare-commit-msg / commit-msg hook management
│   ├── ignore/     .gitignore suggestions from untracked noise
│   ├── templates/  commit body templates with placeholders
│   ├── monorepo/   workspace package discovery for manifest scopes
│   ├── reviewers/  CODEOWNERS parsing and reviewer suggestions
│   ├── undo/       guided undo of the last commit (never a hard reset)
│   └── doctor/     environment diagnostics
├── ai/             optional providers (OpenAI-compatible, Gemini), safe context, fallback
├── config/         .commitpilot.json schema (Zod) and loading
└── formatters/     terminal output
tests/              Vitest suites using temporary Git repositories
```

Key decisions: Git's native `status --porcelain -z` and `diff --numstat -z`
are the source of truth (correct with renames, spaces and non-ASCII paths);
the generator is deterministic and evidence-based before any AI is involved;
the security scan only reads the staged diff and never modifies, unstages or
deletes anything.

Known limitations: local message descriptions are derived from file names,
change kinds and branch intent, not full semantic diff understanding (the
optional AI provider helps there); secret detection is pattern-based and can
miss novel formats; untracked line counts are computed from file contents.

## Development

```bash
npm install
npm run build       # tsc
npm test            # Vitest (temporary Git repos, no destructive operations)
npm run lint        # ESLint
npm run typecheck
```

## Contributing

Issues and pull requests are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md).
Please keep the invariants: never stage automatically, never commit without
confirmation, never print secrets, never require AI.

## Roadmap

1. **Foundation** ✅ CLI, repository detection, change analysis, config
2. **Core intelligence** ✅ summaries, smarter generator, message editing
3. **Security** ✅ configurable rules, ignore paths, broader patterns
4. **History** ✅ frequency, scopes, per-author compliance, suggestions
5. **AI** ✅ optional providers with redacted context and local fallback
6. **Release** ✅ tests, docs, packaging — npm publishing is the remaining step
7. **Workflow expansion (0.3.0)** ✅ changelog, lint gate, atomic split,
   Git hooks, staged guards, .gitignore help, doctor, pt-BR descriptions
8. **Workflow depth (next release)** ✅ commit body templates, monorepo
   scopes from workspace manifests, CODEOWNERS reviewer suggestions,
   guided undo

Next: publish to npm and editor integration.

## License

[MIT](LICENSE) © 2026 Gustavo Leão Mota
