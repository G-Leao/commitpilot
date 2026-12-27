import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { configSchema } from "../src/config/schema";
import { openRepository } from "../src/core/git/repository";
import { generateSuggestions } from "../src/core/generator/generate";
import {
  discoverWorkspacePackages,
  packageForPath,
  scopeFromPackageName,
} from "../src/core/monorepo/scopes";
import {
  findCodeowners,
  matchesCodeownersPattern,
  ownersForPath,
  parseCodeowners,
  suggestReviewers,
} from "../src/core/reviewers/codeowners";
import { applyBodyTemplate, parseSubject, renderBodyTemplate } from "../src/core/templates/body";
import { executeUndo, planUndo } from "../src/core/undo/undo";
import { runCommitWorkflow } from "../src/core/workflow/commit";
import type { FileChange } from "../src/core/analyzer/types";
import { createTempRepo, type TempRepo } from "./helpers";

const change = (path: string): FileChange => ({
  path,
  status: "modified",
  area: "staged",
  additions: 3,
  deletions: 1,
  binary: false,
  extension: ".ts",
});

describe("commit body templates", () => {
  it("renders placeholders from the subject and the change set", () => {
    const body = renderBodyTemplate(
      "Why: {{description}}\nScope: {{scope}}\nFiles ({{fileCount}}):\n{{files}}\n{{breakingFooter}}",
      {
        type: "feat",
        scope: "auth",
        description: "add google login",
        files: ["src/auth/login.ts"],
        breaking: false,
      },
    );
    expect(body).toBe("Why: add google login\nScope: auth\nFiles (1):\n- src/auth/login.ts");
  });

  it("keeps unknown placeholders visible instead of dropping them", () => {
    expect(renderBodyTemplate("Refs: {{ticket}}", {})).toBe("Refs: {{ticket}}");
  });

  it("appends a body only when the message has none", () => {
    const template = "Changed {{fileCount}} file(s) on {{branch}}.";
    expect(
      applyBodyTemplate("feat(auth): add login", template, {
        branch: "feat/login",
        files: ["a.ts", "b.ts"],
      }),
    ).toBe("feat(auth): add login\n\nChanged 2 file(s) on feat/login.");
    const handwritten = "feat(auth): add login\n\nMy own body.";
    expect(applyBodyTemplate(handwritten, template, { files: [] })).toBe(handwritten);
    expect(applyBodyTemplate("feat: add login", null, {})).toBe("feat: add login");
  });

  it("parses breaking subjects and renders the footer", () => {
    expect(parseSubject("feat(api)!: drop v1 endpoints")).toEqual({
      type: "feat",
      scope: "api",
      description: "drop v1 endpoints",
      breaking: true,
    });
    expect(applyBodyTemplate("feat(api)!: drop v1 endpoints", "{{breakingFooter}}")).toContain(
      "BREAKING CHANGE: drop v1 endpoints",
    );
    expect(parseSubject("just a subject")).toBeNull();
  });

  it("is configured through commit.bodyTemplate and defaults to off", () => {
    expect(configSchema.parse({}).commit.bodyTemplate).toBeNull();
    const config = configSchema.parse({ commit: { bodyTemplate: "Why: {{description}}" } });
    expect(config.commit.bodyTemplate).toBe("Why: {{description}}");
  });
});

