// The collection failure helpers; no Docker needed.
import { describe, expect, it } from "vitest";
import { collectionFailureReason, isPytestExit } from "../../src/sandbox/collection.js";

describe("collectionFailureReason", () => {
  it("names pytest's exception line (beam, typeguard), then the log's last 20 lines", () => {
    const log = [
      "ImportError while loading conftest '/work/sdks/python/conftest.py'.",
      "conftest.py:26: in <module>",
      "    from apache_beam.options import pipeline_options",
      "E   ModuleNotFoundError: No module named 'google'",
      "",
    ].join("\n");
    const [head, banner, ...rest] = collectionFailureReason(4, log).split("\n");
    expect(head).toBe("test collection failed (exit 4): ModuleNotFoundError: No module named 'google'");
    expect(banner).toBe("--- last 20 lines of the collection log ---");
    expect(rest).toEqual(log.trimEnd().split("\n"));
  });

  it("names pytest's ERROR line when there is no exception line (proxy.py)", () => {
    const log = `${Array.from({ length: 30 }, (_, i) => `line ${i}`).join("\n")}\nERROR: Error importing plugin "pytest_cov": No module named 'pytest_cov'\n`;
    const lines = collectionFailureReason(4, log).split("\n");
    expect(lines[0]).toBe(`test collection failed (exit 4): ERROR: Error importing plugin "pytest_cov": No module named 'pytest_cov'`);
    expect(lines.slice(2)).toHaveLength(20);
    expect(lines.at(-1)).toContain("pytest_cov");
  });

  it("still says why with no error line or an empty log", () => {
    expect(collectionFailureReason(2, "just output\n").split("\n")[0]).toBe("test collection failed (exit 2)");
    expect(collectionFailureReason(2, "")).toBe("test collection failed (exit 2): the collection log is empty");
  });
});

describe("isPytestExit", () => {
  it("is pytest's exit codes 1-5 only, not success, Docker's own or a kill", () => {
    for (const code of [1, 2, 3, 4, 5]) expect(isPytestExit(code)).toBe(true);
    for (const code of [0, 125, 126, 127, 137, null]) expect(isPytestExit(code)).toBe(false);
  });
});
