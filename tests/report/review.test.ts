import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GATE_TARGETS, type GhRun, type PrTarget } from "../../src/judge/github.js";
import type { GateStatus } from "../../src/judge/sonar.js";
import { createReviewer, nightIsOpen, type ReviewerDeps } from "../../src/notify/review.js";
import { appendRecord } from "../../src/store/records.js";
import { Night, readRunsLog } from "../../src/workflow/night.js";
import { caseRecordPath } from "../../src/workflow/steps.js";
import { fakeOdrepo } from "../workflow/fake-sandbox.js";
import { NIGHT, nightLog, nightRecords, PASSED_SHA } from "./fixtures.js";

const MDUTILS_TARGET = GATE_TARGETS.mdutils as PrTarget;
const ODREPO: PrTarget = { repo: "prx-my/odrepo-mafia", sonarProjectKey: "prx-my_odrepo-mafia", base: "main" };

let dir: string;
const savedHome = process.env.OMEGA_HOME;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "review-"));
  process.env.OMEGA_HOME = join(dir, "omega-home");
  for (const record of nightRecords()) {
    const file = caseRecordPath(join(dir, "state"), record.caseId);
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, JSON.stringify(record));
  }
});
afterEach(() => {
  if (savedHome === undefined) delete process.env.OMEGA_HOME;
  else process.env.OMEGA_HOME = savedHome;
  rmSync(dir, { recursive: true, force: true });
});

/** Fake gh: `pr view` answers `state` and the head commit; merge and close are recorded. */
function fakeGh(state = "OPEN", headRefOid = PASSED_SHA) {
  const calls: string[][] = [];
  const gh: GhRun = async (args) => {
    calls.push(args);
    if (args[0] === "pr" && args[1] === "view") return JSON.stringify({ state, headRefOid });
    if (args[0] === "pr" && (args[1] === "merge" || args[1] === "close")) return "";
    throw new Error(`unexpected gh ${args.join(" ")}`);
  };
  return { gh, calls };
}

function reviewer(over: Partial<ReviewerDeps> & { open?: boolean; gate?: GateStatus } = {}) {
  const { gh, calls } = fakeGh();
  const gates: string[] = [];
  const gateShas: string[] = [];
  const deps: ReviewerDeps = {
    paths: { stateDir: join(dir, "state"), runsDir: join(dir, "runs") },
    targets: { mdutils: MDUTILS_TARGET, odrepo: ODREPO },
    isRunOpen: async () => over.open ?? false,
    gh,
    liveGate: async (projectKey, pr, sha) => {
      gates.push(`${projectKey}#${pr}`);
      gateShas.push(sha);
      return over.gate ?? "OK";
    },
    ...over,
  };
  return { reviewer: createReviewer(deps), calls, gates, gateShas };
}

const mutating = (calls: string[][]) => calls.filter((args) => args[1] === "merge" || args[1] === "close");

describe("the run guard", () => {
  it("refuses every button while the run is still open", async () => {
    const { reviewer: r, calls } = reviewer({ open: true });
    for (const action of ["approve", "reject", "evidence"] as const) {
      const outcome = await r.review(action, NIGHT, "mdutils", { reason: "no", by: "prakhar" });
      expect(outcome).toMatchObject({ ok: false });
      expect(outcome.message).toMatch(/still open/);
    }
    expect(await r.refusal(NIGHT)).toMatch(/still open/);
    expect(calls).toEqual([]);
  });
});

