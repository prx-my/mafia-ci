import { createHash, randomUUID } from "node:crypto";
import { execFile, spawn } from "node:child_process";
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { bin } from "../bin.js";
import type { ExperimentResult, Outcome } from "../store/experiments.js";
import { byCodeUnits, trimTrailingSlashes } from "../strings.js";
import { collectionFailureReason, isPytestExit } from "./collection.js";
import {
  DECLARING_FILES,
  declaredNames,
  declaredTestExtras,
  installMissingModules,
  testDepsFromLog,
  testDepsScript,
  testRequirementFiles,
  withMissingModules,
  type TestDeps,
} from "./test-deps.js";

const execFileAsync = promisify(execFile);

/** Per-experiment timeout (plan defaults). */
export const RUN_TIMEOUT_MS = 120_000;
/** Per-repo install timeout. */
export const INSTALL_TIMEOUT_MS = 300_000;
/** Inside the container, the workdir is mounted here. */
const MOUNT = "/work";
const VENV_PYTHON = `${MOUNT}/.venv/bin/python`;
/** The image's PYTHONPATH (docker/Dockerfile): where `mafia_runner.py` is installed. */
const RUNNER_PYTHONPATH = "/opt/mafia";
/** Written after a successful install; its content is the image it was installed with. */
const INSTALL_MARKER = join(".mafia", "install-ok");
const OUTCOMES: ReadonlySet<string> = new Set(["passed", "failed", "error", "skipped", "timeout"]);
/** After `docker kill`, how long to wait for the client before forcing it down. */
const KILL_GRACE_MS = 15_000;

/** What `listTests` collected, with notes for the case's evidence (e.g. a plugin fallback). */
export interface Collection {
  tests: string[];
  notes?: string[];
  /**
   * Set when pytest itself could not collect the suite (a property of the repo, e.g. a missing
   * test dependency): why, see {@link collectionFailureReason}. `tests` is then empty.
   */
  error?: string;
}

