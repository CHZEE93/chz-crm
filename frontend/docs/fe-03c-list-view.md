# FE-03c 목록 뷰 공통 컴포넌트 기록

- 작성 2026-12-01 · Frontend (FE-03c) · develop `4a87524`(FE-03b 병합 후) 위에서 작업
- 기준: `docs/ux/crm-layout-principles.md` v1.1.1 · `docs/ux/screen-spec-draft.md` v1.1 §1·§4·§6·§10·§11·§14.2 · `docs/ux/design-system-mapping.md` §3.1·§3.2·§4.3·§7·§11.2 · 승인 2차 목업 `mockups/opportunities.html`·`accounts.html`·`states.html`·`assets/crm-ext.css` · `docs/qa/test-plan.md` D04·D05·N01 · `docs/architecture/api-conventions.md` §4·§6
- 자동 확인 결과: [`list-check/summary.md`](list-check/summary.md) · [`list-check/contrast.md`](list-check/contrast.md) · [`list-check/mockup-compare.md`](list-check/mockup-compare.md), 스크린샷 `screenshots/list-*.png`
- 도메인 화면은 만들지 않았다. 공통 컴포넌트 + 개발 전용 예시 화면(`/dev/list`) + 테스트.

## 1. 만든 것

| 영역 | 파일 | 내용 |
|---|---|---|
| URL 조건 | `src/list/listState.ts` | `ListStateDef`(필터 프리셋·정렬 키·기본값) ↔ URL. `parseListState`/`serializeListState`/`isFiltered`/`baseListParams`, 훅 `useListState`(`setFilter`·`setQ`·`setSort`·`setPage`·`reset`·`update`). 페이지당 50 고정 |
| 목록 정의 | `src/list/listDef.ts` | `ListDefinition<T>`: 경로·리소스·명사·조건 정의·`toParams`(조건 → API 파라미터)·`getId`·`getLabel`·`detailPath`·`describe` — 목록 화면과 상세 화면(이전·다음)이 함께 쓴다 |
| 조회·상태 | `src/list/useListQuery.ts` | FE-03b `listQuery` + `keepPreviousData`(재조회 중 이전 결과 유지), `ListPage<T>`(`items·page·pageSize·total`), `gridStatusOf` |
| 묶음 훅 | `src/list/useListView.ts` | 조건 → 조회 → 그리드 상태 → 행 열기(목록 맥락) → 복귀 시 스크롤·초점·선택 복원, 조건 변경 시 표 맨 위로, 마지막 페이지 넘침 보정, 전환 알림 문구 |
| 목록 머리·필터·페이지 | `src/list/ListParts.tsx` | `ListHead`(제목 h2·건수·재조회 스피너·보기 전환 `c-segnav`·주 버튼), `FilterBar`, `SegmentFilter`(라디오 그룹, ←→), `SearchInput`(300ms 지연·Enter 즉시·URL 따라감), `DropFilter`(셀렉트형 단일 선택 메뉴), `FilterSlot`(자리), `RefreshButton`, `Pager`(`n건 중 a–b`·`페이지당 50건`·‹ p / 전체 ›), `pageRange`·`formatCount` |
| 그리드 | `src/list/DataGrid.tsx` | TanStack Table v9 headless(`rowSortingFeature`, `manualSorting`) + `.p-table`. 열 정의는 호출부(`GridColumn`). 서버 정렬·`aria-sort`, `num` 오른쪽 정렬, `hideSm`, 행 클릭 = 상세, 이름 칸 링크(`ctx.link()`) 하나만 탭 순서, `⋯` 메뉴, 선택 행 `aria-selected`, 상태 영역 속성 |
| 목록 ↔ 상세 | `src/list/listContext.ts`, `src/list/useRecordNav.ts` | 기록 상태 `chzList`(목록 경로·조건·순번), 복귀 위치(sessionStorage), 복귀 링크 `?<조건·현재 페이지>#r=<id>`, 상세의 이전·다음(페이지 경계를 넘으면 그 페이지도 조회), 목록에 없을 때 안내 |
| 상태 5종 | `src/ui/states.tsx`, `src/ui/toast.tsx` | `StateRegion`/`stateAttrs`(data-state·data-state-region·role·aria-busy), `LoadingRow`·`LoadingBox`·`EmptyContent`·`NoResultsContent`·`ErrorContent`(원인·요청 참조·복사·다시 시도)·`LiveAnnouncer`, `ToastProvider`/`useToast`(셸에 하나) |
| 메뉴 | `src/ui/Menu.tsx` | `MenuButton`(`.p-pop` + `.p-menu-item`): ↑↓·Home·End·Esc·Tab, 닫은 뒤 초점 복귀, 선택형(`menuitemradio`), 위험 항목 |
| 레코드 헤더 첫 줄 | `src/shell/RecordHeader.tsx`, `src/shell/Crumbs.tsx` | `.c-rec` + `.c-rh.c-first.c-crumbrow` 최소 틀. `CrumbRow`가 이 줄 안으로 들어갔고 `RecordNav`에 목록 맥락(`state` — 대상에 기록 상태 포함)·`notice`를 넘긴다. 임시 흰 바탕 규칙(`.p-body > .c-crumbrow`)은 없앴다 |
| 셸 연결 | `src/app/routes.tsx`, `src/shell/AppShell.tsx`, `src/pages/states.tsx` | `ScreenFrame`은 브레드크럼을 더 그리지 않고, 상세 자리 표시(`DetailPlaceholder`)가 `RecordHeader`를 그린다(목록에서 열었으면 복귀 링크에 조건 + `#r=`). 셸에 `ToastProvider`. 화면 단위 상태 화면(`states.tsx`)은 `StateRegion`으로 교체 |
| 개발 전용 예시 | `src/dev/list/` (`DevListApp.tsx`, `defs.tsx`, `fakeServer.ts`, `fixtures.ts`), `routes.tsx` `DEV_SHELL_ROUTES` | `/dev/list/opportunities`·`/accounts`(+ `/:id` 상세 자리). 가짜 응답 계층(fetch 대역)·시나리오 전환. 운영 빌드에서 빠진다(`check-dev-only` 표지 추가) |
| CSS | `src/styles/crm-ext.css` | 목업 §6·§8·§9.1·§9.2·§9.7을 옮김(`c-` 접두사, 색은 `--p-*`·`--c-*`만). 대비 보정은 `.p-app` 범위 |
| 오류 문구 | `src/api/errorCatalog.ts`, `docs/ux/screen-spec-draft.md` §10 | 409 업무 규칙 9개 화면 문구·버튼(PM 결정) |
| 확인 도구 | `scripts/list-check.mjs`(`npm run list-check`), `scripts/contrast-in-page.mjs` | 브라우저 확인(폭·테마·대비·초점·키보드·복원·목업 대조). 대비 검사 함수는 shell-check에서 옮겨 둘이 함께 쓴다 |
| 테스트 | `tests/list-view.test.tsx`(28), `tests/list-state.test.tsx`(22), `tests/error-catalog.test.ts`(+10) | §8 |

