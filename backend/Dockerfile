# syntax=docker/dockerfile:1
# API와 Worker는 같은 이미지, 다른 진입점 (architecture §7, ADR-001).
ARG PYTHON_IMAGE=python:3.14-slim
FROM ghcr.io/astral-sh/uv:0.13.10 AS uv

# ---------------------------------------------------------------- base
FROM ${PYTHON_IMAGE} AS base
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_PYTHON_DOWNLOADS=never \
    UV_PROJECT_ENVIRONMENT=/opt/venv \
    PATH="/opt/venv/bin:${PATH}"
COPY --from=uv /uv /usr/local/bin/uv
WORKDIR /app

# ---------------------------------------------------------------- runtime (api / worker)
FROM base AS runtime
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project
COPY src ./src
COPY migrations ./migrations
COPY alembic.ini ./
RUN uv sync --frozen --no-dev
RUN useradd --system --uid 10001 crm
USER crm
EXPOSE 8000
CMD ["uvicorn", "chz_crm.main:create_app", "--factory", "--host", "0.0.0.0", "--port", "8000", "--no-access-log"]

# ---------------------------------------------------------------- dev (lint / type / test)
FROM base AS dev
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-install-project
COPY . .
RUN uv sync --frozen
# 문서 대조 테스트(오류 코드 §6, 설정 검사)가 이미지 안에서도 돌도록 필요한 저장소 파일만 담는다(test 대상에만).
# 이미지 안 /app 은 backend 이므로 저장소 루트는 / 이다(tests 가 parents[2] 로 찾는다). 컨텍스트는 compose.yaml 의 additional_contexts.
COPY --from=repo_docs api-conventions.md /docs/architecture/api-conventions.md
COPY --from=repo_root compose.yaml .env.example .gitignore /
CMD ["pytest"]
