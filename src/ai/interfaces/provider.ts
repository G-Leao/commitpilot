/**
 * Optional AI provider abstraction.
 * AI is never required: CommitPilot is fully usable offline with the
 * deterministic local generator. Providers receive only redacted,
 * security-scanned context and can never execute Git commands or commit.
 */
export interface AiContext {
  /** Redacted change summary — never raw secrets. */
  summary: string;
  files: string[];
  /** Redacted, truncated diff excerpt. Sensitive files are excluded. */
  diffExcerpt: string;
  /** Local deterministic suggestions, offered to the model as a baseline. */
  localSuggestions: string[];
}

export interface AiProvider {
  readonly name: string;
  suggestMessages(context: AiContext, signal: AbortSignal): Promise<string[]>;
}

export const AI_SYSTEM_PROMPT = [
  "You suggest Conventional Commit messages for a Git change.",
  "Reply with up to 3 messages, one per line, no numbering, no explanation.",
  "Format: type(scope): description — types: feat, fix, docs, style, refactor, perf, test, build, ci, chore, revert.",
  "Describe only what the provided summary and diff actually show. Never invent functionality.",
  "Keep each subject under 72 characters, lowercase description, no trailing period.",
].join("\n");

export function buildUserPrompt(context: AiContext): string {
  return [
    `Change summary:\n${context.summary}`,
    `Files:\n${context.files.join("\n")}`,
    context.localSuggestions.length
      ? `Local baseline suggestions:\n${context.localSuggestions.join("\n")}`
      : "",
    context.diffExcerpt ? `Redacted diff excerpt:\n${context.diffExcerpt}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** Keep only plausible Conventional Commit lines from a model reply. */
export function parseSuggestions(text: string): string[] {
  const re =
    /^(feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert)(\([a-z0-9][a-z0-9-]*\))?!?: .{4,}$/;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of text.split("\n")) {
    const line = raw.replace(/^\s*(?:[-*]|\d+[.)])\s*/, "").replace(/`/g, "").trim();
    if (re.test(line) && line.length <= 100 && !seen.has(line)) {
      seen.add(line);
      out.push(line);
    }
    if (out.length >= 3) break;
  }
  return out;
}
