# V5-FE 상품 카탈로그 화면 기록

- 작성 2026-12-05 · Frontend (V5-FE) · 기준 develop `64e347e`(V5-BE 병합) · 브랜치 `task/V5-FE-catalog`
- 계약 원천: `backend/openapi/openapi.json` `/api/v1/products*`, 생성 타입 `frontend/src/api/generated`(수정 없음)
- 확인 결과: [`catalog-check/summary.md`](catalog-check/summary.md), 스크린샷 `screenshots/catalog-*.png`

## 1. 만든 것

| 영역 | 파일 | 내용 |
|---|---|---|
| 도메인 API·목록 정의·행위 계산 | `src/catalog/products.ts` | 목록 정의(`productList`: 활성 여부·유형·검색어·정렬·페이지 ↔ URL), `getProduct`, `prepareCreateProduct`(새 멱등 키), `preparePatchProduct`(If-Match), `prepareSetActive`(행위 POST — If-Match + 새 멱등 키), `productActions`(§3) |
| 목록 | `src/catalog/ProductListPage.tsx` | FE-03c 목록 뷰. 열: 코드·명칭(+비활성 칩)·유형·판매 단위·기준가·판매 가능·원본. 행 클릭 = 상세. **주 버튼 없음** |
| 상세 | `src/catalog/ProductDetailPage.tsx` | FE-03d 레코드 상세: 브레드크럼·이전/다음, 코드+명칭·상태 칩·`수정`·`비활성`/`활성으로 전환`, 핵심 필드, 기본 정보 카드. **탭 없음**(이번 단위에 데이터가 있는 탭이 없다) |
| 수정·등록 폼 | `src/catalog/ProductForm.tsx` | 한 컴포넌트 두 모드(`ProductFormModal mode="edit"|"create"`) |
| 경로·메뉴 | `src/app/screens.ts`, `src/app/routes.tsx` | `products/:id` 추가, `/products`·`/products/:id`를 자리 표시에서 실제 화면으로. 메뉴는 이미 `/products` |
| 권한 상수 | `src/auth/user.ts`, `src/auth/fakeUsers.ts` | `PERM.catalogManage`(`catalog.manage`), 개발용 가짜 ADMIN에 추가 |
| 폼 공통(타입만) | `src/forms/core.tsx` | `useAppForm.prepare`가 돌려주는 `Submission` 타입을 최소 인터페이스(`send`·`resend`·`canResend`)로 넓힘 — PATCH 보내기를 같은 폼 흐름(422·412·재시도)에 태우려는 것. FE-03b `Submission`은 그대로 맞는다 |

## 2. 계약 요약 (확인한 것)

- `GET /products` 필터 `code name type uomId isActive isSellable masterSource`, 정렬 `code name basePrice createdAt`(기본 `code`), 검색 `q`(코드·명칭 부분 일치), 페이지 50 기본·200 상한.
- `GET /products/{id}` ETag = 본문 `version`. `PATCH`는 If-Match 필수·멱등 키 없음, `isActive`는 받지 않는다(422). 행위 `actions/activate|deactivate`(If-Match + Idempotency-Key). 같은 상태 재호출은 200, version 그대로.
- 금액 `basePrice` 응답 4자리 고정 문자열, 요청 4자리 이하 문자열(JSON number는 422).
- ERP 원본(`masterSource=ERP`)은 코드·명칭·유형·단위·기준가를 바꿀 수 없다(서버 422) → 폼이 그 칸을 잠그고 `판매 가능`만 편집.
- 권한: 조회 `catalog.read`(전 역할), 쓰기 `catalog.manage`(운영 관리자) — 영업 담당자로 실제 403 확인(§6).

## 3. 계약 차이·결정

