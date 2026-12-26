import { afterEach, describe, expect, it } from "vitest";
import { runDoctor } from "../src/core/doctor/doctor";
import { generateSuggestions } from "../src/core/generator/generate";
import { openRepository } from "../src/core/git/repository";
import type { FileChange } from "../src/core/analyzer/types";
import { createTempRepo, type TempRepo } from "./helpers";

function change(path: string, status: FileChange["status"] = "added"): FileChange {
  return {
    path,
    status,
    area: "staged",
    additions: 10,
    deletions: 0,
    binary: false,
    extension: "ts",
  };
}

describe("pt-BR generator", () => {
  it("localizes verbs while keeping Conventional type and scope", () => {
    const [suggestion] = generateSuggestions([change("src/auth/google-login.ts")], {
      language: "pt-BR",
    });
    expect(suggestion.message).toBe("feat(auth): adiciona google login");
    const [fix] = generateSuggestions(
      [change("src/api/token.ts", "modified")],
      { language: "pt-BR", branch: "fix/token-expiry" },
    );
    expect(fix.message).toMatch(/^fix\(api\): corrige /);
    // English remains the default.
    expect(generateSuggestions([change("src/auth/google-login.ts")])[0].message).toBe(
      "feat(auth): add google login",
    );
  });
});

describe("doctor", () => {
  let repo: TempRepo;
  afterEach(() => repo?.cleanup());

  it("reports identity, missing config and hooks with fixes", async () => {
    repo = createTempRepo();
    const { git, root } = await openRepository(repo.dir);
    const report = await runDoctor(git, root, { env: {} });
    const byId = Object.fromEntries(report.checks.map((c) => [c.id, c]));
    expect(byId.node.status).toBe("ok");
    expect(byId.identity.status).toBe("ok");
    expect(byId.config.status).toBe("warn");
    expect(byId.config.fix).toContain("commitpilot init");
    expect(byId.hooks.fix).toContain("hook install");
    expect(report.ok).toBe(true);
  });

  it("fails on invalid config and old Node, warns on missing AI key", async () => {
    repo = createTempRepo();
    repo.write(
      ".commitpilot.json",
      JSON.stringify({ ai: { enabled: true, provider: "gemini" } }),
    );
    const { git, root } = await openRepository(repo.dir);
    const report = await runDoctor(git, root, { env: {}, nodeVersion: "18.0.0" });
    const byId = Object.fromEntries(report.checks.map((c) => [c.id, c]));
    expect(byId.node.status).toBe("fail");
    expect(byId["ai-key"].status).toBe("warn");
    expect(JSON.stringify(report)).not.toContain("sk-");
    expect(report.ok).toBe(false);

    repo.write(".commitpilot.json", "{ not json");
    const broken = await runDoctor(git, root, { env: {} });
    expect(broken.checks.find((c) => c.id === "config")?.status).toBe("fail");
  });
});