설치: **`@tanstack/react-table` 9.3.1**(2026-12-01 최신, peer `react >=18`, 의존 `@tanstack/table-core` 9.3.1·`@tanstack/react-store` ^0.11.2). v9 API(`useTable`·`tableFeatures`·`createColumnHelper<features, T>`)는 패키지에 들어 있는 `skills/`(getting-started·table-state)와 `dist/*.d.ts`로 확인했다.

## 2. 사용법 (PHASE 3 목록 화면)

1. 목록 정의를 만든다 — 예시 `src/dev/list/defs.tsx`의 `opportunityList`·`accountList`.
   ```ts
   const state: ListStateDef<'status' | 'scope'> = {
     filters: { status: { values: ['open', 'won', 'lost'], default: 'open' }, scope: { values: ['mine', 'all'], default: 'all' } },
     sort: { default: '-lastActivityAt', keys: ['name', 'expectedAmount', 'expectedCloseDate', 'lastActivityAt'] },
   };
   export const opportunityList: ListDefinition<OpportunityItem, 'status' | 'scope'> = {
     path: '/opportunities', resource: 'opportunities', noun: '영업기회', state,
     toParams: (s) => ({ ...baseListParams(state, s), scope: s.filters.scope as Scope, filters: { status: STATUS_API[s.filters.status] } }),
     getId: (o) => o.id, getLabel: (o) => o.name, detailPath: (id) => `/opportunities/${id}`,
     describe: (s) => STATUS_LABEL[s.filters.status],
   };
   ```
   생성 타입이 생기면 `toParams`가 `ListParams<ListOpportunitiesData['query']>`를 돌려주게 하면 화이트리스트 밖 필터가 컴파일 오류가 된다(FE-03b §2).
