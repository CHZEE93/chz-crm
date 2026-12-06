# V6-FE-a 견적 — 목록 · 문서 화면(개정·품목 행 편집·금액 계산) · 신규 견적 · 개정 만들기

기준: Backend 계약 커밋 64158ac(`backend/openapi/openapi.json`, `src/api/generated`). 계약이 단일 원천이다. 이 단위는 계약만 확정된 시점이라 **가짜 응답(계약 기준)으로 만들고 시험했으며 실서버 대조는 하지 않았다**(Backend 최종 HEAD 뒤 별도 단위).
**상태 전이(제출·승인·반려·발송·수락·거절·철회·만료)는 이번 계약에 없어 만들지 않았다** — 버튼도 없다(시험이 확인한다).

## 1. 화면과 파일

| 화면 | 경로 | 파일 | 상태 영역(`data-state-region`) |
|---|---|---|---|
| 견적 목록 | `/quotes` (sitemap) | `quotation/QuotationListPage.tsx`, `lists.tsx` | `quotation-list` |
| 견적 문서 화면 | `/quotes/:lineageId` (+ `?rev=n`, `?tab=history`) | `quotation/QuotationDetailPage.tsx` | `quotation-detail`(불러오는 중·오류·없음), `quotation-revision`, `quotation-lines`, `quotation-history` |
| 품목 표 편집 | 문서 화면 안 | `LineEditor.tsx`, `useLineCalc.ts`, `lineLogic.ts` | `quotation-lines` |
| 읽기 전용 표·합계·폭 판정 | 문서 화면 안 | `LineTable.tsx` | — |
| 조건 수정·개정 만들기·신규 견적 | 모달 | `QuotationDialogs.tsx` | 모달 안 폼 |
| 영업기회 상세의 견적 탭·관련 패널 | `/opportunities/:id` | `OpportunityQuotations.tsx` | `opportunity-quotations` |
| API 함수·타입 | — | `quotation/api.ts` | — |

승인함(`/quotes/approvals`)은 자리 표시 그대로다(다음 단위).

## 2. 계약 요지와 화면 규칙

- **If-Match의 version이 둘**이다. 계보 version(견적 단건·목록 항목) = `revise`, 개정 version(개정 단건) = `PATCH …/revisions/{n}`·`PUT …/lines`. `api.ts`가 `LineageRef`·`RevisionRef`(서로 다른 `kind`)로만 받아 섞이지 않게 막는다(`tests/quotation-api.test.ts`가 `@ts-expect-error`로 확인).
- `calculate`는 If-Match·멱등 키 없이(CSRF만) 항상 200 + `errors[]`. 화면은 **금액을 계산하지 않는다** — 행 금액·합계는 저장된 값 또는 계산 응답 값을 서식(천 단위·통화 자릿수·끝 0 정리)만 입혀 보인다.
- 요청 행은 **`toLineIn` 한 곳**(계산·저장·생성이 모두 이 함수)에서 `QuotationLineIn` 필드(`LINE_IN_FIELDS`: id?, productId, quantity, unitPrice, discountRate?, description?)만 하나씩 골라 만든다 — 화면 상태 객체를 펼쳐 보내지 않는다. **`taxRate`·금액(`lineNet` 등 응답 전용 값)은 넣지 않는다**(서버가 `UNKNOWN_FIELD`·`TAX_RATE_READ_ONLY`로 거부). 시험이 모든 요청 본문을 훑고, 가짜 서버도 선언 밖 필드를 `UNKNOWN_FIELD`로 거부한다. 기존 행은 `id`를 유지해 보내고(스냅샷 유지), 새 행은 `id`가 없다. 빈 할인율·빈 설명은 생략한다. Decimal은 문자열 그대로(손대지 않은 값은 서버가 준 `10.0000` 그대로 다시 보낸다).
- 오류: 422 칸별(`lines[i].quantity` → `lines.i.quantity`, 첫 오류 칸으로 초점) · 412 `다른 사용자가 먼저 수정했습니다` + `최신 내용 불러오기`(내 입력 유지, 다음 저장부터 새 version) · 409 `NOT_LATEST_REVISION`(→ `최신 개정 열기`)·`QUOTATION_NOT_EDITABLE`(→ `개정 작성`)·`SECOND_QUOTATION_LINEAGE`(→ `기존 견적 열기`).

