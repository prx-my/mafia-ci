import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";

/**
 * The variables a `.env` file adds: parsed with Node's `util.parseEnv`, minus
 * keys with an empty value (the blanks copied from `.env.example`) and keys the
 * real environment already sets (the real environment wins). `text` undefined
 * means no file: nothing to add.
 */
export function envFileUpdates(
  text: string | undefined,
  env: Readonly<Record<string, string | undefined>>,
): Record<string, string> {
  if (text === undefined) return {};
  const updates: Record<string, string> = {};
  for (const [key, value] of Object.entries(parseEnv(text))) {
    if (value === undefined || value === "") continue;
    if (env[key] !== undefined) continue;
    updates[key] = value;
  }
  return updates;
}

/** Reads `file` if it exists and sets its new keys on `env`; returns the keys set. Never logs a value. */
export function loadEnvFile(file: string, env: Record<string, string | undefined> = process.env): string[] {
  let text: string | undefined;
  try {
    text = readFileSync(file, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }
  const updates = envFileUpdates(text, env);
  Object.assign(env, updates);
  return Object.keys(updates);
}
