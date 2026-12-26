import {
  AI_SYSTEM_PROMPT,
  buildUserPrompt,
  parseSuggestions,
  type AiContext,
  type AiProvider,
} from "../interfaces/provider";

export interface OpenAiCompatibleOptions {
  apiKey: string;
  model: string;
  /** Defaults to OpenAI; point at any OpenAI-compatible endpoint. */
  baseUrl?: string;
  fetchFn?: typeof fetch;
}

/** Works with OpenAI and any OpenAI-compatible chat-completions endpoint. */
export class OpenAiCompatibleProvider implements AiProvider {
  readonly name = "openai-compatible";
  private readonly baseUrl: string;
  private readonly fetchFn: typeof fetch;

  constructor(private readonly options: OpenAiCompatibleOptions) {
    this.baseUrl = (options.baseUrl ?? "https://api.openai.com/v1").replace(/\/$/, "");
    this.fetchFn = options.fetchFn ?? fetch;
  }

  async suggestMessages(context: AiContext, signal: AbortSignal): Promise<string[]> {
    const response = await this.fetchFn(`${this.baseUrl}/chat/completions`, {
      method: "POST",
      signal,
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${this.options.apiKey}`,
      },
      body: JSON.stringify({
        model: this.options.model,
        temperature: 0.2,
        messages: [
          { role: "system", content: AI_SYSTEM_PROMPT },
          { role: "user", content: buildUserPrompt(context) },
        ],
      }),
    });
    if (!response.ok)
      throw new Error(`AI provider responded ${response.status}`);
    const data = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    return parseSuggestions(data.choices?.[0]?.message?.content ?? "");
  }
}
