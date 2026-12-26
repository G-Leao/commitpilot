import { simpleGit, type SimpleGit } from "simple-git";

export class NotARepositoryError extends Error {
  constructor(cwd: string) {
    super(`Not a Git repository: ${cwd}. Run CommitPilot inside a Git repository.`);
    this.name = "NotARepositoryError";
  }
}

export async function openRepository(cwd: string = process.cwd()): Promise<{
  git: SimpleGit;
  root: string;
}> {
  const git = simpleGit({ baseDir: cwd });
  let isRepo = false;
  try {
    isRepo = await git.checkIsRepo();
  } catch {
    isRepo = false;
  }
  if (!isRepo) throw new NotARepositoryError(cwd);
  const root = (await git.revparse(["--show-toplevel"])).trim();
  return { git: simpleGit({ baseDir: root }), root };
}
