import { describe, expect, it } from "vitest";
import { analyzeHistory, analyzeSubjects } from "../src/core/history/history";
import { openRepository } from "../src/core/git/repository";
import { createTempRepo } from "./helpers";
import { afterEach, beforeEach } from "vitest";
import type { TempRepo } from "./helpers";

describe("history completeness (Phase 4)", () => {
  it("reports scopes, breaking, merges, frequency and per-author compliance", () => {
    const report = analyzeSubjects([
      { hash: "1", subject: "feat(auth)!: drop legacy sessions", author: "Ana", date: "2026-12-01T10:00:00Z" },
      { hash: "2", subject: "fix(auth): handle expired token", author: "Ana", date: "2026-12-02T10:00:00Z" },
      { hash: "3", subject: "Merge branch 'main'", author: "Bob", date: "2026-12-09T10:00:00Z" },
      { hash: "4", subject: "wip", author: "Bob", date: "2026-12-09T11:00:00Z" },
    ]);
    expect(report.scopes.auth).toBe(2);
    expect(report.breaking).toBe(1);
    expect(report.merges).toBe(1);
    expect(report.authorStats.Ana.compliancePercent).toBe(100);
    expect(report.authorStats.Bob.compliancePercent).toBe(0);
    expect(Object.keys(report.frequencyByWeek).length).toBeGreaterThanOrEqual(2);
    expect(report.spanDays).toBeGreaterThanOrEqual(7);
    expect(report.nonConventional.map((c) => c.subject)).toEqual(["wip"]);
  });

  it("suggests test/docs commits when absent in a long window", () => {
    const rows = Array.from({ length: 25 }, (_, i) => ({
      hash: String(i),
      subject: `feat(core): add feature number ${i}`,
      author: "Ana",
      date: "2026-12-01T10:00:00Z",
    }));
    const report = analyzeSubjects(rows);
    expect(report.suggestions.join("\n")).toContain("No test commits");
    expect(report.suggestions.join("\n")).toContain("No docs commits");
  });

  describe("against a real repository", () => {
    let repo: TempRepo;
    beforeEach(() => (repo = createTempRepo()));
    afterEach(() => repo.cleanup());

    it("reads dates and subjects from git log", async () => {
      repo.write("a.txt", "a\n");
      repo.git("add", ".");
      repo.git("commit", "-qm", "feat(core): add a");
      repo.write("a.txt", "a\nb\n");
      repo.git("add", ".");
      repo.git("commit", "-qm", "update");
      const { git } = await openRepository(repo.dir);
      const report = await analyzeHistory(git, 10);
      expect(report.total).toBe(2);
      expect(report.compliancePercent).toBe(50);
      expect(report.commits[0].date).toBeTruthy();
    });

    it("handles an empty repository", async () => {
      const { git } = await openRepository(repo.dir);
      const report = await analyzeHistory(git, 10);
      expect(report.total).toBe(0);
      expect(report.compliancePercent).toBe(100);
    });
  });
});
