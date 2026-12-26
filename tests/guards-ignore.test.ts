import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { scanChanges, scanStaged } from "../src/core/security/scan";
import { appendGitignore, suggestGitignore } from "../src/core/ignore/ignore";
import { analyzeWithGit } from "../src/core/analyzer/analyze";
import { openRepository } from "../src/core/git/repository";
import { defaultConfig } from "../src/config/schema";
import type { FileChange } from "../src/core/analyzer/types";
import { createTempRepo, type TempRepo } from "./helpers";

function change(path: string, extra: Partial<FileChange> = {}): FileChange {
  return {
    path,
    status: "added",
    area: "staged",
    additions: 1,
    deletions: 0,
    binary: false,
    extension: "",
    ...extra,
  };
}

describe("large/binary guards", () => {
  it("warns on staged files over the size limit, respecting disabledRules", () => {
    const changes = [change("assets/video.mp4", { binary: true })];
    const findings = scanChanges(changes, "", { maxFileSizeKb: 1024, warnOnBinary: true }, {
      "assets/video.mp4": 5 * 1024 * 1024,
    });
    expect(findings.map((f) => f.rule)).toEqual(
      expect.arrayContaining(["large-file", "binary-file"]),
    );
    expect(findings.every((f) => f.severity === "warning")).toBe(true);

    const disabled = scanChanges(
      changes,
      "",
      { maxFileSizeKb: 1024, warnOnBinary: true, disabledRules: ["large-file", "binary-file"] },
      { "assets/video.mp4": 5 * 1024 * 1024 },
    );
    expect(disabled).toHaveLength(0);
    // Under the limit and text: silent.
    expect(
      scanChanges([change("src/a.ts")], "", { maxFileSizeKb: 1024 }, { "src/a.ts": 100 }),
    ).toHaveLength(0);
  });

  it("config defaults enable the guards", () => {
    expect(defaultConfig.security.maxFileSizeKb).toBe(1024);
    expect(defaultConfig.security.warnOnBinary).toBe(true);
  });
});

describe("gitignore suggestions", () => {
  let repo: TempRepo;
  afterEach(() => repo?.cleanup());

  it("suggests from untracked noise and skips existing entries", () => {
    const untracked = (path: string) => change(path, { area: "untracked", status: "untracked" });
    const suggestions = suggestGitignore(
      [
        untracked("node_modules/react/index.js"),
        untracked("dist/app.js"),
        untracked(".env"),
        untracked("debug.log"),
        untracked("src/new-feature.ts"),
      ],
      "dist/\n",
    );
    const patterns = suggestions.map((s) => s.pattern);
    expect(patterns).toContain("node_modules/");
    expect(patterns).toContain(".env");
    expect(patterns).toContain("*.log");
    expect(patterns).not.toContain("dist/");
    expect(patterns).not.toContain("src/new-feature.ts");
  });

  it("end-to-end: scanStaged sizes and ignore --write", async () => {
    repo = createTempRepo();
    repo.write("big.bin", Buffer.alloc(300 * 1024, 1).toString("latin1"));
    repo.write("node_modules/pkg/index.js", "module.exports = 1;\n");
    repo.git("add", "big.bin");
    const { git, root } = await openRepository(repo.dir);
    const analysis = await analyzeWithGit(git, root);

    const findings = await scanStaged(git, analysis.changes, {
      maxFileSizeKb: 100,
      warnOnBinary: true,
    });
    expect(findings.map((f) => f.rule)).toContain("large-file");

    const suggestions = suggestGitignore(analysis.changes, "");
    expect(suggestions.map((s) => s.pattern)).toContain("node_modules/");
    const added = appendGitignore(root, suggestions);
    expect(added).toContain("node_modules/");
    expect(readFileSync(join(root, ".gitignore"), "utf8")).toContain("node_modules/");
  });
});
