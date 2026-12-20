import { existsSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { checkSubdir } from "../sandbox/runner.js";
import { appendRecord, readRecords } from "../store/records.js";
import { trimTrailingSlashes } from "../strings.js";

/** Python for an item that names none (install triage reports it if the repo won't install). */
export const DEFAULT_PYTHON = "3.12";

/** Queue tiers in pull order (spec §13.7). */
export type QueueSource = "benchmark" | "backlog" | "extra";

/** One line of `benchmark/cases.json`, `benchmark/backlog.json` or `benchmark/extra-repos.json`. */
export interface QueueEntry {
  id: string;
  repo: string;
  commit: string;
  python?: string;
  /** A monorepo's Python package directory (e.g. apache/beam's `sdks/python`). */
  subdir?: string;
}

export interface WorkItem {
  id: string;
  repo: string;
  commit: string;
  python: string;
  source: QueueSource;
  subdir?: string;
}

/** The files of each tier, under the benchmark directory; only cases.json is required. */
export const QUEUE_FILES: Readonly<Record<QueueSource, string>> = {
  benchmark: "cases.json",
  backlog: "backlog.json",
  extra: "extra-repos.json",
};

/**
 * Clean controls (a fix commit where the expected verdict is no proven pair), served in the benchmark
 * tier after cases.json. A separate file, so `build-backlog --write-cases` never drops them.
 */
export const CONTROLS_FILE = "controls.json";

const CASE_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;

/** Reads and checks one queue file. */
export function readEntries(file: string): QueueEntry[] {
  const parsed = JSON.parse(readFileSync(file, "utf8")) as unknown;
  if (!Array.isArray(parsed)) throw new Error(`${file}: expected a JSON array of {id, repo, commit, python?}`);
  return parsed.map((raw: Partial<QueueEntry>, i) => {
    for (const key of ["id", "repo", "commit"] as const) {
      if (typeof raw[key] !== "string") throw new Error(`${file} [${i}]: "${key}" must be a string`);
    }
    if (!CASE_ID.test(raw.id as string)) throw new Error(`${file} [${i}]: invalid case id ${JSON.stringify(raw.id)}`);
    if (raw.python !== undefined && typeof raw.python !== "string") throw new Error(`${file} [${i}]: "python" must be a string`);
    let subdir: string | undefined;
    try {
      if (raw.subdir !== undefined) subdir = checkSubdir(typeof raw.subdir === "string" ? raw.subdir : "");
    } catch (error) {
      throw new Error(`${file} [${i}]: ${(error as Error).message}`, { cause: error });
    }
    return {
      id: raw.id as string,
      repo: raw.repo as string,
      commit: raw.commit as string,
      ...(raw.python ? { python: raw.python } : {}),
      ...(subdir ? { subdir } : {}),
    };
  });
}

/**
 * The night's pull-based work queue (spec §13.7): the blind benchmark, then the IDoFT backlog at
 * the latest commits, then the extra repos. Every item is served once: a taken item is recorded in
 * `takenFile` before it is returned, so a restarted night never starts it again (its open run is
 * resumed instead). A later item that repeats an id, or a repo, commit and Python already queued,
 * adds no information and is skipped.
 */
export class WorkQueue {
  private readonly items: WorkItem[] = [];
  private readonly takenIds: Set<string>;

  constructor(
    tiers: Partial<Record<QueueSource, readonly QueueEntry[]>>,
    private readonly takenFile: string,
  ) {
    const ids = new Set<string>();
    const targets = new Set<string>();
    for (const source of Object.keys(QUEUE_FILES) as QueueSource[]) {
      for (const entry of tiers[source] ?? []) {
        const python = entry.python ?? DEFAULT_PYTHON;
        const target = JSON.stringify([entry.repo, entry.commit, python, entry.subdir ?? ""]);
        if (ids.has(entry.id) || targets.has(target)) continue;
        ids.add(entry.id);
        targets.add(target);
        this.items.push({ id: entry.id, repo: entry.repo, commit: entry.commit, python, source, ...(entry.subdir ? { subdir: entry.subdir } : {}) });
      }
    }
    this.takenIds = new Set((readRecords(takenFile) as { id: string }[]).map((record) => record.id));
  }

  /**
   * Loads the tiers from `benchmarkDir`: cases.json then controls.json (the benchmark tier),
   * backlog.json and extra-repos.json; all but cases.json are optional.
   */
  static load(benchmarkDir: string, takenFile: string): WorkQueue {
    const tiers: Partial<Record<QueueSource, QueueEntry[]>> = {};
    for (const [source, name] of Object.entries(QUEUE_FILES) as [QueueSource, string][]) {
      const file = join(benchmarkDir, name);
      if (source === "benchmark" || existsSync(file)) tiers[source] = readEntries(file);
    }
    const controls = join(benchmarkDir, CONTROLS_FILE);
    if (existsSync(controls)) tiers.benchmark = [...(tiers.benchmark ?? []), ...readEntries(controls)];
    return new WorkQueue(tiers, takenFile);
  }

  /** The next item not yet taken (now marked taken), or null when the queue is exhausted. */
  nextItem(): WorkItem | null {
    const next = this.items.find((item) => !this.takenIds.has(item.id));
    if (!next) return null;
    appendRecord(this.takenFile, { id: next.id, source: next.source, at: new Date().toISOString() });
    this.takenIds.add(next.id);
    return next;
  }

  /** Ids taken so far (this night, across restarts), in queue order. */
  taken(): string[] {
    return this.items.filter((item) => this.takenIds.has(item.id)).map((item) => item.id);
  }
}

/** `fresh` entries with the hand-set `subdir` of the `previous` entry for the same repo (IDoFT has none). */
export function keepSubdirs(fresh: readonly QueueEntry[], previous: readonly QueueEntry[]): QueueEntry[] {
  const subdirs = new Map(previous.filter((entry) => entry.subdir).map((entry) => [entry.repo, entry.subdir as string]));
  return fresh.map((entry) => (subdirs.has(entry.repo) && !entry.subdir ? { ...entry, subdir: subdirs.get(entry.repo) as string } : entry));
}

/** RFC 4180 CSV: quoted fields may hold commas, doubled quotes and newlines. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i] as string;
    if (quoted) {
      if (ch !== '"') field += ch;
      else if (text[i + 1] === '"') {
        field += '"';
        i++;
      } else quoted = false;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += ch;
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/** A case id from the repo name (lowercase), with `suffix` when given; unique among `used`. */
function caseIdFor(repo: string, used: Set<string>, suffix?: string): string {
  const name = basename(trimTrailingSlashes(repo)).replace(/\.git$/, "").toLowerCase().replace(/[^a-z0-9_.-]/g, "-").replace(/^[^a-z0-9]+/, "") || "repo";
  const base = suffix ? `${name}-${suffix}` : name;
  let id = base;
  for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
  used.add(id);
  return id;
}

/**
 * An IDoFT "Project URL" as a bare repo URL: a GitHub URL becomes `https://github.com/<owner>/<repo>`
 * (dropping `/issues/N`, `/pull/N` or any other sub-path, a trailing slash and `.git`); any other URL
 * only loses a trailing slash and `.git`.
 */
export function normalizeProjectUrl(url: string): string {
  const trimmed = url.trim();
  const github = /^(?:https?:\/\/)?(?:www\.)?github\.com\/([^/\s]+)\/([^/\s#?]+)/i.exec(trimmed);
  if (github) return `https://github.com/${github[1]}/${(github[2] as string).replace(/\.git$/i, "")}`;
  return trimTrailingSlashes(trimmed).replace(/\.git$/i, "");
}

export interface BuiltQueue {
  /** IDoFT OD tests whose fix was accepted upstream, one item per repo and detected commit. */
  cases: QueueEntry[];
  /** The other IDoFT OD repos, at their latest commit. */
  backlog: QueueEntry[];
  skipped: { repo: string; reason: string }[];
}

/**
 * Builds the benchmark and backlog tiers from IDoFT's `py-data.csv`. Only OD categories count
 * (`OD`, `OD-Vic`, `OD-Brit`). No test names, categories or fix links are written: the agents get
 * the repo and commit only. `resolveHead` returns a repo's latest commit (undefined if it fails).
 */
export async function buildQueueFiles(csv: string, resolveHead: (repo: string) => Promise<string | undefined>): Promise<BuiltQueue> {
  const [header = [], ...rows] = parseCsv(csv).filter((row) => row.some((cell) => cell.trim() !== ""));
  const column = (name: string) => {
    const index = header.findIndex((cell) => cell.trim().startsWith(name));
    if (index < 0) throw new Error(`py-data.csv: no "${name}" column (header: ${header.join(", ")})`);
    return index;
  };
  const [url, sha, category, status] = [column("Project URL"), column("SHA Detected"), column("Category"), column("Status")];
  const isOd = (cell: string) => cell.split(/[;,\s]+/).some((c) => /^OD(-Vic|-Brit)?$/.test(c));

  const accepted: { repo: string; commit: string }[] = [];
  const open: string[] = [];
  for (const row of rows) {
    const repo = normalizeProjectUrl(row[url] ?? "");
    const commit = (row[sha] ?? "").trim();
    if (!repo || !isOd(row[category] ?? "")) continue;
    if ((row[status] ?? "").trim() === "Accepted") {
      if (commit && !accepted.some((a) => a.repo === repo && a.commit === commit)) accepted.push({ repo, commit });
    } else if (!open.includes(repo)) open.push(repo);
  }

  const used = new Set<string>();
  const cases = accepted.map(({ repo, commit }) => {
    const plain = !accepted.some((other) => other.repo === repo && other.commit !== commit);
    return { id: caseIdFor(repo, used, plain ? undefined : commit.slice(0, 7)), repo, commit };
  });
  const backlog: QueueEntry[] = [];
  const skipped: BuiltQueue["skipped"] = [];
  for (const repo of open) {
    const head = await resolveHead(repo);
    if (!head) skipped.push({ repo, reason: "no latest commit (git ls-remote failed)" });
    else backlog.push({ id: caseIdFor(repo, used, head.slice(0, 7)), repo, commit: head });
  }
  return { cases, backlog, skipped };
}