2. 열 정의(`GridColumn<T>[]`): 정렬 열의 `id` = API 정렬 필드, 금액 `align: 'num'` + `formatMoney`, 720 미만에서 숨길 열 `hideSm`, 이름 칸은 `cell: (o, ctx) => <>{ctx.link(o.name)} <span className="p-hint">{o.number}</span></>`.
3. 화면 조립 — `DevListApp.tsx`의 `AccountListPage`가 최소형이다:
   `useListView(def, api, texts)` → `<section class="p-card c-gridcard">` 안에 `ListHead` · `FilterBar`(세그먼트·검색·셀렉트형·`c-spacer`·`RefreshButton`) · `DataGrid`(`region`, `views`, `rowMenu`) · `Pager` · `LiveAnnouncer`. 페이지는 `<div class="c-page c-fill">`(예시는 개발용 패널 때문에 `c-fill2`).
4. 상세 화면: `const r = useRecordNav(def, api, id)` → `<RecordHeader crumbs={[{ label: '영업기회', to: r.listTo }, { label: \`${번호} ${이름}\` }]} recordNav={{ noun: '영업기회', state: r.nav, notice: r.notice }}>…FE-03d 줄들…</RecordHeader>`.
5. 행 `⋯` 행위: `rowMenu(row)`가 받는 `row`는 목록 항목(`version` 포함) → `api.prepareAction(path, row, body).send()`(If-Match = 목록 항목 version, 새 멱등 키) → 성공하면 `queryClient.invalidateQueries({ queryKey: [resource, 'list'] })` + `useToast()('…했습니다.')`. 예시: `DevListApp.tsx` `move`.
6. 상태 5종을 목록 밖(상세 탭·관련 패널)에서 쓰려면 `<StateRegion kind="empty" region="opportunity-activities"><EmptyContent …/></StateRegion>`.

## 3. 동작 규칙 (정한 것)

