# V7-FE ERP 연동 요청 (`/admin/integrations`)

계약: Backend C-11 계약 커밋 c202731(`/api/v1/integration/requests` 목록·단건·`actions/retry`·`PUT …/mappings`, 권한 `integration.read` · `integration.retry` · `integration.mapping.manage`). 명세: screen-spec §9.3(§7.4 상태 표시·§1·§10·§11), integration-contract §5.0.
코드: `src/integration/`(`api.ts` 조회·건수·변경·딥링크 경로, `IntegrationListPage.tsx` 목록, `IntegrationDrawer.tsx` 서랍, `dialogs.tsx` 재개·매핑 정정). 시험 `tests/integration-*.test.tsx`, 점검 `npm run integration-check`, 가짜 응답 `scripts/integration-fake.mjs`(시험·점검 공용, 계약 c202731 모양 — **실서버 대조 아님**).

## 영역 (`data-state-region`)

| 영역 | 이름 |
|---|---|
| 목록 | `integration-list` |
| 서랍 본문 | `integration-detail` (조회 실패·로딩은 `integration-detail-load`) |

## 화면

- 목록(목록 뷰): 머리 `ERP 연동 요청 n건`(+ `⚠ 조치 필요 n건` 버튼 — 누르면 조치 필요 탭) · 상태 프리셋 탭(건수 포함 `전체 6 | 대기 1 | …`) · 검색(견적번호·고객·외부 참조) · `조치 사유 ⌄` · 열 `견적 | 상태 | 고객사 | 시도 | 외부 참조 | 요청 시각`(요청 시각만 정렬 — 기본 최신순). **요청은 견적 번호 + 개정 번호로 가리킨다**(PM 결정 2026-12-12 — 별도 요청 번호·uuid는 화면에 내지 않고 딥링크 경로에만 쓴다). 상태 칩은 견적 화면과 **같은 컴포넌트**(`quotation-accept/ErpStatusChip`). 모의 주문은 `외부 참조` 열에서 `모의 주문` 칩.
- 건수: `GET /integration/requests/summary`(상태 5종 고정 순서, 0 포함) — 목록과 같은 조건에서 **상태만 뺀다**(`status`를 보내면 400). 검색어·조치 사유·개정 필터가 바뀌면 같은 값으로 다시 조회하고, 재시도·매핑 정정 성공 뒤 목록과 함께 갱신한다. 조회가 실패해도 목록은 보이고 건수 자리만 빈다.
- 목록은 cursor라 `더 보기` 버튼으로 이어 붙인다(누른 뒤 초점은 새 첫 행).
- 서랍(480): 머리 `연동 요청 Q-0001 개정 1` + 상태 칩 → 조치 필요 배너(서버 `actionMessage` + `actionGuidance` + 세부 항목 + 시도 횟수 · 마지막 시도 시각 · 요청 참조(= 견적 번호 + 개정)) → 요약 → 시도 이력(`번호·구분` `시작` `결과`) → 매핑(고객 한 줄 + 품목 표) → 푸터 `재시도`. 조치 사유 문구는 서버가 주는 값만 쓴다.
- 품목 표는 서랍 폭(390 포함)에서 **가로 스크롤 없이** 읽히도록 품목마다 두 줄이다: 윗줄 `품목 코드 | 계약 단위 | 대상 Item | 대상 단위`, 아랫줄 `명칭 … · 문제: …`(줄바꿈) + 행별 `매핑 등록`/`매핑 정정`. 명세 열 중 `명칭`·`문제`는 아랫줄로 내려갔다(값은 그대로).
- 견적 본문·수락 증빙·영업 메모로 가는 링크는 없다(§9.3). `idempotencyKey`·`eventId`·`commercialHash`는 응답에 있어도 그리지 않는다.
- 버튼은 서버 `availableActions`로: 항목 없음 = 버튼 없음, `enabled:false` = 비활성 + 사유.

## 운영 행위

- **재시도**(수동 재개): ⚠ 확인 창 + 사유*(500자) + 안내(`요청 키·상업 스냅샷·금액은 바뀌지 않고, 자동 재시도 횟수는 0으로 돌아갑니다.`). `If-Match` = 요청 version, `Idempotency-Key` = 제출마다 새 키(응답을 못 받은 같은 제출의 재전송만 같은 키). 동기 가드로 이중 제출 없음. 409 `INTEGRATION_NOT_RETRYABLE`·412는 창 안 배너(412는 `최신 내용 불러오기` — 입력 유지, 새 version으로 새 키).
- **매핑 등록·정정**: ⚠ 창 하나가 대상 하나(고객 한 줄 `대상 고객 ID*` 또는 품목 한 행 `대상 Item*` · `동등 단위*`). 현재 값이 채워져 열리고 바꾸지 않으면 저장할 수 없다. `이 매핑은 이후 다른 요청에도 적용됩니다.`와 `수량 환산이 필요한 매핑은 여기서 처리할 수 없습니다.`(동등 단위 칸 아래 안내)를 둔다. `If-Match` = 요청 version, 멱등 키는 보내지 않는다(선택 헤더). 422는 서버 필드 메시지를 해당 칸 아래에(`EXTERNAL_ID_ALREADY_LINKED` 포함 — 코드 문구에 기대지 않는다).
- 성공 뒤: 서랍은 응답 본문(서버 값)으로 바뀌고 목록은 재조회, 초점은 `ui/useSettleFocus`로 서랍 요약(`#integration-summary`). 서랍을 닫으면(Esc·✕·뒤로가기) 연 행의 링크로.

