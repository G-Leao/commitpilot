import { describe, expect, it } from "vitest";
import { generateSuggestions } from "../src/core/generator/generate";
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

describe("generateSuggestions", () => {
  it("returns nothing for no changes", () => {
    expect(generateSuggestions([])).toEqual([]);
  });

  it("uses docs type for documentation only", () => {
    const [s] = generateSuggestions([change({ path: "README.md", extension: "md" })]);
    expect(s.type).toBe("docs");
    expect(s.message).toMatch(/^docs: update readme$/);
  });

  it("uses feat for added files and infers scope from directory", () => {
    const [s] = generateSuggestions([
      change({ path: "src/auth/google-login.ts", status: "added" }),
    ]);
    expect(s.type).toBe("feat");
    expect(s.scope).toBe("auth");
    expect(s.message).toBe("feat(auth): add google login");
  });

  it("uses ci for workflow files and test for tests", () => {
    expect(generateSuggestions([change({ path: ".github/workflows/ci.yml" })])[0].type).toBe("ci");
    expect(generateSuggestions([change({ path: "tests/auth.test.ts" })])[0].type).toBe("test");
  });

  it("never claims breaking changes without evidence", () => {
    const suggestions = generateSuggestions([change({})]);
    expect(suggestions.every((s) => !s.breaking)).toBe(true);
  });
});
