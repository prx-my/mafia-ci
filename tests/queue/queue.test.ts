import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_PYTHON,
  WorkQueue,
  buildQueueFiles,
  keepSubdirs,
  normalizeProjectUrl,
  parseCsv,
  type QueueEntry,
} from "../../src/queue/queue.js";

let dir: string;
let benchmarkDir: string;
let takenFile: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "mafia-queue-"));
  benchmarkDir = join(dir, "benchmark");
  mkdirSync(benchmarkDir, { recursive: true });
  takenFile = join(dir, "state", "queue.jsonl");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const entry = (id: string, commit = "c0ffee", python?: string): QueueEntry => ({
  id,
  repo: `https://github.com/o/${id}`,
  commit,
  ...(python ? { python } : {}),
});

function write(name: string, entries: QueueEntry[]): void {
  writeFileSync(join(benchmarkDir, name), JSON.stringify(entries));
}

describe("WorkQueue subdir", () => {
  it("serves an entry's optional subdir, and refuses one outside the repo", () => {
    write("cases.json", [{ ...entry("beam"), subdir: "sdks/python" } as QueueEntry, entry("mdutils")]);
    const queue = WorkQueue.load(benchmarkDir, takenFile);
    expect(queue.nextItem()).toMatchObject({ id: "beam", subdir: "sdks/python" });
    expect(queue.nextItem()).not.toHaveProperty("subdir");

    write("cases.json", [{ ...entry("beam"), subdir: "../etc" } as QueueEntry]);
    expect(() => WorkQueue.load(benchmarkDir, takenFile)).toThrow(/\[0\]: .*subdir/);
  });

  it("keeps a hand-set subdir when the cases are rebuilt from IDoFT", () => {
    const fresh = [entry("beam", "new"), entry("mdutils")];
    const previous = [{ ...entry("beam", "old"), subdir: "sdks/python" }];
    expect(keepSubdirs(fresh, previous)).toEqual([{ ...entry("beam", "new"), subdir: "sdks/python" }, entry("mdutils")]);
  });

  it("runs beam's python SDK from sdks/python", () => {
    const queue = WorkQueue.load(join(import.meta.dirname, "..", "..", "benchmark"), takenFile);
    let item = queue.nextItem();
    while (item && item.id !== "beam") item = queue.nextItem();
    expect(item).toMatchObject({ id: "beam", subdir: "sdks/python" });
  });
});

