import type { InstallStep } from "../../src/sandbox/runner.js";
import type { TestDeps } from "../../src/sandbox/test-deps.js";
import type { SandboxDeps } from "../../src/workflow/steps.js";
import type { ExperimentResult, Outcome } from "../../src/store/experiments.js";

export const LEAK = "test_a.py::test_leak";
export const VICTIM = "test_b.py::test_victim";
export const OK = "test_c.py::test_ok";
export const PARAM = "test_d.py::test_param[a b-1]";
export const ODREPO_SUITE = [LEAK, VICTIM, OK, PARAM];

/**
 * The odrepo fixture without Docker: every test passes, except the victim, which
 * fails when test_leak ran before it. `delayMs` makes each experiment take time,
 * so a test can kill the process mid-investigation.
 */
export function fakeOdrepo(
  opts: {
    delayMs?: number;
    failAfter?: number;
    installOk?: boolean;
    collectNotes?: string[];
    /** Collection fails in the repo (e.g. a missing test dependency): the reason. */
    collectError?: string;
    installStep?: InstallStep;
    testDeps?: TestDeps;
  } = {},
) {
  const runs: string[][] = [];
  const sandbox: SandboxDeps = {
    async prepareRepo(url, commit, python) {
      const image = `mafia-py:${python}`;
      if (opts.installOk === false) return { workdir: `/fake/${commit}`, image, installOk: false, reason: "install failed" };
      return {
        workdir: `/fake/${url.replace(/\W+/g, "_")}-${commit}`,
        image,
        installOk: true,
        ...(opts.installStep ? { installStep: opts.installStep } : {}),
        ...(opts.testDeps ? { testDeps: opts.testDeps } : {}),
      };
    },
    async listTests() {
      if (opts.collectError) return { tests: [], error: opts.collectError, ...(opts.collectNotes ? { notes: opts.collectNotes } : {}) };
      return { tests: [...ODREPO_SUITE], ...(opts.collectNotes ? { notes: opts.collectNotes } : {}) };
    },
    async runOrder(workdir, _image, order): Promise<ExperimentResult> {
      // A workdir with the repair applied: test_leak no longer leaks.
      const repaired = workdir.includes("/patched/");
      if (opts.failAfter !== undefined && runs.length >= opts.failAfter) throw new Error("docker went away");
      runs.push(order);
      if (opts.delayMs) await new Promise((resolve) => setTimeout(resolve, opts.delayMs));
      const outcomes: Record<string, Outcome> = {};
      order.forEach((test, i) => {
        outcomes[test] = test === VICTIM && !repaired && order.slice(0, i).includes(LEAK) ? "failed" : "passed";
      });
      return { outcomes, durationMs: opts.delayMs ?? 1, logPath: `/fake/log-${runs.length}.txt` };
    },
  };
  return { sandbox, runs };
}
