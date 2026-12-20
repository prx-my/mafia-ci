import type { ExperimentResult, Outcome } from "../store/experiments.js";
import { ddmin } from "./minimise.js";

export type Verdict = "proven" | "inconclusive:not-OD" | "inconclusive:no-repro" | "brittle";

export interface EvidenceRow {
  label: "alone" | "culprit→victim" | "reverse" | "pair";
  order: string[];
  /** Victim failures over runs, e.g. "0/5 failed". */
  result: string;
}

export interface Investigation {
  verdict: Verdict;
  culprits: string[];
  accomplices: string[];
  evidence: EvidenceRow[];
  /** Distinct (order, replicate) experiments run. */
  experiments: number;
}

export type Exec = (order: string[], replicate: number) => Promise<ExperimentResult>;

/** Reproduction count N (plan defaults). */
const N = 5;

/** How many other prefix tests the accomplice scan samples when a known suspect already failed the victim. */
export const ACCOMPLICE_SAMPLE = 16;

export interface InvestigateOptions {
  /**
   * Culprits and accomplices already proven for other victims of the same case. Each one in the
   * prefix is tried as a pair with the victim first; if one alone fails it, ddmin is skipped.
   */
  known?: readonly string[];
  /** How many other prefix tests the shortcut's accomplice scan samples (default {@link ACCOMPLICE_SAMPLE}). */
  sample?: number;
  /**
   * Culprits recalled from case memory for this victim (an earlier night). A hint, never a
   * verdict: ddmin tests them first as one candidate set, and one that no longer fails the victim
   * tonight is ignored.
   */
  prior?: readonly string[];
}

/** At most `max` items of `items`, evenly spaced and in order (deterministic). */
export function evenSample<T>(items: readonly T[], max: number): T[] {
  if (items.length <= max) return [...items];
  if (max <= 0) return [];
  return Array.from({ length: max }, (_, i) => items[Math.floor((i * items.length) / max)] as T);
}

/** A victim outcome that counts as the victim failing. */
function isFailure(outcome: Outcome | undefined): boolean {
  return outcome === "failed" || outcome === "error";
}

/**
 * The Detective's deterministic experiments for one suspected victim:
 * alibi (victim alone, N replicates), repro (the failing order, N
 * replicates), ddmin over the tests before the victim, the reverse control
 * (victim then culprits), and pairs of every other prefix test with the
 * victim to find independent culprits (accomplices).
 *
 * With `known` suspects (culprits and accomplices already proven in this
 * case), each one in the prefix is first paired with the victim after the
 * alibi and repro. The first that fails the victim alone is the culprit: the
 * reverse control runs with it, ddmin is skipped, and the accomplice scan
 * covers only the other known suspects plus a capped sample of the rest.
 *
 * With `prior` culprits (recalled from an earlier night), ddmin tests them
 * first; they count only if they fail the victim again tonight.
 *
 * Every distinct (order, replicate) is run at most once; `exec` is expected
 * to go through the experiment store, so a re-run after a crash is served.
 */
export async function investigate(
  victim: string,
  failingOrder: string[],
  exec: Exec,
  options: InvestigateOptions = {},
): Promise<Investigation> {
  const at = failingOrder.indexOf(victim);
  if (at < 0) throw new Error(`investigate: the failing order does not contain the victim ${victim}`);
  const prefix = failingOrder.slice(0, at);

  const seen = new Map<string, Promise<ExperimentResult>>();
  const run = (order: string[], replicate: number): Promise<ExperimentResult> => {
    const key = JSON.stringify([order, replicate]);
    let result = seen.get(key);
    if (!result) {
      result = exec(order, replicate);
      seen.set(key, result);
    }
    return result;
  };
  const victimFails = async (order: string[], replicate: number) =>
    isFailure((await run(order, replicate)).outcomes[victim]);
  /** Runs `order` for replicates 0..N-1 in sequence and counts victim failures. */
  const replicated = async (order: string[]) => {
    let failures = 0;
    for (let replicate = 0; replicate < N; replicate++) if (await victimFails(order, replicate)) failures++;
    return failures;
  };

  const evidence: EvidenceRow[] = [];
  const done = (verdict: Verdict, culprits: string[] = [], accomplices: string[] = []): Investigation => ({
    verdict,
    culprits,
    accomplices,
    evidence,
    experiments: seen.size,
  });

  // Alibi: any failure alone means it is not order-dependent (Review Focus 4).
  const alone = [victim];
  const aloneFailures = await replicated(alone);
  evidence.push({ label: "alone", order: alone, result: `${aloneFailures}/${N} failed` });
  if (aloneFailures === N) return done("brittle");
  if (aloneFailures > 0) return done("inconclusive:not-OD");

  // Repro: the failing order must fail N/N.
  const reproFailures = await replicated(failingOrder);
  evidence.push({ label: "culprit→victim", order: failingOrder, result: `${reproFailures}/${N} failed` });
  if (reproFailures < N) return done("inconclusive:no-repro");

  // Known suspects of this case first: one pair each, in prefix order.
  const known = prefix.filter((test) => test !== victim && options.known?.includes(test));
  let shortcut: string | undefined;
  for (const test of known) {
    if (await victimFails([test, victim], 0)) {
      shortcut = test;
      break;
    }
  }

  let culprits: string[];
  if (shortcut !== undefined) {
    culprits = [shortcut];
  } else {
    // Minimise: ddmin needs the prefix alone (without later tests) to fail.
    const fails = (subset: string[]) => victimFails([...subset, victim], 0);
    if (!(await fails(prefix))) return done("inconclusive:no-repro");
    culprits = await ddmin(prefix, fails, options.prior);
  }
  evidence.push({ label: "culprit→victim", order: [...culprits, victim], result: "1/1 failed" });

  // Reverse control: the victim first, then the culprits; every test must pass.
  const reverse = [victim, ...culprits];
  const reverseResult = await run(reverse, 0);
  const reversePassed = reverse.every((test) => reverseResult.outcomes[test] === "passed");
  evidence.push({
    label: "reverse",
    order: reverse,
    result: `${isFailure(reverseResult.outcomes[victim]) ? 1 : 0}/1 failed`,
  });
  if (!reversePassed) return done("inconclusive:no-repro");

  // Accomplices: other prefix tests that fail the victim on their own. After a known-suspect
  // shortcut, only the known suspects and a capped sample of the rest are scanned.
  const others = prefix.filter((test) => !culprits.includes(test));
  const scan =
    shortcut === undefined
      ? others
      : (() => {
          const picked = new Set([
            ...known.filter((test) => test !== shortcut),
            ...evenSample(others.filter((test) => !known.includes(test)), options.sample ?? ACCOMPLICE_SAMPLE),
          ]);
          return others.filter((test) => picked.has(test));
        })();
  const accomplices: string[] = [];
  for (const test of scan) {
    const pair = [test, victim];
    if (await victimFails(pair, 0)) {
      accomplices.push(test);
      evidence.push({ label: "pair", order: pair, result: "1/1 failed" });
    }
  }

  return done("proven", culprits, accomplices);
}