describe("WorkQueue order", () => {
  it("serves benchmark cases, then the backlog, then extra-repos.json", () => {
    write("cases.json", [entry("mdutils"), entry("clashogram", "abc", "3.8")]);
    write("backlog.json", [entry("pyro5-1234567")]);
    write("extra-repos.json", [entry("attrs-89abcde")]);
    const queue = WorkQueue.load(benchmarkDir, takenFile);

    const items = [queue.nextItem(), queue.nextItem(), queue.nextItem(), queue.nextItem(), queue.nextItem()];

    expect(items.map((item) => item && [item.id, item.source])).toEqual([
      ["mdutils", "benchmark"],
      ["clashogram", "benchmark"],
      ["pyro5-1234567", "backlog"],
      ["attrs-89abcde", "extra"],
      null,
    ]);
    expect(items[0]?.python).toBe(DEFAULT_PYTHON);
    expect(items[1]?.python).toBe("3.8");
  });

  it("serves controls.json in the benchmark tier after cases.json, so regenerating cases.json keeps them", () => {
    write("cases.json", [entry("mdutils")]);
    write("controls.json", [entry("mdutils-clean", "5a70128")]);
    write("backlog.json", [entry("pyro5-1234567")]);
    const queue = WorkQueue.load(benchmarkDir, takenFile);
    const items = [queue.nextItem(), queue.nextItem(), queue.nextItem()];
    expect(items.map((item) => item && [item.id, item.source, item.commit])).toEqual([
      ["mdutils", "benchmark", "c0ffee"],
      ["mdutils-clean", "benchmark", "5a70128"],
      ["pyro5-1234567", "backlog", "c0ffee"],
    ]);

    write("cases.json", [entry("beam")]);
    const regenerated = WorkQueue.load(benchmarkDir, join(dir, "other-night.jsonl"));
    expect([regenerated.nextItem()?.id, regenerated.nextItem()?.id]).toEqual(["beam", "mdutils-clean"]);
  });

  it("works without a backlog or extra-repos.json", () => {
    write("cases.json", [entry("mdutils")]);
    const queue = WorkQueue.load(benchmarkDir, takenFile);
    expect(queue.nextItem()?.id).toBe("mdutils");
    expect(queue.nextItem()).toBeNull();
  });

  it("never serves an item twice, also after a restart", () => {
    write("cases.json", [entry("a"), entry("b")]);
    expect(WorkQueue.load(benchmarkDir, takenFile).nextItem()?.id).toBe("a");

    const restarted = WorkQueue.load(benchmarkDir, takenFile);
    expect(restarted.nextItem()?.id).toBe("b");
    expect(restarted.nextItem()).toBeNull();
    expect(restarted.taken()).toEqual(["a", "b"]);
  });

  it("skips a later item that repeats an id or the same repo, commit and Python", () => {
    write("cases.json", [entry("a")]);
    write("backlog.json", [entry("a", "other"), { ...entry("a"), id: "a-again" }, entry("b")]);
    const queue = WorkQueue.load(benchmarkDir, takenFile);
    expect([queue.nextItem()?.id, queue.nextItem()?.id, queue.nextItem()]).toEqual(["a", "b", null]);
  });

  it("rejects an entry with an unsafe id or a missing commit", () => {
    write("cases.json", [{ id: "../x", repo: "r", commit: "c" }]);
    expect(() => WorkQueue.load(benchmarkDir, takenFile)).toThrow(/invalid case id/);
    write("cases.json", [{ id: "x", repo: "r" } as QueueEntry]);
    expect(() => WorkQueue.load(benchmarkDir, takenFile)).toThrow(/"commit" must be a string/);
  });
});

describe("parseCsv", () => {
  it("reads quoted fields with commas, quotes and newlines", () => {
    expect(parseCsv('a,b,c\n1,"x, y","say ""hi""\nthere"\r\n2,,\n')).toEqual([
      ["a", "b", "c"],
      ["1", "x, y", 'say "hi"\nthere'],
      ["2", "", ""],
    ]);
  });
});

const CSV = [
  "Project URL,SHA Detected,Pytest Test Name (PathToFile::TestClass::TestMethod or PathToFile::TestMethod),Category,Status,PR Link,Notes",
  "https://github.com/didix21/mdutils,2ef859ecc1e4f1a3e24f4150c96f61180bc57ceb,tests/test_mdutils.py::TestMdUtils::test_new_header,OD-Vic,Accepted,https://github.com/didix21/mdutils/pull/76,",
  "https://github.com/didix21/mdutils,2ef859ecc1e4f1a3e24f4150c96f61180bc57ceb,tests/test_mdutils.py::TestMdUtils::test_other,OD-Vic,Accepted,https://github.com/didix21/mdutils/pull/76,",
  'https://github.com/o/Pyro5,1111111111111111111111111111111111111111,tests/test_x.py::test_y,OD,Opened,,"notes, with a comma"',
  "https://github.com/o/brittle,2222222222222222222222222222222222222222,tests/test_b.py::test_b,OD-Brit,,,",
  "https://github.com/o/nod,3333333333333333333333333333333333333333,tests/test_n.py::test_n,NOD,,,",
  "https://github.com/o/gone,4444444444444444444444444444444444444444,tests/test_g.py::test_g,OD-Vic,,,",
].join("\n");

