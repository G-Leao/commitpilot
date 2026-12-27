export { analyzeRepository, analyzeWithGit } from "./core/analyzer/analyze";
export type {
  ChangeArea,
  ChangeStatus,
  ChangeSummary,
  FileChange,
  RepositoryAnalysis,
} from "./core/analyzer/types";
export { openRepository, NotARepositoryError } from "./core/git/repository";
export {
  generateSuggestions,
  validateMessage,
  detectBreaking,
  detectScope,
} from "./core/generator/generate";
export type { GenerateOptions, MessageIssue } from "./core/generator/generate";
export { summarizeChanges, categorize } from "./core/analyzer/summary";
export type { ChangeNarrative, ChangeCategory } from "./core/analyzer/summary";
export type { CommitSuggestion, CommitType } from "./core/generator/generate";
export { scanChanges, scanStaged, hasCritical, redact, matchesGlob } from "./core/security/scan";
export type { SecurityOptions, CustomSecurityRule } from "./core/security/scan";
export type { SecurityFinding, Severity } from "./core/security/scan";
export { analyzeHistory, analyzeSubjects } from "./core/history/history";
export type { HistoryReport, CommitRecord, AuthorStats } from "./core/history/history";
export { loadConfig, initConfig, ConfigError, CONFIG_FILENAME } from "./config/load";
export { configSchema, defaultConfig } from "./config/schema";
export type { CommitPilotConfig } from "./config/schema";
export type { AiProvider, AiContext } from "./ai/interfaces/provider";
export { buildAiContext } from "./ai/context";
export { suggestMessages, resolveProvider } from "./ai/suggest";
export type { SuggestResult } from "./ai/suggest";
export { OpenAiCompatibleProvider } from "./ai/providers/openai-compatible";
export { GeminiProvider } from "./ai/providers/gemini";
export { runCommitWorkflow } from "./core/workflow/commit";
export type { CommitOutcome, CommitWorkflowDeps } from "./core/workflow/commit";
export {
  buildChangelog,
  fetchCommits,
  generateChangelog,
  parseChangelogCommit,
  suggestVersionBump,
} from "./core/changelog/changelog";
export type {
  ChangelogCommit,
  ChangelogEntry,
  ChangelogReport,
  VersionBump,
} from "./core/changelog/changelog";
export { lintMessage, lintMessages, lintRange, formatLintReport } from "./core/lint/lint";
export type { LintOptions, LintReport, LintResult } from "./core/lint/lint";
export { suggestSplit, formatSplit } from "./core/split/split";
export type { CommitGroup, SplitReport } from "./core/split/split";
export {
  hookStatus,
  installHooks,
  uninstallHooks,
  prepareCommitMessage,
  resolveHooksDir,
  HOOK_MARKER,
  HOOK_NAMES,
} from "./core/hooks/hooks";
export type { HookName, HookStatus, HookInstallResult, HookOptions } from "./core/hooks/hooks";
export {
  suggestGitignore,
  readGitignore,
  appendGitignore,
  isNoisePath,
} from "./core/ignore/ignore";
export type { GitignoreSuggestion } from "./core/ignore/ignore";
export { runDoctor, formatDoctor } from "./core/doctor/doctor";
export {
  applyBodyTemplate,
  parseSubject,
  renderBodyTemplate,
  BODY_TEMPLATE_PLACEHOLDERS,
} from "./core/templates/body";
export type { BodyTemplateContext, ParsedSubject } from "./core/templates/body";
export {
  discoverWorkspacePackages,
  detectManifestScope,
  expandWorkspacePattern,
  packageForPath,
  scopeFromPackageName,
  workspacePatterns,
} from "./core/monorepo/scopes";
export type { WorkspacePackage } from "./core/monorepo/scopes";
export {
  findCodeowners,
  formatReviewers,
  matchesCodeownersPattern,
  ownersForPath,
  parseCodeowners,
  suggestReviewers,
} from "./core/reviewers/codeowners";
export type {
  CodeownersRule,
  ReviewerSuggestion,
  ReviewersReport,
} from "./core/reviewers/codeowners";
export { executeUndo, formatUndoPlan, planUndo } from "./core/undo/undo";
export type { UndoMode, UndoOptions, UndoPlan, UndoResult } from "./core/undo/undo";
export type { DoctorCheck, DoctorReport, CheckStatus } from "./core/doctor/doctor";