- **URL이 단일 원천**: 필터·검색어·정렬·페이지는 검색 파라미터에만 있다. 바꾸면 새 기록 항목(뒤로가기 = 이전 조건). 기본값은 URL에 쓰지 않는다(목업과 같음). 키 순서 고정. 정의 밖 키(`view` 등)는 보존. 잘못된 값은 기본값으로 읽는다. 필터·검색·정렬을 바꾸면 page 1. URL의 페이지가 마지막 페이지를 넘으면 마지막 페이지로 바꾼다(replace).
- **검색**: 입력을 멈추고 300ms 뒤(design-system-mapping §3.2), `Enter`는 바로. 뒤로가기로 q가 바뀌면 입력 칸도 바뀐다(입력 중 공백은 지우지 않는다).
- **정렬**: 헤더 버튼 → `sort=-field`. 처음 누를 때 방향은 열마다(금액·날짜 내림차순, 이름 오름차순), 다시 누르면 반대. 정렬 해제 없음. 정렬 열만 `aria-sort`. 영업기회는 상태를 바꾸면 그 상태의 기본 정렬(진행중 = 최근 활동일, 성공·실패 = 종료일, 내림차순 — 목업).
- **재조회**: 이전 결과를 유지(`keepPreviousData`)하고 영역 `data-state="loading"`·`aria-busy="true"`, 목록 머리에 스피너. 행이 보이는 동안 영역에는 역할을 두지 않는다(표 전체가 라이브 영역이 되지 않게). 전환은 상시 라이브 영역(`LiveAnnouncer`, `role="status"`·`aria-live="polite"`·`aria-atomic`)이 `고객사를 불러오는 중입니다.` → `고객사 1,248건 중 51–100` / `조건에 맞는 고객사가 없습니다.`로 알린다. 오류는 영역이 `role="alert"`라 바로 읽힌다(알림 문구는 비움 — 두 번 읽지 않게).
- **오류 뒤 다시 시도**: 행이 없는 로딩(`loading`, `role="status"`·`aria-busy`)으로 보였다가 성공하면 행. 오류·첫 로딩 중에는 건수·범위를 비운다(이전 응답의 건수를 남기지 않음).
- **빈 화면 vs 결과 없음**: 0건일 때 검색어·필터가 기본값이면 `empty`, 아니면 `no-results`(정렬·페이지는 상관없음). 결과 없음에는 `필터 초기화`(필터·검색어를 기본값으로, 정렬 유지)와 목록에 따라 CTA 줄.
- **행 열기**: 행 어디를 눌러도(글자를 끌어 선택한 경우·행 안 버튼·링크 제외) 상세로. 키보드·보조 기술에는 이름 링크 하나. 가운데 클릭·새 탭은 링크 기본 동작(목록 맥락 없음 — 기록 상태가 새 탭에 가지 않는다).
- **목록 맥락**: §1 `listContext.ts` 머리말. 상세 URL에는 목록 조건을 섞지 않고 **기록 상태**로 넘긴다 → 새로고침·뒤로가기에서는 유지되고, 주소를 복사해 연 상세에는 없다(이전·다음 비활성, 목록 링크 = 기본 목록). 복귀: 같은 조건이면 그리드 영역 스크롤 위치 복원, 그 행 링크에 초점, 행 강조(`c-flash`, 스킬 `p-flash`), 선택 표시(`aria-selected`, tint). 선택은 같은 조건(페이지 무관)에서 유지된다.
- **이전·다음**: `‹ n / 전체 ›`, 버튼 이름 `이전 영업기회: 라인 증설`. 순번 ±1이 다른 페이지면 그 페이지를 조회(같은 캐시 키라 목록에서 본 페이지는 바로). 상세에서 이동해도 맥락이 이어지고 복귀 링크는 현재 레코드가 있는 페이지. 순번의 레코드가 다르면(그 사이 목록이 바뀜) 불러온 페이지에서 id로 다시 찾고, 없으면 `목록(진행중)에 없는 영업기회입니다`(목업 문구).
- **좁은 화면**: 720 미만 `hideSm` 열 숨김 + 카드 안 가로 스크롤, 1099 이하 첫 열 고정(screen-spec §11·목업 §9.7). 페이지 가로 스크롤 없음(실측 §8).
- **메뉴**: 닫은 뒤 초점 — Esc·항목 선택 → 연 버튼, 바깥 클릭 → 누른 곳이 초점을 받지 않으면 연 버튼(mousedown 기본 동작 뒤에 옮김), Tab → 다음 요소. 스크롤·창 크기 변경으로 닫힌다.
- **토스트**: 4초 뒤 사라짐(문서에 시간 없음 — 정함). 라이브 영역은 셸에 늘 있다.

## 4. 상태 5종 — 식별자

| 상태 | `data-state` | 역할 | 기타 | 문구(예시) |
|---|---|---|---|---|
| 로딩(첫 조회·다시 시도) | `loading` | `status` | `aria-busy="true"`, `aria-live="polite"`, 머리줄 유지 + 첫 행 `··· 고객사를 불러오는 중입니다.` | 목업과 같음 |
| 재조회(이전 결과 유지) | `loading` | 없음 | `aria-busy="true"`, 알림 영역이 전환을 읽음 | — |
| 빈 화면 | `empty` | `status` | 아이콘 + 진한 한 줄 + 보조 한 줄 | `등록된 영업기회가 없습니다.` / `Lead를 전환하거나 신규 영업기회를 등록해보세요.` |
| 검색 결과 없음 | `no-results` | `status` | `필터 초기화` + (고객사) CTA 줄 | `ⓘ 조건에 맞는 고객사가 없습니다.` / `검색어나 필터를 바꿔보세요.` |
| 오류 | `error` | `alert` | 배너: ⚠ + `목록을 불러오지 못했습니다.` + 원인(FE-03b `describeError`) + `요청 참조 …` + `복사` + `다시 시도` | 500 → screen-spec §10 문구, 네트워크 → FE 기본 문구 |
| 성공 | `success` | `status` | 셸의 `data-state-region="toast"`, `.p-toast` 한 문장 | `'라인 증설' 기회를 '협상' 단계로 이동했습니다.` |
| 행 표시 | (없음) | 없음 | `data-state-region`은 그대로(같은 요소) | — |