describe("buildQueueFiles", () => {
  it("puts accepted OD fixes in the benchmark at their IDoFT commit and other OD repos in the backlog at their latest commit", async () => {
    const heads: Record<string, string> = {
      "https://github.com/o/Pyro5": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "https://github.com/o/brittle": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    };
    const built = await buildQueueFiles(CSV, async (url) => heads[url]);

    expect(built.cases).toEqual([
      { id: "mdutils", repo: "https://github.com/didix21/mdutils", commit: "2ef859ecc1e4f1a3e24f4150c96f61180bc57ceb" },
    ]);
    expect(built.backlog).toEqual([
      { id: "pyro5-aaaaaaa", repo: "https://github.com/o/Pyro5", commit: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" },
      { id: "brittle-bbbbbbb", repo: "https://github.com/o/brittle", commit: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" },
    ]);
    expect(built.skipped).toEqual([{ repo: "https://github.com/o/gone", reason: "no latest commit (git ls-remote failed)" }]);
    // The benchmark carries no test names or labels: the agents must find them by experiment.
    expect(JSON.stringify(built.cases)).not.toContain("test_new_header");
  });

  it("normalises Project URLs to https://github.com/<owner>/<repo> so rows for the same repo merge", async () => {
    const csv = [
      CSV.split("\n")[0],
      "https://github.com/pyasi/pybuildkite/issues/72,5555555555555555555555555555555555555555,tests/test_a.py::test_a,OD,Opened,,",
      "https://github.com/pyasi/pybuildkite,5555555555555555555555555555555555555555,tests/test_b.py::test_b,OD-Vic,,,",
      "https://github.com/scikit-hep/scikit-hep/,6666666666666666666666666666666666666666,tests/test_c.py::test_c,OD,,,",
      "https://github.com/scikit-hep/scikit-hep/pull/9,6666666666666666666666666666666666666666,tests/test_d.py::test_d,OD-Brit,,,",
      "https://github.com/didix21/mdutils.git,2ef859ecc1e4f1a3e24f4150c96f61180bc57ceb,tests/test_m.py::test_m,OD-Vic,Accepted,,",
      "https://github.com/didix21/mdutils/,2ef859ecc1e4f1a3e24f4150c96f61180bc57ceb,tests/test_n.py::test_n,OD-Vic,Accepted,,",
    ].join("\n");
    const asked: string[] = [];
    const built = await buildQueueFiles(csv, async (url) => {
      asked.push(url);
      return "cccccccccccccccccccccccccccccccccccccccc";
    });

    expect(asked).toEqual(["https://github.com/pyasi/pybuildkite", "https://github.com/scikit-hep/scikit-hep"]);
    expect(built.backlog.map((item) => [item.id, item.repo])).toEqual([
      ["pybuildkite-ccccccc", "https://github.com/pyasi/pybuildkite"],
      ["scikit-hep-ccccccc", "https://github.com/scikit-hep/scikit-hep"],
    ]);
    expect(built.cases).toEqual([
      { id: "mdutils", repo: "https://github.com/didix21/mdutils", commit: "2ef859ecc1e4f1a3e24f4150c96f61180bc57ceb" },
    ]);
  });

  it("drops every trailing slash and .git from a non-GitHub Project URL", () => {
    expect(normalizeProjectUrl(" https://gitlab.com/o/r.git/// ")).toBe("https://gitlab.com/o/r");
    expect(normalizeProjectUrl("https://gitlab.com/o/r//")).toBe("https://gitlab.com/o/r");
    expect(normalizeProjectUrl("https://github.com/o/r.git///")).toBe("https://github.com/o/r");
  });

  it("names a case after the repo even when its URL ends in several slashes", async () => {
    const csv = [CSV.split("\n")[0], "https://gitlab.com/o/Some.Repo.git///,7777777777777777777777777777777777777777,tests/test_e.py::test_e,OD,,,"].join("\n");
    const built = await buildQueueFiles(csv, async () => "dddddddddddddddddddddddddddddddddddddddd");
    expect(built.backlog.map((item) => [item.id, item.repo])).toEqual([["some.repo-ddddddd", "https://gitlab.com/o/Some.Repo"]]);
  });

  it("refuses a CSV without the IDoFT columns", async () => {
    await expect(buildQueueFiles("a,b\n1,2\n", async () => undefined)).rejects.toThrow(/Project URL/);
  });
});
