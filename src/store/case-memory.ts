import { join } from "node:path";
import { FileMemoryStore, type MemoryRecord } from "@future-agi/omega-memory";
import { scanSecretsAndPii } from "@future-agi/omega-memory/guards";
import type { LeakClass } from "../agents/doctor.js";
import type { GateStatus } from "../judge/sonar.js";
import { byCodeUnits } from "../strings.js";

/** The SonarQube gate a case's fix met; `none` when the repo has no gate (or no fix reached one). */
export type CaseGate = GateStatus | "none";

/** What one solved case proved, as case memory keeps it. */
export interface CaseFact {
  /** The night (YYYY-MM-DD) that proved it. */
  night: string;
  commit: string;
  victim: string;
  culprits: string[];
  /** The leak class, or `unclassified` when no model classified it. */
  leak: LeakClass | "unclassified";
  verdict: string;
  gate: CaseGate;
  pr?: string;
}

/** A recalled case: the newest record for one victim. */
export interface KnownCase extends CaseFact {
  id: string;
  recordedAt: string;
}

/** The tag every case record carries. */
export const CASE_TAG = "mafia-ci:case";

/** Verdicts that prove something and so are remembered; open, skipped, brittle and no-victim cases are not. */
export function provesSomething(verdict: string): boolean {
  return (
    verdict === "proven" ||
    verdict === "repaired" ||
    verdict.startsWith("verified-locally") ||
    verdict.startsWith("repair-rejected")
  );
}

/** The repo's case-memory scope: `<owner>/<repo>` of its URL (or the last path part of anything else). */
export function workspaceIdOf(repo: string): string {
  const parts = repo
    .trim()
    .split(/[/:]/)
    .filter((part) => part.length > 0);
  const last = parts.length - 1;
  if (last >= 0) parts[last] = (parts[last] as string).replace(/\.git$/, "");
  return parts.slice(-2).join("/") || repo;
}

const LEAK_PHRASES: Readonly<Record<CaseFact["leak"], string>> = {
  cwd: " by leaving the working directory changed (cwd)",
  env: " by leaving environment variables changed (env)",
  mock: " by leaving a patch in place (mock)",
  global: " by leaving module or class state changed (global)",
  time: " by leaving the clock frozen or changed (time)",
  file: " by leaving files added or removed (file)",
  other: " through other shared state (other)",
  unclassified: "",
};

function outcomeOf(fact: CaseFact): string {
  if (fact.verdict === "repaired") return "Fix approved by SonarQube.";
  if (fact.verdict.startsWith("verified-locally")) return "Fix verified locally; no SonarQube gate.";
  if (fact.verdict.startsWith("repair-rejected")) {
    return fact.gate === "ERROR"
      ? "Fix rejected by the SonarQube gate."
      : `Fix rejected (${fact.verdict.slice("repair-rejected:".length) || "no reason"}).`;
  }
  return "Proven; no fix yet.";
}

/** The record's one plain sentence, e.g. "a breaks b by leaving the working directory changed (cwd). Fix approved by SonarQube." */
export function caseSentence(fact: CaseFact): string {
  const verb = fact.culprits.length === 1 ? "breaks" : "break";
  return `${fact.culprits.join(" and ")} ${verb} ${fact.victim}${LEAK_PHRASES[fact.leak]} at ${fact.commit.slice(0, 12)}. ${outcomeOf(fact)}`;
}

const sameSet = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && [...a].sort(byCodeUnits).join("\n") === [...b].sort(byCodeUnits).join("\n");

function factOf(record: MemoryRecord): KnownCase | undefined {
  const m = record.metadata as Partial<Record<keyof CaseFact, unknown>> | undefined;
  if (!m || typeof m.victim !== "string" || !Array.isArray(m.culprits)) return undefined;
  return {
    id: record.id,
    recordedAt: record.createdAt,
    night: String(m.night),
    commit: String(m.commit),
    victim: m.victim,
    culprits: m.culprits.map(String),
    leak: m.leak as CaseFact["leak"],
    verdict: String(m.verdict),
    gate: m.gate as CaseGate,
    ...(typeof m.pr === "string" ? { pr: m.pr } : {}),
  };
}