영역 이름: 예시는 screen-spec §1의 `opportunity-list`·`account-list`·`toast`, 화면 단위 상태(없는 경로·권한 없음 등)는 FE-03a의 `page`.

## 5. 목업과의 차이

계산 스타일 대조(`list-check/mockup-compare.md`, 1440 × 두 테마, 목록 머리·필터 줄·표·페이지네이션 91속성): **182건 중 다름 0건**(첫 실행에서 검색 입력 폭 280 vs 320 1건을 찾아 목업 계산값 320으로 맞춤). 계산 스타일 밖의 차이:

| 항목 | 목업 | 구현 | 이유 |
|---|---|---|---|
| 목록 머리 제목 요소 | `h1` | `h2`(같은 모양) | 셸 상단바에 화면 제목 `h1`이 있다(FE-03a). 한 화면 h1 하나 |
| 상태 속성 위치(빈·결과 없음) | `.p-empty`에 `data-state`·`role` | 영역(`.c-gridbody`)에 | 영역 이름으로 찾은 요소가 재조회·문구 변경 뒤에도 같은 요소여야 한다(QA Q05). 로딩·오류는 목업도 영역에 붙인다 |
| 빈·결과 없음 표시 | `opportunities.html`은 표 안 한 행, `states.html`은 표 대신 | `states.html`처럼 표 대신 | 상태 표의 기준이 `states.html` |
| 재조회 중 표시 | 없음(목업은 즉시 반영) | 이전 행 유지 + 머리 스피너 + `aria-busy` | 서버 조회(QA D04) |
| `예상 수주일 ⌄`·`▼ 필터` | 누를 수 있게 보이는 버튼(동작 없음) | `aria-disabled` + 사유 `title`(흐린 글자, 비활성 컨트롤 예외) | 기간 달력·상세 필터는 범위 밖 — 누를 수 있게 보이면서 아무 일도 안 하는 버튼을 두지 않음. `담당자 ⌄`·`분류 ⌄`는 실제로 동작 |
| 보기 전환 `Kanban` | 링크 | 자리(`aria-disabled`, 링크 없음) | Kanban은 P1·범위 밖 |
| 상세로 넘기는 목록 조건 | 상세 URL 검색 파라미터(`?id=…&status=…`) | 기록 상태 | §6 결정 1 |
| 고객사 행 클릭 | 서랍 | 상세 페이지 | screen-spec §6 Frontend 결정(목업 서랍은 임시) |
| 이전·다음 위치 숫자 | `3 / 11` | 천 단위 콤마(`50 / 1,248`) | 1,248건 목록 |
| 영역 첫 행 강조 | `p-flash` 2회 | 같음 | — |

## 6. 설계 이탈 · 문서에 답이 없어 정한 것

**설계 이탈**: 없음(구조는 문서·목업 범위 안). 아래는 정한 것.

