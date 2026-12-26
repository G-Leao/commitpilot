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
      })
      .default({}),
    security: z
      .object({
        enabled: z.boolean().default(true),
        blockOnCritical: z.boolean().default(false),
        ignorePaths: z.array(z.string()).default([]),
      })
      .default({}),
    history: z.object({ defaultLimit: z.number().int().min(1).max(1000).default(50) }).default({}),
  })
  .strict();

export type CommitPilotConfig = z.infer<typeof configSchema>;
export const defaultConfig: CommitPilotConfig = configSchema.parse({});
