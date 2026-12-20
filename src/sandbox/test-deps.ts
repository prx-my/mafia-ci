/**
 * A project's declared test dependencies, installed best effort after the package (see
 * `installArgs`): optional-dependency extras named test, tests, testing or dev, test and dev
 * requirements files, and pytest-cov. None of them can fail the install.
 */

/** The extras that hold test dependencies, in install order. */
export const TEST_EXTRAS = ["test", "tests", "testing", "dev"] as const;

/** What the best-effort steps did, read back from the install log; labels like `.[test]` or `requirements/test.txt`. */
export interface TestDeps {
  installed: string[];
  failed: string[];
  /** Extras tried on a guess (setup.py) that the package turned out not to have. */
  undeclared: string[];
  /** Distributions a missing module asked for but the project does not declare (never installed). */
  notInstalled?: string[];
}

const LOG = "[mafia-ci] test deps";
const OK = `${LOG} ok: `;
const FAILED = `${LOG} failed: `;
const UNDECLARED = `${LOG} not declared: `;
/** What uv prints (and still succeeds) for `.[x]` when the package has no extra `x`. */
const NO_SUCH_EXTRA = "does not have an extra named";

/** PEP 685 name normalization, enough to compare extra names. */
const normalize = (name: string) => name.toLowerCase().replace(/[-_.]+/g, "-");

/** The test extras among `names`, in {@link TEST_EXTRAS} order. */
function testExtrasAmong(names: Iterable<string>): string[] {
  const declared = new Set([...names].map(normalize));
  return TEST_EXTRAS.filter((extra) => declared.has(extra));
}

