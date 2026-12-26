import type { CommitPilotConfig } from "../config/schema";
import type { FileChange } from "../core/analyzer/types";
import { generateSuggestions, type GenerateOptions } from "../core/generator/generate";
import { buildAiContext } from "./context";
import type { AiProvider } from "./interfaces/provider";
import { GeminiProvider } from "./providers/gemini";
import { OpenAiCompatibleProvider } from "./providers/openai-compatible";

export interface SuggestResult {
  messages: string[];
  source: "ai" | "local";
  /** Why local fallback was used, when source is "local" and AI was requested. */
  fallbackReason?: string;
}

export interface SuggestDeps {
  env?: Record<string, string | undefined>;
  fetchFn?: typeof fetch;
  provider?: AiProvider;
}

const ENV_KEYS: Record<string, string[]> = {
  "openai-compatible": ["COMMITPILOT_AI_API_KEY", "OPENAI_API_KEY"],
  gemini: ["COMMITPILOT_AI_API_KEY", "GEMINI_API_KEY", "GOOGLE_API_KEY"],
};

export function resolveProvider(
  config: CommitPilotConfig,
  deps: SuggestDeps = {},
): { provider: AiProvider | null; reason?: string } {
  if (deps.provider) return { provider: deps.provider };
  if (!config.ai.enabled) return { provider: null, reason: "AI is disabled in config" };
  const name = config.ai.provider;
  if (!name) return { provider: null, reason: "no AI provider configured" };
  const env = deps.env ?? process.env;
  const apiKey = (ENV_KEYS[name] ?? ["COMMITPILOT_AI_API_KEY"])
    .map((key) => env[key])
    .find(Boolean);
  if (!apiKey)
    return {
      provider: null,
      reason: `no API key in environment (${(ENV_KEYS[name] ?? []).join(" or ")})`,
    };
  const model = config.ai.model ?? (name === "gemini" ? "gemini-2.0-flash" : "gpt-4o-mini");
  const baseUrl = config.ai.baseUrl ?? undefined;
  if (name === "gemini")
    return { provider: new GeminiProvider({ apiKey, model, baseUrl, fetchFn: deps.fetchFn }) };
  if (name === "openai-compatible")
    return {
      provider: new OpenAiCompatibleProvider({ apiKey, model, baseUrl, fetchFn: deps.fetchFn }),
    };
  return { provider: null, reason: `unknown AI provider "${name}"` };
}

/**
 * Suggest commit messages, preferring AI when enabled and healthy, and
 * always falling back to the deterministic local generator. Never throws
 * because of AI: timeouts, HTTP errors and empty replies all fall back.
 */
export async function suggestMessages(
  changes: FileChange[],
  stagedDiff: string,
  config: CommitPilotConfig,
  options: GenerateOptions = {},
  deps: SuggestDeps = {},
): Promise<SuggestResult> {
  const local = generateSuggestions(changes, options).map((s) => s.message);
  const { provider, reason } = resolveProvider(config, deps);
  if (!provider) return { messages: local, source: "local", fallbackReason: reason };

  const context = buildAiContext(changes, stagedDiff, local);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.ai.timeoutMs);
  try {
    const messages = await provider.suggestMessages(context, controller.signal);
    if (messages.length === 0)
      return { messages: local, source: "local", fallbackReason: "AI returned no usable suggestions" };
    return { messages, source: "ai" };
  } catch (error) {
    const timedOut = controller.signal.aborted;
    return {
      messages: local,
      source: "local",
      fallbackReason: timedOut
        ? `AI timed out after ${config.ai.timeoutMs}ms`
        : `AI failed (${error instanceof Error ? error.message : "unknown error"})`,
    };
  } finally {
    clearTimeout(timer);
  }
}
