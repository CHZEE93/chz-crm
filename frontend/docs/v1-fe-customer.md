# V1-FE 고객사·담당자 화면 기록

- **V1-FE-b 후속(소유자 선택·이관, 분류, 담당자 비활성화·재활성) 반영: §10** — 이 문서의 §2.1 첫 두 행·§9 둘째 항목은 §10에서 해소됐다
- 작성 2026-12-05 · Frontend (V1-FE) · 브랜치 `task/V1-FE-customer` (기준: `task/V1-BE-customer`의 계약 커밋 `070e76d`)
- 기준: `docs/ux/screen-spec-draft.md` §1·§6·§10·§11·§14.2 · `docs/ux/crm-layout-principles.md` · `docs/architecture/api-conventions.md` §3.1·§4·§5·§6.2 · `docs/requirements/functional-requirements.md` A1~A4 · 계약 `backend/openapi/openapi.json`·`frontend/src/api/generated`(070e76d)
- 공통 컴포넌트 사용법: [`fe-03c-list-view.md`](fe-03c-list-view.md) · [`fe-03d-record-detail.md`](fe-03d-record-detail.md) · [`fe-03e-forms-modals.md`](fe-03e-forms-modals.md) · [`fe-03b-api-client.md`](fe-03b-api-client.md) · [`fe-04-auth.md`](fe-04-auth.md)
- 화면·시험은 계약 기준 가짜 응답 계층 위에서 만들었고, **실서버 대조는 Backend 구현(task/V1-BE-customer @ 171efad)을 병합한 뒤 수행했다** — §7a. 못 한 것: `ACCOUNT_HAS_OPEN_WORK`(영업기회 모듈 전), 소유자 이관 실호출.

## 1. 만든 것

| 영역 | 파일 | 내용 |
|---|---|---|
| 도메인 API 함수 | `src/customer/api.ts` | 계약의 12개 엔드포인트를 FE-03b 클라이언트로 감쌈. 변경은 버전(If-Match) + `Submission`(멱등 키), 오류는 `ApiError`. `ApiProvider`/`useApi`(시험·예시가 가짜 응답 계층을 넣는 자리, 없으면 전역 클라이언트) |
| 목록 정의·열 | `src/customer/lists.tsx` | `accountList`·`contactList`(조건 ↔ URL ↔ API 파라미터), 열, `요약 보기` 칩, `dayIn`(기업 시간대 날짜) |
| 목록 화면 | `src/customer/ListPages.tsx` | `/accounts`·`/contacts` — FE-03c 목록 뷰 조립. 주 버튼은 권한(`account.create`·`contact.create`)이 있을 때만 |
| 고객사 상세 | `src/customer/AccountDetailPage.tsx` | FE-03d 틀. 전체 보기 / 요약 보기 / 보관. 탭 `개요`·`담당자`, 관련 패널 `주요 담당자` |
| 담당자 상세 | `src/customer/ContactDetailPage.tsx` | 같은 틀(탭 없음 — 활동 탭은 활동 단위). 전체 / 요약 |
| 공통 조각 | `src/customer/detailParts.tsx`, `text.ts` | 불러오는 중·오류·없음 프레임, 요약 안내, 정의 목록, 조사(`을/를`) |
| 폼 | `src/customer/AccountForm.tsx`, `ContactForm.tsx` | 등록·수정 모달(FE-03e `useAppForm`·`ModalForm`). 주소 목록 행 편집, 등록 후 담당자 추가(모달 교체) |
| 중복 확인 | `src/customer/duplicates.tsx` | `duplicate-candidates` 지연 조회 + 저장 시 409를 **같은 모델**(`assessDuplicates`)로 처리, 필드 아래 안내 |
| 보관·재활성화 | `src/customer/ActionDialogs.tsx` | 확인 다이얼로그, `ACCOUNT_HAS_OPEN_WORK` 거래 링크 목록, 412 배너 |
| 경로 연결 | `src/customer/index.ts`, `src/app/routes.tsx` | FE-03a 자리 표시 화면을 `accounts`·`accounts/:id`·`contacts`·`contacts/:id`에서 실제 화면으로 교체(권한 가드·메뉴는 그대로) |
| 공통 컴포넌트 수정(작게) | `src/detail/actions.tsx`, `src/auth/user.ts`, `src/auth/fakeUsers.ts`, `src/styles/crm-ext.css` | `⋯` 메뉴에 `danger`(보관) 전달 / `PERM.contactCreate`(문서 §3.2에 있던 권한, PERM에 없었음) + 가짜 사용자 / `c-` 접두사 스타일(중복 안내·주소 행·정의 목록 등, 색은 토큰만) |
| 가짜 응답 계층 | `src/dev/customer/fakeCustomerServer.ts` | 계약 기준 `fetch` 대역(개발 전용 — 앱 번들에 들어가지 않는다). §7 |
| 확인 도구 | `scripts/customer-check.mjs` (`npm run customer-check`), `scripts/mock-auth.mjs`(`contact.create` 추가) | 브라우저 확인(폭·테마·대비 전수·키보드 흐름·초점 복귀) |
| 테스트 | `tests/customer-list.test.tsx`(15) · `customer-detail.test.tsx`(25) · `customer-forms.test.tsx`(36) · `helpers/customerEnv.tsx` | §8 |

## 2. 계약 대조 — 계약에 없어 뺀 것 · 문서와 계약의 차이

### 2.1 계약에 없어 화면에서 뺀 것 (임의로 지어내지 않음)

| 문서의 요구 | 계약의 상황 | 화면 처리 |
|---|---|---|
| ~~`소유자 이관`(⋯), 등록 폼 `소유자*` 선택~~ **→ V1-FE-b에서 연결(§10)** | (당시) 사용자(소유자 후보) 목록 API가 없다. `/auth/me`는 본인뿐. | **이관 UI를 그리지 않았다.** API 함수(`prepareAccountAction(…,'transfer')`·`prepareContactTransfer`)는 구현. 등록 폼의 소유자는 본인으로 고정 표시(`ownerUserId` 생략 → 서버가 요청자로) — 선택 불가. 소유자 후보 API가 생기면 `ComboboxField`로 폼·이관 창을 붙인다 — **PM 결정(2026-12-05): Backend가 구성원 조회 API를 추가한 뒤 후속 단위에서 연결** |
| ~~분류 선택(폼), `분류 ⌄` 필터~~ **→ V1-FE-b에서 연결(§10)** | (당시) 분류는 `classificationCode`지만 코드 목록을 주는 API가 없다(공통 코드 조회 없음). | 폼·필터에 두지 않았다. 목록 열·상세 칩에는 응답의 `classification.label`을 표시 — **PM 결정: Backend가 공통 코드 조회 API를 추가한 뒤 후속에서 연결** |
| 목록 열·정렬 `최근 활동일` | `lastActivityAt` 없음(활동 모듈 전). 정렬 허용값은 `accountNumber·createdAt·name·updatedAt`. | `수정일`(`updatedAt`)로 대체 — **PM 결정: 최근 활동일은 V4(활동 단위)에서** |
| 관련 패널 `진행 중 영업기회 요약`, 탭 `영업기회·견적·활동·변경 이력` | `relatedCounts`의 해당 값이 `null`(모듈 전). | 해당 단위에서 추가(빈 탭을 미리 두지 않음) |
| 요약 보기 안내의 소유자 이름(`편집은 소유자(지은솔)만…`) | `AccountSummary`에 소유자 이름이 없다. | `편집은 소유자만 할 수 있습니다.`(과업 문구) |

