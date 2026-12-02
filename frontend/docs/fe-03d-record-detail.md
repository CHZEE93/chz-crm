# FE-03d 레코드 상세 틀·서랍 기록

- 작성 2026-12-02 · Frontend (FE-03d) · develop 최신(F-06b 병합 `06e0690`) 위에서 작업
- 기준: `docs/ux/crm-layout-principles.md` v1.1.1 · `docs/ux/screen-spec-draft.md` v1.1 §1·§5·§8·§11 · `docs/ux/design-system-mapping.md` §7·§11.2·§12 · 승인 2차 목업 `mockups/opportunity-detail.html`·`assets/crm-ext.css` §9.2–9.5·9.7 · `docs/architecture/api-conventions.md` §3.1 · `docs/qa/test-plan.md` D01·D06 이관 · `frontend/docs/fe-03c-list-view.md` §9
- 자동 확인 결과: [`detail-check/summary.md`](detail-check/summary.md) · [`detail-check/contrast.md`](detail-check/contrast.md) · [`detail-check/mockup-compare.md`](detail-check/mockup-compare.md), 스크린샷 `screenshots/detail-*.png`
- 도메인 화면은 만들지 않았다. 공통 컴포넌트 + 개발 전용 예시 화면(`/dev/list/opportunities/:id`) + 테스트.

## 1. 만든 것

| 영역 | 파일 | 내용 |
|---|---|---|
| 레코드 헤더 | `src/shell/RecordHeader.tsx` | FE-03c의 첫 줄(브레드크럼 + 이전·다음) 틀을 늘렸다: 이름 · 상태 칩 · 액션 줄(`.c-rh-title`, **sticky** — 붙으면 아래 1px 선 `data-stuck`) → 핵심 필드 줄(`.c-fields`, 4~6개, `hideSm`) → 오류 한 줄 → 단계 진행 바 줄. 줄을 주지 않으면 그 줄이 없다(고객사 상세는 진행 바 없음). 마지막 줄에 `c-last`. `children`(탭 본문 + 패널)은 같은 `.c-rec` 안 — sticky가 이 상자 안에서만 붙기 때문 |
| 헤더 액션 | `src/detail/actions.tsx` | `ActionSpec[]`(이 화면이 낼 수 있는 행위) × 서버 `availableActions` → `resolveActions` → `HeaderActions`(보조 → 주 0~1개 → `⋯`)·`PathActions`(진행 바 오른쪽 끝). 사유 문구는 `describeReason(reasonCode)`(`api/errorCatalog.ts`) |
| 단계 진행 바 | `src/detail/StageBar.tsx` | 단계 목록(`label`·`category`·`order`)과 현재 단계. 완료 `✓`·현재 `●`+`현재`·성공 `견적 수락 시`(`aria-disabled`)·종결 `✓ 성공`/`✕ 실패`+종료일·사유, 오른쪽 끝 `trailing`. 누르면 **신호만**(`onRequestMove`), 로빙 초점 |
| 확인 창·사유 입력(최소) | `src/detail/StageMoveDialogs.tsx` | 다음 단계 `'협상' 단계로 이동합니다.` 취소/이동, 이전 단계 `이전 단계로 되돌립니다.` + 역행 사유* — FE-03e가 교체(§6) |
| 탭 | `src/detail/Tabs.tsx` | `Tabs`·`TabPanel`·`useTabParam`(URL `?tab=` 동기화)·`useTabIds`. 건수 배지, ←→Home End, 선택 탭만 `tabindex=0` |
| 관련 패널·타임라인·안내 | `src/detail/parts.tsx` | `RecordColumns`(본문 카드 + 패널), `RelatedPanel`/`RelatedSection`(제목·건수·`열기`/`＋ 추가` 자리)/`OpenLink`/`AddButton`/`TaskRow`, `Timeline`, `NarrowNote`, `InfoBanner`, `HeaderError`(헤더 아래 빨강 한 줄) |
| 서랍 | `src/detail/Drawer.tsx` | 오른쪽 480 떠 있는 레이어. 머리(제목·상태·✕) / 본문 / 푸터(기본 `닫기`) |
| 레이어 공통 | `src/ui/Layer.tsx`, `src/ui/focus.ts` | `role=dialog`·`aria-modal`, 초점 가둠, `Esc`, 딤 클릭, 닫은 뒤 초점 복귀(§3). 서랍·확인 창·사유 창이 함께 쓴다 |
| 메뉴 | `src/ui/Menu.tsx` | `MenuItem.hint` 추가 — 비활성 항목의 사유를 항목 옆 보조 글자로 |
| CSS | `src/styles/crm-ext.css` | 목업 §9.2–9.5·9.7을 옮김(`c-` 접두사, 색은 `--p-*`·`--c-*`만, 그림자는 서랍·모달에만). 위험 행위 글자 보정(`.p-app .p-btn.danger`·`.p-link.danger`) |
| 개발 전용 예시 | `src/dev/list/OpportunityDetailPage.tsx`, `detailFixtures.ts`, `fakeServer.ts`, `DevListApp.tsx` | 목록 → 상세 자리를 이 컴포넌트들로 채움. 가짜 응답 계층에 `GET /opportunities/:id`(단계 목록·`availableActions`·활동·Task·견적·변경 이력)와 `move-stage`의 `reason` 규칙 추가 |
| 상단바 정리 | `src/shell/TopBar.tsx`, `src/app/screens.ts` | 상단바의 화면별 아웃라인 버튼(`＋ 신규 …`)과 `ScreenDef.action`을 없앴다 — 목록 머리 주 버튼이 남는다(FE-03c 지적, 승인 목업과 같음) |
| 확인 도구 | `scripts/detail-check.mjs`(`npm run detail-check`) | 브라우저 확인(폭·테마·대비 전수·초점 복귀·키보드·고정·목업 대조). `check-dev-only`에 개발 전용 표지 3개 추가 |
| 테스트 | `tests/record-detail.test.tsx`(51) | §8 |

