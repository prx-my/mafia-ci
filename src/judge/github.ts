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

function mafiaTarget(name: string): PrTarget {
  return Object.freeze({ repo: `prx-my/${name}-mafia`, sonarProjectKey: `prx-my_${name}-mafia`, base: "main" });
}

/**
 * The gate targets by case id: public copies created by Prakhar, each with `main` at the commit the
 * night investigated plus one setup commit, and a SonarQube Cloud project that scans their PRs.
 */
export const GATE_TARGETS: Readonly<Record<string, PrTarget>> = Object.freeze({
  mdutils: mafiaTarget("mdutils"),
  cookiecutter: mafiaTarget("cookiecutter"),
  "pydantic-settings": mafiaTarget("pydantic-settings"),
  "pyro5-main": mafiaTarget("pyro5"),
  "six-c8e3940": mafiaTarget("six"),
  "h5nav-3bbcecf": mafiaTarget("h5nav"),
});

/** The case's own target, never one inherited from the prototype (`constructor`, `toString`, …). */
export function targetFor(targets: Readonly<Record<string, PrTarget>>, caseId: string): PrTarget | undefined {
  return Object.hasOwn(targets, caseId) ? targets[caseId] : undefined;
}

/** Where GitHub Pages publishes every night's Gazette (`<night>/`, `<night>/cases/<caseId>.html`). */
export const GAZETTE_PAGES_URL = "https://prx-my.github.io/mafia-ci";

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
  /** Labels to create if missing and apply, on create and on reuse. */
  labels?: PrLabel[];
}

/** The labels Mafia CI puts on target repos, created idempotently with `gh label create --force`. */
export const PR_LABELS = {
  "mafia-ci": { color: "5319e7", description: "Opened by Mafia CI" },
  "order-dependent-test": { color: "d93f0b", description: "A test that fails only after another test runs" },
  "tests-only": { color: "0e8a16", description: "The fix changes test code only" },
  "gate: passed": { color: "0e8a16", description: "SonarQube quality gate result on this PR" },
  "gate: failed": { color: "b60205", description: "SonarQube quality gate result on this PR" },
} as const;

export type PrLabel = keyof typeof PR_LABELS;

/** Creates each label on `repo` if missing (`--force` updates an existing one in place). */
export async function ensureLabels(repo: string, labels: readonly PrLabel[], gh: GhRun = execGh): Promise<void> {
  for (const name of labels) {
    const { color, description } = PR_LABELS[name];
    await gh(["label", "create", name, "--repo", repo, "--color", color, "--description", description, "--force"]);
  }
}