### 2.2 문서와 계약의 차이

1. screen-spec §6 목록 열 `분류 ▼ 소유자 ▼ 활성 최근 활동일 ↕`의 `▼` 정렬 표기 — 계약상 `classification`·`owner`·`status`는 정렬 키가 아니다. 정렬은 `고객 코드·표시명·수정일`만.
2. screen-spec은 담당자 목록 필터를 말하지 않는다. 계약에 `status`(ACTIVE|INACTIVE) 필터가 있어 `활성 | 비활성`을 뒀다. **실서버 확인: 소속 고객을 보관해도 담당자는 `ACTIVE`로 남는다**(수정은 `availableActions`가 `ACCOUNT_ARCHIVED`로 막음) — `INACTIVE`가 되는 조건은 확인하지 못했다(Backend에 문의).
3. screen-spec §6에 **주요 담당자를 지정하는 방법**이 없다. 계약에 `PATCH /accounts/{id}`의 `primaryContactId`(같은 고객의 활성 담당자만, 아니면 409 `CONTACT_NOT_IN_ACCOUNT`)가 있어 담당자 탭 행에 `주요 담당자로 지정`을 뒀다.
4. `SUMMARY` 단건 응답에는 `ETag`·`version`이 없다 — 화면은 요약 보기에서 어떤 변경도 시도하지 않는다.
5. 목록 파라미터에 `scope`가 없다(`ListAccounts`·`ListContacts`) — 사용하지 않는다.
6. 확정 키 충돌의 응답 구분: 보관 고객과의 충돌은 `DUPLICATE_ACCOUNT` + `candidates[].active=false`, 접근 제한은 `DUPLICATE_REQUIRES_ADMIN`(행·건수 없음) — 통지 그대로 처리(§3.4).

## 3. 동작 규칙 (정한 것)

### 3.1 목록

- 고객사: `고객 코드 · 표시명(+요약 보기 칩) · 분류 · 소유자 · 활성 · 수정일`. 필터 `활성 | 보관`(URL `?status=archived`, 기본값은 URL에 쓰지 않음), 검색 = `q`(서버: 고객 코드·표시명·도메인), 기본 정렬 `name`. SUMMARY 행은 분류·소유자·수정일이 `—`.
- 담당자: `이름 · 고객사 · 직책 · 연락처 · 업무 이메일`, 필터 `활성 | 비활성`, 검색 `q`(이름·업무 이메일).
- 행 클릭 = 상세 페이지(FE-03c 목록 맥락: 브레드크럼 복귀·이전/다음·스크롤·초점 복원 그대로).
- 신규 등록 성공 뒤 상세로 가지 않고 토스트 + 목록 재조회(screen-spec §6 성공 행). `새 행 강조`는 하지 않았다(정렬 위치가 조건마다 달라 보장할 수 없음).

### 3.2 상세

- 헤더 액션은 `availableActions`로만: 목록에 없으면 그리지 않음(예: 영업 담당자에게 `재활성화`), `enabled:false`는 비활성 + 사유(`reasonCode` → 문서 문구, 보관 고객은 `보관된 고객입니다.`), `enabled:true`만 동작. **상태에 맞지 않는 행위는 목록에 있어도 그리지 않는다**(활성 고객에 `재활성화`, 보관 고객에 `보관`) — 서버가 `INVALID_STATE_TRANSITION` 사유로 내려 주는 것이 사용자에게 의미 없는 문구라서. **PM 결정(2026-12-05): 이 규칙 유지**(계약 해석은 Architect·Backend에서 확인 중 — 실서버도 활성 고객에 `reactivate(enabled:false)`를 내려 준다).
- 액션 정의: `update` → `수정`(보조), `add-contact` → `＋ 담당자 추가`, `archive` → `보관`(위험 표기), `reactivate` → `재활성화`(⋯). 주 버튼 없음.
- 보관된 고객: 회색 `보관` 칩, 수정·담당자 추가 비활성(사유), 조회 가능. 요약 보기: 회색 `요약 보기` 칩 + 안내, 편집 액션 없음, 담당자는 이름·업무 이메일·업무 전화만.
- 개요 = 기본 정보(등록번호·서버가 정규화한 번호) + 주소 표. 담당자 탭 = `GET /contacts?accountId=` 한 번(50건), 넘으면 `n건 중 50건만 표시` + 담당자 목록 링크.

### 3.3 폼

- 등록: 필수 표시명*(+소유자 고정). 값이 있는 칸만 본문에 담는다. 등록번호는 번호가 있을 때만 관할·유형과 함께 보낸다(관할 `KR`·유형 `BRN`이 미리 골라져 있음 — 계약의 유일한 값). 주소 행: 유형*·주소*·국가*(두 글자 대문자)·우편번호·상세 주소·도시·기본 주소.
- 수정: `PATCH` — 바뀐 필드만(지운 칸은 `null`), 등록번호 3칸은 하나라도 바뀌면 함께, 주소는 바뀌었을 때 **목록 전체**. 변경이 없으면 저장 비활성 + `변경한 내용이 없습니다.`
- PATCH는 `Submission`(멱등 키 없음, `prepareUpdate`)으로 보낸다 — FE-03e `useAppForm`이 `Submission`을 요구하고, PATCH는 멱등 키를 받지 않는다(받으면 400).
- 422: 필드 경로 → 해당 칸 아래(`addresses[0].country` → 그 행의 국가 칸). 서버 문구가 표준(등록번호 문자 오류 `이 유형에서 쓸 수 없는 문자가 있습니다.`는 서버 문구).
- **412**: 입력은 그대로 두고 `최신 내용 불러오기` → 최신 상세를 다시 조회, 바뀐 값을 안내(`다른 사용자가 바꾼 최신 값: 표시명 「…」`). **기준값은 처음 값을 유지한다** — 다시 저장하면 *내가 바꾼 필드만* 새 버전(If-Match)으로 보내므로 다른 사용자가 바꾼 값을 되돌리지 않는다(자동 덮어쓰기 없음, screen-spec §10).
- 담당자: 고객*(활성 고객 콤보박스 — 보관 고객은 나오지 않음, 다른 담당자 소유 활성 고객도 후보), 이름*, 직책, 업무 이메일, 업무 전화. 수정에서는 소속 고객 변경 불가(읽기 전용 + 안내). 같은 고객의 같은 업무 이메일 후보는 알리되 등록 허용(DE A3).
- `등록 후 담당자 추가`: 등록 성공 → 담당자 모달로 교체(방금 등록한 고객이 미리 골라짐), 마지막 모달을 닫으면 처음 연 `＋ 신규 고객사` 버튼으로 초점.

