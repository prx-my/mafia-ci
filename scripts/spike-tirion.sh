#!/usr/bin/env bash
# Spike for Task 4: can Tirion repair a leak headlessly with the flags execTirion uses?
# Run from a normal shell (not from inside a Tirion session):  scripts/spike-tirion.sh
# It builds a tiny two-file pytest fixture in a temp dir, runs Tirion on it once,
# then prints the result JSON and `git diff --stat`. The temp dir is kept for inspection.
# Expected: JSON with `outcome` and `session_id`, and a non-empty diff touching test_leak.py.
set -euo pipefail

TIRION_BIN="${TIRION_BIN:-tirion}"
TIMEOUT_SEC="${TIMEOUT_SEC:-600}"
COST_CAP_USD="${COST_CAP_USD:-1.5}"

work="$(mktemp -d "${TMPDIR:-/tmp}/mafia-spike.XXXXXX")"
repo="$work/odrepo"
mkdir -p "$repo"

cat > "$repo/test_leak.py" <<'PY'
import os


def test_leak():
    os.environ["MAFIA_MODE"] = "debug"
    assert os.environ["MAFIA_MODE"] == "debug"
PY

cat > "$repo/test_victim.py" <<'PY'
import os


def test_victim():
    assert "MAFIA_MODE" not in os.environ
PY

cd "$repo"
git init -q
# Staged, not committed: `git diff` then shows Tirion's edits without needing a signed commit.
git add -A
# Same cost cap execTirion writes; kept out of the diff like the worker does.
printf '[limits]\nsession_cost_cap_usd = %s\n' "$COST_CAP_USD" > tirion-settings.toml
echo "tirion-settings.toml" >> .git/info/exclude

result="$work/tirion-1.json"
session="spike-$(date +%Y%m%d%H%M%S)-$$"
echo "fixture: $repo"
echo "tirion:  $("$TIRION_BIN" --version)"

set +e
"$TIRION_BIN" -C "$repo" \
  --prompt "make test_leak restore the environment" \
  --format result-json \
  --result-file "$result" \
  --timeout "$TIMEOUT_SEC" \
  --prompt-permission-mode fail-on-ask \
  --access workspace \
  --max-model-requests 60 \
  --session-id "$session" \
  --resume-existing \
  > "$work/stdout.json" 2> "$work/stderr.log"
code=$?
set -e

echo "exit code: $code   (0 succeeded, 75 retryable, other failed)"
echo "--- result JSON ($result)"
if [ -s "$result" ]; then cat "$result"; else echo "(missing or empty; stderr follows)"; cat "$work/stderr.log"; fi
echo
echo "--- git diff --stat"
# Mark only untracked, non-ignored files: `git add --all` with the exclude pathspec still
# exits 1 ("paths are ignored") when tirion-settings.toml is git-ignored.
untracked="$(git ls-files --others --exclude-standard -- . ':(exclude)tirion-settings.toml')"
if [ -n "$untracked" ]; then
  git ls-files -z --others --exclude-standard -- . ':(exclude)tirion-settings.toml' |
    git --literal-pathspecs add --intent-to-add --pathspec-from-file=- --pathspec-file-nul
fi
git diff --stat -- . ':(exclude)tirion-settings.toml'
echo "--- kept: $work"
