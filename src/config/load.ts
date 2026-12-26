import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { configSchema, defaultConfig, type CommitPilotConfig } from "./schema";

export const CONFIG_FILENAME = ".commitpilot.json";

export class ConfigError extends Error {}

export function loadConfig(root: string): CommitPilotConfig {
  const path = join(root, CONFIG_FILENAME);
  if (!existsSync(path)) return defaultConfig;
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    throw new ConfigError(`Invalid JSON in ${CONFIG_FILENAME}.`);
  }
  const result = configSchema.safeParse(parsed);
  if (!result.success) {
    const issues = result.error.issues
      .map((i) => `${i.path.join(".") || "config"}: ${i.message}`)
      .join("; ");
    throw new ConfigError(`Invalid ${CONFIG_FILENAME}: ${issues}`);
  }
  return result.data;
}

export function initConfig(root: string): { path: string; created: boolean } {
  const path = join(root, CONFIG_FILENAME);
  if (existsSync(path)) return { path, created: false };
  writeFileSync(path, `${JSON.stringify(defaultConfig, null, 2)}\n`, "utf8");
  return { path, created: true };
}
