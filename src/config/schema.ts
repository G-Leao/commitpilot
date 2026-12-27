import { z } from "zod";

export const configSchema = z
  .object({
    conventionalCommits: z.boolean().default(true),
    defaultLanguage: z.string().min(2).max(10).default("en"),
    ai: z
      .object({
        enabled: z.boolean().default(false),
        provider: z.string().nullable().default(null),
        timeoutMs: z.number().int().min(1000).max(120000).default(15000),
        // Non-secret provider settings. API keys come from the environment
        // (COMMITPILOT_AI_API_KEY / OPENAI_API_KEY / GEMINI_API_KEY), never here.
        model: z.string().nullable().default(null),
        baseUrl: z.string().url().nullable().default(null),
      })
      .default({}),
    security: z
      .object({
        enabled: z.boolean().default(true),
        blockOnCritical: z.boolean().default(false),
        // Warn when a staged file exceeds this size (KiB). 0 disables.
        maxFileSizeKb: z.number().int().min(0).max(1048576).default(1024),
        warnOnBinary: z.boolean().default(true),
        ignorePaths: z.array(z.string()).default([]),
        disabledRules: z.array(z.string()).default([]),
        customRules: z
          .array(
            z.object({
              id: z.string().min(1),
              pattern: z.string().min(1),
              severity: z.enum(["critical", "warning"]).default("warning"),
              message: z.string().optional(),
            }),
          )
          .default([]),
      })
      .default({}),
    history: z.object({ defaultLimit: z.number().int().min(1).max(1000).default(50) }).default({}),
    commit: z
      .object({
        // Body template with {{placeholder}} slots, applied only when the
        // chosen message has no body yet. Null disables it.
        bodyTemplate: z.string().max(4000).nullable().default(null),
      })
      .default({}),
  })
  .strict();

export type CommitPilotConfig = z.infer<typeof configSchema>;
export const defaultConfig: CommitPilotConfig = configSchema.parse({});
