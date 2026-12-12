# V7-FE ERP 연동 요청 (`/admin/integrations`)

계약: Backend C-11 계약 커밋 c202731(`/api/v1/integration/requests` 목록·단건·`actions/retry`·`PUT …/mappings`, 권한 `integration.read` · `integration.retry` · `integration.mapping.manage`). 명세: screen-spec §9.3(§7.4 상태 표시·§1·§10·§11), integration-contract §5.0.
코드: `src/integration/`(`api.ts` 조회·변경·딥링크 경로, `IntegrationListPage.tsx` 목록, `IntegrationDrawer.tsx` 서랍, `dialogs.tsx` 재개·매핑 정정). 시험 `tests/integration-*.test.tsx`, 점검 `npm run integration-check`, 가짜 응답 `scripts/integration-fake.mjs`(시험·점검 공용, 계약 c202731 모양 — **실서버 대조 아님**).

## 영역 (`data-state-region`)

| 영역 | 이름 |
|---|---|
| 목록 | `integration-list` |
| 서랍 본문 | `integration-detail` (조회 실패·로딩은 `integration-detail-load`) |

## 화면

- 목록(목록 뷰): 상태 프리셋 탭(`전체 / 대기 / 처리중 / 성공 / 재시도 대기 / 조치 필요`) · 검색(견적번호·고객·외부 참조) · `조치 사유 ⌄` · 열 `요청 ID | 상태 | 견적 | 고객사 | 시도 | 외부 참조 | 요청 시각`(요청 시각만 정렬 — 기본 최신순). 상태 칩은 견적 화면과 **같은 컴포넌트**(`quotation-accept/ErpStatusChip`)다. 모의 주문은 `외부 참조` 열에서 `모의 주문` 칩.
- cursor 목록이라 서버가 건수를 주지 않는다 → `더 보기` 버튼으로 이어 붙이고(누른 뒤 초점은 새 첫 행) 머리의 건수·`조치 필요 n건` 집계는 그리지 않는다.
- 서랍(480): 머리 `요청 <id>` + 상태 칩 → 조치 필요 배너(서버 `actionMessage` + `actionGuidance` + 세부 항목 + 시도 횟수 · 마지막 시도 시각 · 요청 참조) → 요약 → 시도 이력 → 매핑(고객 한 줄 + 품목 표, 문제 품목은 `문제` 열) → 푸터 `재시도`. 조치 사유 문구는 서버가 주는 값만 쓴다(화면에서 코드별 문구를 만들지 않는다).
- 견적 본문·수락 증빙·영업 메모로 가는 링크는 없다(§9.3). `idempotencyKey`·`eventId`·`commercialHash`는 응답에 있어도 그리지 않는다.
- 버튼은 서버 `availableActions`로: 항목 없음 = 버튼 없음, `enabled:false` = 비활성 + 사유(`reasonCode` → 오류 매핑표 문구).

## 운영 행위

- **재시도**(수동 재개): ⚠ 확인 창 + 사유*(500자) + 안내(`요청 키·상업 스냅샷·금액은 바뀌지 않고, 자동 재시도 횟수는 0으로 돌아갑니다.`). `If-Match` = 요청 version, `Idempotency-Key` = 제출마다 새 키(응답을 못 받은 같은 제출의 재전송만 같은 키). 동기 가드로 이중 제출 없음. 409 `INTEGRATION_NOT_RETRYABLE`·412는 창 안 배너(412는 `최신 내용 불러오기` — 입력 유지, 새 version으로 새 키).
- **매핑 등록·정정**: ⚠ 창 하나가 대상 하나(고객 한 줄 `대상 고객 ID*` 또는 품목 한 행 `대상 Item*` · `동등 단위*`). 현재 값이 채워져 열리고 바꾸지 않으면 저장할 수 없다. `이 매핑은 이후 다른 요청에도 적용됩니다.`와 `수량 환산이 필요한 매핑은 여기서 처리할 수 없습니다.`(동등 단위 칸 아래 안내)를 둔다. `If-Match` = 요청 version, 멱등 키는 보내지 않는다(선택 헤더). 422는 서버 필드 메시지를 해당 칸 아래에(`EXTERNAL_ID_ALREADY_LINKED` 포함 — 코드 문구에 기대지 않는다).
- 성공 뒤: 서랍은 응답 본문(서버 값)으로 바뀌고 목록은 재조회, 초점은 `ui/useSettleFocus`로 서랍 요약(`#integration-summary`). 서랍을 닫으면(Esc·✕·뒤로가기) 연 행의 링크로.