### 문서 화면

헤더: 견적 번호 · `개정 n ⌄`(개정 번호·상태·작성일, 최신 표시) · 상태 칩(`effectiveStatus`) · 액션(서버 `availableActions`: `수정`, `개정 만들기`) · 핵심 필드(고객사·영업기회 링크, 담당, 유효 기한, 합계). 개정은 URL(`?rev=n`, 최신이면 없음)이 정한다. 최신이 아닌 개정은 읽기 전용 + 정보 띠 `최신 개정은 개정 n입니다.` + `최신 개정 열기`.
본문(탭 `문서`): 견적 조건(유효 기한·고객 담당자·조건 문구) → 품목 표 → 합계. 탭 `개정 이력`: 개정 목록(번호·상태·작성자·작성일·유효 기한·합계, 열기) + 펼치면 상태 이력(이전 개정은 펼칠 때 개정 단건을 읽는다). 개정이 하나면 `이전 개정이 없습니다.`

품목 표는 `save-lines`가 enabled이고 폭 ≥ 1100일 때만 편집한다. 아니면 읽기 전용 + 사유 한 줄:

| `save-lines` | 표 위 한 줄 | 버튼 |
|---|---|---|
| 항목 없음(권한 없음) | `이 견적을 수정할 권한이 없습니다.` | — |
| `NOT_LATEST_REVISION` | `최신 개정이 아닙니다. 최신 개정에서 진행해주세요.` | `최신 개정 열기` |
| `QUOTATION_NOT_EDITABLE` | `작성중 상태에서만 수정할 수 있습니다.` | 개정 만들기가 가능하면 `개정 만들기` |
| `INVALID_STATE_TRANSITION` + 영업기회 종료 | `종료된 영업기회의 견적은 수정할 수 없습니다.` | — |
| 편집 가능 + 폭 < 1100 | `품목 편집은 더 넓은 화면에서 할 수 있습니다.`(screen-spec §11) | 편집 입력 0 |

### 품목 표 편집

열: 순번(+행 `⋯` 메뉴: 위로·아래로·삭제) | 품목(기존 `ComboboxField` 상품 검색, 활성·판매 가능 품목만, 코드+이름; 아래에 설명) | 단위(읽기) | 수량 | 단가 | 할인(%) | 세율(읽기 — 서버가 채움) | 공급가액 | 세액 | 합계. 품목을 고르면 단가 기본값 = 카탈로그 기준가(끝 0만 정리한 문자열). `Tab` 순서 수량 → 단가 → 할인 → 다음 행.
- 입력이 멈추면(300ms) `calculate`(편집 중인 `quotationId`·`revisionNo` 포함). 요청 순서 관리: 앞 요청 취소 + 늦게 온 옛 응답 무시. 계산 중은 이전 값을 흐리게 + 합계 `계산 중…`, 실패는 `금액을 계산하지 못했습니다… 다시 계산`(이전 값 유지)으로 구분. 입력이 저장된 값과 같으면 호출하지 않는다.
- `errors[]`는 행 식별(`key`)로 되돌려 해당 칸 아래, `totals`는 합계 아래, `lines`는 표 위에 쓴다. 합계 세 줄은 서버가 null이면 `—`.
- 저장 = `PUT …/lines`(전체 교체, If-Match = 개정 version, 멱등 키 없음). 성공하면 서버 응답이 새 기준(행 id·금액·version). `저장되지 않은 변경 n건`(바뀐 행+추가+삭제, 순서만 바뀌면 1)을 표 위에 보이고 이탈 시 확인(`LeaveGuard`).
- 이미 있는 비활성·판매 불가 품목 행은 경고(⚠ + `비활성 품목`/`판매 불가 품목`)만 하고 그대로 저장한다(서버가 스냅샷으로 허용). 새로 고르는 것은 후보에서 빠진다. 카탈로그 기준가가 행 단가와 다르면 `단가 수정됨 · 기준가 …`.
- 한도 200행: 한도에 닿으면 `행 추가`가 `aria-disabled` + `한 견적에 품목은 200개까지 넣을 수 있습니다.`, 190행부터 안내.

### 신규 견적·개정 만들기

