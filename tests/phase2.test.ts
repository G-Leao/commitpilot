import { describe, expect, it } from "vitest";
import {
  detectBreaking,
  generateSuggestions,
  validateMessage,
} from "../src/core/generator/generate";
import { categorize, summarizeChanges } from "../src/core/analyzer/summary";
import type { FileChange } from "../src/core/analyzer/types";

const change = (partial: Partial<FileChange>): FileChange => ({
  path: "src/index.ts",
  status: "modified",
  area: "staged",
  additions: 1,
  deletions: 0,
  binary: false,
  extension: "ts",
  ...partial,
});

describe("change summary (Phase 2)", () => {
  it("narrates categories, areas and net lines from the file list", () => {
    const narrative = summarizeChanges([
      change({ path: "src/auth/login.ts", status: "added", additions: 40 }),
      change({ path: "tests/auth.test.ts", status: "added", additions: 20 }),
      change({ path: "README.md", extension: "md", additions: 3, deletions: 1 }),
    ]);
    expect(narrative.headline).toContain("2 added, 1 modified");
    expect(narrative.categories.source).toBe(1);
    expect(narrative.categories.tests).toBe(1);
    expect(narrative.categories.docs).toBe(1);
    expect(narrative.bullets.join("\n")).toContain("+63 / -1");
  });

  it("categorizes windows-style paths", () => {
    expect(categorize("src\\auth\\login.ts")).toBe("source");
    expect(categorize(".github\\workflows\\ci.yml")).toBe("ci");
  });
});

describe("generator intelligence (Phase 2)", () => {
  it("uses branch intent as evidence", () => {
    const [s] = generateSuggestions([change({ path: "src/api/client.ts" })], {
      branch: "fix/token-expiry",
    });
    expect(s.type).toBe("fix");
    expect(s.rationale).toContain("branch");
  });

  it("marks breaking only with diff evidence", () => {
    const diff = "-export function oldApi() {}\n+export function newApi() {}\n";
    const [s] = generateSuggestions([change({})], { diffText: diff });
    expect(s.breaking).toBe(true);
    expect(s.message).toContain("!:");
    expect(detectBreaking("+const x = 1;\n").breaking).toBe(false);
    expect(
      detectBreaking("+BREAKING CHANGE: config format changed\n").breaking,
    ).toBe(true);
  });

  it("infers scope from monorepo package", () => {
    const [s] = generateSuggestions([
      change({ path: "packages/ui/src/button.tsx", status: "added" }),
      change({ path: "packages/ui/src/card.tsx", status: "added" }),
    ]);
    expect(s.scope).toBe("ui");
  });

  it("small focused source edit suggests fix, refactor as alternative", () => {
    const suggestions = generateSuggestions([change({ additions: 3, deletions: 2 })]);
    expect(suggestions[0].type).toBe("fix");
    expect(suggestions.some((s) => s.type === "refactor")).toBe(true);
  });
});

describe("message validation (Phase 2)", () => {
  it("accepts a clean conventional message", () => {
    expect(validateMessage("feat(auth): add google login")).toEqual([]);
  });

  it("warns on vague, long and non-conventional subjects", () => {
    expect(validateMessage("wip").length).toBeGreaterThan(0);
    expect(validateMessage("Feat: Add thing.").length).toBeGreaterThan(0);
    expect(validateMessage(`feat: ${"x".repeat(80)}`)[0].message).toContain("72");
  });
});