/**
 * The Detective's memory of solved cases: an omega-memory `FileMemoryStore` under
 * `<stateDir>/case-memory/`, one curated record per case with a verdict that proves something.
 * Every record is `workspace`-scoped to its repo (`<owner>/<repo>`), so one repo's cases never
 * reach another's. Recalled cases are hints for tonight's experiments, never verdicts.
 */
export class CaseMemory {
  private readonly store: FileMemoryStore;

  constructor(
    stateDir: string,
    private readonly log: (line: string) => void = (line) => console.error(line),
  ) {
    this.store = new FileMemoryStore(join(stateDir, "case-memory", "memory.json"));
  }

  /**
   * Writes one record for a case that proved something; nothing for any other verdict, for a
   * record already written (a resumed case), or for one the write guard flags (one log line).
   * A different culprit than the victim's last record gets a `contradicts` link to that record.
   */
  async remember(repo: string, fact: CaseFact): Promise<MemoryRecord | undefined> {
    if (!provesSomething(fact.verdict) || fact.culprits.length === 0) return undefined;
    const workspaceId = workspaceIdOf(repo);
    const content = caseSentence(fact);
    const metadata = {
      night: fact.night,
      commit: fact.commit,
      victim: fact.victim,
      culprits: fact.culprits,
      leak: fact.leak,
      verdict: fact.verdict,
      gate: fact.gate,
      ...(fact.pr ? { pr: fact.pr } : {}),
    };
    const findings = scanSecretsAndPii(`${content}\n${JSON.stringify(metadata)}`);
    if (findings.length > 0) {
      this.log(`case memory: record refused by the write guard (${[...new Set(findings.map((f) => f.detector))].join(", ")})`);
      return undefined;
    }

    const prior = (await this.records(workspaceId)).filter((c) => c.victim === fact.victim);
    const latest = newest(prior);
    const same = prior.find(
      (c) =>
        c.night === fact.night &&
        c.commit === fact.commit &&
        c.verdict === fact.verdict &&
        c.gate === fact.gate &&
        c.pr === fact.pr &&
        sameSet(c.culprits, fact.culprits),
    );
    if (same) return undefined;

    const record = await this.store.put({
      scope: "workspace",
      workspaceId,
      kind: "episodic",
      content,
      tags: [CASE_TAG, `verdict:${fact.verdict}`, `gate:${fact.gate}`, `leak:${fact.leak}`, `night:${fact.night}`],
      importance: 0.8,
      metadata,
    });
    if (latest && !sameSet(latest.culprits, fact.culprits)) {
      await this.store.createLink({
        sourceId: record.id,
        targetId: latest.id,
        kind: "contradicts",
        label: "a later night proved a different culprit",
      });
    }
    return record;
  }

  /** The repo's known cases: per victim, the newest record that no later one contradicts. */
  async recall(repo: string): Promise<KnownCase[]> {
    const cases = await this.records(workspaceIdOf(repo));
    const contradicted = new Set(
      (await this.store.listLinks()).filter((link) => link.kind === "contradicts").map((link) => link.targetId),
    );
    const victims = [...new Set(cases.map((c) => c.victim))].sort(byCodeUnits);
    return victims.map((victim) => {
      const mine = cases.filter((c) => c.victim === victim);
      const current = mine.filter((c) => !contradicted.has(c.id));
      return newest(current.length ? current : mine) as KnownCase;
    });
  }

  /** The repo's case records, oldest first. */
  private async records(workspaceId: string): Promise<KnownCase[]> {
    const records = await this.store.list("workspace", { identity: { workspaceId } });
    return records
      .filter((r) => r.workspaceId === workspaceId && r.tags.includes(CASE_TAG))
      .map(factOf)
      .filter((c): c is KnownCase => c !== undefined);
  }
}

/** The newest case: the latest `recordedAt`, the later one in the list on a tie. */
function newest(cases: readonly KnownCase[]): KnownCase | undefined {
  let best: KnownCase | undefined;
  for (const c of cases) if (!best || c.recordedAt >= best.recordedAt) best = c;
  return best;
}
