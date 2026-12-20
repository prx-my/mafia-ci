import { join } from "node:path";
import type { TraceSink } from "@future-agi/omega-core";
import { traced } from "@future-agi/omega-sdk";
import { appendRecord } from "../store/records.js";

/** `runs/<night>/trace.jsonl`: one omega-sdk span per line. */
export const tracePath = (runsDir: string, night: string) => join(runsDir, night, "trace.jsonl");

/** A trace sink that appends each span as a JSON line to `file` (omega-sdk ships no file sink). */
export function fileTraceSink(file: string): TraceSink {
  return { record: (event) => appendRecord(file, event) };
}

/** A span's outcome: plain values only, never the case state, the model deps or the environment. */
export type SpanOutcome = Record<string, string | number | boolean | null>;

/**
 * Runs `fn` as one `traced()` span named `name`. The span records only `input` (ids) and what
 * `outcome` makes of the result, so no model deps, env value or test output reaches the trace.
 */
export async function span<T>(
  name: string,
  input: SpanOutcome,
  fn: () => Promise<T>,
  outcome: (value: T) => SpanOutcome,
  kind: "chain" | "llm" = "chain",
): Promise<T> {
  let value: T | undefined;
  // The ids are the traced call's argument, so the span records them as its input.
  const run: (ids: SpanOutcome) => Promise<SpanOutcome> = async () => {
    value = await fn();
    return outcome(value);
  };
  await traced(run, { name, kind })(input);
  return value as T;
}

/** An agent's answer in a span: who decided, its action or leak class, and the cost. */
export function agentOutcome(value: { decision?: unknown; decidedBy?: string; leak?: string; costUsd: number }): SpanOutcome {
  const action = (value.decision as { action?: unknown } | undefined)?.action;
  return {
    ...(typeof action === "string" ? { action } : {}),
    ...(value.decidedBy ? { decidedBy: value.decidedBy } : {}),
    ...(value.leak ? { leak: value.leak } : {}),
    costUsd: value.costUsd,
  };
}
