import { createHash } from "node:crypto";
import { appendRecord, readRecords } from "./records.js";

export type Outcome = "passed" | "failed" | "error" | "skipped" | "timeout";

export interface ExperimentSpec {
  repo: string;
  commit: string;
  patchHash: string | "none";
  order: string[];
  envHash: string;
  replicate: number;
}

export interface ExperimentResult {
  outcomes: Record<string, Outcome>;
  durationMs: number;
  logPath: string;
  /** When a test ended `error`: the container output's last lines (stdout and stderr). */
  errorTail?: string;
}

interface ExperimentRecord {
  key: string;
  spec: ExperimentSpec;
  result: ExperimentResult;
}

/** JSON with object keys sorted at every level; array order is kept. */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

/** sha256 (hex) of the spec's canonical JSON. */
export function experimentKey(spec: ExperimentSpec): string {
  return createHash("sha256").update(canonicalJson(spec)).digest("hex");
}

/**
 * Append-only JSONL of experiment facts with an in-memory index rebuilt on
 * load. The first record for a key is the fact; any later record for the same
 * key is counted as `repeated`, which must stay 0.
 */
export class ExperimentStore {
  private readonly index = new Map<string, ExperimentResult>();
  private repeated = 0;

  constructor(private readonly file: string) {
    for (const record of readRecords(file) as ExperimentRecord[]) this.remember(record.key, record.result);
  }

  get(key: string): ExperimentResult | undefined {
    return this.index.get(key);
  }

  put(key: string, spec: ExperimentSpec, result: ExperimentResult): void {
    const record: ExperimentRecord = { key, spec, result };
    appendRecord(this.file, record);
    this.remember(key, result);
  }

  counters(): { completed: number; repeated: number } {
    return { completed: this.index.size, repeated: this.repeated };
  }

  private remember(key: string, result: ExperimentResult): void {
    if (this.index.has(key)) this.repeated += 1;
    else this.index.set(key, result);
  }
}

const inFlight = new WeakMap<ExperimentStore, Map<string, Promise<ExperimentResult>>>();

/**
 * Serves the experiment from the store if its key exists; otherwise runs it
 * once and stores the result. Concurrent calls for the same key share one run.
 * A failed run stores nothing.
 */
export async function runOrServe(
  store: ExperimentStore,
  spec: ExperimentSpec,
  run: (s: ExperimentSpec) => Promise<ExperimentResult>,
): Promise<ExperimentResult> {
  const key = experimentKey(spec);
  const stored = store.get(key);
  if (stored) return stored;

  let pending = inFlight.get(store);
  if (!pending) {
    pending = new Map();
    inFlight.set(store, pending);
  }
  const running = pending.get(key);
  if (running) return running;

  const promise = (async () => {
    try {
      const result = await run(spec);
      store.put(key, spec, result);
      return result;
    } finally {
      pending.delete(key);
    }
  })();
  pending.set(key, promise);
  return promise;
}
