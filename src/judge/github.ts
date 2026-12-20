import { execFile } from "node:child_process";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { EffectJournal } from "../store/effects.js";

/** A pre-created target repo with its SonarQube project (spec §7.8, §13.6). Agents never create these. */
export interface PrTarget {
  /** GitHub "owner/name". */
  repo: string;
  sonarProjectKey: string;
  base: "main";
}

/** The mdutils demo target, created by Prakhar with `2ef859e` as its main. */
export const MDUTILS_TARGET: PrTarget = {
  repo: "prx-my/mdutils-mafia",
  sonarProjectKey: "prx-my_mdutils-mafia",
  base: "main",
};

/** Runs `gh` with the arguments; resolves to stdout. */
export type GhRun = (args: string[]) => Promise<string>;
/** Runs `git` in `cwd`; resolves to stdout. */
export type GitRun = (args: string[], opts: { cwd: string; env?: Record<string, string> }) => Promise<string>;

export interface PrContext {
  caseId: string;
  attempt: number;
  journal: EffectJournal;
  /** Any local clone of the target that has `baseCommit` (the case worktree will do; it is not modified). */
  repoDir: string;
  baseCommit: string;
  title: string;
  body: string;
  gh?: GhRun;
  git?: GitRun;
}

export interface PrResult {
  number: number;
  url: string;
  reused: boolean;
}

const COMMITTER = {
  GIT_AUTHOR_NAME: "Mafia CI",
  GIT_AUTHOR_EMAIL: "mafia-ci@users.noreply.github.com",
  GIT_COMMITTER_NAME: "Mafia CI",
  GIT_COMMITTER_EMAIL: "mafia-ci@users.noreply.github.com",
};

export function branchName(caseId: string, attempt: number): string {
  return `mafia-ci/${caseId}-${attempt}`;
}

function run(bin: string, args: string[], cwd?: string, env?: Record<string, string>): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { cwd, env: { ...process.env, ...env }, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) reject(new Error(`${bin} ${args[0] ?? ""} failed: ${stderr || err.message}`));
      else resolve(stdout);
    });
  });
}

/** gh's and git's ways of saying the repository does not exist (or is not visible to us). */
const MISSING_REPO = [
  /could not resolve to a repository/i,
  /repository not found/i,
  /repository '[^']*' not found/i,
  /HTTP 404: Not Found \(https:\/\/api\.github\.com\/repos\//i,
];

/** The first line of a gh/git error that says the repository does not exist, else undefined. */
export function missingRepoReason(err: unknown): string | undefined {
  if (!(err instanceof Error)) return undefined;
  if (!MISSING_REPO.some((pattern) => pattern.test(err.message))) return undefined;
  return err.message.trim().split("\n")[0];
}

/** Why a PR cannot go to `target` because the repo does not exist. */
export function missingTargetReason(target: PrTarget, detail: string): string {
  return `target repo ${target.repo} does not exist: ${detail}`;
}

/**
 * Checks once, before any PR work, that the target repo exists (`gh repo view`). Resolves to why
 * it does not, or undefined when it exists or gh failed for another reason (the PR step reports that).
 */
export async function checkTarget(target: PrTarget, gh: GhRun = execGh): Promise<string | undefined> {
  try {
    await gh(["repo", "view", target.repo, "--json", "name"]);
    return undefined;
  } catch (err) {
    const detail = missingRepoReason(err);
    return detail ? missingTargetReason(target, detail) : undefined;
  }
}

export const execGh: GhRun = (args) => run("gh", args);
export const execGit: GitRun = (args, opts) => run("git", args, opts.cwd, opts.env);

/**
 * Opens (or reuses) the PR for one repair attempt, effect id `pr:<caseId>:<attempt>`.
 * Reconcile-before-retry: a complete effect is served from the journal; otherwise
 * `gh pr list --head <branch>` is checked first and an open PR is reused. Only
 * then is the branch pushed (its own `push:` effect) and the PR created.
 */
export async function openPr(target: PrTarget, branch: string, patchPath: string, ctx: PrContext): Promise<PrResult> {
  const gh = ctx.gh ?? execGh;
  const id = `pr:${ctx.caseId}:${ctx.attempt}`;
  const { journal } = ctx;

  if (journal.state(id) === "complete") return { ...(journal.result(id) as Omit<PrResult, "reused">), reused: true };

  const listed = JSON.parse(
    await gh(["pr", "list", "--repo", target.repo, "--head", branch, "--state", "open", "--json", "number,url"]),
  ) as { number: number; url: string }[];
  const existing = listed[0];
  if (existing) {
    if (journal.state(id) === "none") journal.begin(id, "pr", { repo: target.repo, branch });
    const stored = { number: existing.number, url: existing.url };
    journal.complete(id, stored);
    return { ...stored, reused: true };
  }

  journal.begin(id, "pr", { repo: target.repo, branch });
  await pushBranch(target, branch, patchPath, ctx);
  const out = await gh([
    "pr", "create", "--repo", target.repo, "--base", target.base, "--head", branch,
    "--title", ctx.title, "--body", ctx.body,
  ]);
  const m = /https:\/\/\S+\/pull\/(\d+)/.exec(out);
  if (!m) throw new Error(`gh pr create printed no PR URL: ${out.trim()}`);
  const stored = { number: Number(m[1]), url: m[0] };
  journal.complete(id, stored);
  return { ...stored, reused: false };
}

/**
 * Pushes `baseCommit` + the patch as `branch`, effect id `push:<caseId>:<attempt>`.
 * A branch already on the remote reconciles the effect instead of pushing again.
 * The commit is built with a throwaway index, so the local worktree is untouched.
 */
async function pushBranch(target: PrTarget, branch: string, patchPath: string, ctx: PrContext): Promise<void> {
  const git = ctx.git ?? execGit;
  const id = `push:${ctx.caseId}:${ctx.attempt}`;
  const { journal } = ctx;
  if (journal.state(id) === "complete") return;

  const url = `https://github.com/${target.repo}.git`;
  const cwd = ctx.repoDir;
  const remote = (await git(["ls-remote", url, `refs/heads/${branch}`], { cwd })).trim();
  if (remote) {
    if (journal.state(id) === "none") journal.begin(id, "push", { branch });
    journal.complete(id, { sha: remote.split(/\s/)[0] });
    return;
  }

  journal.begin(id, "push", { branch });
  const index = join(tmpdir(), `mafia-ci-index-${process.pid}-${ctx.caseId}-${ctx.attempt}`);
  const env = { ...COMMITTER, GIT_INDEX_FILE: index };
  try {
    await git(["read-tree", ctx.baseCommit], { cwd, env });
    await git(["apply", "--cached", "--binary", patchPath], { cwd, env });
    const tree = (await git(["write-tree"], { cwd, env })).trim();
    const message = `${ctx.title}\n\nMafia CI repair, case ${ctx.caseId}, attempt ${ctx.attempt}.`;
    const sha = (await git(["commit-tree", tree, "-p", ctx.baseCommit, "-m", message], { cwd, env })).trim();
    await git(["push", url, `${sha}:refs/heads/${branch}`], { cwd, env });
    journal.complete(id, { sha });
  } finally {
    rmSync(index, { force: true });
  }
}
