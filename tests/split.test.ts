import { describe, expect, it } from "vitest";
import { suggestSplit } from "../src/core/split/split";
import type { FileChange } from "../src/core/analyzer/types";

function change(path: string, status: FileChange["status"] = "modified"): FileChange {
  return {
    path,
    status,
    area: "unstaged",
    additions: 10,
    deletions: 2,
    binary: false,
    extension: path.split(".").pop() ?? "",
  };
}

describe("split", () => {
  it("separates unrelated areas into atomic groups with messages", () => {
    const report = suggestSplit([
      change("src/auth/login.ts", "added"),
      change("src/auth/session.ts"),
      change("src/billing/invoice.ts"),
      change("README.md"),
      change(".github/workflows/ci.yml"),
      change("tests/auth/login.test.ts", "added"),
    ]);
    expect(report.atomic).toBe(false);
    expect(report.groups.length).toBeGreaterThanOrEqual(4);
    const keys = report.groups.map((g) => g.key);
    expect(keys).toContain("auth:source");
    expect(keys).toContain("billing:source");
    expect(keys).toContain("docs");
    expect(keys).toContain("ci");
    const auth = report.groups.find((g) => g.key === "auth:source")!;
    expect(auth.files).toHaveLength(2);
    expect(auth.suggestedMessage).toMatch(/^feat\(auth\):/);
    expect(auth.stageCommand).toBe(
      "git add -- src/auth/login.ts src/auth/session.ts",
    );
    const docs = report.groups.find((g) => g.key === "docs")!;
    expect(docs.suggestedMessage).toMatch(/^docs:/);
  });

  it("reports an already-atomic change set", () => {
    const report = suggestSplit([change("src/auth/login.ts"), change("src/auth/session.ts")]);
    expect(report.atomic).toBe(true);
    expect(report.groups).toHaveLength(1);
  });

  it("excludes untracked dependency noise from groups", () => {
    const noise = { ...change("node_modules/react/index.js", "untracked"), area: "untracked" as const };
    const report = suggestSplit([change("src/auth/login.ts", "added"), noise]);
    expect(report.excludedNoise).toEqual(["node_modules/react/index.js"]);
    expect(report.groups).toHaveLength(1);
    expect(report.atomic).toBe(true);
  });

  it("handles empty input and quotes paths with spaces", () => {
    expect(suggestSplit([]).groups).toHaveLength(0);
    const report = suggestSplit([change("src/my file.ts", "added")]);
    expect(report.groups[0].stageCommand).toContain("'src/my file.ts'");
  });
});
