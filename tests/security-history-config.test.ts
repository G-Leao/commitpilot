import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { scanChanges } from "../src/core/security/scan";
import { analyzeSubjects } from "../src/core/history/history";
import { initConfig, loadConfig, ConfigError } from "../src/config/load";
import type { FileChange } from "../src/core/analyzer/types";
import { createTempRepo, type TempRepo } from "./helpers";

const staged = (path: string): FileChange => ({
  path,
  status: "added",
  area: "staged",
  additions: 1,
  deletions: 0,
  binary: false,
  extension: "",
});

describe("security scan", () => {
  it("flags staged .env files but not .env.example", () => {
    expect(scanChanges([staged(".env")], "")).toHaveLength(1);
    expect(scanChanges([staged(".env.example")], "")).toHaveLength(0);
  });

  it("detects secrets in the staged diff and redacts them", () => {
    const secret = "ghp_" + "a".repeat(40);
    const diff = `+++ b/src/config.ts\n@@ -0,0 +1 @@\n+const token = "${secret}";\n`;
    const findings = scanChanges([staged("src/config.ts")], diff);
    expect(findings.length).toBeGreaterThan(0);
    expect(JSON.stringify(findings)).not.toContain(secret);
  });

  it("ignores unstaged sensitive files", () => {
    const change = { ...staged(".env"), area: "unstaged" as const };
    expect(scanChanges([change], "")).toHaveLength(0);
  });
});

describe("history analysis", () => {
  it("computes conventional compliance and vague messages", () => {
    const report = analyzeSubjects([
      { hash: "a", subject: "feat(auth): add login", author: "Ana" },
      { hash: "b", subject: "fix: handle expired token", author: "Ana" },
      { hash: "c", subject: "update", author: "Bob" },
      { hash: "d", subject: "random stuff here ok", author: "Bob" },
    ]);
    expect(report.total).toBe(4);
    expect(report.compliancePercent).toBe(50);
    expect(report.types.feat).toBe(1);
    expect(report.vague).toHaveLength(1);
  });
});

describe("config", () => {
  let repo: TempRepo;
  beforeEach(() => (repo = createTempRepo()));
  afterEach(() => repo.cleanup());

  it("returns defaults without a config file", () => {
    const config = loadConfig(repo.dir);
    expect(config.conventionalCommits).toBe(true);
    expect(config.ai.enabled).toBe(false);
  });

  it("init creates a valid config once", () => {
    expect(initConfig(repo.dir).created).toBe(true);
    expect(initConfig(repo.dir).created).toBe(false);
    expect(loadConfig(repo.dir).history.defaultLimit).toBe(50);
  });

  it("rejects invalid configuration", () => {
    repo.write(".commitpilot.json", JSON.stringify({ ai: { enabled: "yes" } }));
    expect(() => loadConfig(repo.dir)).toThrow(ConfigError);
    repo.write(".commitpilot.json", "{ not json");
    expect(() => loadConfig(repo.dir)).toThrow(ConfigError);
  });
});
