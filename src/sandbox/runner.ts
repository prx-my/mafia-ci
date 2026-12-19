import { createHash, randomUUID } from "node:crypto";
import { execFile, spawn } from "node:child_process";
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { bin } from "../bin.js";
import type { ExperimentResult, Outcome } from "../store/experiments.js";

const execFileAsync = promisify(execFile);

/** Per-experiment timeout (plan defaults). */
export const RUN_TIMEOUT_MS = 120_000;
/** Per-repo install timeout. */
export const INSTALL_TIMEOUT_MS = 300_000;
/** Inside the container, the workdir is mounted here. */
const MOUNT = "/work";
const VENV_PYTHON = `${MOUNT}/.venv/bin/python`;
/** Written after a successful install; its content is the image it was installed with. */
const INSTALL_MARKER = join(".mafia", "install-ok");
const OUTCOMES: ReadonlySet<string> = new Set(["passed", "failed", "error", "skipped", "timeout"]);
/** After `docker kill`, how long to wait for the client before forcing it down. */
const KILL_GRACE_MS = 15_000;

export interface PreparedRepo {
  workdir: string;
  image: string;
  installOk: boolean;
  reason?: string;
}

/** Where case workdirs live. Colima shares only the home directory, hence the default. */
export function workRoot(): string {
  return process.env.MAFIA_WORK_ROOT || join(homedir(), ".mafia-ci", "work");
}

/** `<repo name>-<url hash>-<commit>-py<python>`: one workdir (and venv) per repo, commit and Python. */
export function workdirName(url: string, commit: string, python: string): string {
  const name = basename(trimTrailingSlashes(url)).replace(/\.git$/, "").replace(/[^A-Za-z0-9._-]/g, "_") || "repo";
  const urlHash = createHash("sha256").update(url).digest("hex").slice(0, 8);
  return `${name}-${urlHash}-${commit.slice(0, 12)}-py${python}`;
}

function trimTrailingSlashes(text: string): string {
  let end = text.length;
  while (end > 0 && text[end - 1] === "/") end--;
  return text.slice(0, end);
}

/** Plain UTF-16 code unit order, the order `Array.prototype.sort()` uses by default. */
function byCodeUnits(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

/** The top-level `requirements*.txt` files among a repo's entries, in code unit order. */
export function requirementsFiles(entries: string[]): string[] {
  return entries.filter((f) => /^requirements.*\.txt$/.test(f)).sort(byCodeUnits);
}

/** Parses the plugin's JSONL results. A later line for a node id wins; a truncated line is skipped. */
export function parseResultLines(text: string): Record<string, Outcome> {
  const outcomes: Record<string, Outcome> = {};
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      const rec = JSON.parse(line) as { nodeid?: unknown; outcome?: unknown };
      if (typeof rec.nodeid === "string" && typeof rec.outcome === "string" && OUTCOMES.has(rec.outcome)) {
        outcomes[rec.nodeid] = rec.outcome as Outcome;
      }
    } catch {
      // a partial last line from a killed run
    }
  }
  return outcomes;
}

/**
 * One outcome per id in the order, in order. A test with no report is `timeout` if the
 * run was killed, otherwise `error` (it was not collected, or the run died).
 */
export function finalOutcomes(order: string[], recorded: Record<string, Outcome>, timedOut: boolean): Record<string, Outcome> {
  const outcomes: Record<string, Outcome> = {};
  for (const id of order) outcomes[id] = recorded[id] ?? (timedOut ? "timeout" : "error");
  return outcomes;
}

/** The pytest command for one ordered run; `runDir` is the run's directory inside the container. */
export function pytestRunArgs(order: string[], runDir: string): string[] {
  const files = [...new Set(order.map((id) => id.split("::")[0] ?? id))];
  return [
    VENV_PYTHON, "-m", "pytest",
    "-p", "mafia_runner", "-p", "no:randomly", "-p", "no:cacheprovider",
    "-q", `--rootdir=${MOUNT}`, "--continue-on-collection-errors",
    "--mafia-order", `${runDir}/order.json`,
    "--mafia-result", `${runDir}/result.jsonl`,
    ...files,
  ];
}

/** The install command: `uv venv`, then `uv pip install` of the package (if it is one), pytest and requirements files. */
export function installArgs(repo: { installable: boolean; requirements: string[] }): string[] {
  const script =
    `uv venv --quiet --python /usr/local/bin/python3 ${MOUNT}/.venv && ` +
    `uv pip install --quiet --python ${VENV_PYTHON} "$@"`;
  const packages = [
    ...(repo.installable ? ["-e", "."] : []),
    "pytest",
    ...repo.requirements.flatMap((file) => ["-r", file]),
  ];
  return ["sh", "-ec", script, "sh", ...packages];
}

/**
 * Clones `url` at `commit` into the work root, builds or reuses `mafia-py:<python>`, and
 * installs the repo into `<workdir>/.venv` inside the container (network on, 300 s limit).
 * A workdir already installed at this commit with this image is reused as is.
 */
