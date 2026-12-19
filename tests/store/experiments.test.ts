import { appendFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ExperimentStore,
  experimentKey,
  runOrServe,
  type ExperimentResult,
  type ExperimentSpec,
} from "../../src/store/experiments.js";

const spec: ExperimentSpec = {
  repo: "didix21/mdutils",
  commit: "2ef859e",
  patchHash: "none",
  order: ["tests/test_a.py::test_x[a b-1]", "tests/test_b.py::test_new_header"],
  envHash: "py311-abc",
  replicate: 0,
};

const result: ExperimentResult = {
  outcomes: {
    "tests/test_a.py::test_x[a b-1]": "passed",
    "tests/test_b.py::test_new_header": "failed",
  },
  durationMs: 1234,
  logPath: "runs/raw/exp-1.log",
};

let dir: string;
let file: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "mafia-exp-"));
  file = join(dir, "experiments.jsonl");
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("experimentKey", () => {
  it("is a sha256 hex digest that is stable for the same spec", () => {
    const key = experimentKey(spec);
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(experimentKey({ ...spec, order: [...spec.order] })).toBe(key);
  });

  it("does not depend on property order", () => {
    const reordered: ExperimentSpec = {
      replicate: spec.replicate,
      envHash: spec.envHash,
      order: spec.order,
      patchHash: spec.patchHash,
      commit: spec.commit,
      repo: spec.repo,
    };
    expect(experimentKey(reordered)).toBe(experimentKey(spec));
  });

  it("differs when replicate, patchHash or order differ", () => {
    const key = experimentKey(spec);
    expect(experimentKey({ ...spec, replicate: 1 })).not.toBe(key);
    expect(experimentKey({ ...spec, patchHash: "deadbeef" })).not.toBe(key);
    expect(experimentKey({ ...spec, order: [...spec.order].reverse() })).not.toBe(key);
  });
});

describe("ExperimentStore", () => {
  it("persists results across instances", () => {
    const key = experimentKey(spec);
    const store = new ExperimentStore(file);
    expect(store.get(key)).toBeUndefined();
    store.put(key, spec, result);
    expect(store.get(key)).toEqual(result);

    const reloaded = new ExperimentStore(file);
    expect(reloaded.get(key)).toEqual(result);
    expect(reloaded.counters()).toEqual({ completed: 1, repeated: 0 });
  });

  it("counts a second put for an existing key as repeated and keeps the first result", () => {
    const key = experimentKey(spec);
    const store = new ExperimentStore(file);
    store.put(key, spec, result);
    store.put(key, spec, { ...result, durationMs: 9 });
    expect(store.get(key)).toEqual(result);
    expect(store.counters()).toEqual({ completed: 1, repeated: 1 });
    expect(new ExperimentStore(file).counters()).toEqual({ completed: 1, repeated: 1 });
  });

  it("loads every complete record from a file ending in a half-written line (Review Focus 3)", () => {
    const first = new ExperimentStore(file);
    const keys = [0, 1, 2].map((replicate) => experimentKey({ ...spec, replicate }));
    keys.forEach((key, replicate) => first.put(key, { ...spec, replicate }, result));
    const partialKey = experimentKey({ ...spec, replicate: 3 });
    appendFileSync(file, `{"key":"${partialKey}","spec":{"repo":"didix`);

    const store = new ExperimentStore(file);
    for (const key of keys) expect(store.get(key)).toEqual(result);
    expect(store.get(partialKey)).toBeUndefined();
    expect(store.counters()).toEqual({ completed: 3, repeated: 0 });

    store.put(partialKey, { ...spec, replicate: 3 }, result);
    expect(store.counters()).toEqual({ completed: 4, repeated: 0 });
    expect(readFileSync(file, "utf8").endsWith("\n")).toBe(true);
    expect(new ExperimentStore(file).counters()).toEqual({ completed: 4, repeated: 0 });
  });
});

describe("runOrServe", () => {
  it("calls run once when called twice with the same spec", async () => {
    const store = new ExperimentStore(file);
    const run = vi.fn(async () => result);
    expect(await runOrServe(store, spec, run)).toEqual(result);
    expect(await runOrServe(store, { ...spec }, run)).toEqual(result);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith(spec);
    expect(store.counters()).toEqual({ completed: 1, repeated: 0 });
  });

  it("serves from the file after a restart without calling run", async () => {
    await runOrServe(new ExperimentStore(file), spec, async () => result);
    const run = vi.fn(async () => result);
    expect(await runOrServe(new ExperimentStore(file), spec, run)).toEqual(result);
    expect(run).not.toHaveBeenCalled();
  });

  it("shares one in-flight run between concurrent calls for the same key", async () => {
    const store = new ExperimentStore(file);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const run = vi.fn(async () => {
      await gate;
      return result;
    });
    const both = Promise.all([runOrServe(store, spec, run), runOrServe(store, spec, run)]);
    release();
    expect(await both).toEqual([result, result]);
    expect(run).toHaveBeenCalledTimes(1);
    expect(store.counters()).toEqual({ completed: 1, repeated: 0 });
  });

  it("stores nothing when run fails, so a later call runs again", async () => {
    const store = new ExperimentStore(file);
    await expect(
      runOrServe(store, spec, async () => {
        throw new Error("docker died");
      }),
    ).rejects.toThrow("docker died");
    expect(store.get(experimentKey(spec))).toBeUndefined();
    const run = vi.fn(async () => result);
    expect(await runOrServe(store, spec, run)).toEqual(result);
    expect(run).toHaveBeenCalledTimes(1);
    expect(store.counters()).toEqual({ completed: 1, repeated: 0 });
  });
});
