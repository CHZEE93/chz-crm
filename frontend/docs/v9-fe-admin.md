# V9-FE 시스템 관리 화면 (사용자·역할, 기업 설정, 공통 코드, Audit Log)

구현: `frontend/src/admin/`. 계약: c486113 + 89cafd1, 구현 f0a2568(V9-BE). 화면 명세: `docs/ux/screen-spec-draft.md` §9.6.

## 만든 것

| 경로 | 영역 이름 | 내용 |
|---|---|---|
| `/admin/users` | `user-list`, `user-detail`(서랍) | 목록(상태·역할·검색·정렬·page/pageSize, URL이 원천), 서랍 `?user=<id>`, 등록·이름 수정·역할 변경 모달, 비활성·재활성(확인 창) |
| `/admin/company` | `company-settings` | 기업명·시간대·기준 통화 수정(바꾼 필드만 PATCH), 통화·시간대 변경은 확인 창, 소수 자리·로캘은 읽기 전용 표시 |
| `/admin/codes` | `code-values`, `code-sets` | 코드 그룹 선택(`?set=`), 값 표, 추가·수정·사용/사용 안 함·삭제 |
| `/admin/audit-log` | `audit-list` | 읽기 전용 표, 기간·행위자·대상 종류 필터(URL), cursor `더 보기` |

만들지 않은 것: 파이프라인 단계(계약에 경로 없음), 역할·권한 편집(명세: 역할은 고정 4종), 비활성화 때 소유 레코드 이관 안내(서버에 없음 — 후속).

## 결정 목록 (작은 결정, 근거)

- 사용자 상세는 명세에 표시 방식이 없어 Task 목록과 같은 서랍(`?user=<id>`)으로 둔다. 서랍 푸터의 행위는 서버 단건 `availableActions`로 그린다(목록 항목에는 없다).
- 서버가 이미 그 상태라 의미 없는 전환을 `INVALID_STATE_TRANSITION`으로 비활성 표기한 행위(활성 사용자의 재활성 등)는 버튼으로 그리지 않는다.
- 자기 자신·마지막 관리자는 `enabled:false` + 오류 매핑표 문구로 버튼 단계에서 막고, 서버 409도 같은 문구.
- 중복 이메일 409 `EMAIL_ALREADY_REGISTERED`는 이메일 칸 아래(`forms` `fieldForCode`), 모달·입력은 유지. 비밀번호는 보낼 때 폼 값에서 즉시 비운다(오류 때는 다시 입력).
- 감사 기록: 필드 이름(snake_case·camelCase 혼재)과 행위 코드는 한글 이름으로, 값은 `이전 → 이후`, 역할 배열은 역할 이름 나열, 참조 id·uuid 값은 `지정·해제·변경됨`. 모르는 필드·행위는 원문 그대로.
- 민감 키(연락처·비밀번호·토큰·증빙·해시)는 값이 무엇이든 `***`. 서버가 가려 주지 않는 `acceptance_evidence_ref`·`acceptance_input_hash`(quotation_revision)를 확인해 화면에서 이중 차단한다.
- 행위(action) 필터는 명세의 필터 3종(기간·행위자·대상)에 없어 두지 않았다. 행위는 변경 요약 앞 칩으로 보인다.

## 명세와 여전히 다른 점

- **공통 코드: 왼쪽 트리 300 + 편집기 720 대신 두 열(편집기 + 오른쪽 코드 그룹 패널).** 근거: 상품 카탈로그가 명세 v1.1.2에서 트리 구조를 쓰지 않기로 하면서(PM 승인, V5-FE-b) 트리용 스타일은 만들어지지 않았다 — `crm-ext.css`·벤더 스킬 어디에도 트리 클래스가 없고(`design-system-mapping` §10은 트리를 '처음부터 변수만 써서 만들' 확장 컴포넌트로 적는다), 기존 두 열 레이아웃(`c-rec-cols`)은 본문 + 오른쪽 320 패널 배치뿐이라 그룹을 왼쪽에 둘 수 없다. 새 스타일 없이는 명세 구조를 만들 수 없어 현재 구조를 유지한다. 코드 그룹은 5개 안팎의 평면 목록(계층 없음)이라 트리 기능(펼침·접힘)이 필요하지 않다.
- 공통 코드 편집기는 행 표 + `편집` 모달(수정·사용 전환·삭제) 방식이다. 명세의 '행에서 사용 토글'과 '헤더 `변경사항 저장`'은 단건 availableActions와 If-Match 단위(값 하나씩)에 맞춰 모달·확인 창으로 대신했다.
- 사용자 등록·수정이 명세의 '등록·수정 모달'이고 상세는 서랍이다(위 결정 목록).

## 실서버 대조에서 확인한 것 (tests/live-admin.test.ts 12건, scripts/live-admin-flow.mjs 29단계)

- 사용자: 목록 모양·q·status·role·sort·page, `pageSize` 201 → 400 `PAGE_SIZE_EXCEEDED`, availableActions(자기 자신 `SELF_CHANGE_FORBIDDEN`, 재활성 `INVALID_STATE_TRANSITION`), 등록 422(`password:TOO_SHORT`·`roles:TOO_SHORT`·`email:INVALID_FORMAT`)·409, If-Match 412, 역할 변경 뒤 대상 세션 401, 비활성 사용자 로그인 401.
- 기업 설정: 422 `INVALID_CHOICE`(시간대·통화), 금액이 있는 영업기회가 있으면 409 `BASE_CURRENCY_LOCKED`.
- 공통 코드: 추가·수정·활성·비활성, 활성 값만 업무 화면 선택지(`/lookups/code-sets/…`)에 반영, 사용 중 삭제 409 `CODE_IN_USE`, 시스템 값 409 `SYSTEM_CODE_PROTECTED`, 미사용 삭제 204.
- 감사 기록: 위 조작이 모두 기록으로 보임. `changes` = `{필드: [이전, 이후]}`, 생성은 이전 null.

### 실제 응답이 OpenAPI·문서와 다른 점 (고치지 않고 목록으로 보고)

1. 허용 밖 정렬 키(`/admin/users?sort=…`)는 422 `VALIDATION_ERROR` + `sort:INVALID_CHOICE`다. api-conventions §4·§6.1은 400 `INVALID_SORT`.
2. 영업기회가 있어도 **금액이 없으면** 기준 통화가 바뀐다(문서: '금액 데이터(영업기회·견적)가 있으면'). 금액이 있는 영업기회가 있어야 409.
3. 감사 기록 `changes`의 필드 이름이 엔터티마다 다르다(`base_currency` 같은 snake_case, 사용자만 `displayName` camelCase). `entityId`는 사용자 id가 아니라 구성원(membership) id.
4. 감사 기록의 `quotation_revision.acceptance_evidence_ref`·`acceptance_input_hash`는 서버가 가리지 않는다(키 이름 기준 마스킹은 email·phone·mobile·password 계열만). 값은 이 문서·로그에 적지 않는다.
5. `lead.create` 기록에 `email`·`phone`이 있으나 `***`로 가려져 온다(정상). 가려지지 않은 연락처 값은 보지 못했다.
