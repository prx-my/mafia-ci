/**
 * Classic delta debugging (Zeller's ddmin) over the tests that precede a
 * victim. `fails(subset)` runs `subset` followed by the victim and reports
 * whether the victim failed.
 *
 * Every subset keeps the tests' relative order in `prefix`. Each distinct
 * subset is asked about at most once. The result is 1-minimal: it fails, and
 * removing any single test from it makes it pass.
 *
 * `hint` (e.g. culprits recalled from an earlier night) is tested as the first
 * candidate set, after the whole prefix: if it still fails, the search goes on
 * inside it only; if not, the search runs as without a hint. A hint is never a
 * verdict: only tonight's `fails` answers decide.
 *
 * Throws if the whole prefix does not fail, because then there is nothing to
 * minimise.
 */
export async function ddmin(
  prefix: string[],
  fails: (subset: string[]) => Promise<boolean>,
  hint: readonly string[] = [],
): Promise<string[]> {
  const answers = new Map<string, boolean>();
  const test = async (subset: string[]): Promise<boolean> => {
    const key = JSON.stringify(subset);
    let answer = answers.get(key);
    if (answer === undefined) {
      answer = await fails(subset);
      answers.set(key, answer);
    }
    return answer;
  };

  if (!(await test(prefix))) throw new Error("ddmin: the whole prefix does not fail");

  let current = prefix;
  const hinted = prefix.filter((test) => hint.includes(test));
  if (hinted.length > 0 && hinted.length < prefix.length && (await test(hinted))) current = hinted;
  let n = 2;
  while (current.length >= 2) {
    const chunks = split(current, n);
    let reduced = false;

    for (const chunk of chunks) {
      if (await test(chunk)) {
        current = chunk;
        n = 2;
        reduced = true;
        break;
      }
    }

    // With two chunks, each complement is the other chunk, already tested.
    if (!reduced && n > 2) {
      for (let i = 0; i < chunks.length; i++) {
        const complement = chunks.filter((_, j) => j !== i).flat();
        if (await test(complement)) {
          current = complement;
          n = Math.max(n - 1, 2);
          reduced = true;
          break;
        }
      }
    }

    if (!reduced) {
      if (n >= current.length) break;
      n = Math.min(n * 2, current.length);
    }
  }
  return current;
}

/** Splits `items` into `n` contiguous, near-equal, non-empty chunks. */
function split(items: string[], n: number): string[][] {
  const chunks: string[][] = [];
  let start = 0;
  for (let i = 0; i < n; i++) {
    const end = start + Math.floor((items.length - start) / (n - i));
    chunks.push(items.slice(start, end));
    start = end;
  }
  return chunks;
}
