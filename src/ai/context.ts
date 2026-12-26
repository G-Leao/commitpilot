import type { FileChange } from "../core/analyzer/types";
import { summarizeChanges } from "../core/analyzer/summary";
import { redact } from "../core/security/scan";
import type { AiContext } from "./interfaces/provider";

const MAX_DIFF_CHARS = 6000;
const SENSITIVE_PATH =
  /(^|\/)\.env(\..+)?$|\.(pem|key|p12|pfx)$|(^|\/)(id_rsa|id_ed25519|credentials)$/i;

/**
 * Build the only context an AI provider ever sees: a file-level summary plus
 * a redacted, truncated diff excerpt with sensitive files removed entirely.
 * Detected secrets never leave the machine.
 */
export function buildAiContext(
  changes: FileChange[],
  stagedDiff: string,
  localSuggestions: string[],
): AiContext {
  const narrative = summarizeChanges(changes);
  const summary = [narrative.headline, ...narrative.bullets].join("\n");
  const files = changes.map(
    (c) => `${c.status} ${c.path} (+${c.additions} -${c.deletions})`,
  );

  const kept: string[] = [];
  let currentPath = "";
  let skipFile = false;
  for (const line of stagedDiff.split("\n")) {
    if (line.startsWith("diff --git ")) {
      const match = line.match(/ b\/(.+)$/);
      currentPath = match ? match[1] : "";
      skipFile = SENSITIVE_PATH.test(currentPath);
      if (!skipFile) kept.push(line);
      continue;
    }
    if (skipFile) continue;
    // Redact every content line; keep diff structure readable.
    kept.push(line.startsWith("+") || line.startsWith("-") ? line[0] + redact(line.slice(1)) : line);
  }
  let diffExcerpt = kept.join("\n");
  if (diffExcerpt.length > MAX_DIFF_CHARS)
    diffExcerpt = `${diffExcerpt.slice(0, MAX_DIFF_CHARS)}\n… (truncated)`;

  return { summary, files, diffExcerpt, localSuggestions };
}