### 3.4 중복 확인 (screen-spec §6 처리 표)

입력이 멈춘 뒤 500ms에 `duplicate-candidates` 조회(값이 하나도 없으면 호출하지 않음, 앞 요청은 취소). 응답·저장 시 409를 같은 모델로:

| 경우 | 응답 | 화면 | 진행 |
|---|---|---|---|
| ① 확정 키 중복(활성) | `firmKeyConflict`, 후보 `active=true` + `REGISTRATION_NO` | 등록번호 아래 빨강 `같은 등록번호의 고객이 있습니다. 세림전자 A-0031 열기`(링크, 새 탭) | 저장 불가(푸터 사유) |
| ② 확정 키 중복(보관) | 후보 `active=false` | `보관된 고객과 등록번호가 같습니다. 운영 관리자에게 재활성화를 요청하세요.` + 요청 참조 | 저장 불가 |
| ③ 약한 후보(접근 가능) | `overrideReasonRequired`, 후보 | 해당 필드(표시명·도메인·전화) 아래 후보 행(표시명·코드·활성/보관·일치 신호) + `이 고객 열기` + **`신규 생성 사유*`** 칸이 나타남 | 사유 입력 후 등록(수정에는 사유 칸 없음) |
| ④ 접근 제한 | `restrictedMatch` | 행·건수 없이 일반 안내(`확인이 필요한 유사 고객이 있을 수 있습니다…`) + 요청 참조 | 저장 불가(서버가 409 `DUPLICATE_REQUIRES_ADMIN`으로 막음) |
| ⑤ 허용 안 된 문자 | 저장 시 422 `REGISTRATION_NO_INVALID_CHAR` | 등록번호 칸 아래 서버 문구 | 저장 불가 |

저장 시 409 `DUPLICATE_ACCOUNT`(`candidates` 포함)·`DUPLICATE_REQUIRES_ADMIN`은 조회가 실패했거나 그 사이 바뀐 경우에도 ①②④와 같은 화면 처리로 이어진다. 확인 조회 자체가 실패하면 저장은 막지 않는다(서버가 저장 때 다시 판정).

### 3.5 보관·재활성화·409/412

- `⋯` → `보관` → 확인 다이얼로그(`'세림전자' 고객을 보관합니다.`, 되돌리기 없음) → 행위 호출(If-Match = 보고 있는 상세 version, 새 멱등 키) → 토스트 `세림전자를 보관했습니다.`.
- `ACCOUNT_HAS_OPEN_WORK`: 창이 `보관할 수 없습니다.`로 바뀌고 `related[]`의 거래를 링크로(`OPPORTUNITY` → `/opportunities/:id`, `QUOTATION` → `/quotes/:id`, 모르는 종류는 글자만 — 서버가 권한 밖은 넣지 않는다). `다시 시도`(정리 뒤)·`닫기`.
- 412: 창 안 배너 + `최신 내용 불러오기`(상세 재조회) → 다시 누르면 새 버전으로. 그 밖의 409/500: 창 안 배너(원인 + 요청 참조).
- 주요 담당자 지정의 409 `CONTACT_NOT_IN_ACCOUNT`·그 밖의 오류: 헤더 아래 한 줄(`선택한 고객의 담당자가 아닙니다.` + 요청 참조).
- 재활성화: 확인 → 행위(`reactivate` 권한자만).

## 4. 상태 영역 이름 (`data-state-region`) — QA에 알림 대상

screen-spec §1·§14.2 #15가 "구현 단위에서 Frontend가 정함"으로 남긴 이름.

| 영역 | 이름 | 상태 값 |
|---|---|---|
| 고객사 목록(그리드) | `account-list` | loading · empty · no-results · error (행이 있으면 속성 없음, 재조회 중 loading) |
| 담당자 목록 | `contact-list` | 같음 |
| 고객사 상세(불러오는 중·없음·오류) | `account-detail` | loading · error(404 포함) |
| 고객사 상세 담당자 탭 | `account-contacts` | loading · empty · error |
| 고객사 상세 주소 | `account-addresses` | empty |
| 담당자 상세 | `contact-detail` | loading · error(404 포함) |
| 성공 토스트 | `toast`(셸 공통) | success |

상태별 문구: 목록 — 로딩 `고객사를 불러오는 중입니다.`, 빈 화면 `등록된 고객사가 없습니다.` / `상단의 신규 고객사 버튼으로 등록해보세요.`(등록 권한이 있을 때만 보조 줄), 결과 없음 `조건에 맞는 고객사가 없습니다.` + `필터 초기화` + `＋ 신규 고객사 등록`, 오류 `목록을 불러오지 못했습니다.` + 원인 + 요청 참조 + `다시 시도`(FE-03c 공통). 상세 — 없는 대상 `고객사를 찾을 수 없습니다. 삭제되었거나 접근할 수 없습니다.` + 요청 참조 + `목록으로`.

## 5. 설계 이탈 · 문서에 답이 없어 정한 것

**설계 이탈: 없음**(구조는 문서·승인 틀 범위 안). 정한 것:

1. PATCH를 `Submission`으로(§3.3).
2. 412 뒤 기준값 유지(§3.3) — 최신 값 위에 내 입력을 덮어쓰지 않는다.
3. 접근 제한 중복은 저장을 막는다(screen-spec 표 "운영 관리자 확인 후" + 서버 409와 일치).
4. 중복 후보 링크는 새 탭(입력 중인 모달을 잃지 않게).
5. 주소 `기본 주소` 중복 지정은 서버 422(`addresses[i].isDefault`)에 맡긴다(클라이언트에서 막지 않음).
6. 보관 확인 창 문구·본문, 차단 창 `보관할 수 없습니다.` + `다시 시도`/`닫기` — 문서에 없어 정함.
7. 목록의 `수정일` 열(§2.1).
8. 담당자 상세에 탭을 두지 않음(데이터 있는 탭만 — 활동 탭은 활동 단위).
9. 담당자 목록에서 담당자 수정은 상세에서만(행 `⋯` 없음 — 목록 항목은 `availableActions`가 없다, api §3.1).
10. `PERM.contactCreate`·`⋯` 메뉴 `danger` 전달 등 공통 파일 3곳 작은 수정(§1).

