# CHZ CRM backend

Python 3.14 · FastAPI · SQLAlchemy 2.1(동기) · Alembic · Pydantic v2 · PostgreSQL 18. 모듈형 모놀리스: API와 Worker는 같은 이미지, 다른 진입점.
버전 고정과 근거: [docs/backend/tech-facts-verification.md](../docs/backend/tech-facts-verification.md) §2.

패키지 관리 도구는 **uv**: 해시가 들어간 단일 잠금 파일(`uv.lock`)로 로컬·이미지·CI 설치를 같게 하고 의존성 그룹·빌드를 한 도구로 처리한다.

## 구조

```
src/chz_crm/
  main.py              API 진입점·composition root (uvicorn chz_crm.main:create_app --factory)
  worker/              Worker 진입점(python -m chz_crm.worker), 리더 잠금(T-4), 폴링 루프 자리
  shared/              공유 커널: config(환경 변수), clock(업무 시각), db(주 풀·보조 풀), errors(RFC 9457),
                       request_context(traceId·요청당 업무 시각), logging(JSON)
  ops/health.py        GET /api/v1/health (DB 연결 확인)
  modules/<module>/    iam, customer, sales, activity, catalog, quotation, integration, audit, reporting
    api/ application/ domain/ infrastructure/ public.py   (architecture §4.2)
  models.py            ORM metadata 등록 지점(Alembic·스키마 일치 검사)
  devtools/            business_time_check(SQL now() 검사), migrations_check(빈 DB 적용 + 스키마 일치)
migrations/            Alembic (forward-only: downgrade는 NotImplementedError)
tests/                 실제 PostgreSQL 하네스, tech_facts/(기술 사실 확인)
```

## 실행 (저장소 루트에서)

```sh
cp .env.example .env                       # 값은 로컬용 자리표시자
docker compose up -d --build               # db → migrate(일회성) → api, worker
curl http://127.0.0.1:8000/api/v1/health   # {"status":"ok","database":"ok"}
docker compose up -d --scale worker=2      # 리더 잠금: 1개만 폴링, 나머지 대기
```

## 검사·테스트

```sh
docker compose --profile test build test
docker compose --profile test run --rm test ruff check .
docker compose --profile test run --rm test ruff format --check .
docker compose --profile test run --rm test mypy
docker compose --profile test run --rm test pytest
docker compose --profile test run --rm test python -m chz_crm.devtools.business_time_check
docker compose --profile test run --rm test python -m chz_crm.devtools.migrations_check
```

테스트는 실행마다 빈 데이터베이스(`crm_test_*`)를 만들어 마이그레이션을 적용하고 끝나면 지운다.
런타임 접속 역할은 `CRM_TEST_DB_RUNTIME_USER/PASSWORD`로 바꾼다(F-02에서 crm_app / crm_worker 픽스처).
