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

/**
 * Polls `GET /api/qualitygates/project_status?projectKey=…&pullRequest=…`
 * every 20 s until the gate is OK or ERROR. A missing analysis (404, NONE),
 * a server error or a network error counts as pending. Returns "NONE" when
 * no result arrives within `timeoutMs`. An authorisation failure throws: a
 * misconfigured token must not look like a gate result.
 */
export async function waitForGate(
  projectKey: string,
  prNumber: number,
  timeoutMs = 900_000,
  deps: SonarDeps = {},
): Promise<GateStatus> {
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const deadline = now() + timeoutMs;
  for (;;) {
    const status = await gateStatus(projectKey, prNumber, deps);
    if (status !== "NONE") return status;
    if (now() + GATE_POLL_MS > deadline) return "NONE";
    await sleep(GATE_POLL_MS);
  }
}

async function gateStatus(projectKey: string, prNumber: number, deps: SonarDeps): Promise<GateStatus> {
  const doFetch = deps.fetch ?? fetch;
  const token = deps.token ?? process.env.SONAR_TOKEN;
  const query = new URLSearchParams({ projectKey, pullRequest: String(prNumber) });
  const url = `${deps.baseUrl ?? DEFAULT_BASE_URL}/api/qualitygates/project_status?${query.toString()}`;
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
    const body = (await res.json()) as { projectStatus?: { status?: unknown } };
    const status = body.projectStatus?.status;
    return status === "OK" || status === "ERROR" ? status : "NONE";
  } catch {
    return "NONE";
  }
}
