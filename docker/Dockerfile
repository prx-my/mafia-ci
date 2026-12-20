# The sandbox image for target repos, one per Python version: mafia-py:<python>-<hash>, the hash
# of this file and sandbox/mafia_runner.py (src/sandbox/runner.ts, imageTag), so a change here is
# built again; mafia-py:<python> is an alias of the latest one built.
# Build context is sandbox/ (it holds the pytest plugin, installed at /opt/mafia).
ARG PYTHON=3.12
FROM python:${PYTHON}-slim
# A compiler for packages that build C extensions (apache/beam), and git for builds that shell out
# to it; the workdir is mounted from the host and owned by another uid, so every dir is safe to git.
RUN apt-get update \
 && apt-get install -y --no-install-recommends gcc g++ make libc6-dev git \
 && rm -rf /var/lib/apt/lists/* \
 && git config --system --add safe.directory '*'
COPY --from=ghcr.io/astral-sh/uv:0.11 /uv /uvx /bin/
COPY mafia_runner.py /opt/mafia/mafia_runner.py
ENV PYTHONPATH=/opt/mafia \
    PYTHONDONTWRITEBYTECODE=1 \
    UV_CACHE_DIR=/tmp/uv-cache \
    UV_PYTHON_DOWNLOADS=never \
    UV_LINK_MODE=copy
WORKDIR /work