## 2. 사용법 (PHASE 3 영업기회·Lead·고객사 상세)

예시 `src/dev/list/OpportunityDetailPage.tsx`가 최소형이다.

```tsx
const q = useQuery(detailQuery<OpportunityDetail>(api, 'opportunities', id));   // 서버 단건(availableActions, version)
const r = useRecordNav(opportunityList, api, id);                                // 목록 맥락(FE-03c)
const actions = resolveActions(SPECS, d.availableActions);                       // SPECS: 이 화면의 행위 정의(자리·이름)

<RecordHeader crumbs={[{ label: '영업기회', to: r.listTo }, { label: `${d.number} ${d.name}` }]}
              recordNav={{ noun: '영업기회', state: r.nav, notice: r.notice }}
              title={d.name} titleId="rec-name" status={chip}
              actions={<HeaderActions actions={actions} onAction={onAction} />}
              fields={[{ label: '고객사', value: <Link …/> }, …, { label: '번호', value: d.number, hideSm: true }]}
              error={err ? <HeaderError error={err} region="opportunity-detail" /> : undefined}
              path={<StageBar stages={…} currentId={d.stage.id} closed={…} onRequestMove={setMove}
                              trailing={<PathActions actions={actions.path} onAction={onAction} />} />}>
  <RecordColumns mainLabel="영업기회 내용" main={<><Tabs …/><TabPanel …/>…</>} related={<RelatedPanel>…</RelatedPanel>} />
</RecordHeader>
<StageMoveDialogs request={move} onConfirm={…} onCancel={…} />
{layer && <Drawer title="…" onClose={…}>…</Drawer>}
```

1. **행위 정의**(`ActionSpec`): `{ action(서버 이름), label, placement: 'primary'|'secondary'|'more'|'path', danger?, local?, to? }`. 보일지·누를 수 있을지는 서버 `availableActions`가 정한다.
2. **탭**: `useTabParam(tabs)` → `[선택 id, select]`. 첫 탭이 기본(URL에 쓰지 않음). 탭 정의의 `count`가 배지.
3. **상태 5종**: 로딩·오류·없는 대상은 헤더(브레드크럼) 틀을 유지하고 본문 자리에 `StateRegion`(영역 `opportunity-detail`), 활동·견적·Task 빈 화면은 `opportunity-activities`·`opportunity-quotes`·`opportunity-tasks`·`opportunity-quote-summary`(screen-spec §1).
4. **서랍·확인 창**을 여는 요소에는 초점 복귀 표시를 붙인다: 요소 `data-focus-key="<대상 키>"`, 영역 `data-focus-region`(`HeaderActions`·`StageBar`·`TaskRow`는 이미 붙어 있다).
5. 새 상세(Lead·고객사)는 줄을 줄여 쓴다: 고객사는 `path` 없음, Lead는 `StageBar`에 Lead 단계(신규·접촉중·적격·전환)를 주고 허용되지 않는 이동은 `availableActions`·서버 거부로 처리.