- 신규 견적은 영업기회 상세에서 시작한다. 헤더 `⋯`의 `＋ 견적 작성`은 영업기회 단건 `availableActions`의 `create-quotation`으로만 그린다: 항목 없음 = 버튼 없음, `enabled:false` = 비활성 + 사유(`SECOND_QUOTATION_LINEAGE`·`ACCOUNT_ARCHIVED` 등 매핑표 문구). 종결된 영업기회에는 서버가 항목을 줘도 그리지 않는다. 모달: 유효 기한*(오늘 이후 — 판단은 서버 422), 고객 담당자(기본 = 영업기회의 고객 담당자, 비우면 서버가 그 담당자를 쓴다), 조건 문구 → `POST /quotations` → 견적 문서 화면으로 이동. 409 `SECOND_QUOTATION_LINEAGE`는 창 안 배너 + `기존 견적 열기`.
- 영업기회 상세의 `견적 n` 탭(계보 1개와 개정 목록 — 개정·상태·작성일·유효 기한·공급가액·합계, `견적 열기`)과 관련 패널의 견적 요약(번호·개정·상태·합계·유효 기한)은 `quotation.read`가 있고 `relatedCounts.quotations`가 숫자일 때만 그린다(null이면 없음). 계보가 있으면 탭에 `기존 견적 열기`.
- 개정 만들기: 사유* 모달 → `POST …/actions/revise {fromRevisionNo(최신), reason}`(If-Match = 계보 version + 새 멱등 키) → 새 개정(최신)으로 이동. 닫은 뒤 초점은 `useSettleFocus`(헤더의 다음 행위 `수정`). `REASON_REQUIRED`는 사유 칸 아래.

## 3. 직접 정한 결정(근거가 있는 작은 결정)

1. 경로는 sitemap 그대로 `/quotes`·`/quotes/:lineageId`(task 문구의 `/quotations`는 쓰지 않았다). 탭 이름 `문서`·`개정 이력`(task) — screen-spec의 `견적서`·`개정·상태 이력`과 다르다.
2. **저장 단위 = 문서(표 전체)**. 계약의 `PUT …/lines`가 행 목록 전체 교체라서 행 단위 저장이 없다. 버튼 이름은 `저장`(screen-spec의 `임시 저장`은 승인 요청이 있는 다음 단위에서).
3. 품목 선택은 screen-spec §7.1의 `표 위 검색 입력 + 팝오버 + 카탈로그 서랍`이 아니라 task 지시대로 **행마다 기존 `ComboboxField`**. `카탈로그에서 추가` 서랍은 만들지 않았다.
4. 새 행의 기본 수량은 `1`(행 추가 → 품목 선택 직후 계산이 오류 없이 돌도록). 품목을 고르지 않은 행은 계산 요청에서 뺀다(서버가 productId를 요구) — 저장은 품목·수량·단가 필수 입력 검사로 막는다.
5. 단가 기본값은 `5200000.0000` → `5200000`(끝 0만 정리, 문자열 처리).
6. 행 삭제 토스트는 `N행 품목을 삭제했습니다.`(토스트 공통이 되돌리기 버튼을 지원하지 않아 screen-spec의 `되돌리기`는 뺐다).
7. `유효기간 경과`(작성중 개정의 만료일이 지남)는 **주입 가능한 시각**(`quotation/now.ts` `NowContext`)으로 판단한다 — 사전 안내일 뿐이고 서버 `effectiveStatus`를 대신하지 않는다.
8. 목록 필터 `상태`는 계약상 **최신 개정의 저장 상태**(`status`)이고 칩은 유효 상태(`effectiveStatus`)다 — 만료된 발송 견적은 칩 `만료됨`인데 필터 `발송됨`에 걸릴 수 있다(계약 그대로).
9. 목록에 신규 견적 버튼은 없다. 빈 화면 안내 `견적은 영업기회 화면에서 작성합니다.` 고객사·영업기회 필터는 URL(`?account=`·`?opportunity=`)로 들어올 때만 칩으로 보인다(이름 조회 없이 `고객사 조건 적용 중 ✕`).
10. 종류 표시(품목 ▫ / 서비스 ◇)는 글꼴 글리프 대신 CSS 모양(네모·마름모) + `aria-label`.
11. 행 `⋯` 메뉴는 순번 칸에 둔다(Tab 순서 수량 → 단가 → 할인 → 다음 행의 첫 조작 요소). 위/아래 이동 뒤 초점은 옮겨진 행의 메뉴 버튼, 삭제 뒤는 `행 추가`.
12. 수량 정수부 6자리·단가 9자리·할인율 3자리(계약 한도 999,999.9999 / 999,999,999.9999 / 100)를 입력 칸이 막는다. 범위·한도 판정은 서버 응답.
13. 신규 견적 모달의 `기존 견적 열기`는 창을 먼저 내린 뒤 이동한다(`<Navigate>` — 입력이 있는 창의 이탈 확인을 거치지 않게).