export interface PreparedRepo {
  workdir: string;
  image: string;
  installOk: boolean;
  reason?: string;
  /** For a package: the install step that worked, for the case evidence. */
  installStep?: InstallStep;
  /** The best-effort test dependency steps (extras, test requirements, pytest-cov), for the case evidence. */
  testDeps?: TestDeps;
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

/**
 * A monorepo case's subdirectory (e.g. apache/beam's `sdks/python`): a relative path inside the
 * repo, without a trailing slash. Throws for anything else.
 */
export function checkSubdir(subdir: string): string {
  const trimmed = trimTrailingSlashes(subdir);
  const segments = trimmed.split("/");
  if (!trimmed || !segments.every((segment) => /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(segment))) {
    throw new Error(`invalid subdir ${JSON.stringify(subdir)}: expected a relative path inside the repo, like "sdks/python"`);
  }
  return trimmed;
}

/** Where the install and pytest run inside the container: the mount, or its `subdir`. */
export function containerWorkdir(subdir: string | undefined): string {
  return subdir ? `${MOUNT}/${checkSubdir(subdir)}` : MOUNT;
}

/**
 * The pytest command for one ordered run; `runDir` is the run's directory inside the container.
 * Node ids stay relative to the repo root (`--rootdir`); from a `subdir`, files are named by their
 * path under the mount.
 */
export function pytestRunArgs(order: string[], runDir: string, subdir?: string, extra: readonly string[] = []): string[] {
  const files = [...new Set(order.map((id) => id.split("::")[0] ?? id))].map((file) => (subdir ? `${MOUNT}/${file}` : file));
  return [
    VENV_PYTHON, "-m", "pytest",
    "-p", "mafia_runner", "-p", "no:randomly", "-p", "no:cacheprovider",
    "-q", `--rootdir=${MOUNT}`, "--continue-on-collection-errors",
    "--mafia-order", `${runDir}/order.json`,
    "--mafia-result", `${runDir}/result.jsonl`,
    ...extra,
    ...files,
  ];
}

/**
 * How the repo got installed, tried in this order: the package editable, then non-editable (an old
 * build backend without `build_editable`, e.g. poetry's), then only pytest and the requirements
 * files with the package on PYTHONPATH at run time. A plain test folder has only the last step.
 */
export type InstallStep = "editable" | "non-editable" | "requirements-only";
const INSTALL_STEPS: readonly InstallStep[] = ["editable", "non-editable", "requirements-only"];
const INSTALL_STEP_OK = "[mafia-ci] install step ok: ";
/** Written after a successful install of a package; its content is the {@link InstallStep} that worked. */
const INSTALL_STEP_FILE = join(".mafia", "install-step");
/** Written after a successful install; the {@link TestDeps} as JSON. */
const TEST_DEPS_FILE = join(".mafia", "test-deps.json");

/**
 * The install command: `uv venv`, then `uv pip install` of pytest and the requirements files with
 * the package editable, else non-editable, else without the package (see {@link InstallStep}). It
 * logs `[mafia-ci] install step ok: <step>` for the step that worked. Then, best effort and never
 * failing the install, the test `extras` (installed the way the package was), the
 * `testRequirements` files and pytest-cov (see `testDepsScript`).
 */
export function installArgs(repo: { installable: boolean; requirements: string[]; extras?: string[]; testRequirements?: string[] }): string[] {
  const pip = `uv pip install --quiet --python ${VENV_PYTHON}`;
  const steps: [InstallStep, string][] = [
    ...(repo.installable ? ([["editable", "-e . "], ["non-editable", ". "]] as [InstallStep, string][]) : []),
    ["requirements-only", ""],
  ];
  const script = [
    `uv venv --quiet --python /usr/local/bin/python3 ${MOUNT}/.venv`,
    "ok=",
    ...steps.map(
      ([step, pkg]) =>
        `if [ -z "$ok" ]; then if ${pip} ${pkg}pytest "$@"; then ok=${step}; echo '${INSTALL_STEP_OK}${step}'; ` +
        `else echo '[mafia-ci] install step failed: ${step}'; fi; fi`,
    ),
    '[ -n "$ok" ] || exit 1',
    ...testDepsScript(VENV_PYTHON, { extras: repo.extras ?? [], files: repo.testRequirements ?? [] }),
    "exit 0",
  ].join("\n");
  return ["sh", "-ec", script, "sh", ...repo.requirements.flatMap((file) => ["-r", file])];
}

/** The install step the install log says worked, if any. */
export function installStepFromLog(log: string): InstallStep | undefined {
  const line = log.split("\n").find((l) => l.startsWith(INSTALL_STEP_OK));
  const step = line?.slice(INSTALL_STEP_OK.length).trim();
  return INSTALL_STEPS.find((s) => s === step);
}

/**
 * Env of the install container only (never a test run): a version for builds that read it from git
 * (setuptools-scm and hatch-vcs, pdm-backend), which a clone mounted into a container may not give.
 */
export const INSTALL_ONLY_ENV: readonly string[] = ["SETUPTOOLS_SCM_PRETEND_VERSION=0.0.0", "PDM_BUILD_SCM_VERSION=0.0.0"];

/** The install container's env: {@link INSTALL_ONLY_ENV}, plus a run's env for the install step once known. */
export function installContainerEnv(step?: InstallStep, subdir?: string): string[] {
  return [...INSTALL_ONLY_ENV, ...installEnv(step, subdir)];
}

/** The install marker's content: the image, the subdir, and the install generation. */
export function installMarker(image: string, subdir: string | undefined): string {
  // `test-deps`, `install-v2`: a workdir installed before those install changes is installed again.
  return [image, ...(subdir ? [subdir] : []), "test-deps", "install-v2"].join("\n");
}

/**
 * The sandbox image tag, `mafia-py:<python>-<8 hex>`: the hash of docker/Dockerfile and
 * sandbox/mafia_runner.py (the whole build context), so a changed image is built again.
 */
export function imageTag(python: string, dockerfile: string, runner: string): string {
  const hash = createHash("sha256").update(dockerfile).update("\0").update(runner).digest("hex").slice(0, 8);
  return `${imageAlias(python)}-${hash}`;
}

/** The unhashed tag, `mafia-py:<python>`, kept as an alias of the latest image built. */
const imageAlias = (python: string) => `mafia-py:${python}`;

/** Container env a run needs for the install step: the package on PYTHONPATH when it was not installed. */
export function installEnv(step: InstallStep | undefined, subdir: string | undefined): string[] {
  // `--env PYTHONPATH` replaces the image's, which holds our pytest plugin: keep it first.
  return step === "requirements-only" ? [`PYTHONPATH=${RUNNER_PYTHONPATH}:${containerWorkdir(subdir)}`] : [];
}

/** Lines of the container output an `error` outcome's result keeps. */
const ERROR_TAIL_LINES = 20;

/**
 * For a run where a test ended `error` (not collected, or pytest died before reporting): the
 * container output's last lines (stdout and stderr), so the record says why. Else undefined.
 */
export function errorTail(outcomes: Record<string, Outcome>, log: string): string | undefined {
  if (!Object.values(outcomes).includes("error")) return undefined;
  const text = log.trimEnd();
  return text.trim() ? text.split("\n").slice(-ERROR_TAIL_LINES).join("\n") : "(the container printed nothing)";
}

/** The case-evidence note saying which install step installed the package. */
export function installNote(step: InstallStep): string {
  if (step === "editable") return "install: editable (uv pip install -e .)";
  if (step === "non-editable") return "install: non-editable (uv pip install .), after the editable install failed";
  return "install: requirements files only, with the package on PYTHONPATH at run time, after the editable and non-editable installs failed";
}

/** The install step recorded in a prepared workdir, if a package was installed there. */
function recordedInstallStep(workdir: string): InstallStep | undefined {
  const step = readText(join(workdir, INSTALL_STEP_FILE)).trim();
  return INSTALL_STEPS.find((s) => s === step);
}

/** The test dependencies recorded in a prepared workdir, if any. */
function recordedTestDeps(workdir: string): TestDeps | undefined {
  try {
    return JSON.parse(readText(join(workdir, TEST_DEPS_FILE))) as TestDeps;
  } catch {
    return undefined;
  }
}

/** The entries of `dir`, or none if it is not a readable directory. */
function entriesOf(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

/** What pytest prints when a third-party plugin (an entry point) fails to import. */
const PLUGIN_LOAD_ERROR = "Error while loading plugin";
const AUTOLOAD_OFF = "PYTEST_DISABLE_PLUGIN_AUTOLOAD=1";
/**
 * With autoload off, ini `addopts` may name options of plugins that no longer load (pingouin's
 * setup.cfg has `--cov`), so the fallback clears them too.
 */
const CLEAR_ADDOPTS = ["-o", "addopts="];
/** Written once a run needed plugin autoload off; its content is the plugin error. */
const AUTOLOAD_OFF_MARKER = join(".mafia", "plugin-autoload-off");

/** The first line of `log` saying pytest could not load a plugin, if any. */
export function pluginLoadError(log: string): string | undefined {
  return log
    .split("\n")
    .map((line) => line.trim())
    .find((line) => line.includes(PLUGIN_LOAD_ERROR));
}

const fallbackNote = (error: string) =>
  `pytest plugin autoload disabled (${AUTOLOAD_OFF} and ${CLEAR_ADDOPTS.join(" ")}, -p mafia_runner kept): ${error}`;

/**
 * Runs one pytest attempt with the container env and extra pytest args it gets. When it fails with
 * pytest's "Error while loading plugin" (an old third-party plugin that no longer imports), retries
 * once with PYTEST_DISABLE_PLUGIN_AUTOLOAD=1 and `-o addopts=` (ini addopts may need the plugins
 * now off); our plugin is loaded with `-p mafia_runner` either way. The workdir remembers the
 * fallback, so later runs start with it. `fallback` says why.
 */
export async function withPluginFallback<T>(
  workdir: string,
  attempt: (env: string[], args: string[]) => Promise<{ value: T; failed: boolean; logPath: string }>,
): Promise<{ value: T; fallback?: string }> {
  const marker = join(workdir, AUTOLOAD_OFF_MARKER);
  if (existsSync(marker)) {
    const error = readText(marker);
    return { value: (await attempt([AUTOLOAD_OFF], [...CLEAR_ADDOPTS])).value, fallback: fallbackNote(error) };
  }
  const first = await attempt([], []);
  const error = first.failed ? pluginLoadError(readText(first.logPath)) : undefined;
  if (!error) return { value: first.value };
  mkdirSync(dirname(marker), { recursive: true });
  writeFileSync(marker, error);
  appendFileSync(first.logPath, `\n[mafia-ci] ${error}: retrying with ${AUTOLOAD_OFF} ${CLEAR_ADDOPTS.join(" ")}\n`);
  return { value: (await attempt([AUTOLOAD_OFF], [...CLEAR_ADDOPTS])).value, fallback: fallbackNote(error) };
}

/** Lines of the install log a failed install's reason ends with. */
const INSTALL_TAIL_LINES = 20;

/**
 * Why an install failed: the exit code and the log's first error line (uv's `×` or an `error:`),
 * then the log's last 20 lines, for the verdict and the evidence page.
 */
export function installFailureReason(code: number | null, log: string): string {
  const lines = log.trimEnd().split("\n");
  if (!log.trim()) return `install failed (exit ${code}): the install log is empty`;
  const first = lines.map((line) => line.trim()).find((line) => /^(×|error\b|fatal\b)/i.test(line));
  return [
    `install failed (exit ${code})${first ? `: ${first}` : ""}`,
    `--- last ${INSTALL_TAIL_LINES} lines of the install log ---`,
    ...lines.slice(-INSTALL_TAIL_LINES),
  ].join("\n");
}

function readText(file: string): string {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return "";
  }
}

/**
 * Clones `url` at `commit` into the work root, builds or reuses the image (see {@link imageTag}), and
 * installs the repo into `<workdir>/.venv` inside the container (network on, 300 s limit); with
 * `subdir`, the package and requirements files of that subdirectory are installed, from there.
 * After the package, the declared test dependencies are installed best effort in the same 300 s
 * (see `testDepsScript`); then a collection check installs up to 3 modules it says are missing
 * (see `installMissingModules`); what they did is in `testDeps`.
 * A workdir already installed at this commit with this image (and subdir) is reused as is.
 */
export async function prepareRepo(url: string, commit: string, python: string, subdir?: string): Promise<PreparedRepo> {
  if (!/^\d+\.\d+$/.test(python)) throw new Error(`unsupported python version: ${python}`);
  const sub = subdir === undefined ? undefined : checkSubdir(subdir);
  const root = projectRoot();
  const image = imageTag(
    python,
    readFileSync(join(root, "docker", "Dockerfile"), "utf8"),
    readFileSync(join(root, "sandbox", "mafia_runner.py"), "utf8"),
  );
  const workdir = join(workRoot(), workdirName(url, commit, python));
  await ensureImage(image, python);

  const marker = join(workdir, INSTALL_MARKER);
  const installed = installMarker(image, sub);
  if (existsSync(marker) && readFileSync(marker, "utf8") === installed && (await headIs(workdir, commit))) {
    const installStep = recordedInstallStep(workdir);
    const testDeps = recordedTestDeps(workdir);
    return { workdir, image, installOk: true, ...(installStep ? { installStep } : {}), ...(testDeps ? { testDeps } : {}) };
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

  const packageDir = sub ? join(workdir, sub) : workdir;
  if (!existsSync(packageDir)) {
    return { workdir, image, installOk: false, reason: `subdir ${sub} not found in the repo at ${commit}` };
  }
  const entries = readdirSync(packageDir);
  const installable = ["pyproject.toml", "setup.py", "setup.cfg"].some((f) => entries.includes(f));
  const requirements = requirementsFiles(entries);
  const extras = installable
    ? declaredTestExtras({
        pyproject: readText(join(packageDir, "pyproject.toml")),
        setupCfg: readText(join(packageDir, "setup.cfg")),
        setupPy: readText(join(packageDir, "setup.py")),
      })
    : [];
  const testRequirements = testRequirementFiles(entries, entriesOf(join(packageDir, "requirements")));
  const logFile = join(workdir, ".mafia", "install.log");
  const run = await runContainer({
    image,
    workdir,
    cwd: containerWorkdir(sub),
    network: true,
    timeoutMs: INSTALL_TIMEOUT_MS,
    logFile,
    env: installContainerEnv(),
    command: installArgs({ installable, requirements, extras, testRequirements }),
  });
  if (run.timedOut) {
    return { workdir, image, installOk: false, reason: `install timed out after ${INSTALL_TIMEOUT_MS / 1000} s` };
  }
  if (run.code !== 0) {
    return { workdir, image, installOk: false, reason: installFailureReason(run.code, readText(logFile)) };
  }
  const log = readText(logFile);
  const installStep = installable ? installStepFromLog(log) : undefined;
  if (installStep) writeFileSync(join(workdir, INSTALL_STEP_FILE), installStep);
  const missing = await installMissingModules({
    check: () => collectionCheck(image, workdir, sub, installStep),
    install: (distribution) => installDistribution(image, workdir, sub, distribution),
    declared: declaredNames(declaringTexts([packageDir, workdir])),
    isLocal: (module) => [packageDir, join(packageDir, "src"), workdir].some((dir) => existsSync(join(dir, module)) || existsSync(join(dir, `${module}.py`))),
  });
  const testDeps = withMissingModules(testDepsFromLog(log), missing);
  writeFileSync(join(workdir, TEST_DEPS_FILE), JSON.stringify(testDeps));
  writeFileSync(marker, installed);
  return { workdir, image, installOk: true, ...(installStep ? { installStep } : {}), testDeps };
}

/**
 * The texts of the dependency files in `dirs` (the package dir and the repo root): top-level
 * `requirements*.txt`, `requirements/*.txt` and {@link DECLARING_FILES}.
 */
function declaringTexts(dirs: string[]): string[] {
  return [...new Set(dirs)].flatMap((dir) => {
    const requirementsDir = entriesOf(join(dir, "requirements")).filter((f) => f.endsWith(".txt")).map((f) => join("requirements", f));
    return [...requirementsFiles(entriesOf(dir)), ...requirementsDir, ...DECLARING_FILES].map((file) => readText(join(dir, file)));
  });
}

/** Where the install container's collection checks and missing-module installs log. */
const MISSING_MODULES_LOG = join(".mafia", "missing-modules.log");

/**
 * The safety net's collection check, in the install container (network on, install env): the
 * log when pytest could not collect, else undefined. A plugin load error is left to
 * {@link withPluginFallback}, and a timeout or Docker failure just ends the safety net.
 */
async function collectionCheck(image: string, workdir: string, sub: string | undefined, step: InstallStep | undefined): Promise<string | undefined> {
  const logFile = join(workdir, MISSING_MODULES_LOG);
  const start = readText(logFile).length;
  appendFileSync(logFile, "[mafia-ci] collection check\n");
  const run = await runContainer({
    image,
    workdir,
    cwd: containerWorkdir(sub),
    network: true,
    timeoutMs: INSTALL_TIMEOUT_MS,
    logFile,
    env: installContainerEnv(step, sub),
    command: [VENV_PYTHON, "-m", "pytest", "--collect-only", "-q", "-p", "no:cacheprovider"],
  });
  // 0: collected; 5: no tests (not a missing module).
  if (run.timedOut || !isPytestExit(run.code) || run.code === 5) return undefined;
  const log = readText(logFile).slice(start);
  return pluginLoadError(log) ? undefined : log;
}

/** Installs one distribution into the venv in the install container; whether it worked. */
async function installDistribution(image: string, workdir: string, sub: string | undefined, distribution: string): Promise<boolean> {
  const logFile = join(workdir, MISSING_MODULES_LOG);
  appendFileSync(logFile, `[mafia-ci] installing ${distribution}\n`);
  const run = await runContainer({
    image,
    workdir,
    cwd: containerWorkdir(sub),
    network: true,
    timeoutMs: INSTALL_TIMEOUT_MS,
    logFile,
    env: installContainerEnv(),
    command: ["uv", "pip", "install", "--quiet", "--python", VENV_PYTHON, distribution],
  });
  return !run.timedOut && run.code === 0;
}

/**
 * Runs exactly `order`, in order, in a fresh container with no network that mounts only the
 * workdir, from its `subdir` if the case has one. On timeout the container is killed; finished
 * tests keep their outcomes and the rest are `timeout`.
 */
export async function runOrder(
  workdir: string,
  image: string,
  order: string[],
  subdir?: string,
  timeoutMs = RUN_TIMEOUT_MS,
): Promise<ExperimentResult> {
  const ids = [...new Set(order)];
  if (ids.length === 0) {
    const hostRun = join(workdir, ".mafia", "runs", randomUUID());
    mkdirSync(hostRun, { recursive: true });
    const logPath = join(hostRun, "log.txt");
    writeFileSync(logPath, "empty order: nothing to run\n");
    return { outcomes: {}, durationMs: 0, logPath };
  }
  const { value } = await withPluginFallback(workdir, async (env, extra) => {
    const runId = randomUUID();
    const hostRun = join(workdir, ".mafia", "runs", runId);
    mkdirSync(hostRun, { recursive: true });
    const logPath = join(hostRun, "log.txt");
    writeFileSync(join(hostRun, "order.json"), JSON.stringify(ids));
    const started = Date.now();
    const run = await runContainer({
      image,
      workdir,
      network: false,
      timeoutMs,
      logFile: logPath,
      env: [...env, ...installEnv(recordedInstallStep(workdir), subdir)],
      cwd: containerWorkdir(subdir),
      command: pytestRunArgs(ids, `${MOUNT}/.mafia/runs/${runId}`, subdir, extra),
    });
    const durationMs = Date.now() - started;
    failOnDockerError(run, logPath);
    const resultFile = join(hostRun, "result.jsonl");
    const recorded = existsSync(resultFile) ? parseResultLines(readFileSync(resultFile, "utf8")) : {};
    const outcomes = finalOutcomes(ids, recorded, run.timedOut);
    const tailText = errorTail(outcomes, readText(logPath));
    const result: ExperimentResult = { outcomes, durationMs, logPath, ...(tailText ? { errorTail: tailText } : {}) };
    // Nothing reported and not killed: pytest may have died before collecting.
    return { value: result, failed: !run.timedOut && Object.keys(recorded).length === 0, logPath };
  });
  return value;
}

/**
 * Every test pytest collects (`pytest --collect-only -q`, from `subdir` if given), as node ids
 * relative to the repo root; with plugin autoload off (and a note saying so) if a third-party
 * plugin would not load. When pytest ran but could not collect (one of its own exit codes, e.g. a
 * conftest importing a missing test dependency), returns no tests and the `error`; a timeout or
 * any other exit (Docker's, a killed container) still throws, as a crash.
 */
export async function listTests(workdir: string, image: string, subdir?: string): Promise<Collection> {
  const { value, fallback } = await withPluginFallback(workdir, async (env, extra) => {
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
      env: [...env, ...installEnv(recordedInstallStep(workdir), subdir)],
      cwd: containerWorkdir(subdir),
      command: [
        VENV_PYTHON, "-m", "pytest", "--collect-only", "-q",
        "-p", "mafia_runner", "-p", "no:randomly", "-p", "no:cacheprovider",
        `--rootdir=${MOUNT}`, "--mafia-collect", `${MOUNT}/.mafia/runs/${runId}/collected.json`,
        ...extra,
      ],
    });
    if (run.timedOut) throw new Error(`test collection timed out; see ${logPath}`);
    failOnDockerError(run, logPath);
    const collected = join(hostRun, "collected.json");
    return { value: { collected, code: run.code, logPath }, failed: !existsSync(collected), logPath };
  });
  const notes = fallback ? { notes: [fallback] } : {};
  if (!existsSync(value.collected)) {
    if (isPytestExit(value.code)) {
      return { tests: [], ...notes, error: collectionFailureReason(value.code, readText(value.logPath)) };
    }
    throw new Error(`test collection failed (exit ${value.code})${fallback ? ` with ${AUTOLOAD_OFF}` : ""}: ${tail(value.logPath)}`);
  }
  const tests = JSON.parse(readFileSync(value.collected, "utf8")) as string[];
  return { tests, ...notes };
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
  /** Extra `KEY=value` container env. */
  env?: string[];
  /** The container's working directory (default: the mount). */
  cwd?: string;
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
    "--workdir", spec.cwd ?? MOUNT,
    ...user,
    "--env", "HOME=/tmp",
    ...(spec.env ?? []).flatMap((entry) => ["--env", entry]),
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
      ["build", "--quiet", "-t", image, "-t", imageAlias(python), "--build-arg", `PYTHON=${python}`, "-f", join(root, "docker", "Dockerfile"), join(root, "sandbox")],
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
