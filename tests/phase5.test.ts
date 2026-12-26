import { describe, expect, it, vi } from "vitest";
import { buildAiContext } from "../src/ai/context";
import { parseSuggestions } from "../src/ai/interfaces/provider";
import { suggestMessages } from "../src/ai/suggest";
import { configSchema } from "../src/config/schema";
import type { FileChange } from "../src/core/analyzer/types";

const change = (partial: Partial<FileChange>): FileChange => ({
  path: "src/auth/login.ts",
  status: "added",
  area: "staged",
  additions: 10,
  deletions: 0,
  binary: false,
  extension: "ts",
  ...partial,
});
const config = (ai: Record<string, unknown>) => configSchema.parse({ ai });

describe("AI context safety (Phase 5)", () => {
  it("never includes secrets or sensitive files", () => {
    const secret = "ghp_" + "a".repeat(40);
    const diff = [
      "diff --git a/.env b/.env",
      "+++ b/.env",
      `+TOKEN=${secret}`,
      "diff --git a/src/auth/login.ts b/src/auth/login.ts",
      "+++ b/src/auth/login.ts",
      `+const token = "${secret}";`,
      "+export function login() {}",
    ].join("\n");
    const context = buildAiContext([change({})], diff, ["feat(auth): add login"]);
    expect(JSON.stringify(context)).not.toContain(secret);
    expect(context.diffExcerpt).not.toContain(".env");
  });

  it("parses only conventional lines from model replies", () => {
    expect(
      parseSuggestions("Here you go:\n1. feat(auth): add login\n- random text\nfix: handle expiry"),
    ).toEqual(["feat(auth): add login", "fix: handle expiry"]);
  });
});

describe("AI fallback (Phase 5)", () => {
  it("uses local generator when AI is disabled", async () => {
    const result = await suggestMessages([change({})], "", config({ enabled: false }));
    expect(result.source).toBe("local");
    expect(result.messages[0]).toContain("feat");
  });

  it("falls back when no API key is present", async () => {
    const result = await suggestMessages(
      [change({})],
      "",
      config({ enabled: true, provider: "gemini" }),
      {},
      { env: {} },
    );
    expect(result.source).toBe("local");
    expect(result.fallbackReason).toContain("no API key");
  });

  it("falls back on provider HTTP failure", async () => {
    const fetchFn = vi.fn(async () => new Response("nope", { status: 500 }));
    const result = await suggestMessages(
      [change({})],
      "",
      config({ enabled: true, provider: "openai-compatible" }),
      {},
      { env: { OPENAI_API_KEY: "test-key" }, fetchFn: fetchFn as typeof fetch },
    );
    expect(result.source).toBe("local");
    expect(result.fallbackReason).toContain("500");
  });

  it("falls back on timeout", async () => {
    const fetchFn = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
        }),
    );
    const result = await suggestMessages(
      [change({})],
      "",
      config({ enabled: true, provider: "gemini", timeoutMs: 1000 }),
      {},
      { env: { GEMINI_API_KEY: "test-key" }, fetchFn: fetchFn as typeof fetch },
    );
    expect(result.source).toBe("local");
    expect(result.fallbackReason).toContain("timed out");
  }, 10000);

  it("uses AI suggestions when the provider succeeds", async () => {
    const fetchFn = vi.fn(async () =>
      Response.json({
        choices: [{ message: { content: "feat(auth): add google login" } }],
      }),
    );
    const result = await suggestMessages(
      [change({})],
      "",
      config({ enabled: true, provider: "openai-compatible", model: "test-model" }),
      {},
      { env: { COMMITPILOT_AI_API_KEY: "test-key" }, fetchFn: fetchFn as typeof fetch },
    );
    expect(result.source).toBe("ai");
    expect(result.messages).toEqual(["feat(auth): add google login"]);
    const sent = JSON.stringify(fetchFn.mock.calls[0][1]);
    expect(sent).not.toContain("ghp_");
  });
});