## 6. 인수·QA 이관 항목 대응

| 항목 | 확인 | 근거 |
|---|---|---|
| A1 고객 등록·수정·보관 / A2 등록번호 정규화·확정 키 / A3 약한 후보 사유 / A4 담당자 소속 | 실행(가짜 응답 계층) | `customer-forms` 중복 5경우·보관·담당자 |
| QA 이관 D01(폭 구간) | 실행(고객사·담당자 화면 × 1440·1100·1024·390 × 두 테마) | `customer-check` — 페이지 가로 스크롤 0 |
| D04(상태 전환·역할) | 실행(고객사 목록: 로딩·빈·결과 없음·오류→다시 시도) | `customer-list` |
| D05(목록 맥락) | FE-03c 공통 컴포넌트가 처리 — 이 화면에서 새로 시험한 것: 행 클릭 → 상세 | `customer-list` |
| S02 고객 중복·S11 보관 차단·S13 | 실행(가짜 응답 계층 + **실서버**, §7a). `ACCOUNT_HAS_OPEN_WORK`만 실서버 미실행 | `customer-forms`·`live-backend` |
| Q01 상태 식별자 | 실행 — §4 이름·역할·`aria-busy` | `customer-list`·`customer-detail` |
| 요약 보기(공유 고객, 오너 결정 D-11) | 실행 — 목록 칩·상세·담당자 요약 | `customer-list`·`customer-detail` |

## 7. 가짜 응답 계층과 실서버 대조

- `src/dev/customer/fakeCustomerServer.ts` — 계약(070e76d)의 12개 엔드포인트를 흉내 낸다: 접근 수준(영업 담당자 = 내 것 FULL·남의 활성 SUMMARY·남의 보관 안 보임 / 영업 관리자·운영 관리자 = 전체 FULL), `availableActions`(서버 `present.py`와 같은 규칙), 강한 ETag·If-Match(412), 멱등 키(같은 키·같은 본문 = 같은 응답, 다른 본문 = 422), 422 필드 오류, 중복 판정(확정 키·약한 후보·접근 제한), `ACCOUNT_HAS_OPEN_WORK`(+`related[]`), `CONTACT_NOT_IN_ACCOUNT`, `ACCOUNT_ARCHIVED`, 목록 필터·정렬·페이지. 가상 데이터만(세림전자 A-0031 = 내 고객·열린 거래 있음, 대성기계 A-0102 = 남의 고객, 우진어패럴 A-0077, 한빛정밀 A-0200 = 내 보관 고객, 비공개상사 A-0300 = 남의 보관 고객 + 샘플고객 120건).
- Vitest는 이 서버를 `ApiProvider`로 넣고, 브라우저 확인은 Playwright `route`로 끼운다(Node용으로 묶어 호출 — 앱 번들에는 아무것도 들어가지 않음).
- 실서버 대조 결과는 §7a. 가짜 응답 계층은 실제 응답에 맞춰 2곳을 고쳤다.
- 계약이 바뀌면(코디네이터 통지) `npm run gen:api` → 이 서버의 응답 모양·`customer/api.ts`를 맞춘다. `npm run check:api`가 생성 타입 일치를 확인한다.

## 7a. 실서버 대조 (task/V1-BE-customer @ 171efad 병합 후)
## 8. 확인 결과 (직접 실행한 것)

작업 PC가 다른 작업과 겹쳐 느렸다(Vitest 워커 시작 시간 초과가 한 번 났고, 같은 파일을 `--maxWorkers`를 줄여 다시 돌려 통과를 확인).

| 확인 | 명령 | 결과 |
|---|---|---|
| 단위·화면 테스트 | `npm test` | **26파일 중 24 통과·1 건너뜀(live-backend)·1 실패**, 테스트 573개 중 564 통과·8 건너뜀·**1 실패**. 실패 1건 = `tests/error-catalog.test.ts`의 `ACCOUNT_LOCKED`(아래 "기준 문제"). 새 테스트 74개: `customer-list` 15 · `customer-detail` 25 · `customer-forms` 34 |
| 기존 테스트 수정 3파일 | — | `shell.test`(준비 중 자리 표시 시험에서 실제 화면이 된 4경로 제외, 조회 환경 감쌈, 상단바 시험은 `＋ 신규 고객사`가 목록 머리에 있음을 반영), `theme-ui.test`(조회 환경), `auth.test`(세션 확인 횟수만 세도록 — 고객사 화면의 목록 조회 요청이 더해짐) |
| 빌드 | `npm run build` | 통과(빌드 CSS 검사, 개발 전용 코드 없음 — 마커에 `세림전자`·`비공개상사`·`fake.invalid` 추가) |
| 린트·타입·생성 타입 | `npm run lint` · `typecheck` · `check:api` | 통과 · 통과 · 일치 |
| 토큰 대비 | `npm run check:contrast` | 통과(조합 124건: 통과 95·예외 29·실패 0) |
| 팔레트 | `npm run verify:pallet` | `pallet.css` 무수정(sha256 `df8665cf…` 일치) |
| 스킬 비교 | `SKILL_EXAMPLE_DIR=<Web_Design_Pallet> npm run compare` | 스킬 조건 대비 계산 스타일 차이 0건·Tailwind 실패 0건·콘솔 0건 |
| **이 화면 브라우저 확인** | `npm run customer-check` | **통과** — 라이트·다크 × 1440·1100·1024·390 × (고객사 목록·상세 전체/담당자 탭/요약/보관·담당자 목록·상세·등록 모달(중복 경고)·수정 모달·보관 확인·보관 차단): 페이지 가로 스크롤 0, 콘솔 오류·경고 0, 대비 전수 9,922건 중 예외 아닌 미달 0(남은 미달은 Primary 버튼·상태 칩·상태 글자·비활성 컨트롤·placeholder). 초점 복귀 10/10(등록 모달 Esc·✕·취소, 수정 모달 Esc, 보관 확인 취소 — 두 테마). **키보드만으로** 등록 → 중복 경고 → 신규 생성 사유 → 등록완료 → 목록 검색 → 상세 → 수정(중복 해소) → 저장 → 더보기 → 보관 → 보관 칩, 닫은 뒤 초점(등록 → `＋ 신규 고객사`, 저장 → `수정`, 보관 → `⋯`) 두 테마 통과. 결과 [`customer-check/summary.md`](customer-check/summary.md)·[`contrast.md`](customer-check/contrast.md), 스크린샷 `screenshots/v1fe-*.png`(1440·390 × 두 테마) |
| 기존 브라우저 확인 | `shell-check` · `list-check` · `detail-check` · `form-check` · `login-check` · `theme-check` | 모두 통과. 목업 대조: list 182건 중 다름 0 · detail 540건 중 다름 0 · form 464건 중 **다름 1**(고객 수락 기록 모달의 셀렉트 테두리색 — **기준 커밋 070e76d를 따로 받아 돌려도 같은 1건**이라 이 작업과 무관한 기준 문제) |
| 확인 스크립트 영향 | `scripts/mock-auth.mjs` | 정적 서버(vite preview)에는 백엔드가 없어 `/accounts`·`/contacts`가 실제 화면이 되면서 목록 조회 404가 콘솔 오류로 잡혔다 → `mockAuth`가 두 목록 경로에 빈 목록 응답을 준다(`contact.create` 권한도 추가). `customer-check`는 그 응답을 가짜 응답 계층으로 덮어쓴다 |
| 저장소 전체 CI | `CRM_CI_PROJECT=v1fe bash scripts/ci.sh` | (아래 §8b) |

