import { afterEach, describe, expect, it } from "vitest";
import {
  buildChangelog,
  generateChangelog,
  suggestVersionBump,
} from "../src/core/changelog/changelog";
import { openRepository } from "../src/core/git/repository";
import { createTempRepo, type TempRepo } from "./helpers";

const commits = [
  { hash: "a".repeat(40), subject: "feat(auth): add google login" },
  { hash: "b".repeat(40), subject: "fix(api): handle expired tokens" },
  {
    hash: "c".repeat(40),
    subject: "feat(api)!: drop v1 endpoints",
    body: "BREAKING CHANGE: v1 endpoints were removed, use v2.",
  },
  { hash: "d".repeat(40), subject: "Merge branch 'main'" },
  { hash: "e".repeat(40), subject: "random cleanup" },
  { hash: "f".repeat(40), subject: "docs(readme): update install steps" },
];

describe("changelog", () => {
  it("groups by type, surfaces breaking changes and skips merges", () => {
    const report = buildChangelog(commits, { version: "1.0.0", date: "2026-12-26" });
    expect(report.total).toBe(5);
    expect(report.sections["Features"]).toHaveLength(2);
    expect(report.sections["Bug Fixes"]).toHaveLength(1);
    expect(report.sections["Other Changes"]).toHaveLength(1);
    expect(report.breaking).toHaveLength(1);
    expect(report.breaking[0].breakingNote).toContain("v1 endpoints");
    expect(report.markdown).toContain("## [1.0.0] - 2026-12-26");
    expect(report.markdown).toContain("### ⚠ Breaking Changes");
    expect(report.markdown).toContain("**auth:** add google login (aaaaaaa)");
    expect(report.markdown).not.toContain("Merge branch");
  });

  it("suggests the semver bump implied by the commits", () => {
    expect(buildChangelog(commits).suggestedBump).toBe("major");
    expect(
      suggestVersionBump(buildChangelog([commits[0]]).sections["Features"]),
    ).toBe("minor");
    expect(buildChangelog([commits[1]]).suggestedBump).toBe("patch");
    expect(buildChangelog([commits[5]]).suggestedBump).toBe("none");
    expect(buildChangelog([]).markdown).toContain("No changes.");
  });

  describe("in a real repository", () => {
    let repo: TempRepo;
    afterEach(() => repo.cleanup());

    it("reads only the commits after the --from tag", async () => {
      repo = createTempRepo();
      repo.write("a.txt", "a\n");
      repo.git("add", ".");
      repo.git("commit", "-q", "-m", "feat(core): first feature");
      repo.git("tag", "v0.1.0");
      repo.write("b.txt", "b\n");
      repo.git("add", ".");
      repo.git("commit", "-q", "-m", "fix(core): repair the thing");

      const { git } = await openRepository(repo.dir);
      const report = await generateChangelog(git, { from: "v0.1.0", version: "0.1.1" });
      expect(report.total).toBe(1);
      expect(report.suggestedBump).toBe("patch");
      expect(report.markdown).toContain("repair the thing");
      expect(report.markdown).not.toContain("first feature");
    });

    it("fails clearly for an unknown ref", async () => {
      repo = createTempRepo();
      repo.write("a.txt", "a\n");
      repo.git("add", ".");
      repo.git("commit", "-q", "-m", "feat(core): first feature");
      const { git } = await openRepository(repo.dir);
      await expect(generateChangelog(git, { from: "v9.9.9" })).rejects.toThrow(
        /Could not read commits/,
      );
    });
  });
});
