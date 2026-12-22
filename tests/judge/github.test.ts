import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  GATE_TARGETS,
  branchName,
  checkTarget,
  missingRepoReason,
  openPr,
  postVerdict,
  sonarDashboardUrl,
  verdictCommentBody,
  targetFor,
  verdictMarker,
  type GhRun,
  type GitRun,
  type PrContext,
  type PrTarget,
} from "../../src/judge/github.js";
import { EffectJournal } from "../../src/store/effects.js";

let dir: string;
let journal: EffectJournal;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "judge-gh-"));
  journal = new EffectJournal(join(dir, "effects.jsonl"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/**
 * Fake gh: `existing` PRs for `pr list`; `pr create` prints a new PR URL; `pr view` shows
 * `comments` (which `pr comment` appends to); `label create` and `pr edit` succeed.
 */
function fakeGh(existing: { number: number; url: string }[] = [], comments: { body: string; url: string }[] = []) {
  const calls: string[][] = [];
  const gh: GhRun = async (args) => {
    calls.push(args);
    const verb = `${args[0]} ${args[1]}`;
    if (verb === "pr list") return JSON.stringify(existing);
    if (verb === "pr create") return "https://github.com/prx-my/mdutils-mafia/pull/42\n";
    if (verb === "pr edit" || verb === "label create") return "";
    if (verb === "pr view") return JSON.stringify({ headRefOid: "abcdef1234567890", comments });
    if (verb === "pr comment") {
      const url = `https://github.com/prx-my/mdutils-mafia/pull/${args[2]}#issuecomment-${comments.length + 1}`;
      comments.push({ body: args[args.indexOf("--body") + 1] as string, url });
      return `${url}\n`;
    }
    throw new Error(`unexpected gh ${args.join(" ")}`);
  };
  return { gh, calls, comments };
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

const MDUTILS_TARGET = GATE_TARGETS.mdutils as PrTarget;

describe("GATE_TARGETS", () => {
  it("lists the six cases with a SonarQube gate", () => {
    expect(Object.keys(GATE_TARGETS)).toEqual(["mdutils", "cookiecutter", "pydantic-settings", "pyro5-main", "six-c8e3940", "h5nav-3bbcecf"]);
    expect(GATE_TARGETS["pyro5-main"]?.repo).toBe("prx-my/pyro5-mafia");
    expect(GATE_TARGETS["six-c8e3940"]?.repo).toBe("prx-my/six-mafia");
    expect(GATE_TARGETS["h5nav-3bbcecf"]?.repo).toBe("prx-my/h5nav-mafia");
  });

  it("targets prx-my/<name>-mafia on main, with the repo's / as _ in the SonarQube key", () => {
    for (const target of Object.values(GATE_TARGETS)) {
      expect(target.repo).toMatch(/^prx-my\/[a-z0-9-]+-mafia$/);
      expect(target.sonarProjectKey).toBe(target.repo.replace("/", "_"));
      expect(target.base).toBe("main");
    }
  });

  it("finds a listed case's target and none for an unlisted id, prototype names included", () => {
    expect(targetFor(GATE_TARGETS, "cookiecutter")).toBe(GATE_TARGETS.cookiecutter);
    for (const id of ["constructor", "toString", "__proto__", "hasOwnProperty", "odrepo"]) {
      expect(targetFor(GATE_TARGETS, id)).toBeUndefined();
    }
  });
});

const PATCH_HASH = "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08";
const BRANCH = branchName("mdutils", 1, PATCH_HASH);

describe("openPr", () => {
  it("names the branch after the case, the attempt and the patch", () => {
    expect(BRANCH).toBe("mafia-ci/mdutils-1-9f86d081");
    expect(MDUTILS_TARGET).toEqual({ repo: "prx-my/mdutils-mafia", sonarProjectKey: "prx-my_mdutils-mafia", base: "main" });
  });

  it("gives each patch its own branch, and the same patch the same branch", () => {
    const other = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    expect(branchName("mdutils", 1, other)).not.toBe(BRANCH);
    expect(branchName("mdutils", 1, PATCH_HASH)).toBe(BRANCH);
  });

  it("reuses an existing PR for the branch: reused true, body refreshed, nothing pushed or created", async () => {
    const gh = fakeGh([{ number: 7, url: "https://github.com/prx-my/mdutils-mafia/pull/7" }]);
    const git = fakeGit();
    const pr = await openPr(MDUTILS_TARGET, BRANCH, "/p.diff", ctx(gh.gh, git.git));
    expect(pr).toEqual({ number: 7, url: "https://github.com/prx-my/mdutils-mafia/pull/7", reused: true });
    expect(gh.calls).toEqual([
      ["pr", "list", "--repo", "prx-my/mdutils-mafia", "--head", BRANCH, "--state", "open", "--json", "number,url"],
      ["pr", "edit", "7", "--repo", "prx-my/mdutils-mafia", "--body", "evidence"],
    ]);
    expect(git.calls).toEqual([]);
    expect(journal.state("pr:mdutils:1")).toBe("complete");
  });

  it("serves a complete pr effect from the journal and only refreshes its body and labels", async () => {
    const first = fakeGh([{ number: 7, url: "u7" }]);
    await openPr(MDUTILS_TARGET, BRANCH, "/p.diff", ctx(first.gh, fakeGit().git));
    const again = fakeGh();
    const reloaded = new EffectJournal(join(dir, "effects.jsonl"));
    const pr = await openPr(MDUTILS_TARGET, BRANCH, "/p.diff", {
      ...ctx(again.gh, fakeGit().git),
      journal: reloaded,
      body: "new layout",
      labels: ["mafia-ci", "tests-only"],
    });
    expect(pr).toEqual({ number: 7, url: "u7", reused: true });
    expect(again.calls).toEqual([
      ["label", "create", "mafia-ci", "--repo", "prx-my/mdutils-mafia", "--color", "5319e7", "--description", "Opened by Mafia CI", "--force"],
      ["label", "create", "tests-only", "--repo", "prx-my/mdutils-mafia", "--color", "0e8a16", "--description", "The fix changes test code only", "--force"],
      ["pr", "edit", "7", "--repo", "prx-my/mdutils-mafia", "--body", "new layout", "--add-label", "mafia-ci", "--add-label", "tests-only"],
    ]);
  });

  it("creates missing labels with --force and applies them when creating the PR", async () => {
    const gh = fakeGh();
    await openPr(MDUTILS_TARGET, BRANCH, "/p.diff", { ...ctx(gh.gh, fakeGit().git), labels: ["mafia-ci", "order-dependent-test"] });
    expect(gh.calls.map((c) => c.slice(0, 3))).toEqual([
      ["pr", "list", "--repo"],
      ["label", "create", "mafia-ci"],
      ["label", "create", "order-dependent-test"],
      ["pr", "create", "--repo"],
    ]);
    expect(gh.calls[2]).toContain("A test that fails only after another test runs");
    expect(gh.calls[3]?.slice(-4)).toEqual(["--label", "mafia-ci", "--label", "order-dependent-test"]);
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

describe("postVerdict", () => {
  const MARKER = "<!-- mafia-ci:verdict:mdutils:1 -->";
  const verdict = (gh: GhRun, gate: "OK" | "ERROR", j = journal) =>
    postVerdict(MDUTILS_TARGET, { caseId: "mdutils", attempt: 1, journal: j, prNumber: 7, gate, gh });

  it("gate OK: labels gate: passed, removes gate: failed, posts one verdict comment with the marker", async () => {
    const gh = fakeGh();
    const posted = await verdict(gh.gh, "OK");
    expect(posted).toEqual({ url: "https://github.com/prx-my/mdutils-mafia/pull/7#issuecomment-1", reused: false });
    expect(gh.calls).toContainEqual(["pr", "edit", "7", "--repo", "prx-my/mdutils-mafia", "--add-label", "gate: passed", "--remove-label", "gate: failed"]);
    expect(gh.calls.filter((c) => c[0] === "label").map((c) => c[2])).toEqual(["gate: passed", "gate: failed"]);
    expect(gh.comments).toHaveLength(1);
    expect(gh.comments[0]?.body).toBe(
      "**Verdict: repaired.** SonarQube quality gate **passed** on abcdef1 " +
        "([dashboard](https://sonarcloud.io/summary/new_code?id=prx-my_mdutils-mafia&pullRequest=7)). " +
        `Ready for a human to approve or reject.\n\n${MARKER}`,
    );
    expect(verdictMarker("mdutils", 1)).toBe(MARKER);
    expect(journal.result("comment:mdutils:1")).toEqual({ url: "https://github.com/prx-my/mdutils-mafia/pull/7#issuecomment-1" });
  });

  it("gate ERROR: labels gate: failed and says so", async () => {
    const gh = fakeGh();
    await verdict(gh.gh, "ERROR");
    expect(gh.calls).toContainEqual(["pr", "edit", "7", "--repo", "prx-my/mdutils-mafia", "--add-label", "gate: failed", "--remove-label", "gate: passed"]);
    expect(gh.comments[0]?.body).toMatch(/^\*\*Verdict: not repaired\.\*\* SonarQube quality gate \*\*failed\*\* on abcdef1 /);
  });

  it("never posts twice: a complete effect is served after a restart", async () => {
    const gh = fakeGh();
    await verdict(gh.gh, "OK");
    const again = fakeGh([], gh.comments);
    const posted = await verdict(again.gh, "OK", new EffectJournal(join(dir, "effects.jsonl")));
    expect(posted.reused).toBe(true);
    expect(again.calls.some((c) => c[1] === "comment" || c[1] === "view")).toBe(false);
    expect(gh.comments).toHaveLength(1);
  });

  it("a restart after posting but before completing finds the comment by its marker and reuses it", async () => {
    journal.begin("comment:mdutils:1", "comment", { repo: MDUTILS_TARGET.repo, prNumber: 7 });
    const gh = fakeGh([], [
      { body: "LGTM", url: "u-other" },
      { body: `**Verdict: repaired.** …\n\n${MARKER}`, url: "u-verdict" },
    ]);
    const posted = await verdict(gh.gh, "OK", new EffectJournal(join(dir, "effects.jsonl")));
    expect(posted).toEqual({ url: "u-verdict", reused: true });
    expect(gh.calls.some((c) => c[1] === "comment")).toBe(false);
    expect(new EffectJournal(join(dir, "effects.jsonl")).state("comment:mdutils:1")).toBe("complete");
  });

  it("links the dashboard for the PR", () => {
    expect(sonarDashboardUrl("prx-my_mdutils-mafia", 3)).toBe("https://sonarcloud.io/summary/new_code?id=prx-my_mdutils-mafia&pullRequest=3");
    expect(verdictCommentBody(MDUTILS_TARGET, { caseId: "c", attempt: 2, prNumber: 3, gate: "OK" }, "")).toContain("mafia-ci:verdict:c:2");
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
