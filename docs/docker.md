# Running Mafia CI in Docker

`compose.yaml` runs Mafia CI from the root `Dockerfile` (the conductor image: Node, git and the Docker client). Each project's tests still run in their own `mafia-py:<python>-<hash>` containers from `docker/Dockerfile`, the same way they do on a Mac.

```sh
docker compose run --rm mafia-ci investigate --case mdutils   # prove a case, no keys
docker compose run --rm mafia-ci evidence --case mdutils      # print its evidence again
docker compose --profile bots up -d bots                      # the bots, after filling in .env
```

Any CLI command works the same way: `docker compose run --rm mafia-ci <command> [flags]` matches `npm run <command> -- [flags]`, and `run`, which has no npm script, matches `node dist/src/cli.js run [flags]`.

## Mounts

- **`/var/run/docker.sock`.** The container has no Docker daemon of its own. It drives the host's Docker through the socket, so the test containers and the `mafia-py` images are created on the host, next to the Mafia CI container, not inside it.
- **`${HOME}/.mafia-ci` at the same path.** The host's daemon resolves every bind mount, so a path Mafia CI passes to `docker run --mount` must exist on the **host**. The work root is therefore mounted at the identical path, and `MAFIA_WORK_ROOT=${HOME}/.mafia-ci/work` points at it. A path under your home directory works with Docker Desktop, colima (which shares only the home directory with its VM) and Linux. Building the sandbox image needs no shared path: the Docker client sends the build context.
- **`./state` and `./runs`.** These are mounted at `/app/state` and `/app/runs`, the CLI's default `--state` and `--runs`, so the case records, the runs log and the Gazette land in your checkout, where you can open them.
- **`${HOME}/.mafia-ci/omega` at `/root/.omega`.** Omega encrypts the run store (`state/runs.json`) with a key it creates at `/root/.omega/store.key` on first use. Without this mount every `--rm` container would make a new key and could not read the previous run's state, so reuse, `resume`, `plug-test` and the bots after a restart would all fail. The key is generated on your machine, never baked into the image or `compose.yaml`. **Deleting `~/.mafia-ci/omega/store.key` makes the saved state unreadable**; delete `state` along with it.

**colima:** colima shares only your home folder with its VM, so clone the repo somewhere under your home folder. Otherwise `./state` and `./runs` are created inside the VM instead of on your Mac, and you won't see the case records or the Gazette.

**Warning: the socket gives the container full control of the host's Docker, which amounts to root on the host.** Run this only on your own machine or a server you control.

The container runs as root, because the socket's owner and group differ between Docker Desktop, colima and Linux, and root reaches the socket on all three. The test containers run with the same uid. On Linux, files that Mafia CI creates in `~/.mafia-ci/work`, `./state` and `./runs` are therefore owned by root (see Cleanup). Docker Desktop and colima map them to your user.

## Repairs

There is no Tirion in the image, so **the Doctor makes no repairs in the container**. `investigate` needs neither keys nor Tirion. With `run` or a night, the Doctor reports the repair as skipped (Tirion not found), as it does on any machine without Tirion. The case still ends with its proven culprit and evidence. Repairs happen where Tirion is installed and signed in: run `npm run night` or `npm run build && node dist/src/cli.js run --case <id>` there (see the README's [Without Docker](../README.md#without-docker-for-mafia-ci-itself)). In the container, `docker compose run --rm mafia-ci run --case <id>` runs the same full case, and the Doctor reports the repair as skipped.

## Running a night

```sh
docker compose run --rm mafia-ci night --hours 6.5   # work the queue; Ctrl-C or `docker stop` ends it cleanly
docker compose run --rm mafia-ci score               # score the night against the ground truth
docker compose run --rm mafia-ci gazette             # write the Gazette, post it where .env configures
```

The `bots` service runs the daily schedule and answers `/goodnight`, `/wakeup` and `/nightshift`. A night started there runs inside the bots container. The `bots` service needs `.env` with the Discord and/or Slack keys (see [setup-discord.md](setup-discord.md) and [setup-slack.md](setup-slack.md)). Follow it with `docker compose --profile bots logs -f bots` and stop it with `docker compose --profile bots down`.

## Cleanup

```sh
rm -rf ~/.mafia-ci/work                                    # cloned projects and their venvs (sudo on Linux)
docker image rm $(docker image ls -q 'mafia-py')            # the per-project test images
docker image rm mafia-ci:local                              # the conductor image
rm -rf state                                                # case records and experiments (sudo on Linux)
rm -rf ~/.mafia-ci/omega                                    # Omega's store key: only together with state
```

Deleting `state` makes the next `investigate` run its experiments again. Keep it to reuse them. Deleting `~/.mafia-ci/omega` while keeping `state` leaves that state unreadable.