1. **`availableActions` 없음**(PM 승인). api-conventions §3.1은 단일 리소스에 둔다고 하나 `ProductOut`에 없다. `productActions(product, user)` 한 함수가 `catalog.manage`·`isActive`로 계산한다(없으면 행위 없음, 있으면 `edit` + 활성이면 `deactivate`/비활성이면 `activate`). 서버가 `availableActions`를 주면 이 함수 본문만 바꾼다(`resolveActions`는 그대로).
2. **단위·세율 조회 API 없음**(PM 결정). 계약에 `/products*`뿐이라 `uomId`·`defaultTaxRateId` 선택지를 화면이 만들 수 없다.
   - 수정: 판매 단위·기본 세율은 **읽기 전용 표시**, PATCH에 보내지 않는다.
   - 등록: 폼 본체(필수·422 매핑·코드 중복 필드 오류)는 수정과 같은 컴포넌트에 있고 선택지는 `choices`(`ProductChoices`) prop 하나로만 받는다. **신규 상품 버튼·등록 경로는 두지 않았다.** 조회 API가 계약에 생기면 `choices`를 연결하고 목록 머리 주 버튼(`catalog.manage`일 때만)을 더하면 된다. 테스트는 `choices`를 주입해 동작을 확인한다.
3. **영역 이름**: screen-spec §1의 `catalog`(트리 + 편집기 구상) 대신 목록 `product-list`, 상세 `product-detail`로 정했다. 트리 + 편집기는 이번 지시(목록·상세·폼·모달)와 다르다 — 화면 정의서 §9.5와의 차이로 보고한다.
4. **코드 중복 표시**: 서버가 422 `VALIDATION_ERROR` + `errors[{field:"code", code:"INVALID_VALUE", message:"이미 사용 중인 상품 코드입니다."}]`를 준다(실서버 확인). `INVALID_VALUE`는 FE-03b 매핑표에서 서버 문구가 표준이라 그 문구가 코드 입력 아래에 그대로 나오고 초점이 코드 칸으로 간다 — 일반 "값이 올바르지 않습니다"로 보이지 않는다.
5. **목록 기본 필터**: `활성`(기본)·`비활성`·`전체`. 기본 정렬 `code`.
6. 수정 폼은 바꾼 필드만 PATCH로 보내고, 바뀐 것이 없으면 저장이 비활성(`변경한 내용이 없습니다.`).
7. 활성/비활성은 확인 다이얼로그(`비활성`은 ⚠ 아이콘 + 안내 한 줄) → 행위 호출. 반대 행위가 같은 자리에 나오므로 `되돌리기`는 없다. 삭제 버튼 없음.

## 4. 화면 상태 5종 — `data-state-region`

| 영역 | 화면 | 상태 | 문구 |
|---|---|---|---|
| `product-list` | 목록 | 로딩 `loading` | `상품을 불러오는 중입니다.` |
| | | 빈 화면 `empty` | `등록된 상품이 없습니다.` / `상품이 등록되면 이 목록에 나타납니다.` |
| | | 결과 없음 `no-results` | `조건에 맞는 상품이 없습니다.` + `필터 초기화` |
| | | 오류 `error`(`role=alert`) | `목록을 불러오지 못했습니다.` + 원인·요청 참조·`다시 시도` |
| `product-detail` | 상세 | 로딩 `loading` | `상품을 불러오고 있습니다…` |
| | | 없음 `error` | `상품을 찾을 수 없습니다.` + `목록으로` |
| | | 오류 `error` | `상품을 불러오지 못했습니다.` + `다시 시도` |
| | | 행위 실패(헤더 한 줄) | `HeaderError`(영역 `product-detail`) |
| `page` | 권한 없음(`catalog.read` 없음, API 403) | `error`(`data-error="forbidden"`) | `ForbiddenState` 기존 문구 |
| `toast` | 성공 | `success` | `'<명칭>' 상품을 수정했습니다.` / `…을 비활성으로 바꿨습니다.` / `…을 활성으로 바꿨습니다.` |

## 5. 쓰는 법 · 이어서 할 일

- 등록 연결(계약에 단위·세율 조회가 생긴 뒤): 선택지를 받아 `<ProductFormModal mode="create" choices={…} api onSaved onClose returnFocus />`를 목록 머리 주 버튼(`PERM.catalogManage`일 때만)에서 열고, 저장되면 `invalidateQueries(['products'])` + 토스트 + 상세로 이동.
- 상세에 탭이 필요해지면(견적 사용 이력 등 데이터가 계약에 생길 때) `Tabs`를 추가한다.

