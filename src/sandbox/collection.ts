/** Lines of the collection log a collection failure's reason ends with. */
const COLLECTION_TAIL_LINES = 20;

/** pytest's own exit codes: tests failed, interrupted, internal error, usage error, none collected. */
const PYTEST_EXIT_CODES: ReadonlySet<number> = new Set([1, 2, 3, 4, 5]);

/**
 * Whether a container exit is pytest's own: pytest ran, so a collection that produced nothing is
 * the repo's state (e.g. a missing test dependency), not a crash (Docker's 125-127, a kill).
 */
export function isPytestExit(code: number | null): boolean {
  return code !== null && PYTEST_EXIT_CODES.has(code);
}

/**
 * Why pytest could not collect the suite: the exit code and the log's first error line (pytest's
 * `E   <exception>` line, else an `ERROR:` or `<Name>Error` line), then the log's last 20 lines.
 */
export function collectionFailureReason(code: number | null, log: string): string {
  if (!log.trim()) return `test collection failed (exit ${code}): the collection log is empty`;
  const lines = log.trimEnd().split("\n");
  const trimmed = lines.map((line) => line.trim());
  const exception = trimmed.find((line) => /^E\s+\S/.test(line))?.replace(/^E\s+/, "");
  const first = exception ?? trimmed.find((line) => /^(ERROR\b|\w*Error\b)/.test(line));
  return [
    `test collection failed (exit ${code})${first ? `: ${first}` : ""}`,
    `--- last ${COLLECTION_TAIL_LINES} lines of the collection log ---`,
    ...lines.slice(-COLLECTION_TAIL_LINES),
  ].join("\n");
}
