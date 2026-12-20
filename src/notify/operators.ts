type Env = Readonly<Record<string, string | undefined>>;

export type Platform = "discord" | "slack";

/** The `.env` variable listing each app's operators. */
export const OPERATOR_VARS: Readonly<Record<Platform, string>> = {
  discord: "MAFIA_OPERATORS_DISCORD",
  slack: "MAFIA_OPERATORS_SLACK",
};

export const NOT_OPERATOR = "Only the night shift's operators can do that.";

/** The operator ids in `env` (comma-separated; Discord user or role ids, Slack user ids). */
export function operatorIds(env: Env, platform: Platform): string[] {
  return (env[OPERATOR_VARS[platform]] ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
}

/**
 * Why `userId` (with `roleIds`, Discord only) may not start a night, call it in, post the paper,
 * approve or reject; undefined for an operator. With no operators set, nobody may, and the answer
 * names the variable to set: these are never open to everyone by default.
 */
export function operatorRefusal(env: Env, platform: Platform, userId: string, roleIds: readonly string[] = []): string | undefined {
  const ids = operatorIds(env, platform);
  if (!ids.length) {
    const who = platform === "discord" ? "user or role ids" : "user ids";
    return `No operators are set, so nobody can do that yet: set ${OPERATOR_VARS[platform]} in .env (comma-separated ${who}).`;
  }
  const allowed = new Set(ids);
  if (allowed.has(userId) || roleIds.some((role) => allowed.has(role))) return undefined;
  return NOT_OPERATOR;
}
