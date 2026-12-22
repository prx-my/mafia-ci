// Child process for resume.test.ts (run from dist/, built once by tests/build-once.ts): investigates the odrepo
// fixture with the fake, slow sandbox, so the test can SIGKILL it mid-investigation.
import { Night } from "../../src/workflow/night.js";
import { fakeOdrepo } from "./fake-sandbox.js";

const [stateDir, runsDir, delayMs] = process.argv.slice(2);
if (!stateDir || !runsDir) throw new Error("usage: fake-worker <stateDir> <runsDir> [delayMs]");
const { sandbox } = fakeOdrepo({ delayMs: Number(delayMs ?? 150) });
const night = new Night({ stateDir, runsDir }, { sandbox, model: { env: {} } });
const result = await night.start({
  caseId: "odrepo",
  repo: "file:///fixtures/odrepo",
  commit: "abc123",
  python: "3.12",
  mode: "investigate",
  night: "2026-12-20",
});
console.log(`worker finished: ${result.status} ${result.state.verdict}`);