1. **목록 맥락 전달 = 기록 상태(history state)** — 목업은 상세 URL에 목록 조건을 붙였다. 문서(screen-spec §1, crm-layout §2-4·§6)는 "복원"만 정하고 방법은 없다. 기록 상태를 고른 이유: 과제 조건 "목록 맥락 없이 직접 URL로 연 상세에서는 이전·다음을 숨기거나 비활성" — URL 방식이면 기본 조건 목록에서 연 상세와 직접 연 상세를 구분할 수 없다. 기록 상태는 새로고침·뒤로가기에서 유지되고 공유 링크에는 없다. 상세 URL이 깨끗하다. 단점: 새 탭으로 연 상세에는 맥락이 없다.
2. **맥락 없는 상세 = 비활성 버튼(숫자 없음)** — FE-03a2 `RecordNav` 기본 동작 그대로(숨기지 않음). 문서 기준: fe-03a-shell.md §2a.
3. **레코드 헤더 경계** — 과제 지시대로 첫 줄(`.c-rec > .c-rh.c-first.c-crumbrow`)만 만들었다. `phase2-foundation-tasks.md`의 FE-03c/FE-03d 표는 아직 갱신 전 서술("FE-03d 큐·작업면")이라 경계를 판단할 근거가 없어 과제 지시와 UX 문서를 따랐다. 헤더가 첫 줄뿐일 때의 아래 여백 규칙 `.c-rh.c-first.c-last.c-crumbrow { padding-bottom: 4px }`을 더했다(목업에 없는 경우).
4. **브레드크럼을 그리는 곳** — `ScreenFrame`(경로 정의 `crumbs`)에서 화면(`RecordHeader`)으로 옮겼다. 현재 항목 `<번호> <이름>`과 목록 맥락이 화면 데이터라서다. 상세 자리 표시는 계속 그린다(FE-03a2 테스트 유지·수정).
5. 상태 속성 위치·역할 전환·알림 영역(§3·§5) — screen-spec §1 규칙 안에서 QA Q05·D04를 만족하도록 정함.
6. 1100–1280 "우선순위 낮은 열 숨김"(screen-spec §11 표)은 하지 않았다 — 과제 지시(목업 동작: 720 미만)와 목업을 따름. screen-spec §11도 "목록 표의 열 처리는 목업에서 폭별로 실측하지 않았다". 1280에서 가로 스크롤 없음 실측(§8).
7. 영업기회 범위 기본값 `전체`(목업 `LIST_DEFAULT`), 페이지당 50, 토스트 4초, 검색 300ms, 오류 배너의 버튼 이름은 항상 `다시 시도`.
8. 재조회 중에 행을 열 수 있다(이전 결과의 행). 그 경우 상세의 순번이 어긋나면 id로 다시 찾고, 없으면 "목록에 없는" 안내가 나온다 — 막지 않았다.
9. 예시의 시나리오 선택은 **다음 조회부터** 적용(바로 다시 조회하지 않음) — 오류를 본 뒤 시나리오를 바꾸고 `다시 시도`로 복구 흐름(QA D04)을 볼 수 있게.
10. 409 `OPEN_QUOTATION_EXISTS`: PM 문구에 버튼이 없어 nextAction `WITHDRAW_QUOTATION`의 기존 버튼(`견적 열기`)을 이 코드에서 끔(`actionLabelKey: null`). 철회 사유는 실패 처리 다이얼로그 안(FE-03e).
11. 대비 검사 함수: `aria-hidden` 장식 글리프(오류 배너 ⚠ 아이콘, 라이트 3.25)는 글자가 아니라 그래픽이라 비텍스트 기준 3:1(WCAG 1.4.11)로 잰다 — shell-check에도 같이 적용된다.

## 7. 개발 전용 예시 화면 — 여는 방법 (오너 중간점검용)

**경로**

| URL | 볼 수 있는 것 |
|---|---|
| `/dev/list` | `/dev/list/opportunities`로 이동 |
| `/dev/list/opportunities` | 영업기회 목록(가짜 137건): 목록 머리·`진행중|성공|실패`·`내 것|전체`·검색·`담당자 ⌄`·정렬 헤더·`⋯`(단계 이동 → 성공 토스트)·페이지네이션 |
| `/dev/list/accounts` | 고객사 목록(가짜 활성 1,248건·보관 37건): 검색·`활성|보관`·`분류 ⌄`·페이지네이션 25쪽·결과 없음 CTA |
| `/dev/list/opportunities/:id`, `/dev/list/accounts/:id` | 행을 누르면 열리는 상세 자리: 레코드 헤더 첫 줄(브레드크럼 `영업기회 › OP-0412 라인 증설` + `‹ n / 전체 ›`). 브레드크럼으로 목록 복귀(조건·스크롤·행 초점 복원) |

화면 위 **개발용 예시** 줄의 `응답 시나리오`: `정상(0.2초)` · `지연(1.5초)` · `빈 결과` · `검색 0건(검색어가 있으면 0건)` · `오류 500` · `네트워크 오류` · `느린 재조회(첫 조회 뒤 2.5초)`. 고른 시나리오는 **다음 조회**부터 적용된다 — `↻ 새로고침`, 오류 배너의 `다시 시도`, 또는 필터·정렬·페이지를 바꾸면 보인다. `성공 토스트 보기` 버튼도 있다. 검색 0건은 시나리오 없이도 아무 글자(예: `zzz`)를 검색하면 보인다.