## 3. 동작 규칙 (정한 것)

- **헤더 고정**: 이름 줄만 sticky(`top: -12px`로 본문 여백 12를 상쇄 — 스크롤 영역 맨 위에 붙음), 붙으면 `data-stuck="true"` + 아래 1px 선. 브레드크럼·핵심 필드·진행 바는 본문과 함께 스크롤. 720 이하는 고정하지 않음(목업).
- **액션**: 목록에 없는 행위는 그리지 않는다. `enabled: false` = `aria-disabled`(초점은 받음, 누르면 아무 일 없음) + `title`·`aria-describedby`로 사유, `⋯` 메뉴 항목은 항목 옆에 사유(`<small>`). `reasonCode` → 매핑표 문서 문구(`MESSAGES_KO`), 문서 문구가 없는 코드·알 수 없는 코드는 `지금은 사용할 수 없습니다.`. 주 버튼은 하나(둘 이상 정의돼도 첫째만, 나머지는 보조), 없으면 그리지 않는다. 종결된 기회는 `⋯` 없음(목업).
- **진행 바**: `OPEN` 범주 단계가 순서대로 진행 단계, `WON` 범주가 끝의 `성공 · 견적 수락 시`, `LOST` 범주는 바에 그리지 않는다(`실패 처리`가 맡음). 현재보다 앞 단계 = `backward`(사유), 뒤 단계(건너뛰기 포함) = `forward`(확인). 현재 단계를 누르면 아무 일 없음. 이동 중(`busy`)이면 누를 수 없음.
- **키보드**: 진행 바는 바 전체가 탭 순서에 하나(현재 단계 `tabindex=0`, 초점이 있는 단계로 옮겨 감), `←` `→` `Home` `End`로 비활성 `성공`까지 이동, `Enter`·`Space`로 누름. 탭은 초점이 있는 탭을 기준으로 이동(키를 빠르게 연달아 눌러 URL 갱신이 늦어도 어긋나지 않음, 브라우저 확인에서 실제로 걸림).
- **탭 ↔ URL**: `?tab=overview|activity|quote|log`(목업은 `act`·`q` 같은 약어 — 읽기 쉬운 이름으로 정함). 기본 탭은 URL에 없음, 정의에 없는 값은 기본 탭. 탭을 바꾸면 `replace` — 기록 항목을 쌓지 않아 뒤로가기는 목록으로 간다. 다른 검색 파라미터·해시·기록 상태(목록 맥락 `chzList`)는 보존한다.
- **레이어(서랍·확인 창·사유 창)** — `ui/Layer.tsx`: 셸(`.p-app`)로 포털(본문의 스크롤·sticky에 잘리지 않고 `.p-app` 범위 대비 보정이 적용됨). 열리면 첫 초점 요소(`data-autofocus`가 있으면 그것 — 사유 칸)로, `Tab`/`Shift+Tab`은 안에서만 돎, 밖으로 나간 초점은 되돌림, `Esc`는 맨 위 레이어만 닫음, 딤 클릭은 **입력이 없는 확인 창(`confirm`)만** 닫음(오너 결정 — 서랍·입력 모달은 입력 유실 방지로 닫지 않음; 목업은 모두 닫지만 이쪽이 우선. 누름·뗌이 모두 딤일 때만, 브라우저의 초점 이동이 끝난 다음 `click`에 닫아야 초점이 돌아옴). 전송 중(`busy`)에는 닫지 않음. **닫은 뒤 초점**: ① 연 요소가 아직 있으면 그것 ② 다시 그려졌으면 같은 `data-focus-key`의 새 요소 ③ 사라졌으면 `data-focus-region` 안 첫 초점 요소(없으면 영역 자체). 같은 커밋에서 연 요소가 새로 그려질 수 있어 복귀는 그리기가 끝난 뒤(마이크로태스크)에 한다.
- **좁은 화면 안내**(`NarrowNote`): CSS가 1099 이하에서만 보이게 한다(DOM에는 늘 있음).
- **폭**: ≥1100 본문 + 패널 320(탭 본문 실측 1920: 1404 · 1440: 924 · 1280: 868 · 1100: 688 — screen-spec §11과 같음) / 720–1099 패널이 본문 아래, 묶음이 가로로 나란히(좁아지면 세로: 721에서 2열) / <720 한 열, 핵심 필드 줄바꿈, 진행 바 가로 스크롤(`.c-path` `overflow-x: auto`), 본문 여백 8. 모든 폭에서 페이지 가로 스크롤 없음.
- **오류**: 단계 이동이 거부되면 확인 창을 닫고 **헤더 아래 빨강 한 줄**(`HeaderError`: 원인(FE-03b `describeError`) + 요청 참조 + 서버 `nextAction` 버튼 + 닫기, `role="alert"`). 성공은 기존 문구 토스트.
- **단계 이동 호출**: `api.prepareAction('/opportunities/<id>/actions/move-stage', 상세 응답(version), { stageId, reason? })` — `If-Match` = 지금 보는 상세의 version, 새 멱등 키. 성공이면 `['opportunities']` 캐시(상세 + 목록)를 무효화해 다시 조회.

