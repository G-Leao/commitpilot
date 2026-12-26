import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  HOOK_MARKER,
  hookStatus,
  installHooks,
  prepareCommitMessage,
  uninstallHooks,
} from "../src/core/hooks/hooks";
import { openRepository } from "../src/core/git/repository";
import { createTempRepo, type TempRepo } from "./helpers";

describe("hooks", () => {
  let repo: TempRepo;
  afterEach(() => repo.cleanup());

  // Some environments set a global core.hooksPath; pass the dir explicitly.
  const hooksDir = () => join(repo.dir, ".git", "hooks");

  it("installs, reports and uninstalls its own hooks", async () => {
    repo = createTempRepo();
    const { git, root } = await openRepository(repo.dir);
    const result = await installHooks(git, root, { hooksDir: hooksDir() });
    expect(result.installed).toEqual(["prepare-commit-msg", "commit-msg"]);
    expect(result.skipped).toHaveLength(0);

    const statuses = await hookStatus(git, root, { hooksDir: hooksDir() });
    expect(statuses.every((s) => s.installed)).toBe(true);
    const script = readFileSync(join(result.hooksDir, "commit-msg"), "utf8");
    expect(script).toContain(HOOK_MARKER);
    expect(script).toContain("commitpilot lint --file");

    const { removed } = await uninstallHooks(git, root, { hooksDir: hooksDir() });
    expect(removed).toHaveLength(2);
    expect(existsSync(join(result.hooksDir, "commit-msg"))).toBe(false);
  });

  it("never overwrites or removes a foreign hook", async () => {
    repo = createTempRepo();
    const { git, root } = await openRepository(repo.dir);
    const first = await installHooks(git, root, { hooksDir: hooksDir() });
    const foreignPath = join(first.hooksDir, "commit-msg");
    writeFileSync(foreignPath, "#!/bin/sh\necho mine\n");

    const second = await installHooks(git, root, { hooksDir: hooksDir() });
    expect(second.installed).toEqual(["prepare-commit-msg"]);
    expect(second.skipped.map((s) => s.name)).toEqual(["commit-msg"]);
    expect(readFileSync(foreignPath, "utf8")).toContain("echo mine");

    const { removed, kept } = await uninstallHooks(git, root, { hooksDir: hooksDir() });
    expect(removed).toEqual(["prepare-commit-msg"]);
    expect(kept).toEqual(["commit-msg"]);
    expect(existsSync(foreignPath)).toBe(true);
  });

  it("prepare fills only an empty message the user has not written", () => {
    const suggestion = "feat(auth): add google login";
    expect(prepareCommitMessage("", undefined, suggestion)).toEqual({
      content: `${suggestion}\n`,
      filled: true,
    });
    const withComments = prepareCommitMessage("# Please enter a message\n", undefined, suggestion);
    expect(withComments.filled).toBe(true);
    expect(withComments.content.startsWith(suggestion)).toBe(true);
    // User already wrote something, or Git is reusing a message: untouched.
    expect(prepareCommitMessage("fix: mine\n", undefined, suggestion).filled).toBe(false);
    expect(prepareCommitMessage("", "message", suggestion).filled).toBe(false);
    expect(prepareCommitMessage("", "merge", suggestion).filled).toBe(false);
    expect(prepareCommitMessage("", undefined, null).filled).toBe(false);
  });
});
