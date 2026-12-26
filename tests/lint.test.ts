import { afterEach, describe, expect, it } from "vitest";
import { lintMessage, lintMessages, lintRange } from "../src/core/lint/lint";
import { openRepository } from "../src/core/git/repository";
import { createTempRepo, type TempRepo } from "./helpers";

describe("lint", () => {
  it("passes a clean Conventional Commit", () => {
    const result = lintMessage("feat(auth): add google login");
    expect(result.ok).toBe(true);
    expect(result.issues).toHaveLength(0);
  });

  it("fails non-conventional and vague subjects", () => {
    expect(lintMessage("update stuff").ok).toBe(false);
    expect(lintMessage("wip").ok).toBe(false);
    expect(lintMessage("").ok).toBe(false);
  });

  it("exempts merge and revert subjects Git generates", () => {
    expect(lintMessage("Merge pull request #12 from someone/branch").ok).toBe(true);
    expect(lintMessage('Revert "feat(auth): add google login"').ok).toBe(true);
  });

  it("warnings pass normally and fail in strict mode", () => {
    const message = "feat(auth): Add google login.";
    expect(lintMessage(message).ok).toBe(true);
    expect(lintMessage(message, "m", { strict: true }).ok).toBe(false);
  });

  it("can relax the conventional requirement via config", () => {
    expect(
      lintMessage("add google login flow", "m", { conventional: false }).ok,
    ).toBe(true);
  });

  describe("range linting (CI gate)", () => {
    let repo: TempRepo;
    afterEach(() => repo.cleanup());

    it("reports per-commit pass/fail over a range", async () => {
      repo = createTempRepo();
      repo.write("a.txt", "a\n");
      repo.git("add", ".");
      repo.git("commit", "-q", "-m", "feat(core): first feature");
      repo.git("tag", "base");
      repo.write("b.txt", "b\n");
      repo.git("add", ".");
      repo.git("commit", "-q", "-m", "fix(core): repair the thing");
      repo.write("c.txt", "c\n");
      repo.git("add", ".");
      repo.git("commit", "-q", "-m", "oops");

      const { git } = await openRepository(repo.dir);
      const report = await lintRange(git, "base..HEAD");
      expect(report.total).toBe(2);
      expect(report.passed).toBe(1);
      expect(report.failed).toBe(1);
      expect(report.ok).toBe(false);
      expect(lintMessages([]).ok).toBe(true);
    });
  });
});
