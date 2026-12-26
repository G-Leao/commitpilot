import {
  AI_SYSTEM_PROMPT,
  buildUserPrompt,
  parseSuggestions,
  type AiContext,
  type AiProvider,
} from "../interfaces/provider";

export interface GeminiOptions {
  apiKey: string;
  model: string;
  baseUrl?: string;
  fetchFn?: typeof fetch;
}

/** Google Gemini via the generateContent REST API. */
export class GeminiProvider implements AiProvider {
  readonly name = "gemini";
  private readonly baseUrl: string;
  private readonly fetchFn: typeof fetch;

  constructor(private readonly options: GeminiOptions) {
    this.baseUrl = (
      options.baseUrl ?? "https://generativelanguage.googleapis.com/v1beta"
    ).replace(/\/$/, "");
    this.fetchFn = options.fetchFn ?? fetch;
  }

  async suggestMessages(context: AiContext, signal: AbortSignal): Promise<string[]> {
    const response = await this.fetchFn(
      `${this.baseUrl}/models/${encodeURIComponent(this.options.model)}:generateContent`,
      {
        method: "POST",
        signal,
        headers: {
          "content-type": "application/json",
          "x-goog-api-key": this.options.apiKey,
        },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: AI_SYSTEM_PROMPT }] },
          contents: [{ parts: [{ text: buildUserPrompt(context) }] }],
          generationConfig: { temperature: 0.2 },
        }),
      },
    );
    if (!response.ok)
      throw new Error(`AI provider responded ${response.status}`);
    const data = (await response.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("\n") ?? "";
    return parseSuggestions(text);
  }
}
