// Vitest globalSetup: builds dist/ once, before any test file starts. Tests that spawn a child
// process from dist/ (resume.test.ts, resume.docker.test.ts, early-edition.test.ts) rely on it.
// Building in each file's beforeAll raced: one file's child loaded a module while another file's
// tsc was still writing it. A failed build throws here, which fails the whole run.
import { execFileSync } from "node:child_process";
import { join } from "node:path";

export default function setup(): void {
  const root = join(import.meta.dirname, "..");
  execFileSync(process.execPath, [join(root, "node_modules", "typescript", "bin", "tsc"), "-p", join(root, "tsconfig.json")], {
    cwd: root,
    stdio: "inherit",
  });
}
