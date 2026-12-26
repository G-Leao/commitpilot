# Contributing to CommitPilot

Thanks for helping improve CommitPilot.

## Setup

```bash
npm install
npm run build
npm test
```

## Ground rules

These invariants are the product. Pull requests that break them will not be merged:

- Never stage files automatically.
- Never create a commit without explicit user confirmation.
- Never print, log or transmit secret values; findings stay redacted.
- AI stays optional; everything must work offline with no API key.
- Generated messages must describe the actual diff — no invented features.

## Workflow

1. Open an issue describing the change (or comment on an existing one).
2. Fork, branch, and keep the change focused.
3. Add or update tests. Integration tests use temporary Git repositories and
   must never run destructive Git operations.
4. Run `npm run typecheck && npm run lint && npm test`.
5. Use Conventional Commits for your own commits — CommitPilot can help.

## Code of conduct

Be respectful and constructive. See [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).