**여는 방법 — 개발 서버(권장, 백엔드 불필요)**

```sh
cd frontend
npm ci
npm run dev
# 브라우저에서 http://localhost:5173/dev/list/opportunities
```

- **백엔드 없이 열린다**: 데이터는 브라우저 안의 가짜 응답 계층(`src/dev/list/fakeServer.ts`)이 준다. 실제 API(`/api/v1`)를 부르지 않는다.
- **Compose(통합 실행)로는 보이지 않는다**: 저장소 `compose.yaml`에는 프론트엔드 서비스가 없다(db·migrate·api·worker만). 또 운영 빌드(`npm run build`)에서는 개발 전용 경로가 빠진다(`check-dev-only`가 확인). 화면을 보려면 위 개발 서버를 쓴다.
- 개발 서버 없이 빌드본으로 보려면: `npx vite build --mode devtools --outDir .compare-tmp/dist-list && npx vite preview --outDir .compare-tmp/dist-list` → 표시된 주소 + `/dev/list/opportunities` (`npm run list-check`가 이 방식으로 연다).
- 테마: 오른쪽 위 아바타 메뉴 → `화면 테마`.

## 8. 확인 결과 (직접 실행한 것)

| 확인 | 명령 | 결과 |
|---|---|---|
| 단위·화면 테스트 | `npm test` | 15파일 중 14 통과·1 건너뜀(live-backend), 테스트 298개 중 295 통과·3 건너뜀(live-backend). FE-03c 신규: `list-view` 28, `list-state` 22, `error-catalog` +10(409 문구 9 + 문서 대조 1 — CI 이미지에는 `docs/ux`가 없어 그때만 건너뜀) |
| 빌드 | `npm run build` | 통과(빌드 CSS 검사, 개발 전용 코드 없음 — `/dev/list`·예시 문자열 표지 추가) |
| 린트·타입 | `npm run lint`, `npm run typecheck` | 통과 |
| 타입 생성 일치 | `npm run check:api` | 일치 |
| 스킬 비교 | `SKILL_EXAMPLE_DIR=<폴더> npm run compare` (CHZ_SKILLS `dfa09e8`을 `gh api`로 받음, pallet.css sha256 `df8665cf…` = source.json) | 계산 스타일 차이 0건·Tailwind 실패 0건·콘솔 0건, 스킬 예제 라이트 170/170·다크 170/170 |
| 셸 확인 | `npm run build && npm run shell-check` | 모두 통과·콘솔 0건·대비 미달(예외 아님) 0건. 브레드크럼 항목을 "본문 첫 요소" → "본문 첫 내용(레코드 헤더 첫 줄)"로 바꿈. 줄 실측은 FE-03a2와 같다(1440: x 172·폭 1256·높이 40) |
| 목록 뷰 브라우저 확인 | `npm run list-check` | **통과**(2회 연속). 라이트·다크 × 1920·1440·1280·1024·768·390 × (영업기회·고객사·상세): 페이지 가로 스크롤 0, 콘솔 오류·경고 0. 대비 전수 14,102건 — 예외 아닌 미달 0(남은 미달은 Primary 버튼·상태 글자·상태 칩·비활성 컨트롤·placeholder). 메뉴 닫은 뒤 초점 10/10, 키보드만으로 필터 → 정렬 → 행 열기 → 복귀 두 테마 통과, 스크롤·초점·선택 복원 두 테마 통과, 목업 대조 다름 0 |
| 전체 CI | `CRM_CI_PROJECT=fe03c CRM_CI_DB_HOST_PORT=55471 bash scripts/ci.sh` (WSL, Docker Desktop 소켓) | 아래 §8a |

**인수 조건·QA 이관 항목**