describe("monorepo scopes from workspace manifests", () => {
  let repo: TempRepo;
  beforeEach(() => (repo = createTempRepo()));
  afterEach(() => repo.cleanup());

  it("discovers npm workspaces and derives scopes from package names", () => {
    repo.write(
      "package.json",
      JSON.stringify({ name: "root", private: true, workspaces: ["packages/*", "apps/*"] }),
    );
    repo.write("packages/auth/package.json", JSON.stringify({ name: "@acme/auth" }));
    repo.write("apps/web-app/package.json", JSON.stringify({ name: "@acme/web-app" }));
    repo.write("packages/no-manifest/readme.md", "hi\n");
    const packages = discoverWorkspacePackages(repo.dir);
    expect(packages.map((p) => p.scope).sort()).toEqual(["auth", "web-app"]);
    expect(packageForPath("packages/auth/src/login.ts", packages)?.name).toBe("@acme/auth");
    expect(packageForPath("README.md", packages)).toBeNull();
    expect(scopeFromPackageName("@acme/Auth UI")).toBe("auth-ui");
  });

  it("reads pnpm-workspace.yaml and lerna.json declarations", () => {
    repo.write(
      "pnpm-workspace.yaml",
      "packages:\n  - 'libs/*'\n  # comment\nonlyBuiltDependencies: []\n",
    );
    repo.write("libs/core/package.json", JSON.stringify({ name: "core" }));
    expect(discoverWorkspacePackages(repo.dir).map((p) => p.dir)).toEqual(["libs/core"]);

    const other = createTempRepo();
    try {
      other.write("lerna.json", JSON.stringify({ version: "1.0.0" }));
      other.write("packages/cli/package.json", JSON.stringify({ name: "cli" }));
      expect(discoverWorkspacePackages(other.dir).map((p) => p.scope)).toEqual(["cli"]);
    } finally {
      other.cleanup();
    }
  });

  it("manifest scope wins over the directory name in suggestions", () => {
    repo.write("package.json", JSON.stringify({ workspaces: ["packages/*"] }));
    repo.write("packages/auth/package.json", JSON.stringify({ name: "@acme/identity" }));
    const packages = discoverWorkspacePackages(repo.dir);
    const suggestions = generateSuggestions(
      [change("packages/auth/src/login.ts"), change("packages/auth/src/logout.ts")],
      { packages },
    );
    expect(suggestions[0].scope).toBe("identity");
    // Without manifests the old directory heuristic still applies.
    expect(generateSuggestions([change("packages/auth/src/login.ts")])[0].scope).toBe("auth");
  });

  it("broken manifests mean no packages, never an error", () => {
    repo.write("package.json", "{ not json");
    expect(discoverWorkspacePackages(repo.dir)).toEqual([]);
  });
});

describe("reviewers from CODEOWNERS", () => {
  const rules = parseCodeowners(
    [
      "# comment",
      "* @acme/everyone",
      "*.md @acme/docs",
      "/src/auth/ @acme/security @ana",
      "src/generated/ ",
      "docs/** @acme/docs",
    ].join("\n"),
  );

  it("last matching pattern wins, including explicit unsets", () => {
    expect(ownersForPath("src/auth/login.ts", rules)).toEqual(["@acme/security", "@ana"]);
    expect(ownersForPath("README.md", rules)).toEqual(["@acme/docs"]);
    expect(ownersForPath("src/app.ts", rules)).toEqual(["@acme/everyone"]);
    expect(ownersForPath("src/generated/client.ts", rules)).toEqual([]);
  });

  it("matches gitignore-style patterns", () => {
    expect(matchesCodeownersPattern("*.md", "docs/guide.md")).toBe(true);
    expect(matchesCodeownersPattern("/src/*.ts", "src/app.ts")).toBe(true);
    expect(matchesCodeownersPattern("/src/*.ts", "src/nested/app.ts")).toBe(false);
    expect(matchesCodeownersPattern("docs/**", "docs/a/b.md")).toBe(true);
    expect(matchesCodeownersPattern("**/fixtures/**", "fixtures/a.json")).toBe(true);
    expect(matchesCodeownersPattern("**/fixtures/**", "src/fixtures/a.json")).toBe(true);
    expect(matchesCodeownersPattern("Makefile", "tools/Makefile")).toBe(true);
  });

  it("aggregates reviewers and reports uncovered files", () => {
    const report = suggestReviewers(
      ["src/auth/login.ts", "README.md", "src/generated/client.ts"],
      rules,
      "CODEOWNERS",
    );
    expect(report.coveredFiles).toBe(2);
    expect(report.uncoveredFiles).toEqual(["src/generated/client.ts"]);
    expect(report.reviewers.find((r) => r.owner === "@ana")?.files).toEqual(["src/auth/login.ts"]);
  });

  it("finds CODEOWNERS in the GitHub lookup order", () => {
    const repo = createTempRepo();
    try {
      repo.write("docs/CODEOWNERS", "* @docs-team\n");
      repo.write(".github/CODEOWNERS", "* @core-team\n");
      const found = findCodeowners(repo.dir);
      expect(found?.relativePath).toBe(".github/CODEOWNERS");
      expect(found?.rules[0].owners).toEqual(["@core-team"]);
    } finally {
      repo.cleanup();
    }
  });
});

