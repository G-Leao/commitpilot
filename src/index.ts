export { analyzeRepository, analyzeWithGit } from "./core/analyzer/analyze";
export type {
  ChangeArea,
  ChangeStatus,
  ChangeSummary,
  FileChange,
  RepositoryAnalysis,
} from "./core/analyzer/types";
export { openRepository, NotARepositoryError } from "./core/git/repository";
export { generateSuggestions } from "./core/generator/generate";
export type { CommitSuggestion, CommitType } from "./core/generator/generate";
export { scanChanges, scanStaged } from "./core/security/scan";
export type { SecurityFinding, Severity } from "./core/security/scan";
export { analyzeHistory, analyzeSubjects } from "./core/history/history";
export type { HistoryReport, CommitRecord } from "./core/history/history";
export { loadConfig, initConfig, ConfigError, CONFIG_FILENAME } from "./config/load";
export { configSchema, defaultConfig } from "./config/schema";
export type { CommitPilotConfig } from "./config/schema";
export type { AiProvider, AiContext } from "./ai/interfaces/provider";
