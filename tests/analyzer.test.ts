import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { analyzeRepository } from "../src/core/analyzer/analyze";
import { NotARepositoryError } from "../src/core/git/repository";
import { createTempRepo, type TempRepo } from "./helpers";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

describe("analyzeRepository", () => {
  let repo: TempRepo;
  beforeEach(() => (repo = createTempRepo()));
  afterEach(() => repo.cleanup());

  it("reports a clean empty repository", async () => {
    const a = await analyzeRepository(repo.dir);
    expect(a.clean).toBe(true);
    expect(a.summary.totalFiles).toBe(0);
    expect(a.branch).toBe("main");
  });

  it("separates staged, unstaged and untracked changes", async () => {
    repo.write("tracked.txt", "one\n");
    repo.git("add", ".");
    repo.git("commit", "-qm", "chore: initial");
    repo.write("tracked.txt", "one\ntwo\n"); // unstaged modification
    repo.write("staged.ts", "export const a = 1;\n");
    repo.git("add", "staged.ts");
    repo.write("new-file.md", "# hi\n"); // untracked

    const a = await analyzeRepository(repo.dir);
    expect(a.summary.staged).toBe(1);
    expect(a.summary.unstaged).toBe(1);
    expect(a.summary.untracked).toBe(1);
    const staged = a.changes.find((c) => c.area === "staged");
    expect(staged?.path).toBe("staged.ts");
    expect(staged?.status).toBe("added");
    expect(staged?.additions).toBe(1);
    expect(a.summary.extensions.ts).toBe(1);
  });

  it("detects deletions and renames", async () => {
    repo.write("old-name.ts", "export const x = 1;\n");
    repo.write("gone.ts", "export const y = 2;\n");
    repo.git("add", ".");
    repo.git("commit", "-qm", "feat: add files");
    repo.git("mv", "old-name.ts", "new-name.ts");
    repo.git("rm", "-q", "gone.ts");

    const a = await analyzeRepository(repo.dir);
    const renamed = a.changes.find((c) => c.status === "renamed");
    expect(renamed?.path).toBe("new-name.ts");
    expect(renamed?.previousPath).toBe("old-name.ts");
    expect(a.changes.some((c) => c.status === "deleted" && c.path === "gone.ts")).toBe(true);
  });

  it("handles binary files", async () => {
    repo.write("image.bin", "\x00\x01\x02binary");
    repo.git("add", ".");
    const a = await analyzeRepository(repo.dir);
    expect(a.changes[0].binary).toBe(true);
  });

  it("throws outside a Git repository", async () => {
    const dir = mkdtempSync(join(tmpdir(), "commitpilot-norepo-"));
    try {
      await expect(analyzeRepository(dir)).rejects.toBeInstanceOf(NotARepositoryError);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
