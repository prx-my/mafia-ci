# The conductor image: Mafia CI itself, driving the host's Docker through a mounted socket
# (compose.yaml, docs/docker.md). Not to be confused with docker/Dockerfile, the per-project
# test image (mafia-py:<python>-<hash>) that this container builds and runs on the host's daemon.

FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
COPY scripts ./scripts
COPY tests ./tests
RUN npm run build

FROM node:22-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

FROM node:22-bookworm-slim
# git, and the Docker client from Docker's apt repo: docker-ce-cli plus the buildx plugin (client
# side only, no daemon), so `docker build` of the sandbox image uses BuildKit rather than the
# deprecated legacy builder. The workdirs under the mounted work root may be owned by another uid
# (a host run), so every directory is safe to git.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl git gnupg \
 && install -m 0755 -d /etc/apt/keyrings \
 && curl -fsSL https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc \
 && chmod a+r /etc/apt/keyrings/docker.asc \
 && echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/debian bookworm stable" \
    > /etc/apt/sources.list.d/docker.list \
 && apt-get update \
 && apt-get install -y --no-install-recommends docker-ce-cli docker-buildx-plugin \
 && apt-get purge -y --auto-remove curl gnupg \
 && rm -rf /var/lib/apt/lists/* \
 && git config --system --add safe.directory '*'
WORKDIR /app
COPY package.json ./
COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY assets ./assets
COPY benchmark ./benchmark
COPY cases ./cases
COPY docker ./docker
COPY sandbox ./sandbox
# Omega's telemetry stays off; state/ and runs/ default to /app/state and /app/runs (the CLI
# resolves them from the working directory), which compose.yaml mounts from the host.
ENV OMEGA_TELEMETRY=0 \
    NODE_ENV=production
# Root, so the mounted socket works everywhere: its owner and group differ between Docker Desktop
# (root:root, proxied), colima and Linux (root:docker, with a host-specific gid).
ENTRYPOINT ["node", "dist/src/cli.js"]
CMD ["help"]