### 8a. 기준 문제 (이 작업과 무관 — 고치지 않고 구분)

- `tests/error-catalog.test.ts` `응답 code: 매핑표 = OpenAPI 열거값 ∪ 문서 §6.1·§6.2·§6.3` — 문서에 `ACCOUNT_LOCKED`가 있는데 이 브랜치의 기준(develop 4bf39b3)에는 P3-0b(매핑표 반영)가 아직 없다. P3-0b 병합 뒤 rebase에서 해소.
- `form-check` 목업 대조 1건(위) — 기준 커밋에서도 재현.
- 백엔드 단계(ruff·mypy·pytest 등)는 이 작업이 `backend/`를 건드리지 않으므로 무관 — 결과는 §8b.

### 8b. 저장소 전체 CI

명령: WSL에서 `DOCKER_HOST=unix:///mnt/wsl/docker-desktop/shared-sockets/guest-services/docker.sock CRM_CI_PROJECT=v1fe CRM_CI_DB_HOST_PORT=55481 … bash scripts/ci.sh` (다른 작업과 엔진 공유 — 포트 따로). **종료 코드 1(실패) — 전부 이 작업과 무관한 기준 문제·부하 문제로 구분된다. 고치지 않았다.**

| 단계 | 결과 | 구분 |
|---|---|---|
| 백엔드 ruff·ruff format·mypy·import-linter·업무 시각·raw-sql·float·openapi·migrations | 통과 | — |
| 백엔드 pytest | **15건 실패** — `tests/f06/test_audit_coverage.py`(account·contact 감사 시나리오 10), `tests/rbac/test_cross_suite.py`·`test_docs_toggle.py`(새 라우트가 RBAC 스위트에 미등록 3), `tests/test_error_code_registry.py`(문서 §6 코드 목록 1), `tests/test_harness.py`(마이그레이션 헤드 `0012` ≠ `0011` 1) | **기준 문제** — 070e76d는 계약만 확정하고 핸들러·시나리오는 Backend 구현 중. 이 작업은 `backend/`를 건드리지 않았다 |
| 프론트 lint·typecheck·check:api·check:contrast·build | 통과 | — |
| 프론트 test | 5건 실패(573 중 559 통과·9 건너뜀): ① `error-catalog` `ACCOUNT_LOCKED`(기준 — P3-0b 전) ② `api-boundary`·`list-view`의 **기존** 시험 4건이 5초 시간 제한 초과(`Test timed out in 5000ms`) | ①은 **기준 문제**. ②는 **부하 문제** — 기준 커밋 070e76d를 같은 컨테이너 명령(`ci.sh frontend`)으로 돌려도 같은 종류가 난다(기준: 503 중 3 실패 = `ACCOUNT_LOCKED` + `api-boundary` 1 + `list-view` 1, 실행마다 건수가 달라짐). 이 작업의 새 시험은 컨테이너에서도 통과(시험 제한 시간은 올리지 않는다 — PM 결정: 부하 시간 초과는 시험을 가볍게 만들어 푼다. 새 시험은 모달 직접 렌더·붙여넣기 입력·지연 조회 지연 단축(`DUP_TIMING`)으로 가볍게 했다) |
| 실서버 대조(live) | **통과 8 · 실패 0 · 건너뜀 0**(최소 8) — FE-04 로그인·`/auth/me`·로그아웃 대조 | 이 작업의 화면은 대조 대상이 아님 |

P3-0b 병합 뒤 rebase하면 `ACCOUNT_LOCKED` 1건이 해소된다. 부하 문제 시험은 작업 PC에서 다른 작업이 빌드를 돌리지 않을 때 통과한다(로컬 `npm test` 전체 실행에서 통과 확인 — §8 첫 줄).

## 9. 다음 작업에 넘길 것

- **영업기회가 생기면**: `ACCOUNT_HAS_OPEN_WORK` + `related[]` 실서버 대조(`live-backend`에 추가).
- ~~Backend가 구성원 조회·공통 코드 조회 API를 추가하면: 소유자 선택·분류·이관~~ → **V1-FE-b에서 연결(§10)**.
- **영업기회·견적·활동 단위**: 고객사 상세에 탭(`영업기회`·`견적`·`활동`·`변경 이력`)과 관련 패널 `진행 중 영업기회 요약` 추가. `ACCOUNT_HAS_OPEN_WORK`의 `related[].type` → 경로 매핑(`relatedPath`)을 서버 값에 맞춘다.
- **상단 `목록 맥락`**: 고객사 목록에서 연 상세는 FE-03c 규칙대로 이전·다음이 동작한다. 담당자 탭에서 연 담당자 상세는 목록 맥락 없이(이전·다음 비활성) 열린다.
- QA: §4의 `data-state-region` 이름을 test-plan의 상태 식별 표에 반영(Architect/QA 몫).

## 10. V1-FE-b 후속 — 소유자 선택·이관, 분류, 담당자 비활성화·재활성

- 작성 2026-12-05 · Frontend (V1-FE-b) · 브랜치 `task/V1-FE-b-lookups` (기준: 계약 커밋 `379156b` + develop 병합 `f46ab24` + 계약 변경 `e87e3b9` 병합 `c78e96e`)
- 계약 원천: `backend/openapi/openapi.json`·`frontend/src/api/generated` (`check:api` 일치). Backend 핸들러는 구현 진행 중인 커밋이라 화면·시험은 **계약 기준 가짜 응답 계층**(`fakeCustomerServer.ts`에 조회·이관·비활성화·분류 필터 추가)으로 했고 **당시에는 실서버 대조를 하지 않았다 — 이후 대조는 §11**. 초안: `tests/live-customer-lookups.test.ts`(건너뜀 — 대조 항목 목록).

### 10.1 연결된 것

