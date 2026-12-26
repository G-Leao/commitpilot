export type ChangeArea = "staged" | "unstaged" | "untracked";
export type ChangeStatus =
  "added" | "modified" | "deleted" | "renamed" | "copied" | "typechange" | "unmerged" | "untracked";

export interface FileChange {
  path: string;
  previousPath?: string;
  status: ChangeStatus;
  area: ChangeArea;
  additions: number;
  deletions: number;
  binary: boolean;
  extension: string;
}

export interface ChangeSummary {
  totalFiles: number;
  staged: number;
  unstaged: number;
  untracked: number;
  added: number;
  modified: number;
  deleted: number;
  renamed: number;
  additions: number;
  deletions: number;
  extensions: Record<string, number>;
  conflicted: string[];
}

export interface RepositoryAnalysis {
  root: string;
  branch: string | null;
  clean: boolean;
  changes: FileChange[];
  summary: ChangeSummary;
}
