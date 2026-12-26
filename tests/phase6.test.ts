import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { analyzeRepository } from "../src/core/analyzer/analyze";
import { openRepository } from "../src/core/git/repository";
import { runCommitWorkflow } from "../src/core/workflow/commit";
import { defaultConfig, configSchema } from "../src/config/schema";
import { matchesGlob } from "../src/core/security/scan";
import { createTempRepo, type TempRepo } from "./helpers";

describe("release hardening (Phase 6)", () => {
  let repo: TempRepo;
  beforeEach(() => (repo = createTempRepo()));
  afterEach(() => repo.cleanup());

  const answers = (list: string[]) => {
    const queue = [...list];
    return async () => queue.shift() ?? "";
  };
  const silent = () => {};

  it("cancellation commits nothing", async () => {
    repo.write("a.ts", "export const a = 1;\n");
    repo.git("add", ".");
    const { git, root } = await openRepository(repo.dir);
    const outcome = await runCommitWorkflow({
      git, root, config: defaultConfig, ask: answers(["1", "", "n"]), log: silent,
    });
    expect(outcome.status).toBe("cancelled");
    expect(repo.git("status", "--porcelain")).toContain("a.ts");
    expect(() => repo.git("log", "--oneline")).toThrow();
  });

  it("commits only after explicit confirmation, with edited message", async () => {
    repo.write("a.ts", "export const a = 1;\n");
    repo.git("add", ".");
    const { git, root } = await openRepository(repo.dir);
    const outcome = await runCommitWorkflow({
      git, root, config: defaultConfig,
      ask: answers(["1", "feat(core): add a module", "y"]), log: silent,
    });
    expect(outcome.status).toBe("committed");
    expect(repo.git("log", "-1", "--pretty=%s").trim()).toBe("feat(core): add a module");
  });

  it("blocks on critical findings when configured", async () => {
    repo.write(".env", "TOKEN=supersecretvalue\n");
    repo.git("add", "-f", ".env");
    const { git, root } = await openRepository(repo.dir);
    const config = configSchema.parse({ security: { blockOnCritical: true } });
    const outcome = await runCommitWorkflow({
      git, root, config, ask: answers(["y"]), log: silent,
    });
    expect(outcome.status).toBe("blocked");
  });

  it("reports nothing-staged without staging anything", async () => {
    repo.write("a.ts", "export const a = 1;\n");
    const { git, root } = await openRepository(repo.dir);
    const outcome = await runCommitWorkflow({
      git, root, config: defaultConfig, ask: answers([]), log: silent,
    });
    expect(outcome.status).toBe("nothing-staged");
    expect(repo.git("status", "--porcelain")).toContain("?? a.ts");
  });

  it("detects merge conflicts", async () => {
    repo.write("f.txt", "base\n");
    repo.git("add", ".");
    repo.git("commit", "-qm", "chore: base");
    repo.git("checkout", "-qb", "other");
    repo.write("f.txt", "other\n");
    repo.git("commit", "-qam", "feat: other");
    repo.git("checkout", "-q", "main");
    repo.write("f.txt", "main\n");
    repo.git("commit", "-qam", "feat: main");
    expect(() => repo.git("merge", "other")).toThrow();
    const analysis = await analyzeRepository(repo.dir);
    expect(analysis.summary.conflicted).toContain("f.txt");
    const { git, root } = await openRepository(repo.dir);
    const outcome = await runCommitWorkflow({
      git, root, config: defaultConfig, ask: answers([]), log: silent,
    });
    expect(outcome.status).toBe("conflict");
  });

  it("handles a large diff", async () => {
    for (let i = 0; i < 200; i++)
      repo.write(`src/mod-${i}.ts`, `export const v${i} = ${i};\n`.repeat(5));
    repo.git("add", ".");
    const analysis = await analyzeRepository(repo.dir);
    expect(analysis.summary.staged).toBe(200);
    expect(analysis.summary.additions).toBe(1000);
  });

  it("handles paths with spaces and windows-style separators in matching", async () => {
    repo.write("my docs/read me.md", "# hi\n");
    repo.git("add", ".");
    const analysis = await analyzeRepository(repo.dir);
    expect(analysis.changes[0].path).toBe("my docs/read me.md");
    expect(matchesGlob("src\\auth\\login.ts", "src/**")).toBe(true);
  });
});