## 4. 계약에 없어 뺀 것

- 상태 전이 전부(제출·승인·반려·발송·수락·거절·철회·만료 처리)와 그 이력 탭(`승인·발송 이력`), 승인함, ERP 요청, 수락 증빙, PDF·인쇄, 견적 복제, 행 드래그 정렬.
- 고객사 상세의 견적 탭·관련 패널(screen-spec §6) — 이번 task 범위 밖(고객 단건 `relatedCounts.quotations`는 숫자가 되었지만 화면은 다음 단위).
- 개정 비교 보기(P1), 개정 목록의 `n일 전` 상대 표기(날짜만).
- 계약이 개정 단건에 `statusHistory[]`만 주고 승인·발송 주체 필드는 null이라 이력 항목은 `이전 상태 → 상태 · 작성자 — 사유`까지만 보인다.

## 5. 문서와 계약의 차이 · 알려진 한계

- screen-spec §10은 412에서 `내 변경과 최신 값을 나란히` 보여 주라고 한다. 견적 품목 표는 **내 입력을 지우지 않고 `최신 내용 불러오기` 뒤 새 version으로 저장**까지만 한다(나란히 비교는 만들지 않았다). 불러온 뒤 저장하면 상대가 바꾼 행을 내 표가 덮는다(전체 교체 계약) — 변경 수(`저장되지 않은 변경 n건`)가 새 기준과 비교되는 것으로만 알 수 있다. 오너 확인이 필요하면 다음 단위에서 비교 보기를 둔다.
- 200행 렌더는 jsdom에서 시험 제한 시간(5초)을 넘는다(약 9초). 한도 동작은 `LineEditor`의 `maxLines` 속성(기본 200)으로 작은 값을 주어 시험했다. 브라우저에서 200행의 입력 반응 속도는 이번에 측정하지 않았다(행이 많으면 입력마다 표 전체가 다시 그려진다 — 필요하면 행 컴포넌트 분리).
- 영업기회 `create-quotation`·`relatedCounts.quotations`의 실제 값은 Backend 구현 커밋에서 채워진다(통지: 가능 / `SECOND_QUOTATION_LINEAGE` / `INVALID_STATE_TRANSITION` / `ACCOUNT_ARCHIVED` / 권한 없으면 항목 없음). 가짜 응답을 이 표대로 맞춰 시험했다. `tests/live-opportunity.test.ts`의 기대값 갱신은 실서버 대조 단계에서 따로(이번에는 손대지 않음).

## 6. 시험 · 점검

- Vitest: `quotation-api`(version 둘·헤더·taxRate·Decimal), `quotation-list`, `quotation-document`(개정 선택·availableActions 경우별·조건 수정·개정 만들기·이력), `quotation-lines`(행 편집·계산·오래된 응답·실패·errors[] 매핑·저장·422/412/409·비활성 품목·한도), `quotation-create`(영업기회 연결). 가짜 서버는 `tests/helpers/quotationEnv.tsx`(시각 고정, 금액 계산은 가짜 서버).
- `npm run quotation-check`(`scripts/quotation-check.mjs`, `run-checks.mjs`의 CHECKS에 등록): 라이트·다크 × 1440·1100·1024·390 — 가로 스크롤 0, 콘솔 오류·경고 0, 대비 전수, 1100에서 편집 표·1024/390에서 읽기 전용 + 안내(입력 0), 키보드만으로 행 추가 → 품목 선택 → 수량·단가·할인 → 서버 계산 반영 → 저장 → 개정 만들기 → 초점. 결과 `docs/quotation-check/summary.md`, 스크린샷 `docs/screenshots/quotation-*.png`.
- 실서버 대조(`live-*`)는 이번 단위에서 실행하지 않았다.
