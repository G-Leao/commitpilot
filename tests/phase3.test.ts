import { describe, expect, it } from "vitest";
import { hasCritical, matchesGlob, scanChanges } from "../src/core/security/scan";
import { configSchema } from "../src/config/schema";
import type { FileChange } from "../src/core/analyzer/types";

const staged = (path: string): FileChange => ({
  path,
  status: "added",
  area: "staged",
  additions: 1,
  deletions: 0,
  binary: false,
  extension: "",
});
const diffFor = (path: string, line: string) =>
  `+++ b/${path}\n@@ -0,0 +1 @@\n+${line}\n`;

describe("security completeness (Phase 3)", () => {
  it("detects connection strings, JWTs and slack tokens, always redacted", () => {
    const conn = "postgres://user:s3cr3tpass@db.example.com:5432/app";
    const findings = scanChanges(
      [staged("src/db.ts")],
      diffFor("src/db.ts", `const url = "${conn}";`),
    );
    expect(findings.some((f) => f.rule === "connection-string")).toBe(true);
    expect(JSON.stringify(findings)).not.toContain("s3cr3tpass");

    const jwt = `eyJ${"a".repeat(12)}.eyJ${"b".repeat(12)}.${"c".repeat(12)}`;
    expect(
      scanChanges([staged("src/a.ts")], diffFor("src/a.ts", `const t = "${jwt}";`)).some(
        (f) => f.rule === "jwt" && f.severity === "warning",
      ),
    ).toBe(true);
  });

  it("honors ignorePaths globs and disabledRules", () => {
    const secret = "ghp_" + "a".repeat(40);
    const diff = diffFor("tests/fixtures/keys.ts", `const t = "${secret}";`);
    expect(
      scanChanges([staged("tests/fixtures/keys.ts")], diff, {
        ignorePaths: ["tests/fixtures/**"],
      }),
    ).toHaveLength(0);
    expect(
      scanChanges([staged(".env")], "", { disabledRules: ["env-file"] }),
    ).toHaveLength(0);
    expect(matchesGlob("a/b/c.ts", "a/**")).toBe(true);
    expect(matchesGlob("a/b/c.ts", "a/*.ts")).toBe(false);
  });

  it("supports custom rules and survives invalid regex", () => {
    const findings = scanChanges(
      [staged("src/x.ts")],
      diffFor("src/x.ts", "const internal = 'ACME-INTERNAL-123';"),
      {
        customRules: [
          { id: "acme-internal", pattern: "ACME-INTERNAL-\\d+", severity: "critical" },
          { id: "broken", pattern: "([", severity: "warning" },
        ],
      },
    );
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe("acme-internal");
    expect(hasCritical(findings)).toBe(true);
  });

  it("downgrades fixture secrets to warning and skips deleted files", () => {
    const secret = "ghp_" + "b".repeat(40);
    const findings = scanChanges(
      [staged("tests/auth.test.ts")],
      diffFor("tests/auth.test.ts", `const t = "${secret}";`),
    );
    expect(findings.length).toBeGreaterThan(0);
    expect(findings.every((f) => f.severity === "warning")).toBe(true);
    const deleted = { ...staged(".env"), status: "deleted" as const };
    expect(scanChanges([deleted], "")).toHaveLength(0);
  });

  it("config schema accepts security rules and rejects bad severity", () => {
    const ok = configSchema.parse({
      security: { customRules: [{ id: "x", pattern: "y" }], disabledRules: ["jwt"] },
    });
    expect(ok.security.customRules[0].severity).toBe("warning");
    expect(() =>
      configSchema.parse({
        security: { customRules: [{ id: "x", pattern: "y", severity: "fatal" }] },
      }),
    ).toThrow();
  });
});
