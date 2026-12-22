// Child process for early-edition.test.ts (run from dist/, built once by tests/build-once.ts): works a one-case night of the
// odrepo fixture with the fake, slow sandbox and the night command's SIGTERM stop, so the test can
// call it in mid-investigation.
import { Night } from "../../src/workflow/night.js";
import { runNightly } from "../../src/workflow/nightly.js";
import { NightStop, stopOnSigterm } from "../../src/workflow/stop.js";
import { fakeOdrepo } from "./fake-sandbox.js";

const [stateDir, runsDir, delayMs] = process.argv.slice(2);
if (!stateDir || !runsDir) throw new Error("usage: fake-night-worker <stateDir> <runsDir> [delayMs]");
const { sandbox } = fakeOdrepo({ delayMs: Number(delayMs ?? 150) });
const stop = new NightStop();
stopOnSigterm(stop);
let served = false;
const result = await runNightly({
  night: "2026-12-20",
  stateDir,
  runsDir,
  queue: {
    nextItem: () => {
      if (served) return null;
      served = true;
      return { id: "odrepo", repo: "file:///fixtures/odrepo", commit: "abc123", python: "3.12", source: "benchmark" };
    },
  },
  runner: new Night({ stateDir, runsDir }, { sandbox, model: { env: {} }, stop }),
  deadline: Date.now() + 3_600_000,
  mode: "investigate",
  stop,
  queued: 1,
  freeDiskBytes: () => Number.MAX_SAFE_INTEGER,
  cleanup: async () => {},
});
console.log(`night stopped: ${result.stopReason}`);