| 영역 | 파일 | 내용 |
|---|---|---|
| 조회 API·캐시(공용) | `src/lookups/queries.ts` | `GET /lookups/assignable-members`·`/lookups/code-sets/{code_set}/values`를 FE-03b 클라이언트로 감쌈. TanStack Query, 키 `['lookups', …]`(업무 데이터 무효화에 휩쓸리지 않음), **staleTime 5분**·창 초점 재조회 끔 → 화면·모달마다 다시 부르지 않는다(시험: 목록 + 등록 폼을 열어도 코드값·구성원 각 1회). 상품의 단위·세율 등은 같은 파일에 같은 모양으로 더한다(이번엔 구성원·코드값만). 코드셋 이름 `ACCOUNT_CLASS`(계약 설명·Backend 상수) |
| 선택 칸(공용) | `src/lookups/LookupSelect.tsx` | 기존 `SelectField`를 그대로 쓰고 조회 상태만 더함: 불러오는 중 = 비활성 칸 + `불러오는 중…` · **오류 = 칸 대신 오류 문구(원인 + 요청 참조) + `다시 시도`**(폼의 다른 입력·현재 값 유지) · 성공 = `SelectField`(현재 값이 목록에 없으면 그 값도 남김 — 사용 중지된 분류 등, `exclude`로 이관의 현재 소유자를 뺌) |
| 소유자 선택 | `AccountForm.tsx`, `ContactForm.tsx` | 등록 폼의 `소유자*`가 선택 칸으로(**기본값 = 로그인 사용자**, 선택지 `이름 · 역할`). 계약의 등록 요청(`AccountCreateIn`·`ContactCreateIn`)에 `ownerUserId`가 있어 연결. 본인을 그대로 두면 `ownerUserId`를 생략(서버가 요청자로) — 다른 구성원을 고르면 보낸다. 조회가 실패해도 본인으로 등록 가능. 수정 폼에는 소유자 칸 없음(이관은 따로) |
| 소유자 이관 | `TransferDialog.tsx` + 두 상세 | `⋯` → `소유자 이관`(`availableActions`의 `transfer`가 있을 때만 — 보관 고객은 `enabled:false` + `보관된 고객입니다.`). 모달: 현재 소유자 표시 + `새 소유자*`(현재 소유자는 선택지에서 제외) → `이관` → `POST …/actions/transfer` `{ownerUserId}` + If-Match + 새 멱등 키. 성공 토스트 `<이름>의 소유자를 <새 소유자>(으)로 이관했습니다.`·초점은 `⋯`로. 412 = 입력 유지 + `최신 내용 불러오기`(새 버전으로 다시) · 409 `INACTIVE_ASSIGNEE`·403 = 모달 배너. 구성원 조회가 실패하거나 불러오는 중이면 `이관` 비활성 + 사유 한 줄 |
| 이관 뒤 SUMMARY 전환 | `detailParts.tsx` (`TransferredNotice`·`useTransferredFocus`) | 이관한 뒤 접근 수준이 SUMMARY가 되면(영업 담당자가 자기 고객을 넘긴 경우) 상세가 요약 보기로 바뀌고 안내 `소유자를 이관해 이제 요약 보기로 열립니다.`(role=status) + 초점이 제목으로(연 `⋯`가 사라졌으므로). 계약상 이관은 영업 관리자만이라 실제로는 드물다 — 가짜 서버의 `setRepCanTransfer`로만 시험 |
| 분류 선택 | `AccountForm.tsx` | 등록·수정 폼의 `분류`(`placeholder 선택 안 함`) — 선택지는 코드값 **label**, 보내는 값은 코드값 `id`(`classificationCode`). 수정은 바뀌었을 때만 PATCH(비우면 `null`). 412 안내에 분류 포함 |
| 분류 필터 | `ClassificationFilter.tsx`, `lists.tsx` | 목록 `분류 ⌄`(`전체` + label). **조건 ↔ URL**: `?classification=<코드값 id>`(기본 `''`은 URL에 쓰지 않음, 상태 필터와 함께 걸림) ↔ 서버 `classificationCode`. 목록에 없는 id는 `알 수 없는 분류`로 남김. 조회 실패 = 필터 자리에 `분류 불러오기 실패 · 다시 시도`(목록은 계속 사용). 분류 표시(목록 열·상세 칩·개요)는 처음부터 `classification.label` |
| 담당자 비활성화·재활성 | `ContactActionDialog.tsx`, `ContactDetailPage.tsx` | `⋯` → `비활성화`(위험 표기)·`재활성`(`availableActions` 기준). 사유* 다이얼로그(여러 줄, 공백뿐이면 확인 비활성, 422 `REASON_REQUIRED` = 사유 칸 아래 서버 문구) → `POST …/actions/deactivate|reactivate` `{reason}` + If-Match + 새 멱등 키. 412 = 창 안 배너 + `최신 내용 불러오기`. 성공 토스트. **업무 전이라 `되돌리기` 없음**(재활성은 별도 행위 — 영업 관리자) |
| 비활성 담당자 표현 | 같은 파일 | 회색 `비활성` 칩(V1-FE의 보관 고객과 같은 방식) + `수정` 비활성(`aria-disabled`) + 사유 `비활성 담당자는 수정할 수 없습니다.` — 서버가 `update`를 `enabled:false, reasonCode: INVALID_STATE_TRANSITION`으로 주는데 그 일반 문구(`다른 변경으로 상태가 바뀌어…`)가 사용자에게 의미 없어 화면 문구로 대체(보관 고객이면 `보관된 고객입니다.` 그대로) |
| 상태에 안 맞는 행위는 그리지 않음 | 같은 파일 | V1-FE 규칙 유지: 활성 담당자의 `재활성`, 비활성 담당자의 `비활성화`는 목록에 있어도 그리지 않는다. 영업 담당자가 자기 담당자를 비활성화하면 남는 행위가 없어 `⋯`가 사라지는데, 이때 초점은 같은 헤더 액션 영역의 `수정`으로(`settleActionsFocus`) |
| 담당자 목록 상태 필터 | `lists.tsx` | `활성 | 비활성`은 V1-FE에서 이미 연결(`status=ACTIVE|INACTIVE`) — 이번 작업은 변경 없음, 시험으로만 확인 |

### 10.2 여전히 빠진 것

