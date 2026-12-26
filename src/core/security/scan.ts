import type { SimpleGit } from "simple-git";
import type { FileChange } from "../analyzer/types";

export type Severity = "critical" | "warning";

export interface SecurityFinding {
  severity: Severity;
  rule: string;
  path: string;
  line?: number;
  message: string;
  remediation: string;
  /** Always redacted — never contains the secret value. */
  preview?: string;
}

export interface CustomSecurityRule {
  id: string;
  /** Regular expression source, matched against added diff lines. */
  pattern: string;
  severity: Severity;
  message?: string;
}

export interface SecurityOptions {
  /** Glob patterns (`**`, `*`) for paths to skip entirely. */
  ignorePaths?: string[];
  /** Warn on staged files larger than this many KiB. 0/undefined disables. */
  maxFileSizeKb?: number;
  /** Warn when binary files are staged. */
  warnOnBinary?: boolean;
  /** Rule ids to disable. */
  disabledRules?: string[];
  /** Project-specific detection rules. */
  customRules?: CustomSecurityRule[];
}

const SENSITIVE_PATHS: Array<{ pattern: RegExp; rule: string; message: string; severity: Severity }> = [
  { pattern: /(^|\/)\.env(\..+)?$/, rule: "env-file", message: "Environment file may contain secrets", severity: "critical" },
  { pattern: /\.(pem|key|p12|pfx|keystore|jks)$/i, rule: "private-key-file", message: "Private key / certificate file", severity: "critical" },
  { pattern: /(^|\/)(id_rsa|id_ed25519|id_ecdsa|credentials|\.npmrc|\.pypirc|service-account.*\.json|.*-credentials\.json)$/i, rule: "credential-file", message: "Credential file", severity: "critical" },
  { pattern: /\.(sql|dump|bak|sqlite3?|db)$/i, rule: "database-dump", message: "Possible database dump", severity: "warning" },
  { pattern: /(^|\/)(\.aws|\.ssh|\.gnupg)\//, rule: "credential-directory", message: "File inside a credential directory", severity: "critical" },
];

const SECRET_PATTERNS: Array<{ pattern: RegExp; rule: string; message: string; severity: Severity }> = [
  { pattern: /-----BEGIN (?:RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----/, rule: "private-key", message: "Private key material", severity: "critical" },
  { pattern: /\bAKIA[0-9A-Z]{16}\b/, rule: "aws-access-key", message: "AWS access key id", severity: "critical" },
  { pattern: /\bgh[pousr]_[A-Za-z0-9_]{36,}\b/, rule: "github-token", message: "GitHub token", severity: "critical" },
  { pattern: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/, rule: "github-token", message: "GitHub fine-grained token", severity: "critical" },
  { pattern: /\bsk-(?:live|prod)-[A-Za-z0-9_-]{16,}\b|\bsk_live_[A-Za-z0-9]{16,}\b/, rule: "stripe-live-key", message: "Live payment secret key", severity: "critical" },
  { pattern: /\bsk-[A-Za-z0-9_-]{20,}\b/, rule: "api-key", message: "API key (sk-…)", severity: "critical" },
  { pattern: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/, rule: "slack-token", message: "Slack token", severity: "critical" },
  { pattern: /\bAIza[0-9A-Za-z_-]{35}\b/, rule: "google-api-key", message: "Google API key", severity: "critical" },
  { pattern: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/, rule: "jwt", message: "JSON Web Token", severity: "warning" },
  { pattern: /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|amqp):\/\/[^\s/:@]+:[^\s/@]+@/, rule: "connection-string", message: "Connection string with embedded password", severity: "critical" },
  { pattern: /\bBearer\s+[A-Za-z0-9._~+/-]{20,}=*/i, rule: "bearer-token", message: "Bearer token", severity: "warning" },
  {
    pattern: /\b(api[_-]?key|secret|password|passwd|token|client[_-]?secret)\b\s*[:=]\s*["'][^"'\s]{8,}["']/i,
    rule: "hardcoded-secret",
    message: "Hardcoded secret-like assignment",
    severity: "critical",
  },
];

const REMEDIATION =
  "Remove it from the commit, rotate the credential if it was real, and load it from an environment variable or secret manager instead. CommitPilot never deletes or unstages files for you.";

/** Redact anything secret-looking from a line before it is ever displayed. */
export function redact(line: string): string {
  return line
    .replace(/(["'])[^"']{4,}(["'])/g, "$1•••$2")
    .replace(/\b[A-Za-z0-9_+/=-]{12,}\b/g, "•••")
    .trim()
    .slice(0, 80);
}

/** Minimal glob: `**` crosses directories, `*` stays within one segment. */
export function matchesGlob(path: string, glob: string): boolean {
  const normalized = path.replace(/\\/g, "/");
  const regex = glob
    .replace(/\\/g, "/")
    .split("**")
    .map((part) =>
      part
        .split("*")
        .map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
        .join("[^/]*"),
    )
    .join(".*");
  return new RegExp(`^${regex}$`).test(normalized);
}

const isExampleEnv = (p: string) => /\.env\.(example|sample|template)$/.test(p);
const isFixture = (p: string) =>
  /(^|\/)(tests?|__tests__|fixtures?|examples?)\//.test(p) || /\.(test|spec)\.[tj]sx?$/.test(p);

export function scanChanges(
  changes: FileChange[],
  stagedDiff: string,
  options: SecurityOptions = {},
  /** Staged blob sizes in bytes, keyed by path (from the Git index). */
  sizes: Record<string, number> = {},
): SecurityFinding[] {
  const ignore = options.ignorePaths ?? [];
  const disabled = new Set(options.disabledRules ?? []);
  const ignored = (path: string) => ignore.some((glob) => matchesGlob(path, glob));
  const findings: SecurityFinding[] = [];

  for (const change of changes.filter((c) => c.area === "staged" && c.status !== "deleted")) {
    if (ignored(change.path) || isExampleEnv(change.path)) continue;
    for (const { pattern, rule, message, severity } of SENSITIVE_PATHS) {
      if (disabled.has(rule)) continue;
      if (pattern.test(change.path)) {
        findings.push({ severity, rule, path: change.path, message, remediation: REMEDIATION });
      }
    }
    const size = sizes[change.path];
    if (
      options.maxFileSizeKb &&
      size !== undefined &&
      size > options.maxFileSizeKb * 1024 &&
      !disabled.has("large-file")
    ) {
      findings.push({
        severity: "warning",
        rule: "large-file",
        path: change.path,
        message: `Staged file is ${(size / 1024).toFixed(0)} KiB (limit ${options.maxFileSizeKb} KiB) — large blobs bloat every clone forever`,
        remediation:
          "Consider Git LFS, an artifact store, or generating the file at build time. Raise security.maxFileSizeKb if this is intentional.",
      });
    }
    if (options.warnOnBinary && change.binary && !disabled.has("binary-file")) {
      findings.push({
        severity: "warning",
        rule: "binary-file",
        path: change.path,
        message: "Binary file staged — it cannot be diffed or reviewed",
        remediation:
          "Confirm the binary belongs in history (assets, fixtures). For build output, add it to .gitignore — try `commitpilot ignore`.",
      });
    }
  }

  const custom = (options.customRules ?? [])
    .filter((r) => !disabled.has(r.id))
    .flatMap((r) => {
      try {
        return [{ ...r, regex: new RegExp(r.pattern) }];
      } catch {
        return []; // invalid custom regex is ignored, never crashes the scan
      }
    });

  let currentPath = "(staged diff)";
  let lineNo = 0;
  for (const rawLine of stagedDiff.split("\n")) {
    if (rawLine.startsWith("+++ b/")) {
      currentPath = rawLine.slice(6);
      lineNo = 0;
      continue;
    }
    if (rawLine.startsWith("@@")) {
      const m = rawLine.match(/\+(\d+)/);
      lineNo = m ? Number(m[1]) - 1 : 0;
      continue;
    }
    if (!rawLine.startsWith("+") || rawLine.startsWith("+++")) continue;
    lineNo += 1;
    if (ignored(currentPath)) continue;
    const content = rawLine.slice(1);
    // Placeholder values in examples/fixtures are downgraded, not hidden.
    const downgrade = isFixture(currentPath) || isExampleEnv(currentPath);
    for (const { pattern, rule, message, severity } of SECRET_PATTERNS) {
      if (disabled.has(rule)) continue;
      if (pattern.test(content)) {
        findings.push({
          severity: downgrade && severity === "critical" ? "warning" : severity,
          rule,
          path: currentPath,
          line: lineNo,
          message: downgrade ? `${message} (in test/example path — verify it is fake)` : message,
          remediation: REMEDIATION,
          preview: redact(content),
        });
      }
    }
    for (const rule of custom) {
      if (rule.regex.test(content)) {
        findings.push({
          severity: rule.severity,
          rule: rule.id,
          path: currentPath,
          line: lineNo,
          message: rule.message ?? `Matched custom rule "${rule.id}"`,
          remediation: REMEDIATION,
          preview: redact(content),
        });
      }
    }
  }
  return findings;
}

export async function scanStaged(
  git: SimpleGit,
  changes: FileChange[],
  options: SecurityOptions = {},
): Promise<SecurityFinding[]> {
  const diff = await git.raw(["diff", "--cached"]).catch(() => "");
  const sizes: Record<string, number> = {};
  if (options.maxFileSizeKb) {
    const staged = changes.filter((c) => c.area === "staged" && c.status !== "deleted");
    await Promise.all(
      staged.map(async (change) => {
        const raw = await git
          .raw(["cat-file", "-s", `:${change.path}`])
          .catch(() => "");
        const size = Number(raw.trim());
        if (Number.isFinite(size)) sizes[change.path] = size;
      }),
    );
  }
  return scanChanges(changes, diff, options, sizes);
}

export function hasCritical(findings: SecurityFinding[]): boolean {
  return findings.some((f) => f.severity === "critical");
}
