/**
 * Optional AI provider abstraction (Phase 5).
 * AI is never required: CommitPilot is fully usable offline with the
 * deterministic local generator. Providers receive only redacted,
 * security-scanned context and can never execute Git commands.
 */
export interface AiContext {
  /** Redacted change summary — never raw secrets. */
  summary: string;
  files: string[];
}

export interface AiProvider {
  readonly name: string;
  suggestMessages(context: AiContext): Promise<string[]>;
}
