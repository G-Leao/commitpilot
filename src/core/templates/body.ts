/**
 * Commit body templates.
 *
 * A template is plain text with `{{placeholder}}` slots, configured as
 * `commit.bodyTemplate` in `.commitpilot.json`. It is only applied when the
 * chosen message has no body yet, so a body written by hand always wins.
 * Unknown placeholders are left untouched on purpose: a typo stays visible
 * in the confirmation prompt instead of silently disappearing.
 */

export interface BodyTemplateContext {
  type?: string | null;
  scope?: string | null;
  description?: string | null;
  subject?: string | null;
  branch?: string | null;
  files?: string[];
  additions?: number;
  deletions?: number;
  breaking?: boolean;
}

export const BODY_TEMPLATE_PLACEHOLDERS = [
  "type",
  "scope",
  "description",
  "subject",
  "branch",
  "files",
  "fileList",
  "fileCount",
  "additions",
  "deletions",
  "breaking",
  "breakingFooter",
] as const;

const SUBJECT =
  /^(feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert)(?:\(([a-z0-9][a-z0-9-]*)\))?(!)?: (.+)$/;

export interface ParsedSubject {
  type: string;
  scope: string | null;
  description: string;
  breaking: boolean;
}

/** Parse a Conventional Commit subject line, or return null. */
export function parseSubject(subject: string): ParsedSubject | null {
  const match = subject.trim().match(SUBJECT);
  if (!match) return null;
  return {
    type: match[1],
    scope: match[2] ?? null,
    description: match[4].trim(),
    breaking: match[3] === "!",
  };
}

function placeholderValues(context: BodyTemplateContext): Record<string, string> {
  const files = context.files ?? [];
  const description = context.description ?? "";
  return {
    type: context.type ?? "",
    scope: context.scope ?? "",
    description,
    subject: context.subject ?? "",
    branch: context.branch ?? "",
    files: files.map((file) => `- ${file}`).join("\n"),
    fileList: files.join(", "),
    fileCount: String(files.length),
    additions: String(context.additions ?? 0),
    deletions: String(context.deletions ?? 0),
    breaking: context.breaking ? "true" : "false",
    breakingFooter: context.breaking
      ? `BREAKING CHANGE: ${description || "see the subject line"}`
      : "",
  };
}

/**
 * Render a body template. Lines left empty by an empty placeholder (for
 * example `{{breakingFooter}}` on a non-breaking commit) collapse away
 * instead of leaving stray blank lines in the message.
 */
export function renderBodyTemplate(template: string, context: BodyTemplateContext = {}): string {
  const values = placeholderValues(context);
  const rendered = template.replace(/\{\{\s*([A-Za-z]+)\s*\}\}/g, (whole, name: string) =>
    name in values ? values[name] : whole,
  );
  return rendered
    .split("\n")
    .map((line) => line.replace(/[ \t]+$/, ""))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Append the rendered template body to a message. Returns the message
 * unchanged when there is no template, when the message already has a
 * body, or when the template renders to nothing.
 */
export function applyBodyTemplate(
  message: string,
  template: string | null | undefined,
  context: BodyTemplateContext = {},
): string {
  if (!template || !template.trim()) return message;
  const trimmed = message.trim();
  if (!trimmed) return message;
  const [subjectLine, ...rest] = trimmed.split("\n");
  if (rest.join("\n").trim()) return message;
  const parsed = parseSubject(subjectLine);
  const body = renderBodyTemplate(template, {
    type: parsed?.type ?? null,
    scope: parsed?.scope ?? null,
    description: parsed?.description ?? null,
    breaking: parsed?.breaking ?? false,
    ...context,
    subject: context.subject ?? subjectLine.trim(),
  });
  if (!body) return message;
  return `${subjectLine.trim()}\n\n${body}`;
}
