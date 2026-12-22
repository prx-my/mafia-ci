import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EffectJournal } from "../../src/store/effects.js";
import {
  execTirion,
  runTirion,
  TIRION_SCRUBBED_ENV,
  tirionEnv,
  tirionPaths,
  writeCostCap,
  type TirionExec,
  type TirionTask,
} from "../../src/tirion/worker.js";

let dir: string;
let root: string;
let worktree: string;
let journal: EffectJournal;

function git(...args: string[]): string {
  return execFileSync("git", args, { cwd: worktree, encoding: "utf8" });
}

function task(overrides: Partial<TirionTask> = {}): TirionTask {
  return {
    caseId: "mdutils",
    attempt: 1,
    worktree,
    brief: "make test_leak restore the environment",
    allowedPaths: ["tests/test_leak.py"],
    costCapUsd: 1.5,
    timeoutSec: 600,
    ...overrides,
  };
}

/** A fake exec that counts calls, edits the worktree and writes a result file. */
function fakeExec(exitCode: number, edit = true) {
  const calls: TirionTask[] = [];
  const exec: TirionExec = async (t, resultFile) => {
    calls.push(t);
    if (edit) {
      writeFileSync(join(t.worktree, "test_leak.py"), "def test_leak(monkeypatch):\n    monkeypatch.setenv('X', '1')\n");
      writeFileSync(join(t.worktree, "conftest.py"), "# new file\n");
    }
    // The shape headless Tirion 0.5.0.983 writes: cost in integer micro-USD under usage.session.
    writeFileSync(
      resultFile,
      JSON.stringify({
        outcome: { status: "completed" },
        session_id: "sess_abc",
        usage: { turn: { estimated_usd_micros: 1 }, session: { estimated_usd_micros: 420000, usd_origin: "local_estimate" } },
      }),
    );
    return exitCode;
  };
  return { exec, calls };
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "mafia-tirion-"));
  root = join(dir, "root");
  worktree = join(dir, "wt");
  mkdirSync(root);
  mkdirSync(worktree);
  git("init", "-q");
  writeFileSync(join(worktree, "test_leak.py"), "import os\n\ndef test_leak():\n    os.environ['X'] = '1'\n");
  git("add", "-A");
  journal = new EffectJournal(join(root, "state", "effects.jsonl"));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("runTirion", () => {
  it("returns reused: true and calls exec 0 times when the effect is complete", async () => {
    const id = "tirion:mdutils:1";
    journal.begin(id, "tirion", {});
    journal.complete(id, { outcome: "succeeded", sessionId: "sess_old", patchPath: "p.diff", patchHash: "h" });
    const { exec, calls } = fakeExec(0);

    const result = await runTirion(task(), journal, exec, root);

    expect(calls).toHaveLength(0);
    expect(result).toEqual({ outcome: "succeeded", sessionId: "sess_old", patchPath: "p.diff", patchHash: "h", reused: true });
  });

  it("reconciles a begun effect with an existing patch file as complete, 0 calls", async () => {
    const id = "tirion:mdutils:1";
    journal.begin(id, "tirion", {});
    const paths = tirionPaths(task(), root);
    mkdirSync(join(root, "patches"), { recursive: true });
    writeFileSync(paths.patchPath, "diff --git a/x b/x\n");
    const { exec, calls } = fakeExec(0);

    const result = await runTirion(task(), journal, exec, root);

    expect(calls).toHaveLength(0);
    expect(result.reused).toBe(true);
    expect(result.outcome).toBe("succeeded");
    expect(result.patchPath).toBe(paths.patchPath);
    expect(result.patchHash).toBe(createHash("sha256").update("diff --git a/x b/x\n").digest("hex"));
    expect(journal.state(id)).toBe("complete");
    expect(new EffectJournal(join(root, "state", "effects.jsonl")).state(id)).toBe("complete");
  });

  it("maps exit 75 to retryable and leaves the effect begun so a retry runs again", async () => {
    const { exec, calls } = fakeExec(75, false);

    const result = await runTirion(task(), journal, exec, root);

    expect(result).toMatchObject({ outcome: "retryable", reused: false });
    expect(calls).toHaveLength(1);
    expect(journal.state("tirion:mdutils:1")).toBe("begun");
    expect(existsSync(tirionPaths(task(), root).patchPath)).toBe(false);

    const again = await runTirion(task(), journal, fakeExec(0).exec, root);
    expect(again.outcome).toBe("succeeded");
  });

  it("runs once, writes the patch with new files, completes, and serves the second call", async () => {
    const { exec, calls } = fakeExec(0);

    const result = await runTirion(task(), journal, exec, root);

    const paths = tirionPaths(task(), root);
    const patch = readFileSync(paths.patchPath, "utf8");
    expect(patch).toContain("monkeypatch");
    expect(patch).toContain("conftest.py");
    expect(patch).not.toContain("tirion-settings.toml");
    expect(result).toEqual({
      outcome: "succeeded",
      sessionId: "sess_abc",
      costUsd: 0.42,
      patchPath: paths.patchPath,
      patchHash: createHash("sha256").update(patch).digest("hex"),
      reused: false,
    });
    expect(journal.state("tirion:mdutils:1")).toBe("complete");

    const second = await runTirion(task(), new EffectJournal(join(root, "state", "effects.jsonl")), exec, root);
    expect(calls).toHaveLength(1);
    expect(second).toEqual({ ...result, reused: true });
  });

  it("maps another non-zero exit to failed and completes the effect without a patch", async () => {
    const { exec } = fakeExec(143, false);

    const result = await runTirion(task({ attempt: 2 }), journal, exec, root);

    expect(result).toEqual({ outcome: "failed", sessionId: "sess_abc", costUsd: 0.42, reused: false });
    expect(journal.state("tirion:mdutils:2")).toBe("complete");
  });

  it("keeps the patch of a session that stopped early (permission_fail) and says why", async () => {
    const exec: TirionExec = async (t, resultFile) => {
      writeFileSync(join(t.worktree, "test_leak.py"), "def test_leak(monkeypatch):\n    monkeypatch.setenv('X', '1')\n");
      // The shape of pyro5's tirion-1.json from the 2026-12-20 smoke night.
      writeFileSync(
        resultFile,
        JSON.stringify({
          session_id: "sess_89f",
          outcome: { status: "failed" },
          exit_code: 1,
          exit_classification: "permission_fail",
          incomplete: { reason: "fail_on_ask", had_tool_successes: true },
          usage: { session: { estimated_usd_micros: 207186 } },
        }),
      );
      return 1;
    };

    const result = await runTirion(task(), journal, exec, root);

    const paths = tirionPaths(task(), root);
    const patch = readFileSync(paths.patchPath, "utf8");
    expect(patch).toContain("monkeypatch");
    expect(result).toEqual({
      outcome: "succeeded",
      sessionId: "sess_89f",
      costUsd: 0.207186,
      patchPath: paths.patchPath,
      patchHash: createHash("sha256").update(patch).digest("hex"),
      note: "stopped early: permission_fail (fail_on_ask)",
      reused: false,
    });
    expect(journal.state("tirion:mdutils:1")).toBe("complete");
  });

  it("names the exit code when a session that stopped early wrote no classification", async () => {
    const exec: TirionExec = async (t) => {
      writeFileSync(join(t.worktree, "conftest.py"), "# fixture\n");
      return 143;
    };

    const result = await runTirion(task(), journal, exec, root);

    expect(result).toMatchObject({ outcome: "succeeded", note: "stopped early: exit 143" });
  });

  it("keeps an early stop with no edits failed and writes no patch file", async () => {
    const exec: TirionExec = async (_t, resultFile) => {
      writeFileSync(resultFile, JSON.stringify({ session_id: "s", exit_classification: "permission_fail" }));
      return 1;
    };

    const result = await runTirion(task(), journal, exec, root);

    expect(result).toEqual({ outcome: "failed", sessionId: "s", reused: false });
    expect(existsSync(tirionPaths(task(), root).patchPath)).toBe(false);
  });

  it("reconciles a begun early stop from its patch file with the note", async () => {
    const id = "tirion:mdutils:1";
    journal.begin(id, "tirion", {});
    const paths = tirionPaths(task(), root);
    mkdirSync(join(root, "patches"), { recursive: true });
    mkdirSync(join(root, "state", "cases", "mdutils"), { recursive: true });
    writeFileSync(paths.patchPath, "diff --git a/x b/x\n");
    writeFileSync(paths.resultFile, JSON.stringify({ session_id: "s", exit_classification: "permission_fail" }));

    const result = await runTirion(task(), journal, fakeExec(0).exec, root);

    expect(result).toMatchObject({ outcome: "succeeded", reused: true, note: "stopped early: permission_fail" });
  });

  it("falls back to the chosen session id when the result file is missing or unreadable", async () => {
    const seen: string[] = [];
    const exec: TirionExec = async (_t, _r, sessionId) => (seen.push(sessionId), 1);
    const result = await runTirion(task(), journal, exec, root);
    expect(result).toEqual({ outcome: "failed", sessionId: seen[0], reused: false });
    expect(seen[0]).toMatch(/^tirion-mdutils-1-[0-9a-f]{8}$/);
  });

  it("gives two fresh journals for the same case and attempt different session ids", async () => {
    const seen: string[] = [];
    const exec: TirionExec = async (_t, _r, sessionId) => (seen.push(sessionId), 1);
    await runTirion(task(), journal, exec, root);
    const root2 = join(dir, "root2");
    await runTirion(task(), new EffectJournal(join(root2, "state", "effects.jsonl")), exec, root2);
    expect(seen).toHaveLength(2);
    expect(seen[0]).not.toBe(seen[1]);
    for (const id of seen) expect(id).toMatch(/^tirion-mdutils-1-[0-9a-f]{8}$/);
  });

  it("reuses the session id stored by begin for a begun effect", async () => {
    journal.begin("tirion:mdutils:1", "tirion", { sessionId: "tirion-mdutils-1-0badf00d" });
    const seen: string[] = [];
    const exec: TirionExec = async (t, r, sessionId) => (seen.push(sessionId), fakeExec(0).exec(t, r, sessionId));

    await runTirion(task(), new EffectJournal(join(root, "state", "effects.jsonl")), exec, root);

    expect(seen).toEqual(["tirion-mdutils-1-0badf00d"]);
  });

  it("resumes an old journal's readable session id", async () => {
    journal.begin("tirion:mdutils:1", "tirion", { sessionId: "tirion-mdutils-1" });
    const seen: string[] = [];
    const exec: TirionExec = async (_t, _r, sessionId) => (seen.push(sessionId), 1);
    await runTirion(task(), journal, exec, root);
    expect(seen).toEqual(["tirion-mdutils-1"]);
  });

  it("reuses the same session after exit 75 and calls Tirion once more", async () => {
    const seen: string[] = [];
    const first: TirionExec = async (_t, _r, sessionId) => (seen.push(sessionId), 75);
    const { exec: then, calls } = fakeExec(0);
    const second: TirionExec = async (t, r, sessionId) => (seen.push(sessionId), then(t, r, sessionId));

    expect((await runTirion(task(), journal, first, root)).outcome).toBe("retryable");
    const result = await runTirion(task(), new EffectJournal(join(root, "state", "effects.jsonl")), second, root);

    expect(result.outcome).toBe("succeeded");
    expect(calls).toHaveLength(1);
    expect(seen).toHaveLength(2);
    expect(seen[1]).toBe(seen[0]);
  });

  it("maps exit 0 with no edits to failed with a note and writes no patch file", async () => {
    const { exec, calls } = fakeExec(0, false);

    const result = await runTirion(task(), journal, exec, root);

    expect(result).toEqual({ outcome: "failed", sessionId: "sess_abc", costUsd: 0.42, note: "Tirion made no change", reused: false });
    expect(existsSync(tirionPaths(task(), root).patchPath)).toBe(false);
    expect(journal.state("tirion:mdutils:1")).toBe("complete");
    const again = await runTirion(task(), journal, exec, root);
    expect(again).toEqual({ ...result, reused: true });
    expect(calls).toHaveLength(1);
  });

  it("serves a stored empty patch from an old journal as failed, with no patch", async () => {
    const id = "tirion:mdutils:1";
    const paths = tirionPaths(task(), root);
    mkdirSync(join(root, "patches"), { recursive: true });
    writeFileSync(paths.patchPath, "");
    journal.begin(id, "tirion", {});
    journal.complete(id, { outcome: "succeeded", sessionId: "tirion-mdutils-1", patchPath: paths.patchPath, patchHash: "e3b0" });
    const { exec, calls } = fakeExec(0);

    const result = await runTirion(task(), journal, exec, root);

    expect(calls).toHaveLength(0);
    expect(result).toEqual({ outcome: "failed", sessionId: "tirion-mdutils-1", note: "Tirion made no change", reused: true });
  });

  it("reconciles a begun effect with an empty patch file as failed, 0 calls", async () => {
    const id = "tirion:mdutils:1";
    journal.begin(id, "tirion", { sessionId: "tirion-mdutils-1" });
    const paths = tirionPaths(task(), root);
    mkdirSync(join(root, "patches"), { recursive: true });
    writeFileSync(paths.patchPath, "");
    const { exec, calls } = fakeExec(0);

    const result = await runTirion(task(), journal, exec, root);

    expect(calls).toHaveLength(0);
    expect(result).toEqual({ outcome: "failed", sessionId: "tirion-mdutils-1", note: "Tirion made no change", reused: true });
    expect(journal.state(id)).toBe("complete");
  });

  it("reads costUsd from usage.session.estimated_usd_micros only, tolerating partial usage", async () => {
    const write = (body: unknown): TirionExec => async (_t, resultFile) => {
      writeFileSync(resultFile, JSON.stringify(body));
      return 1;
    };
    const real = await runTirion(
      task({ attempt: 1 }),
      journal,
      write({ session_id: "s1", usage: { session: { estimated_usd_micros: 142028 } } }),
      root,
    );
    expect(real.costUsd).toBeCloseTo(0.142028, 9);

    const partials: unknown[] = [
      { session_id: "s2" },
      { session_id: "s2", usage: {} },
      { session_id: "s2", usage: { session: {} } },
      { session_id: "s2", usage: { session: { estimated_usd_micros: "142028" } } },
      { session_id: "s2", usage: { session: null } },
      { session_id: "s2", usage: { cost_usd: 0.42, turn: { estimated_usd_micros: 5 } } },
    ];
    for (const [i, body] of partials.entries()) {
      const result = await runTirion(task({ attempt: i + 2 }), journal, write(body), root);
      expect(result).toEqual({ outcome: "failed", sessionId: "s2", reused: false });
    }
  });

  it.each([
    ["ignored", true],
    ["not ignored", false],
  ])("writes the patch without tirion-settings.toml when it is %s", async (_label, ignored) => {
    if (ignored) writeFileSync(join(worktree, ".git", "info", "exclude"), "tirion-settings.toml\n");
    const { exec } = fakeExec(0);
    const withSettings: TirionExec = async (t, resultFile, sessionId) => {
      writeCostCap(t.worktree, t.costCapUsd);
      return exec(t, resultFile, sessionId);
    };

    const result = await runTirion(task(), journal, withSettings, root);

    expect(result.outcome).toBe("succeeded");
    const patch = readFileSync(tirionPaths(task(), root).patchPath, "utf8");
    expect(patch).toContain("monkeypatch");
    expect(patch).toContain("conftest.py");
    expect(patch).not.toContain("tirion-settings.toml");
    expect(patch).not.toContain("session_cost_cap_usd");
  });

  it("refuses a case id that cannot form a Tirion session id", async () => {
    await expect(runTirion(task({ caseId: "bad id" }), journal, fakeExec(0).exec, root)).rejects.toThrow(/case id/);
    expect(journal.state("tirion:bad id:1")).toBe("none");
  });
});

