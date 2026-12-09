# V8-FE 대시보드 (`/dashboard`)

계약: Backend C-13 계약 커밋 2333c5c(`GET /reports/{pipeline-summary|close-performance|owner-performance|quotation-summary}`, 권한 `report.read`). 명세: screen-spec §9.1.
코드: `src/dashboard/`(`api.ts` 조회, `period.ts` 기간 ↔ URL, `DashboardPage.tsx` 화면), 스타일 `crm-ext.css`의 `c-dash-*`.

## 영역과 상태 영역 이름 (`data-state-region`)

| 영역 | 이름 | 조회 | 기간 필터 |
|---|---|---|---|
| 파이프라인 현황(진행 중 기회 건수·예상 공급가액, 단계별 막대 + 표) | `dashboard-pipeline` | pipeline-summary | 적용(예상 수주일) |
| 성공·실패 요약(성공 건수·금액, 실패 건수, 성공률, 실패 사유) | `dashboard-close` | close-performance | 적용(종료일) |
| 담당자별 실적(성공 건수·금액, 진행 중) | `dashboard-owners` | owner-performance | 적용(종료 시 담당자) |
| 견적 현황(상태별 건수) | `dashboard-quotations` | quotation-summary | **적용 안 함** — 영역 머리에 `현재 시점 · 기간 필터 적용 안 함` |

상태는 영역마다 따로 그린다(한 영역의 실패가 다른 영역을 막지 않는다): 로딩 `··· 집계 중입니다.`(`aria-busy`) · 없음 `해당 기간의 데이터가 없습니다.` · 오류(`다시 시도` + 요청 참조) · 권한 없음(403) `이 화면을 볼 권한이 없습니다.` · 정상. 각 영역 머리에 `기준 <기업 시간대 시각>`, 정상일 때 아래에 서버가 준 `definition`(ⓘ).
기간 필터 = 기존 `SegmentFilter`(`월별 | 분기별 | 직접 입력 | 전체`) + `‹ ›` 이동 + 시간대 표기. URL: `?period=all|quarter|custom` `&at=2026-11|2026-Q3` `&from&to`(기본 = 이번 달, URL에 쓰지 않음). 오늘 날짜는 `DashboardClock`(주입 가능)에서 얻는다.

## 결정

- 막대는 CSS(폭 = 비율, `aria-hidden`), 값 글자는 표 셀에 함께 있다. 표(`th scope`, 숨김 caption)가 스크린리더용 읽기 경로다. 색은 `--c-chart-1` + `--p-line`만. 차트 라이브러리 추가 없음.
- 금액은 통화별 배열 그대로 나열(`381,000,000원 · 1,200.50 USD`), 통화 간 합산 없음. 금액 막대는 기업 기준 통화(`companySettings.baseCurrency`) 값만으로 비율을 계산하고, 그 통화가 하나도 없으면 금액 막대를 그리지 않는다. 합계·건수는 서버 값만 쓴다.
- 성공률은 서버 문자열(`"0.5000"`)의 소수점만 옮겨 `50.00%`로 표시한다(다시 계산하지 않음, 명세 예시의 `50.0%`와 소수 자릿수만 다름). null이면 `자료 없음`.
- 파이프라인 단계 이름→영업기회 테이블(`/opportunities?stage=<id>`) 링크는 **전체 기간일 때만** 건다 — 영업기회 목록에는 예상 수주일 필터가 없어 기간이 걸리면 건수가 달라진다.
- 직접 입력에서 시작일 > 종료일이면 조회하지 않고 안내(서버 422 `OUT_OF_RANGE`와 같은 규칙).
- 범위(영업 담당자 = 자기 것, 영업 관리자 = 전체)는 서버가 정한다 — 화면은 그대로 표시한다.

## 미포함 (명세 §9.1에는 있으나 PM 범위 밖 또는 계약에 없음)

- `[내 것|전체]` 토글, `[담당자 ⌄]` 필터 — 범위는 서버 결정, 담당자 필터 파라미터 없음.
- 고객 현황 카드(활성 고객 수·기간 내 신규 등록), 견적 현황의 `기간 내 수락 수` — 계약에 없음.
- 파이프라인 카드 안의 별도 `예상 수주일 [전체 ⌄]` — 맨 위 공통 기간 필터 하나로 세 영역을 같이 바꾼다.
- 막대 클릭 → 목록 연결은 파이프라인 단계(전체 기간)만. 견적 상태·실패 사유·담당자로 가는 링크는 명세에 없어 만들지 않았다.
- `↗ 내보내기`(ui-sitemap) — 범위 밖.

## 시험·점검

- `tests/dashboard.test.tsx`(기간 계산·값 표시·영역별 상태·URL, 가짜 응답·고정 시각), `tests/live-dashboard.test.ts`(실서버: 응답 모양·단계 건수 = 영업기회 목록 total·422·403; ci.sh live 3건).
- `npm run dashboard-check` → `docs/dashboard-check/summary.md`, 스크린샷 `docs/screenshots/dashboard-*.png`(라이트·다크 × 1440·1100·1024·390 정상 / 영역별 상태, 키보드로 기간 필터 변경). 고정 시각, 가로 스크롤 0·콘솔 0·대비 통과.
