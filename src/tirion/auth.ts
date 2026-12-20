import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { bin } from "../bin.js";
import { tirionEnv } from "./worker.js";

const execFileAsync = promisify(execFile);

/** The repair skip reason when Tirion has no provider that can send. */
export const SKIPPED_TIRION_NOT_SIGNED_IN = "skipped: tirion not signed in";

/** Runs `tirion auth status --json` and resolves to its stdout. */
export type AuthStatusRun = () => Promise<string>;

/**
 * The real status run, with the same scrubbed environment as the repair run (`tirionEnv()`), so an
 * ANTHROPIC_API_KEY loaded from `.env` cannot report a provider the repair run will not have.
 */
export function authStatusRunner(tirionBin?: string): AuthStatusRun {
  return async () =>
    (
      await execFileAsync(tirionBin ?? bin("tirion"), ["auth", "status", "--json"], {
        timeout: 30_000,
        maxBuffer: 4 * 1024 * 1024,
        env: tirionEnv(),
      })
    ).stdout;
}

const runAuthStatus: AuthStatusRun = authStatusRunner();

/**
 * The first provider `tirion auth status --json` reports with status `ok` (one that can send,
 * e.g. `claude-plan` on a Claude plan), else undefined. Malformed output counts as none.
 */
export function readyProvider(statusJson: string): string | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(statusJson);
  } catch {
    return undefined;
  }
  const statuses = (parsed as { data?: { statuses?: unknown } } | null)?.data?.statuses;
  if (!Array.isArray(statuses)) return undefined;
  for (const entry of statuses) {
    const { provider, status } = (entry ?? {}) as { provider?: unknown; status?: unknown };
    if (status === "ok" && typeof provider === "string") return provider;
  }
  return undefined;
}

/** The provider Tirion can send with, or undefined when it is not signed in or cannot be run. */
export async function tirionSignedIn(run: AuthStatusRun = runAuthStatus): Promise<string | undefined> {
  try {
    return readyProvider(await run());
  } catch {
    return undefined;
  }
}

/**
 * Whether the Doctor may run: `MAFIA_REPAIR=on` forces it, otherwise Tirion must report a provider
 * that can send. Tirion authenticates on its own (e.g. a Claude plan); no `ANTHROPIC_API_KEY` is needed.
 */
export async function repairReady(
  env: Readonly<Record<string, string | undefined>>,
  signedIn: () => Promise<string | undefined> = () => tirionSignedIn(),
): Promise<boolean> {
  if (env.MAFIA_REPAIR?.trim().toLowerCase() === "on") return true;
  return (await signedIn()) !== undefined;
}