## 4. 목업과의 차이

계산 스타일 대조(`detail-check/mockup-compare.md`, 1440 × 두 테마, 헤더·진행 바·탭·타임라인·관련 패널·서랍 등 270속성 × 2테마): **540건 중 다름 0건**. 첫 실행에서 1건(FE-03c 브레드크럼 줄 위 여백 4px가 CSS 순서 때문에 빠져 있었음)을 찾아 고쳤다. 계산 스타일 밖의 차이:

| 항목 | 목업 | 구현 | 이유 |
|---|---|---|---|
| 다음 단계를 누르면 | 바로 이동 | 확인 창 | 오너 결정 2(목업보다 우선) |
| 단계 상태 클래스 | `is-done`·`is-future`·`is-end`·`is-closed`·`is-won`·`is-lost`, `.c-kv.narrow` | `c-done`·`c-future`·`c-end`·`c-closed`·`c-won`·`c-lost`, `.c-kv.c-narrow` | 확장 CSS는 `c-` 접두사만(`tests/crm-ext.test.ts`) |
| 레코드 이름 요소 | `h1` | `h2`(같은 모양) | 셸 상단바에 화면 제목 `h1`(FE-03c와 같은 결정) |
| 탭 URL 값 | `?tab=act` `q` `log` | `?tab=activity` `quote` `log` (개요는 기본 = 값 없음) | 읽기 쉬운 이름. 목업은 도메인 화면이 아님 |
| Task 항목 | 제목은 글자만 | 제목이 `button.c-tasklink`(누르면 서랍) | 서랍 시연 + 키보드로 열기. 글자 모양은 같음 |
| 투명 테두리(탭 밑줄 자리) | `solid transparent` | `solid var(--c-clear)`(`--c-clear: transparent`) | 빌드(lightningcss)가 `transparent`를 `#0000`으로 바꿔 빌드 CSS 색 값 검사에 걸림. 계산 값은 같음 |
| 헤더 액션 중 입력이 필요한 행위 | 모달(`활동 기록`) | 서랍 자리(`'…' 입력 화면은 FE-03e에서 만듭니다.`) | 폼·모달은 FE-03e. 눌렀을 때 서랍 초점 규칙을 볼 수 있게 |
| 본문 여백(≤720) | `.p-body { padding: 8px }` | 같음 — FE-03c까지 앱에는 없었다 | screen-spec §11 표(390: 8 · 374). 오너 결정으로 유지 |
| 딤 클릭 닫기 | 서랍·모달 모두 | 입력 없는 확인 창만 | 오너 결정(입력 유실 방지) |

## 5. 설계 이탈 · 문서에 답이 없어 정한 것

**설계 이탈**: 없음(구조는 문서·목업 범위 안). 아래는 정한 것 — 오너 확인 대상은 ★.