function labelArgs(flag: string, labels: readonly string[]): string[] {
  return labels.flatMap((name) => [flag, name]);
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

/** One branch per patch: a new patch for the same case and attempt never reuses another patch's PR. */
export function branchName(caseId: string, attempt: number, patchHash: string): string {
  return `mafia-ci/${caseId}-${attempt}-${patchHash.slice(0, 8)}`;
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

  const labels = ctx.labels ?? [];
  /** A reused PR gets the current body and labels, so a re-run brings an old PR up to date. */
  const refresh = async (stored: Omit<PrResult, "reused">): Promise<PrResult> => {
    await ensureLabels(target.repo, labels, gh);
    await gh(["pr", "edit", String(stored.number), "--repo", target.repo, "--body", ctx.body, ...labelArgs("--add-label", labels)]);
    return { ...stored, reused: true };
  };

  if (journal.state(id) === "complete") return refresh(journal.result(id) as Omit<PrResult, "reused">);

  const listed = JSON.parse(
    await gh(["pr", "list", "--repo", target.repo, "--head", branch, "--state", "open", "--json", "number,url"]),
  ) as { number: number; url: string }[];
  const existing = listed[0];
  if (existing) {
    if (journal.state(id) === "none") journal.begin(id, "pr", { repo: target.repo, branch });
    const stored = { number: existing.number, url: existing.url };
    journal.complete(id, stored);
    return refresh(stored);
  }

  journal.begin(id, "pr", { repo: target.repo, branch });
  await pushBranch(target, branch, patchPath, ctx);
  await ensureLabels(target.repo, labels, gh);
  const out = await gh([
    "pr", "create", "--repo", target.repo, "--base", target.base, "--head", branch,
    "--title", ctx.title, "--body", ctx.body, ...labelArgs("--label", labels),
  ]);
  const m = /https:\/\/\S+\/pull\/(\d+)/.exec(out);
  if (!m) throw new Error(`gh pr create printed no PR URL: ${out.trim()}`);
  const stored = { number: Number(m[1]), url: m[0] };
  journal.complete(id, stored);
  return { ...stored, reused: false };
}

export interface VerdictContext {
  caseId: string;
  attempt: number;
  journal: EffectJournal;
  prNumber: number;
  gate: "OK" | "ERROR";
  /** The commit the gate was matched against; the comment names it (default: the PR's head now). */
  sha?: string;
  gh?: GhRun;
}

/** The commit this run pushed for an attempt (effect `push:<caseId>:<attempt>`), or undefined. */
export function pushedSha(journal: EffectJournal, caseId: string, attempt: number): string | undefined {
  const id = `push:${caseId}:${attempt}`;
  if (journal.state(id) !== "complete") return undefined;
  const sha = (journal.result(id) as { sha?: unknown } | undefined)?.sha;
  return typeof sha === "string" && sha ? sha : undefined;
}

/** The PR's current head commit (`gh pr view --json headRefOid`). */
export async function prHeadSha(repo: string, prNumber: number, gh: GhRun = execGh): Promise<string> {
  const view = JSON.parse(await gh(["pr", "view", String(prNumber), "--repo", repo, "--json", "headRefOid"])) as {
    headRefOid?: unknown;
  };
  if (typeof view.headRefOid !== "string" || !view.headRefOid) throw new Error(`gh pr view gave no head commit for PR #${prNumber}`);
  return view.headRefOid;
}

/** The hidden marker that identifies an attempt's verdict comment on its PR. */
export function verdictMarker(caseId: string, attempt: number): string {
  return `<!-- mafia-ci:verdict:${caseId}:${attempt} -->`;
}

/** The SonarQube Cloud dashboard for a PR's new code. */
export function sonarDashboardUrl(projectKey: string, prNumber: number): string {
  return `https://sonarcloud.io/summary/new_code?id=${encodeURIComponent(projectKey)}&pullRequest=${prNumber}`;
}

export function verdictCommentBody(target: PrTarget, ctx: Omit<VerdictContext, "journal" | "gh" | "sha">, headSha: string): string {
  const sha = headSha.slice(0, 7);
  const dashboard = `([dashboard](${sonarDashboardUrl(target.sonarProjectKey, ctx.prNumber)}))`;
  const text =
    ctx.gate === "OK"
      ? `**Verdict: repaired.** SonarQube quality gate **passed** on ${sha} ${dashboard}. Ready for a human to approve or reject.`
      : `**Verdict: not repaired.** SonarQube quality gate **failed** on ${sha} ${dashboard}. This attempt should not be merged as it stands; a human decides what happens next.`;
  return `${text}\n\n${verdictMarker(ctx.caseId, ctx.attempt)}`;
}

/**
 * After the gate reports OK or ERROR: sets `gate: passed` or `gate: failed` (removing the other)
 * and posts one verdict comment, effect id `comment:<caseId>:<attempt>`. Reconcile-before-retry:
 * a complete effect is served from the journal, and otherwise a comment already carrying the
 * marker is reused, so a restart never posts twice.
 */
export async function postVerdict(target: PrTarget, ctx: VerdictContext): Promise<{ url: string; reused: boolean }> {
  const gh = ctx.gh ?? execGh;
  const id = `comment:${ctx.caseId}:${ctx.attempt}`;
  const { journal } = ctx;
  const pr = String(ctx.prNumber);
  const [add, remove]: [PrLabel, PrLabel] = ctx.gate === "OK" ? ["gate: passed", "gate: failed"] : ["gate: failed", "gate: passed"];
  await ensureLabels(target.repo, [add, remove], gh);
  await gh(["pr", "edit", pr, "--repo", target.repo, "--add-label", add, "--remove-label", remove]);

  if (journal.state(id) === "complete") return { ...(journal.result(id) as { url: string }), reused: true };
  if (journal.state(id) === "none") journal.begin(id, "comment", { repo: target.repo, prNumber: ctx.prNumber });

  const view = JSON.parse(await gh(["pr", "view", pr, "--repo", target.repo, "--json", "headRefOid,comments"])) as {
    headRefOid?: string;
    comments?: { body?: string; url?: string }[];
  };
  const marker = verdictMarker(ctx.caseId, ctx.attempt);
  const existing = (view.comments ?? []).find((comment) => comment.body?.includes(marker));
  if (existing) {
    const stored = { url: existing.url ?? "" };
    journal.complete(id, stored);
    return { ...stored, reused: true };
  }

  const body = verdictCommentBody(target, ctx, ctx.sha ?? view.headRefOid ?? "unknown");
  const out = await gh(["pr", "comment", pr, "--repo", target.repo, "--body", body]);
  const stored = { url: /https:\/\/\S+/.exec(out)?.[0] ?? "" };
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