## 연결됨 (견적·영업기회 화면, 결합 단계)

- `quotation-accept/ErpStatus.tsx`의 `ErpStatusChip`·`ErpActionBanner`가 견적 헤더(`QuotationDetailPage`)와 영업기회 상세의 견적 패널(`OpportunityQuotations`)에서 쓰인다. 링크는 `integrationRequestPath(integration.requestId)` = `/admin/integrations?request=<requestId>`이고 **`integration.read`가 있을 때만 활성**(`useCanOpenIntegration`), 없으면 글자 칩이다(권한 없는 사용자가 그 주소를 열면 화면·API 모두 403).
- 배너의 `(요청 참조 …)`는 그 화면의 견적 번호 + 개정 번호(예: `Q-2026-000009 개정 1`). 조치 사유는 요약의 `actionCode`를 integration-contract §5.0 표의 한 줄(`ACTION_SUMMARY`)로 보인다 — 표에 없는 코드는 `수주 요청에 조치가 필요합니다. (코드)`. 연동 권한이 없으면 `연동 운영자에게 문의해주세요.`를 덧붙인다(영업 담당자는 요약만 본다, §7.4).
- **갱신**: 명세에 자동 갱신 규정이 없어 폴링을 만들지 않았다. 열어 둔 화면은 창에 다시 초점이 올 때(조회 기본값)·화면 재진입·새로고침(↻는 연동 요청 목록, 견적 화면은 다시 열기)에서 서버 값으로 바뀐다.
- 연동 운영자 서랍·목록의 링크는 연동 화면 안으로만 간다(견적 본문·증빙·영업 메모 링크 없음).

## 실서버 대조 (ci.sh live 단계 = api + 전달 Worker + db)

- ci.sh live 단계는 api 기동·시드 뒤에 compose의 기존 `worker` 서비스(`python -m chz_crm.worker`, 모의 ERP `ACCEPT`)를 함께 띄운다(컨테이너 기동 확인, 실패 시 worker·api 로그를 live 로그에 남김). 헬스 엔드포인트가 없어 Worker는 **연동 요청의 상태 변화**로 확인한다.
- `tests/live-integration.test.ts` 16건: ① Worker 전달(수락 뒤 PENDING → `ACTION_REQUIRED(UNMAPPED_CUSTOMER)` + 시도 이력 1건 AUTO — 배포 조립 결함 방지)·목록·건수·cursor·단건·권한·영업 담당자 요약 ② 매핑 정정(428·412·422 EXTERNAL_ID_ALREADY_LINKED·행 매핑)·재개 입력 검증 ③ 매핑 정정 → 재개 → **SUCCEEDED(모의 주문 SO-MOCK-…)**·성공 요청 409·영업 담당자 요약. 상태 변화 대기는 훅의 조건 폴링(간격 300ms, 상한 25초)이고 본문은 조회·단언만. 자동 재시도 백오프(60·300·900초) 대기는 넣지 않았다. 건수는 이 시험의 고유 태그(`q`)로 좁혀 읽는다.
- `scripts/live-integration-flow.mjs`(`npm run live-integration-flow`, 수동) — 저장소 Worker 명령 그대로 매핑 없음 → 조치 필요 → 매핑 정정(412 포함) → 재시도 → 성공 + 모의 주문, 영업 담당자 칩 변화, 권한을 한 번 통과한다. 결과 `docs/integration-check/live-flow.md`, 스크린샷 `docs/screenshots/integration-live-*.png`.

## 결정·미포함

- **첫 열**: 명세의 `요청 ID`(IR-번호)는 PM 결정으로 `견적 번호 + 개정 번호`로 바뀌었다(screen-spec §9.3 반영, v1.1.5). 그래서 따로 두었던 `견적` 열은 겹쳐 없앴다.
- **`고객사` 열 유지**: 명세 열에는 없지만, §9.3의 금지는 견적 본문·증빙·영업 메모로 **가는 링크**이고 고객사 이름은 글자 표시다(링크 없음). 운영자가 요청을 가려내는 데 가장 쓸모 있는 값이다. §11 폭 구간 규칙에 따라 720px 미만에서는 낮은 우선순위로 숨긴다(`c-hide-sm`).
- **필터**: 계약의 `isMock`·`createdAt` 필터는 명세에 없어 화면에 두지 않았다(`actionCode`·`sourceRevisionId`는 `조치 사유 ⌄`·링크용).
- **`EXTERNAL_ID_ALREADY_LINKED`**: 계약(70bd696)에 반영되어 `errorCatalog`의 `FIELD_CODES`에 더했다(서버 문구를 칸 아래에 표시). 매핑 정정은 409(`INTEGRATION_NOT_RETRYABLE`) 검사가 422보다 먼저라 처리 중·성공 요청에는 값이 잘못돼도 409가 온다 — 가짜 응답·시험도 같은 순서.
- 시도 이력의 결과·구분 이름(`접수됨` `기존 주문 확인` `일시 오류` `영구 오류` `점유 만료` / `자동` `수동 재개`)과 조치 사유 코드의 짧은 이름은 Frontend가 정했다(오너 확인 대상). 사용자에게 보이는 조치 사유 문장·할 일은 서버 값이다.
- 시각은 서버 값을 기업 시간대로 표기만 한다. `남은 시간` 같은 계산 표시는 없다.
