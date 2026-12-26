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

> Status: **0.1.0 — Phase 1 (foundation) with early core features.**
> The analyzer, message generator, security scan and history report work
> today. AI providers and richer diff understanding are on the roadmap.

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
- **Message generator** — Conventional Commit suggestions inferred from the
  change itself (docs-only → `docs:`, new files → `feat:`, workflows →
  `ci:`, scope from the touched directory). It never invents functionality
  that is not in the diff and never claims a breaking change without
  evidence.
- **Security scan** — flags staged `.env` files, private keys, credential
  files and database dumps, plus secret patterns in the staged diff (AWS
  keys, GitHub tokens, `sk-…` keys, hardcoded password/token assignments).
  Findings are always redacted; secret values are never printed.
- **History report** — Conventional Commits compliance, most common types,
  contributors, vague-message detection and actionable suggestions.
- **Interactive commit** — summary → security scan → pick or edit a message →
  explicit confirmation → commit. Cancellation commits nothing.
- **`--json` output** on `scan`, `generate`, `security`, `history` and
  `config` for scripting and CI.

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
commitpilot generate    # suggest Conventional Commit messages
commitpilot security    # inspect staged changes for sensitive content
commitpilot history     # analyze recent commit history (-n <limit>)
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
  "ai": { "enabled": false, "provider": null, "timeoutMs": 15000 },
  "security": { "enabled": true, "blockOnCritical": false, "ignorePaths": [] },
  "history": { "defaultLimit": 50 }
}
```

Set `security.blockOnCritical: true` to make `commitpilot commit` refuse to
commit when the scan finds critical issues.

## AI integration

AI is an optional enhancement behind a provider interface
(`src/ai/interfaces/provider.ts`), planned for Phase 5. Rules that will not
change: AI never executes Git commands, never commits, never receives
detected secrets, times out gracefully, and always falls back to the local
deterministic generator. The tool works fully with AI disabled — that is
the default.

## Architecture

```text
src/
├── cli/            Commander commands and the interactive workflow
├── core/
│   ├── git/        repository detection (simple-git)
│   ├── analyzer/   staged/unstaged/untracked analysis via git status + diff
│   ├── generator/  deterministic Conventional Commit suggestions
│   ├── security/   sensitive-path and secret-pattern scanning (redacted)
│   └── history/    commit log analysis
├── ai/interfaces/  optional AI provider abstraction
├── config/         .commitpilot.json schema (Zod) and loading
└── formatters/     terminal output
tests/              Vitest suites using temporary Git repositories
```

Key decisions: Git's native `status --porcelain -z` and `diff --numstat -z`
are the source of truth (correct with renames, spaces and non-ASCII paths);
the generator is deterministic and evidence-based before any AI is involved;
the security scan only reads the staged diff and never modifies, unstages or
deletes anything.

Known limitations of 0.1.0: message descriptions are derived from file
names and change kinds, not full semantic diff understanding; secret
detection is pattern-based and can miss novel formats (and may flag test
fixtures); untracked line counts are computed from file contents.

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
2. **Core intelligence** — richer summaries and message editing (basic version shipped)
3. **Security** — configurable rules and allowlists (basic scan shipped)
4. **History** — frequency and change-pattern insights (basic report shipped)
5. **AI** — optional providers with redacted context and local fallback
6. **Release** — npm publishing, versioning, expanded test matrix

## License

[MIT](LICENSE) © 2026 Gustavo Leão Mota