describe("guided undo", () => {
  let repo: TempRepo;
  beforeEach(() => (repo = createTempRepo()));
  afterEach(() => repo.cleanup());

  const commitFile = (path: string, message: string) => {
    repo.write(path, `export const x = "${path}";\n`);
    repo.git("add", ".");
    repo.git("commit", "-qm", message);
  };

  it("soft undo keeps the changes staged", async () => {
    commitFile("a.ts", "feat: add a");
    commitFile("b.ts", "feat: add b");
    const { git } = await openRepository(repo.dir);
    const plan = await planUndo(git);
    expect(plan.canUndo).toBe(true);
    expect(plan.command).toBe("git reset --soft HEAD~1");
    const result = await executeUndo(git);
    expect(result.undone.subject).toBe("feat: add b");
    expect(repo.git("log", "-1", "--pretty=%s").trim()).toBe("feat: add a");
    expect(repo.git("status", "--porcelain")).toContain("A  b.ts");
  });

  it("mixed undo keeps the changes unstaged", async () => {
    commitFile("a.ts", "feat: add a");
    commitFile("b.ts", "feat: add b");
    const { git } = await openRepository(repo.dir);
    await executeUndo(git, { mode: "mixed" });
    expect(repo.git("status", "--porcelain")).toContain("?? b.ts");
  });

  it("refuses the root commit and an empty repository", async () => {
    const { git } = await openRepository(repo.dir);
    expect((await planUndo(git)).canUndo).toBe(false);
    commitFile("a.ts", "feat: add a");
    const plan = await planUndo(git);
    expect(plan.canUndo).toBe(false);
    expect(plan.reasons.join(" ")).toContain("root commit");
    await expect(executeUndo(git)).rejects.toThrow("root commit");
  });

  it("refuses a commit already on a remote-tracking branch unless forced", async () => {
    commitFile("a.ts", "feat: add a");
    commitFile("b.ts", "feat: add b");
    repo.git("update-ref", "refs/remotes/origin/main", "HEAD");
    const { git } = await openRepository(repo.dir);
    const plan = await planUndo(git);
    expect(plan.canUndo).toBe(false);
    expect(plan.pushedTo).toEqual(["origin/main"]);
    const forced = await planUndo(git, { force: true });
    expect(forced.canUndo).toBe(true);
    expect(forced.warnings.join(" ")).toContain("force-push");
  });

  it("refuses merge commits", async () => {
    commitFile("a.ts", "feat: add a");
    repo.git("checkout", "-qb", "other");
    commitFile("b.ts", "feat: add b");
    repo.git("checkout", "-q", "main");
    commitFile("c.ts", "feat: add c");
    repo.git("merge", "-q", "--no-ff", "other", "-m", "merge other");
    const { git } = await openRepository(repo.dir);
    const plan = await planUndo(git);
    expect(plan.canUndo).toBe(false);
    expect(plan.reasons.join(" ")).toContain("merge commit");
  });
});

describe("commit workflow with a body template", () => {
  it("commits subject plus rendered body after confirmation", async () => {
    const repo = createTempRepo();
    try {
      repo.write("src/auth/login.ts", "export const login = () => true;\n");
      repo.git("add", ".");
      const { git, root } = await openRepository(repo.dir);
      const config = configSchema.parse({
        commit: { bodyTemplate: "Files:\n{{files}}\n\n{{breakingFooter}}" },
      });
      const answers = ["y"];
      const outcome = await runCommitWorkflow({
        git,
        root,
        config,
        ask: async () => answers.shift() ?? "",
        log: () => {},
        message: "feat(auth): add login",
      });
      expect(outcome.status).toBe("committed");
      const body = repo.git("log", "-1", "--pretty=%B");
      expect(body).toContain("feat(auth): add login");
      expect(body).toContain("- src/auth/login.ts");
    } finally {
      repo.cleanup();
    }
  });
});
