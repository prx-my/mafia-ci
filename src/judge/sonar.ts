export type GateStatus = "OK" | "ERROR" | "NONE";

export interface SonarDeps {
  /** SonarQube Cloud token (default: SONAR_TOKEN). Public projects also answer without one. */
  token?: string;
  baseUrl?: string;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

/** Poll interval for the PR quality gate (plan, Task 9). */
export const GATE_POLL_MS = 20_000;
const DEFAULT_BASE_URL = "https://sonarcloud.io";

/** Whether two commit shas are the same commit: full, case-insensitive equality (a prefix never matches). */
export function sameSha(a: unknown, b: unknown): boolean {
  return typeof a === "string" && typeof b === "string" && a.length > 0 && a.toLowerCase() === b.toLowerCase();
}

/**
 * Polls `GET /api/project_pull_requests/list?project=…` every 20 s until the
 * analysis of PR `prNumber` is for commit `sha` and its gate is OK or ERROR.
 * The gate is read from that same entry, so it always belongs to that commit.
 * A missing PR entry, an analysis of another commit (an older push), a gate
 * that is not OK/ERROR yet, a server error or a network error counts as
 * pending. Returns "NONE" when no result arrives within `timeoutMs`. An
 * authorisation failure throws: a misconfigured token must not look like a
 * gate result.
 */
export async function waitForGate(
  projectKey: string,
  prNumber: number,
  sha: string,
  timeoutMs = 900_000,
  deps: SonarDeps = {},
): Promise<GateStatus> {
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const deadline = now() + timeoutMs;
  for (;;) {
    const status = await gateStatus(projectKey, prNumber, sha, deps);
    if (status !== "NONE") return status;
    if (now() + GATE_POLL_MS > deadline) return "NONE";
    await sleep(GATE_POLL_MS);
  }
}

interface PullRequestEntry {
  key?: unknown;
  commit?: { sha?: unknown };
  status?: { qualityGateStatus?: unknown };
}

async function gateStatus(projectKey: string, prNumber: number, sha: string, deps: SonarDeps): Promise<GateStatus> {
  const doFetch = deps.fetch ?? fetch;
  const token = deps.token ?? process.env.SONAR_TOKEN;
  const query = new URLSearchParams({ project: projectKey });
  const url = `${deps.baseUrl ?? DEFAULT_BASE_URL}/api/project_pull_requests/list?${query.toString()}`;
  let res: Response;
  try {
    res = await doFetch(url, token ? { headers: { Authorization: `Bearer ${token}` } } : {});
  } catch {
    return "NONE";
  }
  if (res.status === 401 || res.status === 403) {
    throw new Error(`SonarQube refused the gate query for ${projectKey} (HTTP ${res.status})`);
  }
  if (!res.ok) return "NONE";
  try {
    const body = (await res.json()) as { pullRequests?: unknown };
    const entries = Array.isArray(body.pullRequests) ? (body.pullRequests as (PullRequestEntry | null)[]) : [];
    const entry = entries.find((pr) => pr !== null && typeof pr === "object" && String(pr.key) === String(prNumber));
    if (!entry || !sameSha(entry.commit?.sha, sha)) return "NONE";
    const status = entry.status?.qualityGateStatus;
    return status === "OK" || status === "ERROR" ? status : "NONE";
  } catch {
    return "NONE";
  }
}