/** The keys of one `[header]` section of a TOML or ini text, up to the next header. */
function sectionKeys(text: string, header: string, key: RegExp): string[] {
  const keys: string[] = [];
  let inside = false;
  for (const line of text.split(/\r?\n/)) {
    const heading = /^\s*\[\[?([^[\]]+)\]\]?\s*(?:[#;].*)?$/.exec(line);
    if (heading) {
      inside = (heading[1] ?? "").trim() === header;
      continue;
    }
    const match = inside ? key.exec(line) : null;
    const name = match?.slice(1).find((group) => group !== undefined);
    if (name) keys.push(name);
  }
  return keys;
}

/** A TOML key at the start of a line: bare or quoted (an array element like `"pytest>=7",` is not one). */
const TOML_KEY = /^\s*(?:"([^"]+)"|'([^']+)'|([A-Za-z0-9_.-]+))\s*=/;
/** An ini key: at column 0, since indented lines continue a value. */
const INI_KEY = /^([A-Za-z0-9_.-]+)\s*[=:]/;

/**
 * The test extras a project declares: pyproject.toml's `[project.optional-dependencies]`,
 * setup.cfg's `[options.extras_require]`, and, from setup.py's text (never run), the test extra
 * names it quotes or passes as keywords when it has an `extras_require`; `test` as a guess when it
 * has one but names none (an install tolerates a missing extra).
 */
export function declaredTestExtras(files: { pyproject?: string; setupCfg?: string; setupPy?: string }): string[] {
  const names = [
    ...sectionKeys(files.pyproject ?? "", "project.optional-dependencies", TOML_KEY),
    ...sectionKeys(files.setupCfg ?? "", "options.extras_require", INI_KEY),
  ];
  const setupPy = files.setupPy ?? "";
  if (/\bextras_require\b/.test(setupPy)) {
    const named = TEST_EXTRAS.filter((extra) => new RegExp(`["']${extra}["']|\\b${extra}\\s*=(?!=)`).test(setupPy));
    names.push(...(named.length > 0 ? named : ["test"]));
  }
  return testExtrasAmong(names);
}

/** A requirements file name safe to put in the install script. */
const SAFE_TXT = /^[A-Za-z0-9._-]+\.txt$/;

/**
 * The test requirements files: top-level `*test*.txt` and `*dev*.txt` (but not `requirements*.txt`,
 * which the package install step already has) and every `requirements/*.txt`, in code unit order.
 */
export function testRequirementFiles(entries: string[], requirementsDir: string[]): string[] {
  const top = entries.filter((f) => SAFE_TXT.test(f) && /test|dev/i.test(f) && !/^requirements.*\.txt$/.test(f));
  const nested = requirementsDir.filter((f) => SAFE_TXT.test(f)).map((f) => `requirements/${f}`);
  return [...top, ...nested].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

const quote = (text: string) => `'${text.replace(/'/g, `'\\''`)}'`;

/**
 * The install script's best-effort lines, run once `$ok` holds the install step that worked: each
 * extra installed the way the package was (none without the package), each requirements file,
 * then pytest-cov, each logged `[mafia-ci] test deps ok|failed|not declared: <label>`.
 */
export function testDepsScript(python: string, deps: { extras: string[]; files: string[] }): string[] {
  const attempt = (label: string, ...args: string[]) => `best_effort ${[label, ...args].map(quote).join(" ")}`;
  return [
    "best_effort() {",
    "  label=$1; shift",
    `  if out=$(uv pip install --python ${python} "$@" 2>&1); then`,
    `    printf '%s\\n' "$out"`,
    `    case "$out" in *${quote(NO_SUCH_EXTRA)}*) echo "${UNDECLARED}$label" ;; *) echo "${OK}$label" ;; esac`,
    "  else",
    `    printf '%s\\n' "$out"; echo "${FAILED}$label"`,
    "  fi",
    "}",
    ...deps.extras.map((extra) => {
      const label = `.[${extra}]`;
      return (
        `case "$ok" in editable) ${attempt(label, "-e", label)} ;; non-editable) ${attempt(label, label)} ;; ` +
        `*) echo ${quote(`${LOG} skipped: ${label} (the package is not installed)`)} ;; esac`
      );
    }),
    ...deps.files.map((file) => attempt(file, "-r", file)),
    attempt("pytest-cov", "pytest-cov"),
  ];
}

/** The best-effort steps' results in an install log. */
export function testDepsFromLog(log: string): TestDeps {
  const lines = log.split("\n").map((line) => line.trim());
  const labelled = (prefix: string) => lines.filter((line) => line.startsWith(prefix)).map((line) => line.slice(prefix.length));
  return { installed: labelled(OK), failed: labelled(FAILED), undeclared: labelled(UNDECLARED) };
}

/**
 * Import names whose distribution on PyPI is named otherwise. Any other module's distribution is
 * its name with `_` → `-` (see {@link distributionFor}).
 */
export const MODULE_DISTRIBUTIONS: ReadonlyMap<string, string> = new Map([
  ["google", "protobuf"],
  ["yaml", "PyYAML"],
  ["PIL", "Pillow"],
  ["cv2", "opencv-python-headless"],
  ["sklearn", "scikit-learn"],
  ["bs4", "beautifulsoup4"],
  ["dateutil", "python-dateutil"],
  ["attr", "attrs"],
  ["jwt", "PyJWT"],
  ["dotenv", "python-dotenv"],
  ["serial", "pyserial"],
  ["zmq", "pyzmq"],
  ["git", "GitPython"],
  ["OpenSSL", "pyOpenSSL"],
  ["Crypto", "pycryptodome"],
  ["pytest_cov", "pytest-cov"],
  ["magic", "python-magic"],
]);

/** A top-level module name: the only thing the missing-module step will ever install for. */
const MODULE_NAME = /^[A-Za-z_]\w*$/;
/** A dotted module path, like `google.protobuf.wrappers_pb2`. */
const DOTTED_MODULE = /^[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*$/;

/** The distribution that provides top-level module `module`, or undefined for a name that is not one. */
export function distributionFor(module: string): string | undefined {
  if (!MODULE_NAME.test(module)) return undefined;
  return MODULE_DISTRIBUTIONS.get(module) ?? module.replace(/_/g, "-");
}

const MISSING_MODULE = /No module named '([^']*)'/;
const PLUGIN_IMPORT = /Error importing plugin (?:'([^']*)'|"([^"]*)")/;

/**
 * The top-level module a failed collection log says is missing: from the first line with pytest's
 * `Error importing plugin 'X'` / `"X"` or Python's `No module named 'X'` (a dotted `X` gives its first
 * part). Undefined when there is none, or when that first one is not a plain module path (a path,
 * a URL, shell text) or is a submodule of a module that exists (`'py' is not a package`).
 */
export function missingModuleFromLog(log: string): string | undefined {
  for (const line of log.split("\n")) {
    const match = PLUGIN_IMPORT.exec(line) ?? MISSING_MODULE.exec(line);
    if (!match) continue;
    const name = match.slice(1).find((group) => group !== undefined) ?? "";
    if (!DOTTED_MODULE.test(name) || line.includes("is not a package")) return undefined;
    return name.split(".")[0];
  }
  return undefined;
}

/** How many missing modules the install container installs, at most, before it stops. */
export const MAX_MISSING_MODULE_ROUNDS = 3;

/** PEP 503 name normalization: lowercase, runs of `-`, `_` and `.` as one `-`. */
export const normalizeDistribution = (name: string): string => name.toLowerCase().replace(/[-_.]+/g, "-");

/**
 * The project files whose text may declare a distribution, besides the top-level
 * `requirements*.txt` and `requirements/*.txt`.
 */
