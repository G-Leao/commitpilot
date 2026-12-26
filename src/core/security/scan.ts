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

const SENSITIVE_PATHS: Array<{ pattern: RegExp; rule: string; message: string }> = [
  {
    pattern: /(^|\/)\.env(\..+)?$/,
    rule: "env-file",
    message: "Environment file may contain secrets",
  },
  {
    pattern: /\.(pem|key|p12|pfx)$/i,
    rule: "private-key-file",
    message: "Private key / certificate file",
  },
  {
    pattern: /(^|\/)(id_rsa|id_ed25519|credentials|service-account.*\.json)$/i,
    rule: "credential-file",
    message: "Credential file",
  },
  { pattern: /\.(sql|dump|bak)$/i, rule: "database-dump", message: "Possible database dump" },
];

const SECRET_PATTERNS: Array<{ pattern: RegExp; rule: string; message: string }> = [
  {
    pattern: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
    rule: "private-key",
    message: "Private key material",
  },
  { pattern: /\bAKIA[0-9A-Z]{16}\b/, rule: "aws-access-key", message: "AWS access key id" },
  { pattern: /\bgh[pousr]_[A-Za-z0-9_]{36,}\b/, rule: "github-token", message: "GitHub token" },
  { pattern: /\bsk-[A-Za-z0-9_-]{20,}\b/, rule: "api-key", message: "API key (sk-…)" },
  {
    pattern: /\b(api[_-]?key|secret|password|passwd|token)\b\s*[:=]\s*["'][^"'\s]{8,}["']/i,
    rule: "hardcoded-secret",
    message: "Hardcoded secret-like assignment",
  },
];

const REMEDIATION =
  "Remove it from the commit, rotate the credential if it was real, and load it from an environment variable or secret manager instead.";

function redact(line: string): string {
  return line
    .replace(/(["'])[^"']{4,}(["'])/g, "$1•••$2")
    .replace(/\b[A-Za-z0-9_+/=-]{12,}\b/g, "•••")
    .trim()
    .slice(0, 80);
}

export function scanChanges(changes: FileChange[], stagedDiff: string): SecurityFinding[] {
  const findings: SecurityFinding[] = [];
  for (const change of changes.filter((c) => c.area === "staged")) {
    for (const { pattern, rule, message } of SENSITIVE_PATHS) {
      if (pattern.test(change.path) && !change.path.endsWith(".env.example")) {
        findings.push({
          severity: "critical",
          rule,
          path: change.path,
          message,
          remediation: REMEDIATION,
        });
      }
    }
  }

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
    const content = rawLine.slice(1);
    for (const { pattern, rule, message } of SECRET_PATTERNS) {
      if (pattern.test(content)) {
        findings.push({
          severity: "critical",
          rule,
          path: currentPath,
          line: lineNo,
          message,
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
): Promise<SecurityFinding[]> {
  const diff = await git.raw(["diff", "--cached"]).catch(() => "");
  return scanChanges(changes, diff);
}