describe("writeCostCap", () => {
  it("writes the [limits] session cost cap and accepts its own file again", () => {
    writeCostCap(worktree, 1.5);
    const file = join(worktree, "tirion-settings.toml");
    expect(readFileSync(file, "utf8")).toBe("[limits]\nsession_cost_cap_usd = 1.5\n");
    expect(() => writeCostCap(worktree, 1.5)).not.toThrow();
  });

  it("refuses to overwrite a different tirion-settings.toml", () => {
    writeFileSync(join(worktree, "tirion-settings.toml"), "[limits]\nmax_tool_calls_per_turn = 5\n");
    expect(() => writeCostCap(worktree, 1.5)).toThrow(/tirion-settings.toml/);
  });
});

describe("tirionEnv", () => {
  it("pins the scrubbed keys", () => {
    expect(TIRION_SCRUBBED_ENV).toEqual([
      "ANTHROPIC_API_KEY",
      "DISCORD_BOT_TOKEN",
      "DISCORD_CHANNEL_ID",
      "SLACK_BOT_TOKEN",
      "SLACK_APP_TOKEN",
      "SLACK_CHANNEL_ID",
      "SONAR_TOKEN",
      "GITHUB_TOKEN",
    ]);
  });

  it("drops the secrets and keeps PATH, HOME and the rest", () => {
    const env = Object.fromEntries(TIRION_SCRUBBED_ENV.map((k) => [k, "secret"]));
    const out = tirionEnv({ ...env, PATH: "/usr/bin", HOME: "/home/me", TIRION_HOME: "/cfg" });
    expect(out).toEqual({ PATH: "/usr/bin", HOME: "/home/me", TIRION_HOME: "/cfg" });
    expect(env.GITHUB_TOKEN).toBe("secret");
  });
});