export const DECLARING_FILES = ["pyproject.toml", "setup.cfg", "setup.py", "tox.ini", "noxfile.py", "Pipfile", "environment.yml"] as const;

/**
 * Every name-like token in the project's dependency files, PEP 503 normalized: a distribution is
 * declared when its normalized name is one of them (a requirement line, a TOML or ini value, a
 * quoted string in setup.py or noxfile.py, a conda or Pipfile entry).
 */
export function declaredNames(texts: readonly string[]): ReadonlySet<string> {
  const names = new Set<string>();
  for (const text of texts) {
    for (const token of text.match(/[A-Za-z0-9][A-Za-z0-9._-]*/g) ?? []) names.add(normalizeDistribution(token));
  }
  return names;
}

/**
 * What happened to one module the collection check said was missing: its distribution installed,
 * failed to install, or refused because it is neither in {@link MODULE_DISTRIBUTIONS} nor declared
 * by the project (a guessed name could be anyone's package on PyPI).
 */
export interface MissingModuleStep {
  module: string;
  distribution: string;
  status: "installed" | "failed" | "not declared";
}

/**
 * The install container's safety net: runs `check` (a collection; its log when it failed, else
 * undefined) and, while it fails on a missing module, installs that module's distribution and
 * checks again, for at most `maxRounds` installs. Installs only a distribution the module maps to
 * in {@link MODULE_DISTRIBUTIONS} or one the project declares (`declared`, PEP 503 normalized names,
 * see {@link declaredNames}); any other is recorded `not declared` and ends it. Also stops at the
 * first install that fails, a distribution already tried, a module the repo has itself
 * (`isLocal`), or a failure that names no module. Never used in a test run.
 */
export async function installMissingModules(
  io: {
    check: () => Promise<string | undefined>;
    install: (distribution: string) => Promise<boolean>;
    declared: ReadonlySet<string>;
    isLocal?: (module: string) => boolean;
  },
  maxRounds = MAX_MISSING_MODULE_ROUNDS,
): Promise<MissingModuleStep[]> {
  const steps: MissingModuleStep[] = [];
  const tried = new Set<string>();
  for (let round = 0; round < maxRounds; round++) {
    const log = await io.check();
    if (log === undefined) break;
    const module = missingModuleFromLog(log);
    if (module === undefined || io.isLocal?.(module)) break;
    const distribution = distributionFor(module);
    if (distribution === undefined || tried.has(distribution)) break;
    tried.add(distribution);
    if (!MODULE_DISTRIBUTIONS.has(module) && !io.declared.has(normalizeDistribution(distribution))) {
      steps.push({ module, distribution, status: "not declared" });
      break;
    }
    const ok = await io.install(distribution);
    steps.push({ module, distribution, status: ok ? "installed" : "failed" });
    if (!ok) break;
  }
  return steps;
}

/**
 * The test dependencies with the missing-module steps added, labelled `<distribution> for the
 * missing module <module>`; a refused one goes to `notInstalled` by its distribution name.
 */
export function withMissingModules(deps: TestDeps, steps: readonly MissingModuleStep[]): TestDeps {
  const label = (step: MissingModuleStep) => `${step.distribution} for the missing module ${step.module}`;
  const refused = steps.filter((s) => s.status === "not declared").map((s) => s.distribution);
  return {
    ...deps,
    installed: [...deps.installed, ...steps.filter((s) => s.status === "installed").map(label)],
    failed: [...deps.failed, ...steps.filter((s) => s.status === "failed").map(label)],
    ...(refused.length ? { notInstalled: [...(deps.notInstalled ?? []), ...refused] } : {}),
  };
}

/** The case-evidence note saying which test dependencies were installed, if any step ran. */
export function testDepsNote(deps: TestDeps): string | undefined {
  const parts = [
    ...(deps.installed.length ? [`installed ${deps.installed.join(", ")}`] : []),
    ...(deps.failed.length ? [`failed (best effort): ${deps.failed.join(", ")}`] : []),
    ...(deps.undeclared.length ? [`extra not declared: ${deps.undeclared.join(", ")}`] : []),
    ...(deps.notInstalled ?? []).map((name) => `not installed: ${name} is not declared by the project`),
  ];
  return parts.length ? `test dependencies: ${parts.join("; ")}` : undefined;
}
