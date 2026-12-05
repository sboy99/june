# syntax=docker/dockerfile:1

FROM python:3.12-slim AS builder
COPY --from=ghcr.io/astral-sh/uv:latest /uv /usr/local/bin/uv
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never
WORKDIR /app
COPY pyproject.toml uv.lock README.md ./
COPY src ./src
RUN uv sync --frozen --no-dev --no-editable

FROM python:3.12-slim
RUN groupadd --system --gid 10001 june \
    && useradd --system --uid 10001 --gid june --home-dir /app --shell /usr/sbin/nologin june \
    && mkdir -p /data /workspace \
    && chown june:june /data /workspace
WORKDIR /app
COPY --from=builder /app/.venv /app/.venv
COPY persona ./persona
ENV PATH="/app/.venv/bin:$PATH" \
    PYTHONUNBUFFERED=1 \
    JUNE_PERSONA_PATH=/app/persona/SOUL.md \
    JUNE_DATA_DIR=/data \
    JUNE_WORKSPACE_DIR=/workspace \
    JUNE_SANDBOX_BACKEND=local
VOLUME ["/data", "/workspace"]
USER june
ENTRYPOINT ["june"]