describe("execTirion", () => {
  it("runs tirion with the verified headless flags and returns its exit code", async () => {
    const argsFile = join(dir, "args.txt");
    const bin = join(dir, "fake-tirion");
    writeFileSync(bin, `#!/bin/sh\nprintf '%s\\n' "$@" > '${argsFile}'\nexit 75\n`);
    chmodSync(bin, 0o755);
    const resultFile = join(dir, "case", "tirion-1.json");

    const code = await execTirion(task(), resultFile, "tirion-mdutils-1-0badf00d", bin);

    expect(code).toBe(75);
    const args = readFileSync(argsFile, "utf8").trimEnd().split("\n");
    expect(args).toEqual([
      "-C", worktree,
      "--prompt", "make test_leak restore the environment\n\nEdit only these paths: tests/test_leak.py",
      "--format", "result-json",
      "--result-file", resultFile,
      "--timeout", "600",
      "--prompt-permission-mode", "fail-on-ask",
      "--access", "workspace",
      "--max-model-requests", "60",
      "--session-id", "tirion-mdutils-1-0badf00d",
      "--resume-existing",
    ].flatMap((a) => a.split("\n")));
    expect(readFileSync(join(worktree, "tirion-settings.toml"), "utf8")).toContain("session_cost_cap_usd = 1.5");
  });

  it("spawns tirion without the scrubbed secrets", async () => {
    const envFile = join(dir, "env.txt");
    const bin = join(dir, "fake-tirion");
    writeFileSync(bin, `#!/bin/sh\nenv > '${envFile}'\nexit 0\n`);
    chmodSync(bin, 0o755);
    const saved = { ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY, GITHUB_TOKEN: process.env.GITHUB_TOKEN };
    process.env.ANTHROPIC_API_KEY = "sk-secret";
    process.env.GITHUB_TOKEN = "ghp-secret";
    try {
      expect(await execTirion(task(), join(dir, "case", "tirion-1.json"), "s", bin)).toBe(0);
    } finally {
      for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
    const seen = readFileSync(envFile, "utf8");
    expect(seen).not.toContain("secret");
    expect(seen).toContain(`PATH=${process.env.PATH}`);
  });

  it("rejects when the binary cannot be started", async () => {
    await expect(execTirion(task(), join(dir, "r.json"), "s", join(dir, "missing-bin"))).rejects.toThrow();
  });
});