1. **`.p-btn.strong`(모달 확정 `이동`)은 Primary 버튼 계열 — 승인된 예외**(오너 결정 2026-12-02, 라이트 3.98). `contrast-in-page.mjs` 예외 판정에 포함.
2. **딤 클릭 닫기는 입력이 없는 확인 창만**(오너 결정 2026-12-02). 서랍·사유 입력 창은 닫지 않는다. 목업과 다른 점.
3. **상단바 버튼 제거 범위**: 상단바 자리와 `ScreenDef.action`(경로 정의)을 모두 없앴다. 신규 등록 진입은 목록 머리 주 버튼이 맡는다. 상단바 `h1`(화면 제목)은 목록 머리 `h2`와 겹쳐 보이지만 목업과 다르다 — 이번 범위 밖(FE-03c §9와 같은 상태).
4. 예시의 **견적 탭 `열기`·고객사 `열기`**: 견적 문서·고객사 상세는 범위 밖이라 같은 화면의 견적 탭(`?tab=quote`)·고객사 자리(`/dev/list/accounts/:id`)로 간다.
5. 가짜 서버: `move-stage`에서 이전 단계로 가는데 `reason`이 없으면 422 `VALIDATION_ERROR`(`errors[].field = reason`). 단계는 `OPEN` 범주만 이동 대상(성공·실패는 409).
6. `DevListApp`이 `window.__chzDevServer`(가짜 서버)를 드러낸다 — 브라우저 확인 도구가 응답 시나리오를 바꾸는 용도, 개발 전용 모듈이라 운영 빌드에 없다(`check-dev-only` 표지).
7. Layer가 `.p-app`에 포털 — 셸이 없는 곳(`/dev/check`, 로그인)에서는 `document.body`.

## 6. FE-03e(폼·모달 공통·422 필드 매핑)에 넘기는 경계

> **FE-03e에서 처리됨** — `StageMoveDialogs`는 공통 `ConfirmDialog`로 교체(props 동일 + 선택 `error`), `활동 기록`·`고객 수락 기록`·`실패 처리`는 예시 모달을 연다, 역행 사유 422는 사유 칸 아래. 자세한 것은 [`fe-03e-forms-modals.md`](fe-03e-forms-modals.md) §3.6. 아래는 FE-03d 시점의 기록이다.

- **`StageMoveDialogs`**(`detail/StageMoveDialogs.tsx`)가 교체 대상이다. 입력 `{ request: StageMoveRequest | null, busy?, onConfirm(request, { reason? }), onCancel }`, 신호는 `StageBar`의 `StageMoveRequest = { to, from, direction: 'forward'|'backward' }`. 같은 props로 만들면 호출부(`OpportunityDetailPage`의 `confirmMove`)는 그대로다. 문구는 `MOVE_TEXT`·테스트가 기준(`'협상' 단계로 이동합니다.` · `이전 단계로 되돌립니다.` + `역행 사유*`). 역행 사유의 서버 422(`errors[].field = reason`)는 사유 칸 아래에 표시하면 된다(지금은 헤더 한 줄로 옴).
- **`Layer`**(`ui/Layer.tsx`)가 모달·서랍의 초점 규칙(가둠·Esc·딤·복귀)을 이미 갖고 있다 — 폼·모달 공통은 이 위에 머리·본문·푸터·필드 검증·`dirty` 보호를 얹거나, 같은 동작으로 교체한다. `kind`는 `drawer`(480) · `modal`(520) · `confirm`(360).
- **`onAction(action: ResolvedAction)`**(헤더 액션·`⋯`·`PathActions`): 예시는 입력이 필요한 행위를 전부 서랍 자리로 연다(`활동 기록`·`수정`·`고객 수락 기록`·`＋ Task 추가`·`＋ 견적 작성`·`실패 처리` — 행위 이름은 `ResolvedAction.action`). FE-03e는 이 자리에서 실제 폼·모달을 연다. 연 요소 복귀는 `data-focus-key`(`act-<행위>`, `step-<단계 id>`, `task-<id>`)로 이미 표시돼 있다.
- **전이 거부 표시**: `HeaderError`가 409·412·500을 한 줄로 보여 준다. 412는 `refetchAfterVersionConflict`(FE-03b) 흐름과 입력 비교 화면이 필요하면 FE-03e에서(지금은 `다시 조회` 버튼이 캐시만 무효화).
- `실패 처리` 다이얼로그(견적 철회 + 실패 사유 한 번에), `재개`, `소유자 이관`, `고객 수락 기록` 모달은 FE-03e·PHASE 3.