| 항목 | 확인 | 근거 |
|---|---|---|
| FE-03c(phase2): TanStack Table 그리드 | 실행 | DataGrid, list-view 테스트 |
| `field[op]=`·`sort`·`page/pageSize`(≤200) 생성 | 실행 | FE-03b `buildListParams`를 `toParams`로 사용, 요청 파라미터 검사(테스트), 200 초과 요청 0 |
| 목록 `version` 사용 | 실행 | `⋯` 단계 이동이 목록 항목 version으로 If-Match(테스트: `"<version>"`, 가짜 서버가 강한 비교) |
| 상태 5종 | 실행 | §4, 테스트·list-check |
| QA D04 재조회·검색 결과 없음 전환, role·live | 실행 | 오류 → 다시 시도 → 로딩(aria-busy) → 행 복구, 결과 없음 → 필터 초기화 → 행 복구, 최초 0건 = empty, 재조회 중 이전 결과 유지 + 알림(테스트 + list-check 두 테마) |
| QA D05 페이지네이션·맥락 보존 | 실행 | 1,248건: 1–50 → 51–100 → 1,201–1,248 → 1,151–1,200, 행 ID·순서 대조, 첫 이전·마지막 다음 비활성, 요청 page/pageSize, 페이지 왕복·상세 복귀 뒤 필터·정렬·선택 유지(테스트) |
| QA N01 목록 부분(필터·정렬 보존, 이전·다음, 복귀 초점) | 실행(그리드 행) | 테스트 + list-check 키보드·복원. **Kanban 카드 부분은 미실행**(Kanban은 범위 밖) |

### 8a. 전체 CI

커밋 `64be7fc` 상태에서 실행 — **통과**(`[ci] 결과: 통과`, 종료 코드 0). 백엔드: ruff·검사 단계 통과, pytest 423 통과·1 건너뜀. 프론트엔드(node:24.12.0-slim 이미지): lint·typecheck·test(298개 중 294 통과·4 건너뜀 — live-backend 3 + 문서 문구 대조 1(이미지에 `docs/ux` 없음))·check:api(일치)·build(빌드 CSS 검사, 개발 전용 코드 없음) 통과. 명령: WSL에서 `DOCKER_HOST=unix:///mnt/wsl/docker-desktop/shared-sockets/guest-services/docker.sock CRM_CI_PROJECT=fe03c CRM_CI_DB_HOST_PORT=55471 bash scripts/ci.sh`. (작업 중간 스냅숏에서 한 번 더 돌린 1차 실행도 통과.)

## 9. 다음 작업에 넘길 것

- **FE-03d(레코드 상세)**: `RecordHeader`의 `children`으로 `.c-rh.c-rh-title`(이름·상태·액션, sticky)·`.c-fields`·`.c-pathrow`를 넣고 마지막 줄에 `c-last`. 첫 줄 데이터는 `useRecordNav`(브레드크럼 `listTo`, `RecordNav`의 `state`·`notice`). 상세 본문 상태는 `StateRegion` + `LoadingBox`/`EmptyContent`, 영역 이름 `opportunity-detail` 등(screen-spec §1). 서랍·탭의 닫은 뒤 초점은 `MenuButton`과 같은 규칙. 오류 배너는 `ErrorContent`를 참고(전이 거부는 목업 `c-err-line`).
- **FE-03e(폼·모달)**: 409 업무 규칙 9개 문구가 매핑표에 있다(`describeError(e).message`·`action`). `ACCOUNT_HAS_OPEN_WORK`는 `related[]` 링크 목록, `OPEN_QUOTATION_EXISTS`는 버튼 없이 실패 처리 다이얼로그의 철회 사유 입력. 신규 등록 성공 → `useToast()`.
- **PHASE 3 목록 화면**: §2 사용법. 실제 목록 엔드포인트가 OpenAPI에 생기면 `ListParams<생성 query 타입>`으로 `toParams`를 묶는다. 영역 이름은 screen-spec §1(목업 범위 밖 화면은 `<대상>-list`로 정하고 QA에 알림). `phase2-foundation-tasks.md`의 FE-03c/d 서술 갱신은 Architect 몫.
- **셸·상단바(FE-03a 후속 또는 PHASE 3)**: 상단바의 화면별 아웃라인 버튼(`+ 신규 고객사`)과 목록 머리 주 버튼(`＋ 신규 고객사`)이 실제 목록 화면에서 겹친다(2차 목업 상단바에는 제목·아웃라인 버튼이 없다). 상단바 제목 h1도 목업에 없다 — 정리 필요.
- `scripts/ci.sh`의 프론트 이미지에 `docs/ux`를 넣으면 문서 문구 대조 테스트가 CI에서도 돈다(이번엔 범위 밖이라 건너뛰게 둠).