## 6. 확인 결과 (직접 실행한 것)

### 6.1 실서버 대조 (`tests/live-backend.test.ts` 9개 추가, ci.sh live 17개 통과·건너뜀 0)

| 항목 | 결과 |
|---|---|
| 등록 POST | 201 + `Location` + ETag, 응답 `basePrice` `1500.2500`, `masterSource` CRM, 활성, `availableActions` 키 없음 |
| 코드 중복 | 422 `VALIDATION_ERROR`, `errors[0]` = `field:code`·`code:INVALID_VALUE`·`message:이미 사용 중인 상품 코드입니다.`, `nextAction:FIX_FIELDS` — **화면 쪽 변경 없음**(서버 문구가 그대로 필드에 표시) |
| 422 경로 | `name` 누락 → `name`, `basePrice` JSON number → `basePrice` |
| 목록 | `q`·`isActive`·`type`·`sort=-basePrice`·`page/pageSize` 동작, `total`·항목 `version`, `pageSize=201` → 400 `PAGE_SIZE_EXCEEDED`, `-code` = `code` 역순 |
| 단건 | ETag = 본문 `version` |
| 수정 | If-Match → 200 + version+1, 옛 version → 412 `currentVersion`, `isActive` PATCH → 422 |
| 활성/비활성 | 비활성 → 같은 상태 재호출 200·version 그대로 → 활성 |
| 읽기 전용(영업 담당자) | 목록·단건 200, POST·PATCH·행위 모두 **403** |
| 없는 상품 | 404 |

화면을 고친 차이: 없음(첫 대조에서 가정과 모두 일치). 등록 POST는 화면이 아니라 이 live 테스트가 직접 호출한다(시드 판매 단위 UUID를 ci.sh가 DB에서 읽어 `CRM_LIVE_UOM_ID`로 전달).

### 6.2 브라우저 (`npm run catalog-check`)

라이트·다크 × 1440·1100·1024·390: 목록·상세·수정 모달·비활성 확인 창·비활성 상품 상세 모두 가로 스크롤 없음, 콘솔 오류·경고 0(코드 중복 단계의 의도한 422 자원 로그 1건 제외), 그려진 값 대비 전수 미달 0, 읽기 전용 역할 상세에 버튼 0개. 키보드만으로: 상세 → `수정`(Tab) → 코드 중복 오류(코드 칸 초점) → 코드 수정 → 저장 → 상세 갱신 → `비활성` → 확인 창(첫 초점 `취소`) → `Esc` 뒤 초점이 `비활성`으로 복귀 → 확인 → 비활성 칩.

## 7. 설계 이탈

- 화면 정의 §9.5의 "트리 300 + 편집기 720"이 아니라 이번 지시대로 목록·상세·모달 구성(§3-3).
- 그 밖의 이탈 없음.

## 8. 건드린 공통 파일 (병합 충돌 가능)

`src/app/routes.tsx`(ScreenPage에 상품 두 줄·import 두 줄), `src/app/screens.ts`(`products/:id` 한 줄), `src/auth/user.ts`(`catalogManage` 한 줄), `src/auth/fakeUsers.ts`(ADMIN에 한 줄), `src/forms/core.tsx`(`Submission` 타입), `tests/shell.test.tsx`(사이트맵 항목 한 줄·자리 표시 테스트에서 `/products*` 제외·`/products` 렌더 두 곳을 `/settings`로), `tests/live-backend.test.ts`(`client()`를 describe 밖으로 옮김 + 카탈로그 describe), `scripts/ci.sh`(`LIVE_MIN_PASSED` 8 → 17, 시드 단위 ID 읽기·`CRM_LIVE_DEV_PASSWORD`·`CRM_LIVE_UOM_ID` 전달), `scripts/mock-auth.mjs`(ADMIN에 `catalog.manage`), `package.json`(`catalog-check`).
