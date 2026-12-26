# Security Policy

CommitPilot inspects staged diffs for secrets, so its own security matters.

- Secret values detected by the scan are never printed, logged or sent
  anywhere. Findings contain only the rule, path, line and a redacted preview.
- The tool makes no network requests in its default (AI-disabled) mode.
- API keys must never be stored in `.commitpilot.json`.

## Reporting a vulnerability

Please do not open a public issue for security problems. Use GitHub's
private vulnerability reporting on this repository (Security → Report a
vulnerability), or contact the maintainer directly. You should receive an
acknowledgement within a few days.