| 항목 | 이유 |
|---|---|
| `requiresNote`인 코드값의 비고 입력 | 계약에 비고를 보낼 필드가 없다(`AccountCreateIn`·`AccountPatchIn`에 없음) → 분류는 **선택만** 받고 비고 칸은 두지 않았다(`requiresNote`가 참이어도 저장된다 — Backend가 요구하는지 확인 필요) |
| 이관 사유 | 계약의 `TransferIn`은 `ownerUserId`뿐 — 사유 칸을 두지 않았다 |
| 담당자 목록의 분류·소유자 필터, 고객사 목록의 소유자 필터 | 이번 범위 밖(계약에는 `ownerUserId` 필터가 있다) |
| 최근 활동일·영업기회·견적·활동 탭 | V1-FE §2.1 그대로(해당 단위에서) |
| **실서버 대조** | **미실행**(Backend 최종 HEAD 알림 뒤 코디네이터가 별도 작업으로) |

### 10.3 문서와 계약의 차이 · 정한 것

1. 분류 필터의 URL 값은 코드가 아니라 **코드값 id(uuid)** — 계약 `classificationCode`가 uuid 필터라서. 링크는 같은 기업 안에서만 의미가 있다. `FilterDef.values`에 `null`(서버가 정하는 값 — `OPEN_VALUE` 모양만 받음)을 더했다(§10.5).
2. 계약의 이관 권한은 영업 관리자뿐이고 담당자 비활성화는 `자기 소유(담당자)·기업 전체(관리자)`, 재활성은 관리자다 — 화면은 권한 이름이 아니라 `availableActions`만으로 판단한다.
3. `e87e3b9`로 `lookup.read` 권한이 없어지고 조회 4종은 로그인만으로 읽힌다 — 화면은 권한으로 조회·선택 칸을 가리지 않는다(처음부터 가리지 않았고 `permissionCatalog.ts`·`PERM`도 건드리지 않았다). 새 권한 `contact.deactivate`·`contact.reactivate`는 `/auth/me`에만 나오며 확정 목록에 없어 **버튼은 `ContactDetail.availableActions`만으로** 정한다.
4. 담당자 `update`의 비활성 사유는 서버 코드 `INVALID_STATE_TRANSITION`뿐이라 화면 문구로 대체(§10.1).
5. screen-spec §6의 이관 모달에 사유가 있다면 계약(`TransferIn`)과 다르다 — 계약을 따랐다(사유 없음).

### 10.4 화면 상태·영역 이름 (`data-state-region`) — QA에 알림 대상

| 영역 | 이름 | 상태 값 |
|---|---|---|
| 소유자 선택 칸(등록 폼·이관 모달) | `owner-select` | loading · error · ready |
| 분류 선택 칸(등록·수정 폼) | `classification-select` | loading · empty(선택지 없음) · error · ready |
| 목록 `분류 ⌄` 필터 | `classification-filter` | loading · empty(등록 없음) · error (성공이면 속성 없음 — 메뉴 버튼) |
| 이관·비활성화 창 | (영역 속성 없음) | 창 안 배너·사유 칸 오류는 FE-03e 공통 |
| 이관 직후 요약 보기 안내 | `data-slot="transferred-notice"` | — |

오류 문구: `소유자 목록을 불러오지 못했습니다.` / `분류 목록을 불러오지 못했습니다.` + 원인 + 요청 참조 + `다시 시도`.

### 10.5 설계 이탈 · 건드린 공통 파일

설계 이탈: **없음**. 공통·공유 파일을 작게 고친 곳:
- `src/list/listState.ts` — `FilterDef.values`에 `null`(서버가 정하는 값, `OPEN_VALUE = /^[A-Za-z0-9_-]{1,64}$/`) 허용. 기존 필터 동작은 그대로.
- `scripts/mock-auth.mjs` — 브라우저 확인용 사용자 id를 가짜 구성원 목록과 같은 값(`u-eunsol`·`u-manager`·`u-admin`)으로(소유자 기본값이 선택지와 겹치게).
- 새 폴더 `src/lookups/`(공용 조회). `src/forms`·`src/ui`·`src/detail`·`src/api`·`permissionCatalog.ts`·`scripts/ci.sh`·`openapi`·`backend`는 건드리지 않았다.

### 10.6 확인 결과 (직접 실행한 것)

| 확인 | 명령 | 결과 |
|---|---|---|
| 테스트 | `npm test` | 로컬(Windows, 병합 `e87e3b9` 전): 30파일 중 27 통과·3 건너뜀(live-backend·live-customer-rep·live-customer-lookups 초안), 테스트 662개 중 **634 통과·28 건너뜀·실패 0** |
| 새 시험 | `tests/customer-lookups.test.tsx` 32개 — 소유자 선택(기본값·선택지·실패 시 다시 시도·입력 유지)·이관(권한·보관 고객 enabled:false·412·409·조회 실패·SUMMARY 전환·담당자 이관)·분류(폼 선택·수정·실패/404·필터 ↔ URL·label·캐시 1회)·담당자 비활성화/재활성(사유 필수·422 매핑·412·enabled:false 사유·권한별 노출·대표 담당자 해제) | 통과 |
| 고친 기존 시험 | `customer-forms`(소유자 칸 기본값), `customer-list`(분류 필터가 생김) | 통과 |
| 브라우저 | `npm run customer-check` | **통과** — 라이트·다크 × 1440·1100·1024·390 × (분류 필터 메뉴·필터 적용·등록 모달(소유자·분류)·담당자 비활성화 창·비활성 담당자 상세·소유자 이관 모달 + V1-FE 기존 화면): 페이지 가로 스크롤 0, 콘솔 오류·경고 0, 대비 예외 아닌 미달 0. 닫은 뒤 초점 복귀 이관 Esc·취소·완료·비활성화 취소·완료(`⋯` 사라짐 → `수정`) 두 테마 통과. 키보드만으로 이관(`⋯` → 항목 → 새 소유자 ↓ → 이관 Enter)·비활성화(`⋯` → 사유 → Enter) 두 테마 통과. 결과 [`customer-check/summary.md`](customer-check/summary.md)·[`contrast.md`](customer-check/contrast.md), 스크린샷 `screenshots/v1fe-{classification-filter,account-form-owner-class,contact-deactivate,contact-inactive,transfer-modal,keyboard-transfer,keyboard-deactivated}-*.png` |
| 빌드·린트·타입·계약·대비 | `npm run build` · `lint` · `typecheck` · `check:api` · `check:contrast` | 통과 · 통과 · 통과 · 일치 · 통과(조합 124건: 통과 95·예외 29·실패 0) |
| 저장소 전체 CI | `CRM_CI_PROJECT=v1feb bash scripts/ci.sh` (WSL, 병합 `e87e3b9`·커밋 `31ce123` 이후) | **프론트 단계 전부 통과**: lint·typecheck·test(27파일 통과·3 건너뜀, 테스트 633 통과·29 건너뜀 — 컨테이너에는 screen-spec이 없어 `error-catalog`의 문서 대조 1건이 건너뜀)·check:api·check:contrast·build. **live-contract 통과 21·실패 0·건너뜀 0**(기존 FE-04·V1-FE 관리자 대조 21개 — 이 작업의 화면은 대상 아님). **백엔드 단계**는 첫 실행에서 호스트 포트(55483)를 다른 작업이 쓰고 있어 db 기동 실패(`기준 문제` — 이 작업과 무관) → 같은 명령에서 포트만 바꿔(`CRM_CI_DB_HOST_PORT=55497`) **백엔드 단계만 다시 실행: ruff·ruff-format·mypy·import-linter·업무 시각·raw-sql·float·openapi·migrations 통과, pytest 1528 통과·166 건너뜀·실패 0**. 한 번의 실행에서 전체가 통과한 것은 아니다(위 사유) |
| 실서버 대조(이 단위 화면) | — | **미실행** |

