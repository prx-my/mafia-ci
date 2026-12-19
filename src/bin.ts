import { accessSync, constants, statSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";

/**
 * Where external tools are looked up, in order. Fixed directories rather than
 * `PATH`, so a writable directory early in `PATH` cannot substitute a binary.
 */
export function searchDirs(): string[] {
  return ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", join(homedir(), ".local", "bin")];
}

/** The external tools we spawn, with the environment variable that overrides each one's location. */
const TOOLS = {
  docker: "MAFIA_DOCKER_BIN",
  git: "MAFIA_GIT_BIN",
  tirion: "MAFIA_TIRION_BIN",
} as const;

export type Tool = keyof typeof TOOLS;

function isExecutableFile(path: string): boolean {
  try {
    if (!statSync(path).isFile()) return false;
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * The absolute path of `name`: the override in `env[envVar]` if set (it must be an
 * absolute path to an executable file), otherwise the first executable `name` in `dirs`
 * (the `command -v` equivalent over fixed directories). Throws if none is found.
 */
export function resolveBin(
  name: string,
  envVar: string,
  dirs: readonly string[] = searchDirs(),
  env: NodeJS.ProcessEnv = process.env,
): string {
  const override = env[envVar];
  if (override) {
    if (!isAbsolute(override)) throw new Error(`${envVar} must be an absolute path, got ${JSON.stringify(override)}`);
    if (!isExecutableFile(override)) throw new Error(`${envVar}=${override} is not an executable file`);
    return override;
  }
  for (const dir of dirs) {
    const candidate = join(dir, name);
    if (isExecutableFile(candidate)) return candidate;
  }
  throw new Error(`${name} not found in ${dirs.join(", ")}; set ${envVar} to its absolute path`);
}

const resolved = new Map<Tool, string>();

/** The absolute path of a tool, resolved once per process and then reused. */
export function bin(tool: Tool): string {
  let path = resolved.get(tool);
  if (path === undefined) {
    path = resolveBin(tool, TOOLS[tool]);
    resolved.set(tool, path);
  }
  return path;
}