export async function prepareRepo(url: string, commit: string, python: string): Promise<PreparedRepo> {
  if (!/^\d+\.\d+$/.test(python)) throw new Error(`unsupported python version: ${python}`);
  const image = `mafia-py:${python}`;
  const workdir = join(workRoot(), workdirName(url, commit, python));
  await ensureImage(image, python);

  const marker = join(workdir, INSTALL_MARKER);
  if (existsSync(marker) && readFileSync(marker, "utf8") === image && (await headIs(workdir, commit))) {
    return { workdir, image, installOk: true };
  }

  rmSync(workdir, { recursive: true, force: true });
  mkdirSync(dirname(workdir), { recursive: true });
  try {
    await execFileAsync(bin("git"), ["clone", "--quiet", "--no-checkout", url, workdir], { maxBuffer: 16 * 1024 * 1024 });
    await execFileAsync(bin("git"), ["-C", workdir, "-c", "advice.detachedHead=false", "checkout", "--quiet", "--detach", commit]);
  } catch (err) {
    return { workdir, image, installOk: false, reason: `clone failed: ${errorText(err)}` };
  }
  // Our own files never show up in the case's diffs.
  appendFileSync(join(workdir, ".git", "info", "exclude"), "\n.venv/\n.mafia/\n");
  mkdirSync(join(workdir, ".mafia"), { recursive: true });

  const entries = readdirSync(workdir);
  const installable = ["pyproject.toml", "setup.py", "setup.cfg"].some((f) => entries.includes(f));
  const requirements = requirementsFiles(entries);
  const logFile = join(workdir, ".mafia", "install.log");
  const run = await runContainer({
    image,
    workdir,
    network: true,
    timeoutMs: INSTALL_TIMEOUT_MS,
    logFile,
    command: installArgs({ installable, requirements }),
  });
  if (run.timedOut) {
    return { workdir, image, installOk: false, reason: `install timed out after ${INSTALL_TIMEOUT_MS / 1000} s` };
  }
  if (run.code !== 0) {
    return { workdir, image, installOk: false, reason: `install failed (exit ${run.code}): ${tail(logFile)}` };
  }
  writeFileSync(marker, image);
  return { workdir, image, installOk: true };
}

/**
 * Runs exactly `order`, in order, in a fresh container with no network that mounts only the
 * workdir. On timeout the container is killed; finished tests keep their outcomes and the
 * rest are `timeout`.
 */
export async function runOrder(workdir: string, image: string, order: string[], timeoutMs = RUN_TIMEOUT_MS): Promise<ExperimentResult> {
  const ids = [...new Set(order)];
  const runId = randomUUID();
  const hostRun = join(workdir, ".mafia", "runs", runId);
  mkdirSync(hostRun, { recursive: true });
  const logPath = join(hostRun, "log.txt");
  writeFileSync(join(hostRun, "order.json"), JSON.stringify(ids));
  const started = Date.now();
  if (ids.length === 0) {
    writeFileSync(logPath, "empty order: nothing to run\n");
    return { outcomes: {}, durationMs: 0, logPath };
  }
  const run = await runContainer({
    image,
    workdir,
    network: false,
    timeoutMs,
    logFile: logPath,
    command: pytestRunArgs(ids, `${MOUNT}/.mafia/runs/${runId}`),
  });
  const durationMs = Date.now() - started;
  failOnDockerError(run, logPath);
  const resultFile = join(hostRun, "result.jsonl");
  const recorded = existsSync(resultFile) ? parseResultLines(readFileSync(resultFile, "utf8")) : {};
  return { outcomes: finalOutcomes(ids, recorded, run.timedOut), durationMs, logPath };
}

/** Every test pytest collects (`pytest --collect-only -q`), as node ids. */
export async function listTests(workdir: string, image: string): Promise<string[]> {
  const runId = randomUUID();
  const hostRun = join(workdir, ".mafia", "runs", runId);
  mkdirSync(hostRun, { recursive: true });
  const logPath = join(hostRun, "log.txt");
  const run = await runContainer({
    image,
    workdir,
    network: false,
    timeoutMs: INSTALL_TIMEOUT_MS,
    logFile: logPath,
    command: [
      VENV_PYTHON, "-m", "pytest", "--collect-only", "-q",
      "-p", "mafia_runner", "-p", "no:randomly", "-p", "no:cacheprovider",
      `--rootdir=${MOUNT}`, "--mafia-collect", `${MOUNT}/.mafia/runs/${runId}/collected.json`,
    ],
  });
  if (run.timedOut) throw new Error(`test collection timed out; see ${logPath}`);
  failOnDockerError(run, logPath);
  const collected = join(hostRun, "collected.json");
  if (!existsSync(collected)) throw new Error(`test collection failed (exit ${run.code}): ${tail(logPath)}`);
  return JSON.parse(readFileSync(collected, "utf8")) as string[];
}

