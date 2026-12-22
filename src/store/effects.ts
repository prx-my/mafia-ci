import { appendRecord, readRecords } from "./records.js";

export type EffectKind = "tirion" | "push" | "pr" | "sonar" | "comment";
export type EffectState = "none" | "begun" | "complete";

type EffectRecord =
  | { id: string; event: "begin"; kind: EffectKind; data: object }
  | { id: string; event: "complete"; result: object };

interface EffectEntry {
  kind: EffectKind;
  state: Exclude<EffectState, "none">;
  data: object;
  result?: object;
}

/**
 * Append-only JSONL journal of external effects. `begin` is persisted before
 * the effect and `complete` after it, so a restart can tell an uncertain
 * (`begun`) effect from a finished one and reconcile before retrying.
 * Beginning an already begun effect again is allowed (a retry after
 * reconciliation found nothing); beginning a complete one is not.
 */
export class EffectJournal {
  private readonly entries = new Map<string, EffectEntry>();

  constructor(private readonly file: string) {
    for (const record of readRecords(file) as EffectRecord[]) this.apply(record);
  }

  begin(id: string, kind: EffectKind, data: object): void {
    const entry = this.entries.get(id);
    if (entry?.state === "complete") throw new Error(`effect ${id} is already complete`);
    if (entry && entry.kind !== kind) throw new Error(`effect ${id} was begun as kind ${entry.kind}, not ${kind}`);
    this.write({ id, event: "begin", kind, data });
  }

  complete(id: string, result: object): void {
    const entry = this.entries.get(id);
    if (!entry) throw new Error(`effect ${id} was not begun`);
    if (entry.state === "complete") throw new Error(`effect ${id} is already complete`);
    this.write({ id, event: "complete", result });
  }

  state(id: string): EffectState {
    return this.entries.get(id)?.state ?? "none";
  }

  /** The data recorded by the latest `begin`, or undefined if never begun. */
  data(id: string): object | undefined {
    return this.entries.get(id)?.data;
  }

  /** The result recorded by `complete`, or undefined if not complete. */
  result(id: string): object | undefined {
    return this.entries.get(id)?.result;
  }

  private write(record: EffectRecord): void {
    appendRecord(this.file, record);
    this.apply(record);
  }

  private apply(record: EffectRecord): void {
    if (record.event === "begin") {
      this.entries.set(record.id, { kind: record.kind, state: "begun", data: record.data });
      return;
    }
    const entry = this.entries.get(record.id);
    if (entry) this.entries.set(record.id, { ...entry, state: "complete", result: record.result });
  }
}