## 11. V1-FE-b 실서버 대조 (Backend 93678ed 병합 후)

- 기준: `task/V1-BE-b-fe-perms` 93678ed(V1-BE-b 최종 + 권한 목록 + develop d71269b)를 병합한 HEAD. 실제 API(compose, 시드 역할별 사용자)에 대조 — 비밀번호는 환경 변수로만.
- 자동 대조: `tests/live-customer-lookups.test.ts` **11개**(ci.sh live 단계에서 `live-backend.test.ts`와 함께). `LIVE_MIN_PASSED` 30 → **41**, 실제 **통과 41·실패 0·건너뜀 0**.
- 브라우저 대조 1회: `npm run live-customer-lookups-flow`(개발 프록시 → 실제 백엔드) **통과** — 결과 `customer-check/live-flow-b.md`, 스크린샷 `screenshots/v1fe-live-b-*.png`. 영업 담당자 로그인 → 고객사 등록(소유자 기본값·선택지·분류 선택) → 목록 분류 필터 → 담당자 추가 → 비활성화(사유) → 영업 관리자 로그인 → 재활성(사유) → 소유자 이관 → 영업 담당자 재조회 시 요약 보기.

### 11.1 확인된 것(실제와 화면이 같음)

- 조회: 4개 역할 모두 로그인만으로 200(세션 없으면 401), 구성원 `{userId, displayName, roles:[{code,name}]}`, 분류 코드셋 `ACCOUNT_CLASS`는 값·`sortOrder` 순·`requiresNote`(불리언)가 계약 모양, 없는 코드셋 404.
- 등록의 `ownerUserId`(생략 = 요청자)·`classificationCode`(id), 목록 `classificationCode` 필터가 실제로 걸러냄, PATCH `classificationCode: null`로 해제. 없는 분류 id는 422(필드 `classificationCode`).
- 이관: 영업 담당자는 `transfer` 행위 없음·호출 403, 영업 관리자 200(version+1), 낡은 If-Match 412 `VERSION_CONFLICT`. 이관 뒤 넘긴 영업 담당자의 단건은 `SUMMARY`(고객·담당자).
- 담당자 비활성화·재활성: 사유 공백 422 — `errors[0] = {field:'reason', code:'REASON_REQUIRED'}`, 낡은 버전 412, 성공 시 `INACTIVE`·version+1, 비활성 담당자의 `update` = `enabled:false, reasonCode: INVALID_STATE_TRANSITION`(화면 문구로 대체 — §10.1), 비활성 담당자 PATCH 409, 같은 상태 반복 409, 보관 고객 아래 `update`·`deactivate` = `enabled:false, ACCOUNT_ARCHIVED`·호출 409 `ACCOUNT_ARCHIVED`, 대표 담당자 비활성화 시 고객 `primaryContact` 해제(고객 version+1).

### 11.2 화면(가짜 응답 계층)을 실제에 맞춘 차이

- **운영 관리자(ADMIN)는 담당자 비활성화·재활성 권한이 없다**(RBAC 표: `contact.deactivate` = 담당자(자기 소유)·영업 관리자, `contact.reactivate` = 영업 관리자). 가짜 서버가 운영 관리자에게도 행위를 주던 것을 고쳤다. 화면은 `availableActions`만 보므로 코드 변경은 없다.
- 이 때문에 브라우저 대조의 "관리자" 역할은 영업 관리자로 했다.
- 개발 시드 사용자의 표시 이름은 처음에는 같았다(`영업 담당자(개발용)` 등) — 지금은 `<역할>(개발용 · <이메일 앞부분>)`(예: `영업 담당자(개발용 · sales-rep)`)이라 이메일이 다른 계정은 이름으로도 구분된다. 당시 이름으로는 현재 소유자를 가릴 수 없다 — 대조는 선택지 수 = 구성원 수 − 1로 확인.

### 11.3 백엔드·문서 쪽 차이(고치지 않고 목록으로 보고)

1. 과업 문구 "재활성은 관리자"는 실제로 **영업 관리자만**(운영 관리자 제외) — `api-conventions`·기능 요구의 "관리자" 표기와 맞는지 PM 확인 필요.
2. 이관 요청에 사유가 없는 것(`TransferIn`)은 계약대로 — screen-spec §6 이관 모달에 사유가 있다면 문서 쪽 정리가 필요.
3. `requiresNote`가 참인 코드값을 비고 없이 저장해도 되는지 — 계약에 비고 필드가 없고, 실제 시드 값은 확인한 범위에서 모두 `false`였다(`requiresNote: true` 값이 실제로 있을 때의 동작은 미확인).

### 11.4 미실행

- `requiresNote: true` 코드값의 저장 동작(시드에 없음), 이관의 `INACTIVE_ASSIGNEE` 실호출(비활성 사용자를 만드는 경로를 쓰지 않음 — 가짜 응답 계층 시험만), 담당자 이관 412·403의 화면 확인(API 대조는 함).

### 10a. 분류 선택지 없음 처리 (FIX-account-class)

- 원인: (당시) `seed_admin`은 기업만 만들고 기준 정보는 따로 넣어야 했다. 지금은 `python -m chz_crm.provisioning admin|dev-users`가 기업·기준 정보·역할을 함께 넣는다. 그 전의 DB는 `GET /lookups/code-sets/ACCOUNT_CLASS/values`가 404 `NOT_FOUND`라 분류 칸이 오류 상태로 보였다.
- 공용 `LookupSelect`(와 분류 필터)는 코드셋 404·빈 목록을 조회 실패가 아니라 `선택지 없음`(`data-state="empty"`)으로 보인다: 폼은 `ⓘ 등록된 분류가 없습니다.` 한 줄(분류는 선택 항목이라 비워 두고 등록할 수 있다), 목록 필터는 비활성 `분류 · 등록 없음`. 그 외 조회 실패(500 등)는 기존 오류 상태 + `다시 시도`. 현재 값이 있으면(수정 폼) 그 값을 남긴 선택 칸을 그대로 보인다.