interface ContainerRun {
  code: number | null;
  timedOut: boolean;
}

interface ContainerSpec {
  image: string;
  workdir: string;
  network: boolean;
  timeoutMs: number;
  logFile: string;
  command: string[];
}

/** Runs one named, labelled container; on timeout kills and removes it. */
function runContainer(spec: ContainerSpec): Promise<ContainerRun> {
  if (spec.workdir.includes(",")) throw new Error(`workdir paths may not contain a comma: ${spec.workdir}`);
  const name = `mafia-${randomUUID()}`;
  const user = typeof process.getuid === "function" && typeof process.getgid === "function"
    ? ["--user", `${process.getuid()}:${process.getgid()}`]
    : [];
  const args = [
    "run", "--rm", "--name", name,
    "--label", `mafia-ci.workdir=${spec.workdir}`,
    "--network", spec.network ? "bridge" : "none",
    "--mount", `type=bind,source=${spec.workdir},target=${MOUNT}`,
    "--workdir", MOUNT,
    ...user,
    "--env", "HOME=/tmp",
    spec.image,
    ...spec.command,
  ];
  const docker = bin("docker");
  const log = openSync(spec.logFile, "a");
  return new Promise<ContainerRun>((resolve, reject) => {
    const child = spawn(docker, args, { stdio: ["ignore", log, log] });
    let timedOut = false;
    let force: NodeJS.Timeout | undefined;
    const timer = setTimeout(() => {
      timedOut = true;
      void quietDocker(["kill", name]);
      force = setTimeout(() => {
        void quietDocker(["rm", "-f", name]).then(() => child.kill("SIGKILL"));
      }, KILL_GRACE_MS);
    }, spec.timeoutMs);
    let settled = false;
    const finish = (): boolean => {
      clearTimeout(timer);
      if (force) clearTimeout(force);
      if (settled) return false;
      settled = true;
      closeSync(log);
      return true;
    };
    child.on("error", (err) => {
      if (finish()) reject(err);
    });
    child.on("close", (code) => {
      if (!finish()) return;
      // The container may outlive its client if the kill raced its start.
      const cleanup = timedOut ? quietDocker(["rm", "-f", name]) : Promise.resolve();
      void cleanup.then(() => resolve({ code, timedOut }));
    });
  });
}

/** Runs a docker command and ignores its failure (e.g. "no such container"). */
async function quietDocker(args: string[]): Promise<void> {
  try {
    await execFileAsync(bin("docker"), args);
  } catch {
    // already gone
  }
}

/**
 * Exit 125 is Docker's own failure and 126/127 means the venv is missing: no test ran,
 * so recording outcomes would store a false fact.
 */
function failOnDockerError(run: ContainerRun, logPath: string): void {
  if (!run.timedOut && run.code !== null && run.code >= 125 && run.code <= 127) {
    throw new Error(`container failed to run (exit ${run.code}): ${tail(logPath)}`);
  }
}

async function ensureImage(image: string, python: string): Promise<void> {
  try {
    await execFileAsync(bin("docker"), ["image", "inspect", image]);
    return;
  } catch {
    // not built yet
  }
  const root = projectRoot();
  try {
    await execFileAsync(
      bin("docker"),
      ["build", "--quiet", "-t", image, "--build-arg", `PYTHON=${python}`, "-f", join(root, "docker", "Dockerfile"), join(root, "sandbox")],
      { maxBuffer: 16 * 1024 * 1024 },
    );
  } catch (err) {
    throw new Error(`building ${image} failed: ${errorText(err)}`, { cause: err });
  }
}

/** The directory holding docker/Dockerfile, found upwards from this module (src or dist). */
function projectRoot(): string {
  let dir = dirname(fileURLToPath(import.meta.url));
  while (!existsSync(join(dir, "docker", "Dockerfile"))) {
    const parent = dirname(dir);
    if (parent === dir) throw new Error("docker/Dockerfile not found above the runner module");
    dir = parent;
  }
  return dir;
}

async function headIs(workdir: string, commit: string): Promise<boolean> {
  try {
    const [head, want] = await Promise.all([
      execFileAsync(bin("git"), ["-C", workdir, "rev-parse", "HEAD"]),
      execFileAsync(bin("git"), ["-C", workdir, "rev-parse", "--verify", `${commit}^{commit}`]),
    ]);
    return head.stdout.trim() === want.stdout.trim();
  } catch {
    return false;
  }
}

function tail(file: string, lines = 20): string {
  try {
    return readFileSync(file, "utf8").trimEnd().split("\n").slice(-lines).join("\n");
  } catch {
    return "(no log)";
  }
}

function errorText(err: unknown): string {
  const e = err as { stderr?: unknown; message?: unknown };
  const text = typeof e.stderr === "string" && e.stderr.trim() ? e.stderr : String(e.message ?? err);
  return text.trim().split("\n").slice(-20).join("\n");
}