describe("approve", () => {
  it("merges a repaired PR whose gate is OK, recorded and live", async () => {
    const { reviewer: r, calls, gates } = reviewer();
    const outcome = await r.review("approve", NIGHT, "mdutils", { by: "prakhar" });
    expect(outcome).toMatchObject({ ok: true });
    expect(outcome.message).toContain("#42");
    expect(gates).toEqual(["prx-my_mdutils-mafia#42"]);
    expect(mutating(calls)).toEqual([["pr", "merge", "42", "--repo", "prx-my/mdutils-mafia", "--squash"]]);
    expect(readRunsLog(join(dir, "runs"), NIGHT).at(-1)).toMatchObject({ event: "review", action: "approve", caseId: "mdutils", by: "prakhar", ok: true });
  });

  it("refuses when the gate is not OK now", async () => {
    const { reviewer: r, calls } = reviewer({ gate: "ERROR" });
    const outcome = await r.review("approve", NIGHT, "mdutils", {});
    expect(outcome.ok).toBe(false);
    expect(outcome.message).toMatch(/gate is ERROR/);
    expect(mutating(calls)).toEqual([]);
  });

  it("refuses a rejected repair even though it has a PR", async () => {
    const { reviewer: r, calls, gates } = reviewer();
    const outcome = await r.review("approve", NIGHT, "odrepo", {});
    expect(outcome.ok).toBe(false);
    expect(outcome.message).toContain("Fix rejected");
    expect(outcome.message).not.toContain("repair-rejected");
    expect(gates).toEqual([]);
    expect(mutating(calls)).toEqual([]);
  });

  it("refuses a case without a PR and an unknown case", async () => {
    const { reviewer: r } = reviewer();
    expect((await r.review("approve", NIGHT, "localonly", {})).message).toMatch(/no pull request/);
    expect((await r.review("approve", NIGHT, "nope", {})).message).toMatch(/no case record/);
  });

  it("refuses when the PR's head moved since the recorded gate passed", async () => {
    const moved = fakeGh("OPEN", "0123456789abcdef0123456789abcdef01234567");
    const { reviewer: r, gates } = reviewer({ gh: moved.gh });
    const outcome = await r.review("approve", NIGHT, "mdutils", {});
    expect(outcome).toMatchObject({ ok: false, message: "PR #42 changed since SonarQube passed it; wait for the new analysis." });
    expect(moved.calls).toContainEqual(["pr", "view", "42", "--repo", MDUTILS_TARGET.repo, "--json", "headRefOid"]);
    expect(gates).toEqual([]);
    expect(mutating(moved.calls)).toEqual([]);
  });

  it("refuses when the head is only a prefix of the passed commit", async () => {
    const short = fakeGh("OPEN", PASSED_SHA.slice(0, 7));
    const { reviewer: r } = reviewer({ gh: short.gh });
    expect((await r.review("approve", NIGHT, "mdutils", {})).message).toMatch(/changed since SonarQube passed it/);
    expect(mutating(short.calls)).toEqual([]);
  });

  it("merges when the head is the passed commit (any case) and its gate is OK", async () => {
    const same = fakeGh("OPEN", PASSED_SHA.toUpperCase());
    const { reviewer: r, gateShas } = reviewer({ gh: same.gh });
    const outcome = await r.review("approve", NIGHT, "mdutils", {});
    expect(outcome).toMatchObject({ ok: true });
    expect(gateShas).toEqual([PASSED_SHA.toUpperCase()]);
    expect(mutating(same.calls)).toEqual([["pr", "merge", "42", "--repo", "prx-my/mdutils-mafia", "--squash"]]);
  });

  it("does not merge twice", async () => {
    const { gh, calls } = fakeGh("MERGED");
    const { reviewer: r } = reviewer({ gh });
    const outcome = await r.review("approve", NIGHT, "mdutils", {});
    expect(outcome).toMatchObject({ ok: true });
    expect(outcome.message).toMatch(/already merged/);
    expect(mutating(calls)).toEqual([]);
  });
});

describe("reject", () => {
  it("closes the PR with the reason", async () => {
    const { reviewer: r, calls } = reviewer();
    const outcome = await r.review("reject", NIGHT, "odrepo", { reason: "fixture should own the tmpdir", by: "prakhar" });
    expect(outcome.ok).toBe(true);
    expect(mutating(calls)).toEqual([
      ["pr", "close", "7", "--repo", "prx-my/odrepo-mafia", "--comment", "Rejected by prakhar in the morning review: fixture should own the tmpdir"],
    ]);
  });

  it("needs a reason", async () => {
    const { reviewer: r, calls } = reviewer();
    expect((await r.review("reject", NIGHT, "mdutils", { reason: "  " })).message).toMatch(/reason/);
    expect(calls).toEqual([]);
  });

  it("refuses a PR that is already merged", async () => {
    const { gh, calls } = fakeGh("MERGED");
    const { reviewer: r } = reviewer({ gh });
    expect((await r.review("reject", NIGHT, "mdutils", { reason: "x" })).ok).toBe(false);
    expect(mutating(calls)).toEqual([]);
  });
});

describe("evidence", () => {
  it("points at the case's evidence page", async () => {
    const { reviewer: r } = reviewer();
    const outcome = await r.review("evidence", NIGHT, "mdutils", {});
    expect(outcome).toMatchObject({ ok: true, evidencePath: join(dir, "runs", NIGHT, "cases", "mdutils.html") });
    expect(outcome.message).toContain("Fix approved by SonarQube");
    expect(outcome.evidence?.case.caseId).toBe("mdutils");
    expect(outcome.evidence?.pageUrl).toBeUndefined();
  });
});

describe("nightIsOpen", () => {
  const paths = () => ({ stateDir: join(dir, "state"), runsDir: join(dir, "runs") });

  it("is open until the night loop has finished", async () => {
    const log = nightLog();
    for (const line of log.slice(0, -1)) appendRecord(join(dir, "runs", `${NIGHT}.jsonl`), line);
    expect(await nightIsOpen(paths(), NIGHT)).toBe(true);
    appendRecord(join(dir, "runs", `${NIGHT}.jsonl`), log.at(-1));
    expect(await nightIsOpen(paths(), NIGHT)).toBe(false);
  });

  it("is open when a later night loop started again after a restart", async () => {
    for (const line of [...nightLog(), { at: "x", event: "night-started" }]) appendRecord(join(dir, "runs", `${NIGHT}.jsonl`), line);
    expect(await nightIsOpen(paths(), NIGHT)).toBe(true);
  });

  it("is closed once the loop finished, even when a case run ended failed", async () => {
    const night = new Night(paths(), { sandbox: fakeOdrepo({ failAfter: 3 }).sandbox, model: { env: {} } });
    const failed = await night.start({ caseId: "pingouin", repo: "file:///fixtures/odrepo", commit: "abc123", python: "3.12", mode: "investigate", night: NIGHT });
    expect(failed.status).toBe("failed");
    for (const line of nightLog()) appendRecord(join(dir, "runs", `${NIGHT}.jsonl`), line);
    expect(await nightIsOpen(paths(), NIGHT)).toBe(false);
  });

  it("is open when the night has no log at all", async () => {
    expect(await nightIsOpen(paths(), NIGHT)).toBe(true);
  });
});