## 7. 개발 전용 예시 화면 — 여는 방법

| URL | 볼 수 있는 것 |
|---|---|
| `/dev/list/opportunities/OP-0412` | 목업 대표 기회: 발송된 견적(주 버튼 `고객 수락 기록`), 활동 12건, Task 3건(1건 지연), `＋ 견적 작성`은 비활성 + 사유 |
| `/dev/list/opportunities` → 행 클릭 | 같은 화면을 목록 맥락으로(브레드크럼 복귀·`‹ n / 전체 ›`) |
| 다른 기회(137건) | 주 버튼 없음·수정 없음(다른 담당자 소유)·활동 없음·견적 없음·작성중 견적 등 변형. `성공`·`실패` 상태 필터의 행은 종결 화면 |
| `/dev/list/opportunities/OP-0412?tab=activity` | 탭 URL(`activity`·`quote`·`log`) |

개발 서버(`npm run dev` → `http://localhost:5173/dev/list/opportunities/OP-0412`)로 백엔드 없이 열린다. 응답 시나리오(지연·500·네트워크 오류)는 목록 화면 위 `개발용 예시` 줄에서 고르면 다음 조회부터 적용된다(상세 이동 뒤 `다시 시도`). 운영 빌드에서는 빠진다.

## 8. 확인 결과 (직접 실행한 것)

| 확인 | 명령 | 결과 |
|---|---|---|
| 단위·화면 테스트 | `npm test` | 16파일 중 15 통과·1 건너뜀(live-backend), 테스트 349개 중 346 통과·3 건너뜀(live-backend). 신규 `tests/record-detail.test.tsx` 51개: 헤더 액션(availableActions 세 경우·메뉴 사유·주 버튼 하나), 진행 바(다음 = 확인 신호·이전 = 사유 신호·성공 비활성·종결 둘·키보드), 확인·사유 창, 탭(WAI-ARIA·URL 동기화·키보드·replace), 서랍(가둠·Esc·✕·딤·복귀·다시 그려진 연 요소·사라진 연 요소), 관련 패널·타임라인·좁은 화면 안내, 예시 조립(헤더·액션 변형·종결·없는 기회·단계 이동 호출 If-Match·오류 한 줄·서랍 복귀·목록 ↔ 상세 ↔ 복귀) |
| 빌드 | `npm run build` | 통과(빌드 CSS 검사 — 색 값은 `@layer pallet` 안에만, 개발 전용 코드 없음 — 표지 3개 추가) |
| 린트·타입 | `npm run lint`, `npm run typecheck` | 통과 |
| 타입 생성 일치 | `npm run check:api` | 일치 |
| 스킬 비교 | `SKILL_EXAMPLE_DIR=<폴더> npm run compare` (CHZ_SKILLS `dfa09e8`을 `gh api`로 받음, pallet.css sha256 `df8665cf…` = source.json) | 계산 스타일 차이 0건·Tailwind 실패 0건·콘솔 0건 |
| 셸 확인 | `npm run build && npm run shell-check` | 모두 통과·콘솔 0건·대비 미달(예외 아님) 0건. 상단바 화면별 버튼 없음 검사로 바꿈 |
| 목록 뷰 확인 | `npm run list-check` | 통과(콘솔 0건, 예외 아닌 대비 미달 0, 목업 대조 182건 중 다름 0) — 상세 자리가 새 화면으로 바뀐 뒤에도 키보드·복원 통과 |
| **상세 브라우저 확인** | `npm run detail-check` | **통과**. 라이트·다크 × 1920·1440·1280·1100·1024·768·390(+경계 1099·721·720): 페이지 가로 스크롤 0, 콘솔 오류·경고 0. 대비 전수 6,216건(개요 7폭 · 활동·견적·변경 이력 탭 · `⋯` 메뉴 · 서랍 · 확인 창 · 사유 창 · 오류 한 줄 · 성공·실패 종결 · 스크롤된 상세) — 예외 아닌 미달 0(남은 미달은 상태 글자·상태 칩·Primary 버튼·`strong` 모달 확정 버튼). 닫은 뒤 초점 복귀 14항목 × 두 테마 통과, 초점 가둠 통과, 키보드(탭·진행 바·Enter → 확인 창 → Esc) 두 테마 통과, 이름 줄 고정 통과, 단계 이동 흐름·서버 오류 한 줄 통과, 목업 대조 540건 중 다름 0 |
| 전체 CI | `CRM_CI_PROJECT=fe03d bash scripts/ci.sh` (WSL, Docker Desktop 소켓) | §8a |

