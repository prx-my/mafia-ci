import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  MDUTILS_TARGET,
  branchName,
  checkTarget,
  missingRepoReason,
  openPr,
  type GhRun,
  type GitRun,
  type PrContext,
} from "../../src/judge/github.js";
import { EffectJournal } from "../../src/store/effects.js";

let dir: string;
let journal: EffectJournal;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "judge-gh-"));
  journal = new EffectJournal(join(dir, "effects.jsonl"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** Fake gh: `existing` PRs for `pr list`; `pr create` prints a new PR URL. */
function fakeGh(existing: { number: number; url: string }[] = []) {
  const calls: string[][] = [];
  const gh: GhRun = async (args) => {
    calls.push(args);
    if (args[0] === "pr" && args[1] === "list") return JSON.stringify(existing);
    if (args[0] === "pr" && args[1] === "create") return "https://github.com/prx-my/mdutils-mafia/pull/42\n";
    throw new Error(`unexpected gh ${args.join(" ")}`);
  };
  return { gh, calls };
}

/** Fake git: `remoteSha` answers ls-remote; the plumbing returns fixed ids. */
function fakeGit(remoteSha = "") {
  const calls: string[][] = [];
  const git: GitRun = async (args) => {
    calls.push(args);
    if (args[0] === "ls-remote") return remoteSha ? `${remoteSha}\trefs/heads/${args[2]?.replace("refs/heads/", "")}\n` : "";
    if (args[0] === "write-tree") return "tree123\n";
    if (args[0] === "commit-tree") return "commit456\n";
    return "";
  };
  return { git, calls };
}

function ctx(gh: GhRun, git: GitRun): PrContext {
  return {
    caseId: "mdutils",
    attempt: 1,
    journal,
    repoDir: dir,
    baseCommit: "2ef859e",
    title: "fix(tests): restore cwd",
    body: "evidence",
    gh,
    git,
  };
}

const BRANCH = branchName("mdutils", 1);

describe("openPr", () => {
  it("names the branch after the case and attempt", () => {
    expect(BRANCH).toBe("mafia-ci/mdutils-1");
    expect(MDUTILS_TARGET).toEqual({ repo: "prx-my/mdutils-mafia", sonarProjectKey: "prx-my_mdutils-mafia", base: "main" });
  });

  it("reuses an existing PR for the branch: reused true, nothing pushed or created", async () => {
    const gh = fakeGh([{ number: 7, url: "https://github.com/prx-my/mdutils-mafia/pull/7" }]);
    const git = fakeGit();
    const pr = await openPr(MDUTILS_TARGET, BRANCH, "/p.diff", ctx(gh.gh, git.git));
    expect(pr).toEqual({ number: 7, url: "https://github.com/prx-my/mdutils-mafia/pull/7", reused: true });
    expect(gh.calls).toEqual([
      ["pr", "list", "--repo", "prx-my/mdutils-mafia", "--head", BRANCH, "--state", "open", "--json", "number,url"],
    ]);
    expect(git.calls).toEqual([]);
    expect(journal.state("pr:mdutils:1")).toBe("complete");
  });

  it("serves a complete pr effect without calling gh", async () => {
    const first = fakeGh([{ number: 7, url: "u7" }]);
    await openPr(MDUTILS_TARGET, BRANCH, "/p.diff", ctx(first.gh, fakeGit().git));
    const again = fakeGh();
    const reloaded = new EffectJournal(join(dir, "effects.jsonl"));
    const pr = await openPr(MDUTILS_TARGET, BRANCH, "/p.diff", { ...ctx(again.gh, fakeGit().git), journal: reloaded });
    expect(pr).toEqual({ number: 7, url: "u7", reused: true });
    expect(again.calls).toEqual([]);
  });

  it("pushes a commit built from the patch, then creates the PR", async () => {
    const gh = fakeGh();
    const git = fakeGit();
    const pr = await openPr(MDUTILS_TARGET, BRANCH, "/p.diff", ctx(gh.gh, git.git));
    expect(pr).toEqual({ number: 42, url: "https://github.com/prx-my/mdutils-mafia/pull/42", reused: false });
    const verbs = git.calls.map((c) => c[0]);
    expect(verbs).toEqual(["ls-remote", "read-tree", "apply", "write-tree", "commit-tree", "push"]);
    expect(git.calls[2]).toEqual(["apply", "--cached", "--binary", "/p.diff"]);
    expect(git.calls[5]).toEqual(["push", "https://github.com/prx-my/mdutils-mafia.git", `commit456:refs/heads/${BRANCH}`]);
    expect(gh.calls[1]).toEqual([
      "pr", "create", "--repo", "prx-my/mdutils-mafia", "--base", "main", "--head", BRANCH,
      "--title", "fix(tests): restore cwd", "--body", "evidence",
    ]);
    expect(journal.state("push:mdutils:1")).toBe("complete");
    expect(journal.result("pr:mdutils:1")).toEqual({ number: 42, url: "https://github.com/prx-my/mdutils-mafia/pull/42" });
  });

  it("reconciles a begun push with the remote branch instead of pushing again", async () => {
    journal.begin("push:mdutils:1", "push", { branch: BRANCH });
    const gh = fakeGh();
    const git = fakeGit("abc999");
    await openPr(MDUTILS_TARGET, BRANCH, "/p.diff", ctx(gh.gh, git.git));
    expect(git.calls.map((c) => c[0])).toEqual(["ls-remote"]);
    expect(journal.result("push:mdutils:1")).toEqual({ sha: "abc999" });
  });

  it("fails loudly when gh pr create prints no PR URL", async () => {
    const gh: GhRun = async (args) => (args[1] === "list" ? "[]" : "something else");
    await expect(openPr(MDUTILS_TARGET, BRANCH, "/p.diff", ctx(gh, fakeGit().git))).rejects.toThrow(/PR URL/);
    expect(journal.state("pr:mdutils:1")).toBe("begun");
  });
});

/** The error `gh pr list` gave for the missing mdutils target on the 2026-12-20 smoke night. */
const GH_MISSING = "gh pr failed: GraphQL: Could not resolve to a Repository with the name 'prx-my/mdutils-mafia'. (repository)\n";

describe("missingRepoReason", () => {
  it("recognises gh and git errors that say the repository does not exist", () => {
    for (const message of [
      GH_MISSING,
      "git push failed: remote: Repository not found.\nfatal: repository 'https://github.com/prx-my/x.git/' not found\n",
      "git ls-remote failed: fatal: repository 'https://github.com/prx-my/x.git/' not found",
      "gh repo failed: HTTP 404: Not Found (https://api.github.com/repos/prx-my/x)",
    ]) {
      expect(missingRepoReason(new Error(message)), message).toBe(message.trim().split("\n")[0]);
    }
  });

  it("leaves other failures alone", () => {
    for (const message of ["gh pr failed: HTTP 401: Bad credentials", "git push failed: Could not resolve host: github.com", "file does not exist"]) {
      expect(missingRepoReason(new Error(message)), message).toBeUndefined();
    }
    expect(missingRepoReason("Repository not found")).toBeUndefined();
  });
});

describe("checkTarget", () => {
  it("says why when gh cannot find the target repo", async () => {
    const calls: string[][] = [];
    const gh: GhRun = async (args) => {
      calls.push(args);
      throw new Error(GH_MISSING);
    };
    expect(await checkTarget(MDUTILS_TARGET, gh)).toBe(
      "target repo prx-my/mdutils-mafia does not exist: gh pr failed: GraphQL: Could not resolve to a Repository with the name 'prx-my/mdutils-mafia'. (repository)",
    );
    expect(calls).toEqual([["repo", "view", "prx-my/mdutils-mafia", "--json", "name"]]);
  });

  it("is undefined when the repo exists or gh fails for another reason", async () => {
    expect(await checkTarget(MDUTILS_TARGET, async () => '{"name":"mdutils-mafia"}')).toBeUndefined();
    const offline: GhRun = async () => {
      throw new Error("gh repo failed: error connecting to api.github.com");
    };
    expect(await checkTarget(MDUTILS_TARGET, offline)).toBeUndefined();
  });
});
