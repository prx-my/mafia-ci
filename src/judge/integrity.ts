import { basename } from "node:path";

export interface IntegrityResult {
  ok: boolean;
  violations: string[];
}

interface FileDiff {
  oldPath?: string;
  newPath?: string;
  added: string[];
  removed: string[];
}

const TEST_DEF = /^\s*(?:async\s+)?def\s+(test\w*)\s*\(/;
const ASSERTION = /(?:^\s*assert\b)|(?:\bself\.assert\w*\s*\()/;
const SKIP =
  /\bpytest\.mark\.(?:skip|skipif|xfail)\b|\bpytest\.(?:skip|xfail|importorskip)\s*\(|\bunittest\.(?:skip|skipIf|skipUnless|expectedFailure)\b|@(?:skip|skipIf|skipUnless|expectedFailure)\b|\.skipTest\s*\(/;
const ORDERING = /\bpytest[-_]order(?:ing)?\b|\bpytest\.mark\.(?:order|run)\b|\bno:random(?:ly|_order)?\b/;
const SLEEP = /\bsleep\s*\(/;

const CONFIG_FILES = new Set(["pyproject.toml", "setup.cfg", "pytest.ini", "tox.ini"]);
const CI_FILES = new Set([".gitlab-ci.yml", ".travis.yml", "azure-pipelines.yml", "Jenkinsfile", "appveyor.yml"]);
const CI_DIRS = [".github/", ".circleci/"];

/**
 * The Judge's patch-integrity rules (spec §7.4). Only isolation and cleanup
 * repairs pass: the diff may not delete test functions, add skip/xfail, remove
 * or change any assertion, add ordering plugins or markers, add `sleep(`,
 * touch CI or test configuration, edit `conftest.py` unless it is listed in
 * `allowedPaths`, or edit any path outside `allowedPaths`.
 *
 * `allowedPaths` entries are repo-relative paths; an entry ending in "/" allows
 * everything under that directory. An assertion counts as unchanged only if
 * the same line (ignoring indentation) is added back in the same file, so a
 * re-indented assertion passes and any rewrite of one is rejected.
 */
export function checkIntegrity(diff: string, allowedPaths: string[]): IntegrityResult {
  const violations: string[] = [];
  const reject = (path: string, why: string) => {
    const v = `${path}: ${why}`;
    if (!violations.includes(v)) violations.push(v);
  };

  for (const file of parseDiff(diff)) {
    const paths = [...new Set([file.oldPath, file.newPath].filter((p): p is string => p !== undefined))];
    const label = file.newPath ?? file.oldPath ?? "(unknown)";

    for (const path of paths) {
      if (isCi(path)) reject(path, "touches CI");
      else if (CONFIG_FILES.has(basename(path))) reject(path, "touches test configuration");
      else if (basename(path) === "conftest.py" && !allowedPaths.includes(path)) reject(path, "touches conftest.py");
      else if (!isAllowed(path, allowedPaths)) reject(path, "outside the allowed paths");
    }

    const addedDefs = new Set(file.added.map((l) => TEST_DEF.exec(l)?.[1]).filter(Boolean));
    for (const line of file.removed) {
      const name = TEST_DEF.exec(line)?.[1];
      if (name && !addedDefs.has(name)) reject(label, `deletes test function ${name}`);
    }

    const addedNormalized = new Set(file.added.map((l) => l.trim()));
    for (const line of file.removed) {
      if (ASSERTION.test(line) && !addedNormalized.has(line.trim())) {
        reject(label, `removes or weakens assertion: ${line.trim()}`);
      }
    }

    for (const line of file.added) {
      if (SKIP.test(line)) reject(label, `adds skip or xfail: ${line.trim()}`);
      if (ORDERING.test(line)) reject(label, `adds test ordering: ${line.trim()}`);
      if (SLEEP.test(line)) reject(label, `adds sleep: ${line.trim()}`);
    }
  }

  return { ok: violations.length === 0, violations };
}

/** Changed paths and added/removed line counts of a git diff (binary files count as changed, with no lines). */
export function diffStats(diff: string): { paths: string[]; added: number; removed: number } {
  const paths = new Set<string>();
  let added = 0;
  let removed = 0;
  for (const file of parseDiff(diff)) {
    const path = file.newPath ?? file.oldPath;
    if (path !== undefined) paths.add(path);
    added += file.added.length;
    removed += file.removed.length;
  }
  return { paths: [...paths], added, removed };
}

/** A pytest test file or helper: `test_*.py`, `*_test.py`, `conftest.py`, or anything under a `tests`/`test` directory. */
export function isTestPath(path: string): boolean {
  const name = basename(path);
  if (/^test_.*\.py$/.test(name) || /_test\.py$/.test(name) || name === "conftest.py") return true;
  return path.split("/").slice(0, -1).some((dir) => dir === "tests" || dir === "test");
}

function isCi(path: string): boolean {
  return CI_FILES.has(basename(path)) || CI_DIRS.some((dir) => path.startsWith(dir));
}

function isAllowed(path: string, allowedPaths: string[]): boolean {
  return allowedPaths.some((entry) => (entry.endsWith("/") ? path.startsWith(entry) : path === entry));
}

/**
 * Parses a git unified diff into per-file added and removed lines. Hunk bodies
 * are consumed by their line counts, so content lines that look like headers
 * ("--- x") are never mistaken for them.
 */
function parseDiff(diff: string): FileDiff[] {
  const files: FileDiff[] = [];
  const lines = diff.split("\n");
  let file: FileDiff | undefined;
  let i = 0;

  while (i < lines.length) {
    const line = lines[i++] as string;
    if (line.startsWith("diff --git ")) {
      file = { ...gitHeaderPaths(line.slice("diff --git ".length)), added: [], removed: [] };
      files.push(file);
    } else if (!file) {
      continue;
    } else if (line.startsWith("rename from ")) {
      file.oldPath = unquote(line.slice("rename from ".length));
    } else if (line.startsWith("rename to ")) {
      file.newPath = unquote(line.slice("rename to ".length));
    } else if (line.startsWith("--- ")) {
      file.oldPath = headerPath(line.slice(4), "a/");
    } else if (line.startsWith("+++ ")) {
      file.newPath = headerPath(line.slice(4), "b/");
    } else if (line.startsWith("@@ ")) {
      const m = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/.exec(line);
      if (!m) continue;
      let oldLeft = m[1] === undefined ? 1 : Number(m[1]);
      let newLeft = m[2] === undefined ? 1 : Number(m[2]);
      while ((oldLeft > 0 || newLeft > 0) && i < lines.length) {
        const body = lines[i++] as string;
        if (body.startsWith("+")) {
          file.added.push(body.slice(1));
          newLeft--;
        } else if (body.startsWith("-")) {
          file.removed.push(body.slice(1));
          oldLeft--;
        } else if (body.startsWith("\\")) {
          // "\ No newline at end of file"
        } else {
          oldLeft--;
          newLeft--;
        }
      }
    }
  }
  return files;
}

/** Paths from "a/P b/P" (unambiguous when both sides match, spaces included). */
function gitHeaderPaths(rest: string): { oldPath?: string; newPath?: string } {
  if (rest.startsWith("a/") && (rest.length - 5) % 2 === 0) {
    const half = (rest.length - 5) / 2;
    const p = rest.slice(2, 2 + half);
    if (rest === `a/${p} b/${p}`) return { oldPath: p, newPath: p };
  }
  const m = /^(".*?"|a\/\S+) (".*"|b\/.+)$/.exec(rest);
  if (!m) return {};
  return { oldPath: stripPrefix(unquote(m[1] as string), "a/"), newPath: stripPrefix(unquote(m[2] as string), "b/") };
}

function headerPath(raw: string, prefix: string): string | undefined {
  const path = unquote(stripTabSuffix(raw));
  return path === "/dev/null" ? undefined : stripPrefix(path, prefix);
}

/**
 * Drops a header's tab-separated suffix (a timestamp in non-git diffs): everything from
 * the first tab after the last line terminator, as `/\t.*$/` would, without backtracking.
 */
function stripTabSuffix(raw: string): string {
  const lastBreak = Math.max(...["\n", "\r", "\u2028", "\u2029"].map((c) => raw.lastIndexOf(c)));
  const tab = raw.indexOf("\t", lastBreak + 1);
  return tab === -1 ? raw : raw.slice(0, tab);
}

function stripPrefix(path: string, prefix: string): string {
  return path.startsWith(prefix) ? path.slice(prefix.length) : path;
}

/** Undoes git's C-style quoting of unusual paths ("a/t\303\251st.py"). */
function unquote(path: string): string {
  if (!(path.startsWith('"') && path.endsWith('"'))) return path;
  const bytes: number[] = [];
  const body = path.slice(1, -1);
  const escapes: Record<string, number> = { n: 10, t: 9, r: 13, '"': 34, "\\": 92, a: 7, b: 8, f: 12, v: 11 };
  for (let i = 0; i < body.length; i++) {
    const ch = body[i] as string;
    if (ch !== "\\") {
      bytes.push(...Buffer.from(ch, "utf8"));
      continue;
    }
    const next = body[i + 1] ?? "";
    const octal = /^[0-7]{3}/.exec(body.slice(i + 1));
    if (octal) {
      bytes.push(Number.parseInt(octal[0], 8));
      i += 3;
    } else {
      bytes.push(escapes[next] ?? next.charCodeAt(0));
      i += 1;
    }
  }
  return Buffer.from(bytes).toString("utf8");
}
