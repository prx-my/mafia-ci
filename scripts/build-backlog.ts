// Builds the night queue's IDoFT tiers from py-data.csv (github.com/TestingResearchIllinois/idoft):
//   npm run build-backlog -- --csv <py-data.csv> [--out benchmark] [--write-cases]
// writes <out>/backlog.json (OD repos at their latest commit, resolved with `git ls-remote`) and,
// with --write-cases, <out>/cases.json (repos with an accepted upstream fix, at their IDoFT commit).
// Neither file names a test or a label: the agents find victims and culprits by experiment.
// The clean controls live in <out>/controls.json, which this script never writes.
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { bin } from "../src/bin.js";
import { parseArgs } from "../src/cli.js";
import { buildQueueFiles, keepSubdirs, readEntries } from "../src/queue/queue.js";

const execFileAsync = promisify(execFile);

async function latestCommit(repo: string): Promise<string | undefined> {
  try {
    const { stdout } = await execFileAsync(bin("git"), ["ls-remote", repo, "HEAD"], {
      timeout: 30_000,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    });
    return /^([0-9a-f]{40})\s+HEAD$/m.exec(stdout)?.[1];
  } catch {
    return undefined;
  }
}

const { flags } = parseArgs(["build-backlog", ...process.argv.slice(2)]);
if (typeof flags.csv !== "string") throw new Error("--csv <path to IDoFT py-data.csv> is required");
const out = resolve(typeof flags.out === "string" ? flags.out : "benchmark");
const built = await buildQueueFiles(readFileSync(flags.csv, "utf8"), latestCommit);
mkdirSync(out, { recursive: true });
const write = (name: string, value: unknown) => writeFileSync(join(out, name), `${JSON.stringify(value, null, 2)}\n`);
write("backlog.json", built.backlog);
if (flags["write-cases"]) {
  // A monorepo's subdir (e.g. beam's sdks/python) is set by hand; keep it.
  const file = join(out, "cases.json");
  write("cases.json", existsSync(file) ? keepSubdirs(built.cases, readEntries(file)) : built.cases);
}
console.log(`backlog: ${built.backlog.length} repos; accepted-fix cases: ${built.cases.length}${flags["write-cases"] ? " (written)" : ""}`);
for (const skip of built.skipped) console.log(`skipped ${skip.repo}: ${skip.reason}`);
