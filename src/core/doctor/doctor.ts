import { existsSync } from "node:fs";
import { join } from "node:path";
import type { SimpleGit } from "simple-git";
import { CONFIG_FILENAME, loadConfig } from "../../config/load";
import { hookStatus } from "../hooks/hooks";

export type CheckStatus = "ok" | "warn" | "fail";

export interface DoctorCheck {
  id: string;
  status: CheckStatus;
  label: string;
  detail: string;
  fix?: string;
}

export interface DoctorReport {
  ok: boolean;
  checks: DoctorCheck[];
}

export interface DoctorDeps {
  nodeVersion?: string;
  env?: Record<string, string | undefined>;
}

/**
 * Diagnose the environment CommitPilot runs in: runtime, Git identity,
 * config validity, hooks and AI setup. Read-only; never prints secrets
 * (API key presence is reported as a boolean, never the value).
 */
export async function runDoctor(
  git: SimpleGit,
  root: string,
  deps: DoctorDeps = {},
): Promise<DoctorReport> {
  const checks: DoctorCheck[] = [];
  const env = deps.env ?? process.env;

  const nodeVersion = deps.nodeVersion ?? process.versions.node;
  const nodeMajor = Number(nodeVersion.split(".")[0]);
  checks.push({
    id: "node",
    status: nodeMajor >= 20 ? "ok" : "fail",
    label: "Node.js",
    detail: `v${nodeVersion} (requires >= 20)`,
    fix: nodeMajor >= 20 ? undefined : "Upgrade Node.js to 20 or newer.",
  });

  const gitVersion = (await git.raw(["--version"]).catch(() => "")).trim();
  checks.push({
    id: "git",
    status: gitVersion ? "ok" : "fail",
    label: "Git",
    detail: gitVersion || "git executable not responding",
  });

  const branch = (await git.raw(["branch", "--show-current"]).catch(() => "")).trim();
  checks.push({
    id: "repository",
    status: "ok",
    label: "Repository",
    detail: branch ? `${root} on branch ${branch}` : `${root} (detached HEAD)`,
  });

  const [userName, userEmail] = await Promise.all([
    git.raw(["config", "user.name"]).then((v) => v.trim()).catch(() => ""),
    git.raw(["config", "user.email"]).then((v) => v.trim()).catch(() => ""),
  ]);
  checks.push({
    id: "identity",
    status: userName && userEmail ? "ok" : "warn",
    label: "Git identity",
    detail:
      userName && userEmail
        ? `${userName} <${userEmail}>`
        : "user.name / user.email not fully configured",
    fix:
      userName && userEmail
        ? undefined
        : 'git config user.name "Your Name" && git config user.email "you@example.com"',
  });

  const configPath = join(root, CONFIG_FILENAME);
  if (!existsSync(configPath)) {
    checks.push({
      id: "config",
      status: "warn",
      label: "Configuration",
      detail: `no ${CONFIG_FILENAME} — defaults in use`,
      fix: "commitpilot init",
    });
  } else {
    try {
      const config = loadConfig(root);
      checks.push({
        id: "config",
        status: "ok",
        label: "Configuration",
        detail: `${CONFIG_FILENAME} valid (language ${config.defaultLanguage}, AI ${config.ai.enabled ? `on: ${config.ai.provider ?? "no provider"}` : "off"})`,
      });
      if (config.ai.enabled) {
        const keyPresent = Boolean(
          env.COMMITPILOT_AI_API_KEY || env.OPENAI_API_KEY || env.GEMINI_API_KEY,
        );
        checks.push({
          id: "ai-key",
          status: keyPresent ? "ok" : "warn",
          label: "AI API key",
          detail: keyPresent
            ? "present in environment (value never shown)"
            : "AI enabled but no key in environment — local generator will be used",
          fix: keyPresent
            ? undefined
            : "Set COMMITPILOT_AI_API_KEY (or OPENAI_API_KEY / GEMINI_API_KEY).",
        });
      }
    } catch (error) {
      checks.push({
        id: "config",
        status: "fail",
        label: "Configuration",
        detail: error instanceof Error ? error.message : String(error),
        fix: `Fix ${CONFIG_FILENAME} or delete it and run commitpilot init.`,
      });
    }
  }

  const hooks = await hookStatus(git, root).catch(() => []);
  const installed = hooks.filter((h) => h.installed).length;
  const foreign = hooks.filter((h) => h.foreign).length;
  checks.push({
    id: "hooks",
    status: installed === hooks.length && hooks.length > 0 ? "ok" : "warn",
    label: "Git hooks",
    detail:
      installed > 0
        ? `${installed}/${hooks.length} CommitPilot hooks installed`
        : foreign > 0
          ? "foreign hooks present (CommitPilot will not overwrite them)"
          : "no CommitPilot hooks installed",
    fix: installed === hooks.length ? undefined : "commitpilot hook install",
  });

  checks.push({
    id: "gitignore",
    status: existsSync(join(root, ".gitignore")) ? "ok" : "warn",
    label: ".gitignore",
    detail: existsSync(join(root, ".gitignore")) ? "present" : "missing",
    fix: existsSync(join(root, ".gitignore")) ? undefined : "commitpilot ignore --write",
  });

  return { ok: checks.every((c) => c.status !== "fail"), checks };
}

export function formatDoctor(report: DoctorReport): string {
  const icon = { ok: "ok  ", warn: "warn", fail: "FAIL" } as const;
  const lines = ["COMMITPILOT DOCTOR"];
  for (const check of report.checks) {
    lines.push(`  [${icon[check.status]}] ${check.label}: ${check.detail}`);
    if (check.fix) lines.push(`         fix: ${check.fix}`);
  }
  lines.push("", report.ok ? "All critical checks passed." : "Critical checks failed.");
  return lines.join("\n");
}