**QA 이관 항목**

| 항목 | 확인 | 근거 |
|---|---|---|
| D01 레코드 상세 폭별 배치(영업기회) | **실행** | detail-check 폭 표: ≥1100 패널 320이 오른쪽, 1099–721 본문 아래(묶음 3→2열), ≤720 한 열·핵심 필드 3줄·진행 바 가로 스크롤, 페이지 가로 스크롤 0, 이름 줄 고정(≤720 해제). 본문 x·폭은 screen-spec §11 표와 같음(1920 172·1736, 1440 172·1256, 1280 68·1200, 390 8·374) |
| D01 문서형 견적 · 좁은 화면 Task 처리·활동 기록 | **미실행** | 견적 문서 화면·폼·모달은 범위 밖(FE-03e·PHASE 3). 서랍 열기·닫기·복귀까지만 확인 |
| D06 제품 초점 회귀 — Task 서랍·단계 확인 창·사유 창 | **실행** | 서랍 Esc·✕·푸터 닫기·딤, 확인 창 취소·Esc·딤, 사유 창 Esc, 이동 확정 뒤 새 현재 단계, `⋯` 항목 → 서랍 → `⋯`. 다시 그려진 경우 같은 키의 새 요소·사라진 경우 영역 첫 요소는 단위 테스트 |
| D06 Kanban 사유 모달·카탈로그·ERP 서랍 | **미실행** | Kanban·견적·연동 화면은 범위 밖 |
| N01 상세 부분 | 실행(그리드 → 상세 → 이전·다음 → 브레드크럼 복귀·행 초점) | `tests/record-detail.test.tsx` 마지막 + list-check. Kanban 카드는 미실행 |

### 8a. 전체 CI

커밋 `43a885f` 상태에서 실행 — **통과**(`[ci] 결과: 통과`, 종료 코드 0). 백엔드 전 단계(ruff·mypy·import-linter·pytest 등) 통과. 프론트엔드(node:24.12.0-slim): lint·typecheck·test(349개 중 345 통과·4 건너뜀 — live-backend 3 + 문서 문구 대조 1, 이미지에 `docs/ux` 없음)·check:api·build 통과. 명령: WSL에서 `DOCKER_HOST=unix:///mnt/wsl/docker-desktop/shared-sockets/guest-services/docker.sock CRM_CI_PROJECT=fe03d CRM_CI_DB_HOST_PORT=55481 bash scripts/ci.sh`.

## 9. 다음 작업에 넘길 것

- **FE-03e**: §6.
- **PHASE 3 상세 화면**: §2. 실제 `GET /opportunities/{id}`가 OpenAPI에 생기면 `OpportunityDetail`(지금은 예시 타입 `dev/list/detailFixtures.ts`)을 생성 타입으로 바꾸고 `availableActions`의 항목 타입(대상 참조 필드)을 정한다. 영역 이름은 screen-spec §1(`opportunity-detail` 등) — Lead·고객사 상세는 같은 방식으로 정하고 QA에 알린다.
- **Lead 상세**: `StageBar`에 `신규 → 접촉중 → 적격 → 전환`을 주면 된다. 건너뛰기·역행 금지는 화면이 아니라 서버(`LEAD_STEP_SKIPPED`) 규칙이므로 `HeaderError`로 보인다 — 필요하면 `StageDef`에 `movable`을 더한다.
- **셸**: 상단바 제목 `h1`과 목록 머리 제목이 이중으로 보이는 문제(FE-03c §9)는 그대로 남아 있다.
- `phase2-foundation-tasks.md`의 FE-03d 행은 갱신 전 서술(큐·작업면) — Architect 몫.
