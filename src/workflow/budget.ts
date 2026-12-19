import type { ModelDeps } from "../agents/crew.js";
import { appendRecord, readRecords } from "../store/records.js";

/** The shared Omega spend cap for one night (plan budget, spec §13.8). */
export const NIGHT_CAP_USD = 15;

interface SpendRecord {
  night: string;
  key: string;
  usd: number;
  what: string;
  at: string;
}

/**
 * The night's model spend: an append-only JSONL of recorded costs (model runs and Tirion
 * sessions), summed per night. Once the total reaches the cap, model calls stop and the
 * agents take their deterministic defaults; experiments and other deterministic paths go on.
 * A key is counted once, so a reconciled effect re-reported after a restart is not charged twice.
 */
export class NightBudget {
  private readonly keys = new Set<string>();
  private total = 0;

  constructor(
    private readonly file: string,
    readonly night: string,
    readonly capUsd = NIGHT_CAP_USD,
  ) {
    for (const record of readRecords(file) as SpendRecord[]) this.apply(record);
  }

  spent(): number {
    return this.total;
  }

  exhausted(): boolean {
    return this.total >= this.capUsd;
  }

  /** Records `usd` under `key` (once per key); zero and negative costs are ignored. */
  record(key: string, usd: number, what: string): void {
    if (!(usd > 0) || this.keys.has(key)) return;
    const record: SpendRecord = { night: this.night, key, usd, what, at: new Date().toISOString() };
    appendRecord(this.file, record);
    this.apply(record);
  }

  /** The model deps to use now: unchanged under the cap, else no provider and no key. */
  modelDeps(base: ModelDeps): ModelDeps {
    return this.exhausted() ? { env: {} } : base;
  }

  private apply(record: SpendRecord): void {
    if (record.night !== this.night || this.keys.has(record.key)) return;
    this.keys.add(record.key);
    this.total += record.usd;
  }
}
