# 웹폰트(Pretendard) 반입 제안 — **제안만, 설치·반입하지 않음**

- 작성 2026-11-30 · Frontend (FE-03a) · 결정 필요: 오너/Architect (ADR-004 보충 또는 FE-05)
- 근거: npm `pretendard@1.3.9`(최신, 2023-11 배포) 패키지를 작업 폴더 밖에서 받아 파일 크기를 직접 잰 값. 저장소에는 넣지 않았다.

> `phase2-foundation-tasks.md`(develop `9005ea3`)의 FE-03a 인수 조건에는 "웹폰트(Pretendard) 반입 여부와 `font-src` 결정"이 있다. FE-03a 지시는 "제안만"이므로 **반입 여부는 결정 대기**로 남기고, `font-src`는 어느 선택지든 **현행 `'self'` 유지**를 제안한다(아래 A·B·C 모두 자체 호스팅, D는 웹폰트 없음).

## 현재 상태
- 스킬 `--p-font`: `"Pretendard", "Noto Sans KR", system-ui, …`. 스킬 예제도 웹폰트를 불러오지 않는다 → **사용자 PC에 Pretendard가 설치돼 있지 않으면 Noto Sans KR 또는 시스템 글꼴(Windows: 맑은 고딕)로 그려진다.** FE-02 비교·FE-03a 스크린샷도 대체 글꼴로 찍혔다.
- CSP(빌드 meta)는 이미 `font-src 'self'`, `style-src 'self'`이다. 외부 CDN을 쓰려면 둘 다 예외가 필요하다.
- `pallet.css`가 쓰는 굵기: 400·500·600·700 (그 밖 5종은 쓰지 않음).

## 선택지

| | A. 자체 호스팅 **가변 다이내믹 서브셋** (권장) | B. 자체 호스팅 고정 서브셋(KS X 1001 계열) | C. 가변 글꼴 전체 1파일 | D. 시스템 글꼴 유지(현행) |
|---|---|---|---|---|
| 파일 | `PretendardVariable.subset.{0..91}.woff2` 92개 + `@font-face` 92개(unicode-range) | `Pretendard-{Regular,Medium,SemiBold,Bold}.subset.woff2` 4개 | `PretendardVariable.woff2` 1개 | 없음 |
| 서버에 두는 용량 | 2.96MB (조각 8–44KB, 평균 약 32KB) + CSS 약 55KB | 1.07MB (굵기당 약 267KB) | 2.06MB | 0 |
| 첫 화면에서 받는 양 | 화면에 나온 글자가 속한 조각만(라틴·기호 + 쓰인 한글 조각 몇 개 — 대략 수십~수백 KB, **실측 필요**) | 쓰인 굵기 파일 전체(2–4개, 약 0.5–1.1MB) | 2.06MB | 0 |
| 한글 범위 | 11,172자 전부 | **약 2,780자만**(패키지 `subset_glyphs.txt` 기준 — 서브셋 파일이 이 목록으로 만들어졌다고 보고 센 값, 파일 안 글리프는 직접 세지 않음) — 고객사·담당자 이름의 드문 음절은 대체 글꼴로 섞여 그려진다 | 전부 | 시스템 글꼴 |
| 굵기 | 100–900 연속 | 고른 4종 | 연속 | 시스템 |
| CSP | 변경 없음(`font-src 'self'`) | 변경 없음 | 변경 없음 | 변경 없음 |
| 화면 일관성 | 모든 PC 같음 | 드문 음절에서 깨짐 | 모든 PC 같음 | **PC마다 다름**(QA 스크린샷·목업과 차이) |

- 외부 CDN(jsdelivr·cdnjs·unpkg)은 제외: CSP에 외부 `style-src`·`font-src`를 열어야 하고, 사내망·오프라인 배포에서 깨지며, 사용자 접속 정보가 제3자에 간다.
- 다이내믹 서브셋은 브라우저가 `unicode-range`로 필요한 조각만 받는 방식(Google Fonts 한글과 같은 방식, Pretendard README)이다.

## 라이선스
- SIL Open Font License 1.1 (`package.json` `"license": "OFL-1.1"`, README: "글꼴 단독 판매를 제외한 모든 상업적 행위 및 수정, 재배포가 가능"). 사내 업무 앱에 함께 배포하는 것은 허용 범위다.
- 할 일: 배포물에 OFL 전문(`LICENSE`)을 함께 둔다. 글꼴 파일 자체를 고치지 않는다(서브셋 재생성도 하지 않고 배포본을 그대로 쓴다).
- `@font-face`에서 `font-family` 이름을 `"Pretendard"`로 선언해 스킬 `--p-font`가 그대로 잡게 한다(배포 CSS의 이름은 `"Pretendard Variable"`). 파일을 고치는 것이 아니므로 OFL의 이름 규정과 충돌하지 않는다고 보지만 **[확인 필요: 법무/오너]**.

## 권장안 (A)과 반입 시 작업 — 결정되면 별도 Task로
1. `pretendard@1.3.9`를 정확한 버전으로 devDependency에 넣고, 빌드 때 `variable/woff2-dynamic-subset/*`와 CSS를 `public/fonts/`로 복사(또는 Vite 자산으로 import)한다. `pallet.css`는 고치지 않는다.
2. `@font-face` CSS는 `crm-base.css`(base 레이어) 앞의 별도 파일로 두고, `font-display: swap`. `check-built-css.mjs`에 "외부 URL 없음" 검사를 더한다.
3. 확인: `npm run compare`(스킬 대비 차이 0건 — 글꼴만 바뀌므로 `font-family` 계산값은 같다), 두 테마 스크린샷 다시 찍기, 첫 화면 전송량 실측(DevTools), `font-variant-numeric: tabular-nums`(스킬 전역) 동작 확인 **[미확인: Pretendard의 tnum 지원]**.
4. 레이아웃 영향: 글자 폭이 대체 글꼴과 달라 FE-01 실측 폭(카드 열 640 등)이 몇 px 바뀔 수 있다 → 반입 Task에서 1280·1440·1680·1910·1920 다시 잰다.

## 이 문서에서 하지 않은 것
설치, 파일 반입, CSP 변경, 실제 전송량 측정(브라우저에 붙여 보지 않음).
