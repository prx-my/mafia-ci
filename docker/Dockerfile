# The sandbox image for target repos, one per Python version: mafia-py:<python>.
# Build context is sandbox/ (it holds the pytest plugin, installed at /opt/mafia).
ARG PYTHON=3.12
FROM python:${PYTHON}-slim
COPY --from=ghcr.io/astral-sh/uv:0.11 /uv /uvx /bin/
COPY mafia_runner.py /opt/mafia/mafia_runner.py
ENV PYTHONPATH=/opt/mafia \
    PYTHONDONTWRITEBYTECODE=1 \
    UV_CACHE_DIR=/tmp/uv-cache \
    UV_PYTHON_DOWNLOADS=never \
    UV_LINK_MODE=copy
WORKDIR /work