## 연결 방법 (견적·영업기회 화면 — 결합 단계에서)

이 단위는 견적·영업기회 화면 파일을 건드리지 않았다. 연결은 기존 조각(`quotation-accept/ErpStatus`)을 고치는 것으로 끝난다.

1. `ErpStatusChip`·`ErpActionBanner`의 링크 목적지 `INTEGRATION_PATH`(`/admin/integrations`, 지금은 목록 전체)를 요청으로 좁힌다: 견적·영업기회 응답의 `integration` 요약에는 **요청 id가 없다**(계약 `IntegrationSummary`) — 그래서 두 가지 경로를 준비했다.
   - 요청 id를 알면: `integrationRequestPath(id)` = `/admin/integrations?request=<id>` — 목록 위에 그 요청의 서랍이 열린다(새로고침·링크 공유 동일).
   - 모르면(지금 계약): `integrationRevisionPath(revisionId)` = `/admin/integrations?revision=<견적 개정 id>` — 그 개정의 요청만 걸러 보인다(서버 필터 `sourceRevisionId`). 견적 화면은 현재 개정 id를 안다.
2. 두 함수는 `src/integration`(`index.ts`)에서 가져온다. 링크 활성 조건은 기존 그대로 `integration.read`(`useCanOpenIntegration`).
3. 칩·배너의 상태 이름·모양은 이미 목록·서랍과 같은 컴포넌트라 따로 맞출 것이 없다.

## 결정·미포함

- **요청 ID 열**: 계약에 사람이 읽는 요청 번호(명세의 `IR-0031`)가 없어 `id` 값을 그대로 보인다. `견적`·`고객사` 열은 명세 열에 없지만 계약이 주고, 없으면 요청을 구분할 수 없어 더했다(글자만 — 링크 없음).
- **머리 건수·`조치 필요 n건` 집계·탭의 건수**: cursor 목록이라 서버가 건수를 주지 않아 뺐다(집계 계약이 필요하면 Backend에 요청).
- **필터**: 계약의 `isMock`·`createdAt` 필터는 명세에 없어 화면에 두지 않았다(`actionCode`·`sourceRevisionId`는 `조치 사유 ⌄`·링크용으로 둠).
- **`EXTERNAL_ID_ALREADY_LINKED`**(PM 확정 필드 코드): 생성 타입 열거(c202731)와 `errorCatalog`의 `FIELD_CODES`에는 아직 없다. 알 수 없는 필드 코드는 `describeFieldError`가 서버 문구 + 칸 아래 표시로 처리하므로 그대로 동작한다. 계약 반영 커밋이 들어오면 `FIELD_CODES`에 항목을 더해야 `tests/error-catalog.test.ts`(매핑표 = OpenAPI ∪ 문서)가 통과한다(결합 단계).
- 시도 이력의 결과·구분 이름(`접수됨` `기존 주문 확인` `일시 오류` `영구 오류` `점유 만료` / `자동` `수동 재개`)과 조치 사유 코드의 짧은 이름(필터·문제 표시용)은 Frontend가 정했다(오너 확인 대상). 사용자에게 보이는 조치 사유 문장·할 일은 서버 값이다.
- 서랍 표의 `문제` 열 등 좁은 폭에서 표는 서랍 안에서 가로 스크롤한다(새 스타일을 만들지 않고 `c-tablewrap` 재사용).
- 시각은 서버 값을 기업 시간대로 표기만 한다. `남은 시간` 같은 계산 표시는 명세에 없어 없다.
