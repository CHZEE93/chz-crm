# FE-02 비교 결과 (자동 생성 — scripts/compare.mjs)

- 생성: 2026-12-01T12:00:25.939Z · Chromium 159.0.8154.6 · 뷰포트 1440×900
- 기준(skill): 같은 DOM 스냅숏 + pallet.css 원본을 레이어 없이(= 스킬 예제 index.html 조건) + 감싸는 요소의 배치 유틸리티. [data-cmp] 요소에는 Tailwind 클래스가 없다
- 콘솔 오류·경고(확인 페이지, 라이트·다크): 0건 — 없음

## light

| 변형 | 계산 스타일 차이 | 포커스 차이 | Tailwind 확인 통과 |
|---|---|---|---|
| app | 0 | 0 | 17/17 |
| preflight | 101 | 0 | 17/17 |
| unlayered | 0 | 0 | 16/17 |
| no-guard | 2 | 1 | 17/17 |

### light · preflight — 스킬 조건과 다른 곳

| 요소(data-cmp) | 속성 | skill | preflight |
|---|---|---|---|
| btn | appearance | `auto` | `button` |
| btn-primary | appearance | `auto` | `button` |
| btn-strong | appearance | `auto` | `button` |
| btn-outline | appearance | `auto` | `button` |
| btn-danger | appearance | `auto` | `button` |
| btn-ghost | appearance | `auto` | `button` |
| btn-tint | appearance | `auto` | `button` |
| btn-primary-disabled | appearance | `auto` | `button` |
| btn-strong-disabled | appearance | `auto` | `button` |
| btn-disabled | appearance | `auto` | `button` |
| btn-icon | appearance | `auto` | `button` |
| link | appearance | `auto` | `button` |
| link-danger | appearance | `auto` | `button` |
| field | border-top-style | `none` | `solid` |
| field | border-bottom-style | `none` | `solid` |
| field-label | border-top-style | `none` | `solid` |
| field-label | border-bottom-style | `none` | `solid` |
| hint | border-top-style | `none` | `solid` |
| hint | border-bottom-style | `none` | `solid` |
| hint-err | border-top-style | `none` | `solid` |
| hint-err | border-bottom-style | `none` | `solid` |
| hint-ok | border-top-style | `none` | `solid` |
| hint-ok | border-bottom-style | `none` | `solid` |
| select-disabled | opacity | `0.7` | `1` |
| seg | border-top-style | `none` | `solid` |
| seg | border-bottom-style | `none` | `solid` |
| seg-카드 | appearance | `auto` | `button` |
| seg-현금 | appearance | `auto` | `button` |
| seg-할인금 | appearance | `auto` | `button` |
| qty | padding-top | `1px` | `0px` |
| qty | padding-right | `2px` | `0px` |
| qty | padding-bottom | `1px` | `0px` |
| qty | padding-left | `2px` | `0px` |
| table | border-top-style | `none` | `solid` |
| table | border-bottom-style | `none` | `solid` |
| th | border-top-style | `none` | `solid` |
| tr | border-top-style | `none` | `solid` |
| tr | border-bottom-style | `none` | `solid` |
| td | border-top-style | `none` | `solid` |
| td | border-bottom-style | `none` | `solid` |
| td-num | border-top-style | `none` | `solid` |
| td-num | border-bottom-style | `none` | `solid` |
| st-wait | border-top-style | `none` | `solid` |
| st-wait | border-bottom-style | `none` | `solid` |
| tr-selected | border-top-style | `none` | `solid` |
| tr-selected | border-bottom-style | `none` | `solid` |
| mark | border-top-style | `none` | `solid` |
| mark | border-bottom-style | `none` | `solid` |
| st-priority | border-top-style | `none` | `solid` |
| st-priority | border-bottom-style | `none` | `solid` |
| new | border-top-style | `none` | `solid` |
| new | border-bottom-style | `none` | `solid` |
| tag-red | border-top-style | `none` | `solid` |
| tag-red | border-bottom-style | `none` | `solid` |
| avatar | border-top-style | `none` | `solid` |
| avatar | border-bottom-style | `none` | `solid` |
| avatar-blue | border-top-style | `none` | `solid` |
| avatar-blue | border-bottom-style | `none` | `solid` |
| avatar-pink | border-top-style | `none` | `solid` |
| avatar-pink | border-bottom-style | `none` | `solid` |
| group-h | border-top-style | `none` | `solid` |
| group-h | border-bottom-style | `none` | `solid` |
| row2 | appearance | `auto` | `button` |
| row2-selected | appearance | `auto` | `button` |
| row2-selected-name | border-top-style | `none` | `solid` |
| row2-selected-name | border-bottom-style | `none` | `solid` |
| dl-sub | border-top-style | `none` | `solid` |
| dl-sub | border-bottom-style | `none` | `solid` |
| order | border-top-style | `none` | `solid` |
| order | border-bottom-style | `none` | `solid` |
| slot | appearance | `auto` | `button` |
| slot-red | appearance | `auto` | `button` |
| slot-full | appearance | `auto` | `button` |
| modal-ctx | border-top-style | `none` | `solid` |
| modal-ctx | border-bottom-style | `none` | `solid` |
| ctx-h3 | border-top-style | `none` | `solid` |
| ctx-h3 | border-bottom-style | `none` | `solid` |
| ctx-h3 | font-weight | `700` | `400` |
| empty | border-top-style | `none` | `solid` |
| empty | border-bottom-style | `none` | `solid` |
| empty-b | border-top-style | `none` | `solid` |
| empty-b | border-bottom-style | `none` | `solid` |
| empty-span | border-top-style | `none` | `solid` |
| empty-span | border-bottom-style | `none` | `solid` |
| banner-err | border-top-style | `none` | `solid` |
| banner-err | border-bottom-style | `none` | `solid` |
| modal | border-top-style | `none` | `solid` |
| modal | border-bottom-style | `none` | `solid` |
| modal-h | border-top-style | `none` | `solid` |
| modal-h | border-bottom-style | `none` | `solid` |
| modal-title | border-top-style | `none` | `solid` |
| modal-title | border-bottom-style | `none` | `solid` |
| modal-close | appearance | `auto` | `button` |
| modal-b | border-top-style | `none` | `solid` |
| modal-b | border-bottom-style | `none` | `solid` |
| modal-f | border-top-style | `none` | `solid` |
| modal-f | border-bottom-style | `none` | `solid` |
| modal-ok | appearance | `auto` | `button` |
| toast | border-top-style | `none` | `solid` |
| toast | border-bottom-style | `none` | `solid` |
| toast-btn | appearance | `auto` | `button` |

### light · unlayered — Tailwind 확인 실패

| 확인 | 실제 | 기대 |
|---|---|---|
| .p-box(10px 12px) + p-4 → 유틸리티 승 | `10px 12px` | `16px 16px` |

### light · no-guard — 스킬 조건과 다른 곳

| 요소(data-cmp) | 속성 | skill | no-guard |
|---|---|---|---|
| btn-outline | outline-style | `none` | `solid` |
| btn-outline | outline-width | `3px` | `1px` |
| btn-outline (focus) | outline-width | `2px` | `1px` |

### light · app — Tailwind 확인 항목

| 확인 | 실제 | 기대 | 결과 |
|---|---|---|---|
| .p-card + grid: display | `grid` | `grid` | 통과 |
| .p-card + grid-cols-3: 열 수 | `3` | `3` | 통과 |
| .p-card + gap-3 | `12px` | `12px` | 통과 |
| .p-card + p-3 (pallet은 padding 없음) | `12px` | `12px` | 통과 |
| .p-card 테두리 유지(1px) | `1px` | `1px` | 통과 |
| .p-box(10px 12px) + p-4 → 유틸리티 승 | `16px 16px` | `16px 16px` | 통과 |
| 부모 flex + gap-2 | `flex 8px` | `flex 8px` | 통과 |
| 부모 justify-end: 마지막 .p-btn 오른쪽 끝 = 부모 오른쪽 끝 | `1173` | `1173` | 통과 |
| 자식 .p-btn 높이 유지 | `32px` | `32px` | 통과 |
| .p-btn + w-full: 폭 = 부모 폭 | `1146` | `1146` | 통과 |
| .p-btn + justify-center | `center` | `center` | 통과 |
| .p-btn 높이 유지 | `32px` | `32px` | 통과 |
| bg-surface-box = var(--p-surface-box) | `rgb(247, 248, 250)` | `rgb(247, 248, 250)` | 통과 |
| text-text-2 = var(--p-text-2) | `rgb(107, 114, 128)` | `rgb(107, 114, 128)` | 통과 |
| border-line = var(--p-line) | `rgb(229, 232, 238)` | `rgb(229, 232, 238)` | 통과 |
| rounded-card = 8px | `8px` | `8px` | 통과 |
| text-c-text-link = var(--c-text-link) | `rgb(37, 107, 203)` | `rgb(37, 107, 203)` | 통과 |

## dark

| 변형 | 계산 스타일 차이 | 포커스 차이 | Tailwind 확인 통과 |
|---|---|---|---|
| app | 0 | 0 | 17/17 |
| preflight | 101 | 0 | 17/17 |
| unlayered | 0 | 0 | 16/17 |
| no-guard | 2 | 1 | 17/17 |

### dark · preflight — 스킬 조건과 다른 곳

| 요소(data-cmp) | 속성 | skill | preflight |
|---|---|---|---|
| btn | appearance | `auto` | `button` |
| btn-primary | appearance | `auto` | `button` |
| btn-strong | appearance | `auto` | `button` |
| btn-outline | appearance | `auto` | `button` |
| btn-danger | appearance | `auto` | `button` |
| btn-ghost | appearance | `auto` | `button` |
| btn-tint | appearance | `auto` | `button` |
| btn-primary-disabled | appearance | `auto` | `button` |
| btn-strong-disabled | appearance | `auto` | `button` |
| btn-disabled | appearance | `auto` | `button` |
| btn-icon | appearance | `auto` | `button` |
| link | appearance | `auto` | `button` |
| link-danger | appearance | `auto` | `button` |
| field | border-top-style | `none` | `solid` |
| field | border-bottom-style | `none` | `solid` |
| field-label | border-top-style | `none` | `solid` |
| field-label | border-bottom-style | `none` | `solid` |
| hint | border-top-style | `none` | `solid` |
| hint | border-bottom-style | `none` | `solid` |
| hint-err | border-top-style | `none` | `solid` |
| hint-err | border-bottom-style | `none` | `solid` |
| hint-ok | border-top-style | `none` | `solid` |
| hint-ok | border-bottom-style | `none` | `solid` |
| select-disabled | opacity | `0.7` | `1` |
| seg | border-top-style | `none` | `solid` |
| seg | border-bottom-style | `none` | `solid` |
| seg-카드 | appearance | `auto` | `button` |
| seg-현금 | appearance | `auto` | `button` |
| seg-할인금 | appearance | `auto` | `button` |
| qty | padding-top | `1px` | `0px` |
| qty | padding-right | `2px` | `0px` |
| qty | padding-bottom | `1px` | `0px` |
| qty | padding-left | `2px` | `0px` |
| table | border-top-style | `none` | `solid` |
| table | border-bottom-style | `none` | `solid` |
| th | border-top-style | `none` | `solid` |
| tr | border-top-style | `none` | `solid` |
| tr | border-bottom-style | `none` | `solid` |
| td | border-top-style | `none` | `solid` |
| td | border-bottom-style | `none` | `solid` |
| td-num | border-top-style | `none` | `solid` |
| td-num | border-bottom-style | `none` | `solid` |
| st-wait | border-top-style | `none` | `solid` |
| st-wait | border-bottom-style | `none` | `solid` |
| tr-selected | border-top-style | `none` | `solid` |
| tr-selected | border-bottom-style | `none` | `solid` |
| mark | border-top-style | `none` | `solid` |
| mark | border-bottom-style | `none` | `solid` |
| st-priority | border-top-style | `none` | `solid` |
| st-priority | border-bottom-style | `none` | `solid` |
| new | border-top-style | `none` | `solid` |
| new | border-bottom-style | `none` | `solid` |
| tag-red | border-top-style | `none` | `solid` |
| tag-red | border-bottom-style | `none` | `solid` |
| avatar | border-top-style | `none` | `solid` |
| avatar | border-bottom-style | `none` | `solid` |
| avatar-blue | border-top-style | `none` | `solid` |
| avatar-blue | border-bottom-style | `none` | `solid` |
| avatar-pink | border-top-style | `none` | `solid` |
| avatar-pink | border-bottom-style | `none` | `solid` |
| group-h | border-top-style | `none` | `solid` |
| group-h | border-bottom-style | `none` | `solid` |
| row2 | appearance | `auto` | `button` |
| row2-selected | appearance | `auto` | `button` |
| row2-selected-name | border-top-style | `none` | `solid` |
| row2-selected-name | border-bottom-style | `none` | `solid` |
| dl-sub | border-top-style | `none` | `solid` |
| dl-sub | border-bottom-style | `none` | `solid` |
| order | border-top-style | `none` | `solid` |
| order | border-bottom-style | `none` | `solid` |
| slot | appearance | `auto` | `button` |
| slot-red | appearance | `auto` | `button` |
| slot-full | appearance | `auto` | `button` |
| modal-ctx | border-top-style | `none` | `solid` |
| modal-ctx | border-bottom-style | `none` | `solid` |
| ctx-h3 | border-top-style | `none` | `solid` |
| ctx-h3 | border-bottom-style | `none` | `solid` |
| ctx-h3 | font-weight | `700` | `400` |
| empty | border-top-style | `none` | `solid` |
| empty | border-bottom-style | `none` | `solid` |
| empty-b | border-top-style | `none` | `solid` |
| empty-b | border-bottom-style | `none` | `solid` |
| empty-span | border-top-style | `none` | `solid` |
| empty-span | border-bottom-style | `none` | `solid` |
| banner-err | border-top-style | `none` | `solid` |
| banner-err | border-bottom-style | `none` | `solid` |
| modal | border-top-style | `none` | `solid` |
| modal | border-bottom-style | `none` | `solid` |
| modal-h | border-top-style | `none` | `solid` |
| modal-h | border-bottom-style | `none` | `solid` |
| modal-title | border-top-style | `none` | `solid` |
| modal-title | border-bottom-style | `none` | `solid` |
| modal-close | appearance | `auto` | `button` |
| modal-b | border-top-style | `none` | `solid` |
| modal-b | border-bottom-style | `none` | `solid` |
| modal-f | border-top-style | `none` | `solid` |
| modal-f | border-bottom-style | `none` | `solid` |
| modal-ok | appearance | `auto` | `button` |
| toast | border-top-style | `none` | `solid` |
| toast | border-bottom-style | `none` | `solid` |
| toast-btn | appearance | `auto` | `button` |

### dark · unlayered — Tailwind 확인 실패

| 확인 | 실제 | 기대 |
|---|---|---|
| .p-box(10px 12px) + p-4 → 유틸리티 승 | `10px 12px` | `16px 16px` |

### dark · no-guard — 스킬 조건과 다른 곳

| 요소(data-cmp) | 속성 | skill | no-guard |
|---|---|---|---|
| btn-outline | outline-style | `none` | `solid` |
| btn-outline | outline-width | `3px` | `1px` |
| btn-outline (focus) | outline-width | `2px` | `1px` |

### dark · app — Tailwind 확인 항목

| 확인 | 실제 | 기대 | 결과 |
|---|---|---|---|
| .p-card + grid: display | `grid` | `grid` | 통과 |
| .p-card + grid-cols-3: 열 수 | `3` | `3` | 통과 |
| .p-card + gap-3 | `12px` | `12px` | 통과 |
| .p-card + p-3 (pallet은 padding 없음) | `12px` | `12px` | 통과 |
| .p-card 테두리 유지(1px) | `1px` | `1px` | 통과 |
| .p-box(10px 12px) + p-4 → 유틸리티 승 | `16px 16px` | `16px 16px` | 통과 |
| 부모 flex + gap-2 | `flex 8px` | `flex 8px` | 통과 |
| 부모 justify-end: 마지막 .p-btn 오른쪽 끝 = 부모 오른쪽 끝 | `1173` | `1173` | 통과 |
| 자식 .p-btn 높이 유지 | `32px` | `32px` | 통과 |
| .p-btn + w-full: 폭 = 부모 폭 | `1146` | `1146` | 통과 |
| .p-btn + justify-center | `center` | `center` | 통과 |
| .p-btn 높이 유지 | `32px` | `32px` | 통과 |
| bg-surface-box = var(--p-surface-box) | `rgb(34, 50, 68)` | `rgb(34, 50, 68)` | 통과 |
| text-text-2 = var(--p-text-2) | `rgb(179, 194, 210)` | `rgb(179, 194, 210)` | 통과 |
| border-line = var(--p-line) | `rgb(59, 77, 96)` | `rgb(59, 77, 96)` | 통과 |
| rounded-card = 8px | `8px` | `8px` | 통과 |
| text-c-text-link = var(--c-text-link) | `rgb(151, 197, 255)` | `rgb(151, 197, 255)` | 통과 |

## 테마 전환 (세그먼트 클릭, 라이브 페이지)

| step | data-theme | style.colorScheme | computed color-scheme | body background (pallet 전역) | .p-btn.primary background (pallet 레이어) | .p-btn.primary color (pallet 레이어) | bg-surface-box (utilities 레이어) | text-text-2 (utilities 레이어) | text-c-text-link (utilities → --c-*) |
|---|---|---|---|---|---|---|---|---|---|
| `초기 (OS 라이트)` | `light` | `light` | `light` | `rgb(230, 237, 245)` | `rgb(90, 157, 252)` | `rgb(255, 255, 255)` | `rgb(247, 248, 250)` | `rgb(107, 114, 128)` | `rgb(37, 107, 203)` |
| `다크 클릭` | `dark` | `dark` | `dark` | `rgb(16, 25, 35)` | `rgb(141, 190, 255)` | `rgb(16, 36, 59)` | `rgb(34, 50, 68)` | `rgb(179, 194, 210)` | `rgb(151, 197, 255)` |
| `라이트 클릭` | `light` | `light` | `light` | `rgb(230, 237, 245)` | `rgb(90, 157, 252)` | `rgb(255, 255, 255)` | `rgb(247, 248, 250)` | `rgb(107, 114, 128)` | `rgb(37, 107, 203)` |
| `OS 다크 + 시스템 설정 따름` | `dark` | `dark` | `dark` | `rgb(16, 25, 35)` | `rgb(141, 190, 255)` | `rgb(16, 36, 59)` | `rgb(34, 50, 68)` | `rgb(179, 194, 210)` | `rgb(151, 197, 255)` |

- OS 다크, 저장값·쿼리 없음 → readyState=interactive 시점 data-theme: `dark`

## 고정 색 잔여분 실측 (라이브 페이지)

| probe | 속성 | light | dark |
|---|---|---|---|
| avatar | background-color | `rgb(227, 221, 248)` | `rgb(61, 53, 86)` |
| avatar | color | `rgb(106, 84, 184)` | `rgb(224, 210, 255)` |
| avatar-blue | background-color | `rgb(198, 217, 247)` | `rgb(46, 69, 96)` |
| avatar-blue | color | `rgb(63, 111, 176)` | `rgb(206, 227, 255)` |
| avatar-pink | background-color | `rgb(249, 208, 222)` | `rgb(81, 51, 67)` |
| avatar-pink | color | `rgb(176, 72, 112)` | `rgb(255, 209, 224)` |
| btn-primary | color | `rgb(255, 255, 255)` | `rgb(16, 36, 59)` |
| btn-primary | background-color | `rgb(90, 157, 252)` | `rgb(141, 190, 255)` |
| btn-strong | color | `rgb(255, 255, 255)` | `rgb(16, 36, 59)` |
| btn-strong | background-color | `rgb(52, 125, 235)` | `rgb(166, 205, 255)` |
| input-focus | box-shadow | `rgba(90, 157, 252, 0.25) 0px 0px 0px 2px` | `rgba(90, 157, 252, 0.25) 0px 0px 0px 2px` |
| input-focus | border-top-color | `rgb(90, 157, 252)` | `rgb(141, 190, 255)` |
| select-focus | box-shadow | `rgba(90, 157, 252, 0.25) 0px 0px 0px 2px` | `rgba(90, 157, 252, 0.25) 0px 0px 0px 2px` |
| input-under | background-image | `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23A0A7B4' str` | `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23A0A7B4' str` |
| seg-pressed | box-shadow | `rgba(30, 40, 70, 0.12) 0px 1px 2px 0px` | `rgba(30, 40, 70, 0.12) 0px 1px 2px 0px` |
| seg-pressed | background-color | `rgb(255, 255, 255)` | `rgb(25, 37, 50)` |
| chip-done | background-color | `rgb(107, 114, 128)` | `rgb(67, 82, 104)` |
| chip-done | color | `rgb(255, 255, 255)` | `rgb(233, 240, 247)` |
| chip-check | background-color | `rgb(253, 235, 223)` | `rgb(73, 54, 41)` |
| chip-check | color | `rgb(194, 65, 12)` | `rgb(255, 209, 172)` |
| st-doing | border-top-color | `rgb(229, 232, 238)` | `rgb(59, 77, 96)` |
| group-h | background-color | `rgb(247, 248, 250)` | `rgb(34, 50, 68)` |
| row2-hover | background-color | `rgb(243, 246, 251)` | `rgb(29, 44, 60)` |
| row2-flash | keyframes | `rgb(255, 255, 255) | rgb(249, 230, 226) | rgb(255, 255, 255)` | `rgb(25, 37, 50) | rgb(73, 45, 53) | rgb(25, 37, 50)` |
| row2-flash | background-color@50% | `rgb(249, 230, 226)` | `rgb(73, 45, 53)` |
| order-hover | background-color | `rgb(247, 248, 250)` | `rgb(34, 50, 68)` |
| dl-sub | background-color | `rgb(247, 248, 250)` | `rgb(34, 50, 68)` |
| tr-hover | background-color | `rgb(243, 246, 251)` | `rgb(29, 44, 60)` |
| toast | color | `rgb(255, 255, 255)` | `rgb(255, 255, 255)` |
| toast | background-color | `rgb(56, 56, 80)` | `rgb(45, 64, 84)` |
| toast-btn | color | `rgb(156, 196, 255)` | `rgb(156, 196, 255)` |
| slot | border-top-color | `rgb(90, 127, 207)` | `rgb(156, 189, 255)` |
| slot | background-color | `rgb(244, 247, 253)` | `rgb(36, 53, 78)` |
| slot-full | background-image | `repeating-linear-gradient(135deg, rgb(244, 247, 253), rgb(244, 247, 253) 6px, rgb(255, 255, 255) 6px, rgb(255, 255, 255)` | `repeating-linear-gradient(135deg, rgb(36, 53, 78), rgb(36, 53, 78) 6px, rgb(25, 37, 50) 6px, rgb(25, 37, 50) 12px)` |
| slot-red | border-top-color | `rgb(217, 105, 92)` | `rgb(255, 170, 167)` |
| slot-red | background-color | `rgb(253, 244, 243)` | `rgb(66, 46, 56)` |

| 대비 | light | dark |
|---|---|---|
| toast 글자(#fff) / toast 배경 | 11.35 | 10.64 |
| toast 버튼(#9CC4FF) / toast 배경 | 6.35 | 5.96 |
| 돋보기 SVG 선(#A0A7B4) / 표면 | 2.42 | 6.42 |
| chip.done 글자 / 배경 | 4.83 | 6.91 |
| chip.check 글자 / 배경 | 4.47 | 8.12 |
| avatar 글자 / 배경 | 4.47 | 8.05 |

## 스킬 예제 index.html 실측 (SKILL_EXAMPLE_DIR)

- 콘솔 오류: 0건
- 예제(index.html + preview.js, pallet.css 레이어 없음)의 실제 요소와 확인 페이지(앱)의 대응 요소를 같은 속성으로 잰 결과.

### light — 170개 값 중 같음 170, 다름 0

| 요소 | 속성 | 스킬 예제 | 앱 | 같음 |
|---|---|---|---|---|
| p-btn 기본 (#theme-toggle) | height | `32px` | `32px` | ✓ |
| p-btn 기본 (#theme-toggle) | padding-left | `12px` | `12px` | ✓ |
| p-btn 기본 (#theme-toggle) | padding-right | `12px` | `12px` | ✓ |
| p-btn 기본 (#theme-toggle) | border-top-width | `1px` | `1px` | ✓ |
| p-btn 기본 (#theme-toggle) | border-top-style | `solid` | `solid` | ✓ |
| p-btn 기본 (#theme-toggle) | border-top-color | `rgb(229, 232, 238)` | `rgb(229, 232, 238)` | ✓ |
| p-btn 기본 (#theme-toggle) | border-top-left-radius | `6px` | `6px` | ✓ |
| p-btn 기본 (#theme-toggle) | font-family | `Pretendard, "Noto Sans KR", system-ui, -apple-system, "Segoe UI", sans-serif` | `Pretendard, "Noto Sans KR", system-ui, -apple-system, "Segoe UI", sans-serif` | ✓ |
| p-btn 기본 (#theme-toggle) | font-size | `13px` | `13px` | ✓ |
| p-btn 기본 (#theme-toggle) | font-weight | `600` | `600` | ✓ |
| p-btn 기본 (#theme-toggle) | line-height | `19.5px` | `19.5px` | ✓ |
| p-btn 기본 (#theme-toggle) | color | `rgb(43, 47, 54)` | `rgb(43, 47, 54)` | ✓ |
| p-btn 기본 (#theme-toggle) | background-color | `rgb(255, 255, 255)` | `rgb(255, 255, 255)` | ✓ |
| p-btn 기본 (#theme-toggle) | box-shadow | `none` | `none` | ✓ |
| p-btn outline (#newPt) | height | `32px` | `32px` | ✓ |
| p-btn outline (#newPt) | padding-left | `12px` | `12px` | ✓ |
| p-btn outline (#newPt) | padding-right | `12px` | `12px` | ✓ |
| p-btn outline (#newPt) | border-top-width | `1px` | `1px` | ✓ |
| p-btn outline (#newPt) | border-top-style | `solid` | `solid` | ✓ |
| p-btn outline (#newPt) | border-top-color | `rgb(90, 157, 252)` | `rgb(90, 157, 252)` | ✓ |
| p-btn outline (#newPt) | border-top-left-radius | `6px` | `6px` | ✓ |
| p-btn outline (#newPt) | font-family | `Pretendard, "Noto Sans KR", system-ui, -apple-system, "Segoe UI", sans-serif` | `Pretendard, "Noto Sans KR", system-ui, -apple-system, "Segoe UI", sans-serif` | ✓ |
| p-btn outline (#newPt) | font-size | `13px` | `13px` | ✓ |
| p-btn outline (#newPt) | font-weight | `600` | `600` | ✓ |
| p-btn outline (#newPt) | line-height | `19.5px` | `19.5px` | ✓ |
| p-btn outline (#newPt) | color | `rgb(52, 125, 235)` | `rgb(52, 125, 235)` | ✓ |
| p-btn outline (#newPt) | background-color | `rgb(255, 255, 255)` | `rgb(255, 255, 255)` | ✓ |
| p-btn outline (#newPt) | box-shadow | `none` | `none` | ✓ |
| p-input fill (상단 검색) | height | `32px` | `32px` | ✓ |
| p-input fill (상단 검색) | padding-left | `10px` | `10px` | ✓ |
| p-input fill (상단 검색) | padding-right | `10px` | `10px` | ✓ |
| p-input fill (상단 검색) | border-top-width | `1px` | `1px` | ✓ |
| p-input fill (상단 검색) | border-top-style | `solid` | `solid` | ✓ |
| p-input fill (상단 검색) | border-top-color | `rgba(0, 0, 0, 0)` | `rgba(0, 0, 0, 0)` | ✓ |
| p-input fill (상단 검색) | border-top-left-radius | `6px` | `6px` | ✓ |
| p-input fill (상단 검색) | font-family | `Pretendard, "Noto Sans KR", system-ui, -apple-system, "Segoe UI", sans-serif` | `Pretendard, "Noto Sans KR", system-ui, -apple-system, "Segoe UI", sans-serif` | ✓ |
| p-input fill (상단 검색) | font-size | `13px` | `13px` | ✓ |
| p-input fill (상단 검색) | font-weight | `400` | `400` | ✓ |
| p-input fill (상단 검색) | line-height | `19.5px` | `19.5px` | ✓ |
| p-input fill (상단 검색) | color | `rgb(43, 47, 54)` | `rgb(43, 47, 54)` | ✓ |
| p-input fill (상단 검색) | background-color | `rgb(247, 248, 250)` | `rgb(247, 248, 250)` | ✓ |
| p-input fill (상단 검색) | box-shadow | `none` | `none` | ✓ |
| p-avatar | width | `28px` | `28px` | ✓ |
| p-avatar | height | `28px` | `28px` | ✓ |
| p-avatar | font-size | `11px` | `11px` | ✓ |
| p-avatar | font-weight | `700` | `700` | ✓ |
| p-avatar | color | `rgb(106, 84, 184)` | `rgb(106, 84, 184)` | ✓ |
| p-avatar | background-color | `rgb(227, 221, 248)` | `rgb(227, 221, 248)` | ✓ |
| p-avatar | border-top-left-radius | `50%` | `50%` | ✓ |
| p-modal | width | `520px` | `520px` | ✓ |
| p-modal | border-top-left-radius | `12px` | `12px` | ✓ |
| p-modal | box-shadow | `rgba(30, 40, 70, 0.18) 0px 16px 48px 0px` | `rgba(30, 40, 70, 0.18) 0px 16px 48px 0px` | ✓ |
| p-modal | background-color | `rgb(255, 255, 255)` | `rgb(255, 255, 255)` | ✓ |
| p-modal-h h2 | font-size | `16px` | `16px` | ✓ |
| p-modal-h h2 | font-weight | `700` | `700` | ✓ |
| p-modal-h h2 | line-height | `24px` | `24px` | ✓ |
| p-modal-h h2 | margin-top | `0px` | `0px` | ✓ |
| p-modal-h h2 | margin-bottom | `0px` | `0px` | ✓ |
| p-modal-h h2 | color | `rgb(43, 47, 54)` | `rgb(43, 47, 54)` | ✓ |
| p-btn ghost icon (모달 닫기) | height | `32px` | `32px` | ✓ |
| p-btn ghost icon (모달 닫기) | padding-left | `0px` | `0px` | ✓ |
| p-btn ghost icon (모달 닫기) | padding-right | `0px` | `0px` | ✓ |
| p-btn ghost icon (모달 닫기) | border-top-width | `1px` | `1px` | ✓ |
| p-btn ghost icon (모달 닫기) | border-top-style | `solid` | `solid` | ✓ |
| p-btn ghost icon (모달 닫기) | border-top-color | `rgba(0, 0, 0, 0)` | `rgba(0, 0, 0, 0)` | ✓ |
| p-btn ghost icon (모달 닫기) | border-top-left-radius | `6px` | `6px` | ✓ |
| p-btn ghost icon (모달 닫기) | font-family | `Pretendard, "Noto Sans KR", system-ui, -apple-system, "Segoe UI", sans-serif` | `Pretendard, "Noto Sans KR", system-ui, -apple-system, "Segoe UI", sans-serif` | ✓ |
| p-btn ghost icon (모달 닫기) | font-size | `13px` | `13px` | ✓ |
| p-btn ghost icon (모달 닫기) | font-weight | `600` | `600` | ✓ |
| p-btn ghost icon (모달 닫기) | line-height | `19.5px` | `19.5px` | ✓ |
| p-btn ghost icon (모달 닫기) | color | `rgb(107, 114, 128)` | `rgb(107, 114, 128)` | ✓ |
| p-btn ghost icon (모달 닫기) | background-color | `rgba(0, 0, 0, 0)` | `rgba(0, 0, 0, 0)` | ✓ |
| p-btn ghost icon (모달 닫기) | box-shadow | `none` | `none` | ✓ |
| p-btn ghost icon (모달 닫기) | width | `32px` | `32px` | ✓ |
| p-field label (모달) | font-size | `12px` | `12px` | ✓ |
| p-field label (모달) | font-weight | `500` | `500` | ✓ |
| p-field label (모달) | color | `rgb(107, 114, 128)` | `rgb(107, 114, 128)` | ✓ |
| p-input (모달) | height | `32px` | `32px` | ✓ |
| p-input (모달) | padding-left | `10px` | `10px` | ✓ |
| p-input (모달) | padding-right | `10px` | `10px` | ✓ |
| p-input (모달) | border-top-width | `1px` | `1px` | ✓ |
| p-input (모달) | border-top-style | `solid` | `solid` | ✓ |
| p-input (모달) | border-top-color | `rgb(229, 232, 238)` | `rgb(229, 232, 238)` | ✓ |
| p-input (모달) | border-top-left-radius | `6px` | `6px` | ✓ |
| p-input (모달) | font-family | `Pretendard, "Noto Sans KR", system-ui, -apple-system, "Segoe UI", sans-serif` | `Pretendard, "Noto Sans KR", system-ui, -apple-system, "Segoe UI", sans-serif` | ✓ |
| p-input (모달) | font-size | `13px` | `13px` | ✓ |
| p-input (모달) | font-weight | `400` | `400` | ✓ |
| p-input (모달) | line-height | `19.5px` | `19.5px` | ✓ |
| p-input (모달) | color | `rgb(43, 47, 54)` | `rgb(43, 47, 54)` | ✓ |
| p-input (모달) | background-color | `rgb(255, 255, 255)` | `rgb(255, 255, 255)` | ✓ |
| p-input (모달) | box-shadow | `none` | `none` | ✓ |
| p-select (모달) | height | `32px` | `32px` | ✓ |
| p-select (모달) | padding-left | `10px` | `10px` | ✓ |
| p-select (모달) | padding-right | `10px` | `10px` | ✓ |
| p-select (모달) | border-top-width | `1px` | `1px` | ✓ |
| p-select (모달) | border-top-style | `solid` | `solid` | ✓ |
| p-select (모달) | border-top-color | `rgb(229, 232, 238)` | `rgb(229, 232, 238)` | ✓ |
| p-select (모달) | border-top-left-radius | `6px` | `6px` | ✓ |
| p-select (모달) | font-family | `Pretendard, "Noto Sans KR", system-ui, -apple-system, "Segoe UI", sans-serif` | `Pretendard, "Noto Sans KR", system-ui, -apple-system, "Segoe UI", sans-serif` | ✓ |
| p-select (모달) | font-size | `13px` | `13px` | ✓ |
| p-select (모달) | font-weight | `400` | `400` | ✓ |
| p-select (모달) | line-height | `normal` | `normal` | ✓ |
| p-select (모달) | color | `rgb(43, 47, 54)` | `rgb(43, 47, 54)` | ✓ |
| p-select (모달) | background-color | `rgb(255, 255, 255)` | `rgb(255, 255, 255)` | ✓ |
| p-select (모달) | box-shadow | `none` | `none` | ✓ |
| p-seg (모달) | height | `32px` | `32px` | ✓ |
| p-seg (모달) | padding-top | `3px` | `3px` | ✓ |
| p-seg (모달) | border-top-left-radius | `999px` | `999px` | ✓ |
| p-seg (모달) | background-color | `rgb(239, 241, 245)` | `rgb(239, 241, 245)` | ✓ |
| p-seg button 눌림 (모달) | height | `26px` | `26px` | ✓ |
| p-seg button 눌림 (모달) | padding-left | `12px` | `12px` | ✓ |
| p-seg button 눌림 (모달) | padding-right | `12px` | `12px` | ✓ |
| p-seg button 눌림 (모달) | border-top-width | `0px` | `0px` | ✓ |
| p-seg button 눌림 (모달) | border-top-style | `none` | `none` | ✓ |
| p-seg button 눌림 (모달) | border-top-color | `rgb(43, 47, 54)` | `rgb(43, 47, 54)` | ✓ |
| p-seg button 눌림 (모달) | border-top-left-radius | `999px` | `999px` | ✓ |
| p-seg button 눌림 (모달) | font-family | `Pretendard, "Noto Sans KR", system-ui, -apple-system, "Segoe UI", sans-serif` | `Pretendard, "Noto Sans KR", system-ui, -apple-system, "Segoe UI", sans-serif` | ✓ |
| p-seg button 눌림 (모달) | font-size | `13px` | `13px` | ✓ |
| p-seg button 눌림 (모달) | font-weight | `600` | `600` | ✓ |
| p-seg button 눌림 (모달) | line-height | `19.5px` | `19.5px` | ✓ |
| p-seg button 눌림 (모달) | color | `rgb(43, 47, 54)` | `rgb(43, 47, 54)` | ✓ |
| p-seg button 눌림 (모달) | background-color | `rgb(255, 255, 255)` | `rgb(255, 255, 255)` | ✓ |
| p-seg button 눌림 (모달) | box-shadow | `rgba(30, 40, 70, 0.12) 0px 1px 2px 0px` | `rgba(30, 40, 70, 0.12) 0px 1px 2px 0px` | ✓ |
| p-seg button 안 눌림 (모달) | height | `26px` | `26px` | ✓ |
| p-seg button 안 눌림 (모달) | padding-left | `12px` | `12px` | ✓ |
| p-seg button 안 눌림 (모달) | padding-right | `12px` | `12px` | ✓ |
| p-seg button 안 눌림 (모달) | border-top-width | `0px` | `0px` | ✓ |
| p-seg button 안 눌림 (모달) | border-top-style | `none` | `none` | ✓ |
| p-seg button 안 눌림 (모달) | border-top-color | `rgb(107, 114, 128)` | `rgb(107, 114, 128)` | ✓ |
| p-seg button 안 눌림 (모달) | border-top-left-radius | `999px` | `999px` | ✓ |
| p-seg button 안 눌림 (모달) | font-family | `Pretendard, "Noto Sans KR", system-ui, -apple-system, "Segoe UI", sans-serif` | `Pretendard, "Noto Sans KR", system-ui, -apple-system, "Segoe UI", sans-serif` | ✓ |
| p-seg button 안 눌림 (모달) | font-size | `13px` | `13px` | ✓ |
| p-seg button 안 눌림 (모달) | font-weight | `600` | `600` | ✓ |
| p-seg button 안 눌림 (모달) | line-height | `19.5px` | `19.5px` | ✓ |
| p-seg button 안 눌림 (모달) | color | `rgb(107, 114, 128)` | `rgb(107, 114, 128)` | ✓ |
| p-seg button 안 눌림 (모달) | background-color | `rgba(0, 0, 0, 0)` | `rgba(0, 0, 0, 0)` | ✓ |
| p-seg button 안 눌림 (모달) | box-shadow | `none` | `none` | ✓ |
| p-btn strong 비활성 (모달) | height | `32px` | `32px` | ✓ |
| p-btn strong 비활성 (모달) | padding-left | `12px` | `12px` | ✓ |
| p-btn strong 비활성 (모달) | padding-right | `12px` | `12px` | ✓ |
| p-btn strong 비활성 (모달) | border-top-width | `1px` | `1px` | ✓ |
| p-btn strong 비활성 (모달) | border-top-style | `solid` | `solid` | ✓ |
| p-btn strong 비활성 (모달) | border-top-color | `rgb(189, 215, 251)` | `rgb(189, 215, 251)` | ✓ |
| p-btn strong 비활성 (모달) | border-top-left-radius | `6px` | `6px` | ✓ |
| p-btn strong 비활성 (모달) | font-family | `Pretendard, "Noto Sans KR", system-ui, -apple-system, "Segoe UI", sans-serif` | `Pretendard, "Noto Sans KR", system-ui, -apple-system, "Segoe UI", sans-serif` | ✓ |
| p-btn strong 비활성 (모달) | font-size | `13px` | `13px` | ✓ |
| p-btn strong 비활성 (모달) | font-weight | `600` | `600` | ✓ |
| p-btn strong 비활성 (모달) | line-height | `19.5px` | `19.5px` | ✓ |
| p-btn strong 비활성 (모달) | color | `rgb(107, 114, 128)` | `rgb(107, 114, 128)` | ✓ |
| p-btn strong 비활성 (모달) | background-color | `rgb(189, 215, 251)` | `rgb(189, 215, 251)` | ✓ |
| p-btn strong 비활성 (모달) | box-shadow | `none` | `none` | ✓ |
| p-table th | height | `36px` | `36px` | ✓ |
| p-table th | padding-left | `12px` | `12px` | ✓ |
| p-table th | font-size | `12px` | `12px` | ✓ |
| p-table th | font-weight | `600` | `600` | ✓ |
| p-table th | color | `rgb(107, 114, 128)` | `rgb(107, 114, 128)` | ✓ |
| p-table th | border-bottom-width | `1px` | `1px` | ✓ |
| p-table th | border-bottom-color | `rgb(229, 232, 238)` | `rgb(229, 232, 238)` | ✓ |
| p-table td | height | `38px` | `38px` | ✓ |
| p-table td | padding-left | `12px` | `12px` | ✓ |
| p-table td | font-size | `13px` | `13px` | ✓ |
| p-table td | font-weight | `400` | `400` | ✓ |
| p-table td | color | `rgb(43, 47, 54)` | `rgb(43, 47, 54)` | ✓ |
| p-toast | height | `44px` | `44px` | ✓ |
| p-toast | padding-left | `12px` | `12px` | ✓ |
| p-toast | border-top-left-radius | `999px` | `999px` | ✓ |
| p-toast | font-size | `13px` | `13px` | ✓ |
| p-toast | color | `rgb(255, 255, 255)` | `rgb(255, 255, 255)` | ✓ |
| p-toast | background-color | `rgb(56, 56, 80)` | `rgb(56, 56, 80)` | ✓ |
| p-toast | box-shadow | `rgba(30, 40, 70, 0.14) 0px 8px 24px 0px` | `rgba(30, 40, 70, 0.14) 0px 8px 24px 0px` | ✓ |

### dark — 170개 값 중 같음 170, 다름 0

| 요소 | 속성 | 스킬 예제 | 앱 | 같음 |
|---|---|---|---|---|
| p-btn 기본 (#theme-toggle) | height | `32px` | `32px` | ✓ |
| p-btn 기본 (#theme-toggle) | padding-left | `12px` | `12px` | ✓ |
| p-btn 기본 (#theme-toggle) | padding-right | `12px` | `12px` | ✓ |
| p-btn 기본 (#theme-toggle) | border-top-width | `1px` | `1px` | ✓ |
| p-btn 기본 (#theme-toggle) | border-top-style | `solid` | `solid` | ✓ |
| p-btn 기본 (#theme-toggle) | border-top-color | `rgb(59, 77, 96)` | `rgb(59, 77, 96)` | ✓ |
| p-btn 기본 (#theme-toggle) | border-top-left-radius | `6px` | `6px` | ✓ |
| p-btn 기본 (#theme-toggle) | font-family | `Pretendard, "Noto Sans KR", system-ui, -apple-system, "Segoe UI", sans-serif` | `Pretendard, "Noto Sans KR", system-ui, -apple-system, "Segoe UI", sans-serif` | ✓ |
| p-btn 기본 (#theme-toggle) | font-size | `13px` | `13px` | ✓ |
| p-btn 기본 (#theme-toggle) | font-weight | `600` | `600` | ✓ |
| p-btn 기본 (#theme-toggle) | line-height | `19.5px` | `19.5px` | ✓ |
| p-btn 기본 (#theme-toggle) | color | `rgb(233, 240, 247)` | `rgb(233, 240, 247)` | ✓ |
| p-btn 기본 (#theme-toggle) | background-color | `rgb(25, 37, 50)` | `rgb(25, 37, 50)` | ✓ |
| p-btn 기본 (#theme-toggle) | box-shadow | `none` | `none` | ✓ |
| p-btn outline (#newPt) | height | `32px` | `32px` | ✓ |
| p-btn outline (#newPt) | padding-left | `12px` | `12px` | ✓ |
| p-btn outline (#newPt) | padding-right | `12px` | `12px` | ✓ |
| p-btn outline (#newPt) | border-top-width | `1px` | `1px` | ✓ |
| p-btn outline (#newPt) | border-top-style | `solid` | `solid` | ✓ |
| p-btn outline (#newPt) | border-top-color | `rgb(141, 190, 255)` | `rgb(141, 190, 255)` | ✓ |
| p-btn outline (#newPt) | border-top-left-radius | `6px` | `6px` | ✓ |
| p-btn outline (#newPt) | font-family | `Pretendard, "Noto Sans KR", system-ui, -apple-system, "Segoe UI", sans-serif` | `Pretendard, "Noto Sans KR", system-ui, -apple-system, "Segoe UI", sans-serif` | ✓ |
| p-btn outline (#newPt) | font-size | `13px` | `13px` | ✓ |
| p-btn outline (#newPt) | font-weight | `600` | `600` | ✓ |
| p-btn outline (#newPt) | line-height | `19.5px` | `19.5px` | ✓ |
| p-btn outline (#newPt) | color | `rgb(166, 205, 255)` | `rgb(166, 205, 255)` | ✓ |
| p-btn outline (#newPt) | background-color | `rgb(25, 37, 50)` | `rgb(25, 37, 50)` | ✓ |
| p-btn outline (#newPt) | box-shadow | `none` | `none` | ✓ |
| p-input fill (상단 검색) | height | `32px` | `32px` | ✓ |
| p-input fill (상단 검색) | padding-left | `10px` | `10px` | ✓ |
| p-input fill (상단 검색) | padding-right | `10px` | `10px` | ✓ |
| p-input fill (상단 검색) | border-top-width | `1px` | `1px` | ✓ |
| p-input fill (상단 검색) | border-top-style | `solid` | `solid` | ✓ |
| p-input fill (상단 검색) | border-top-color | `rgba(0, 0, 0, 0)` | `rgba(0, 0, 0, 0)` | ✓ |
| p-input fill (상단 검색) | border-top-left-radius | `6px` | `6px` | ✓ |
| p-input fill (상단 검색) | font-family | `Pretendard, "Noto Sans KR", system-ui, -apple-system, "Segoe UI", sans-serif` | `Pretendard, "Noto Sans KR", system-ui, -apple-system, "Segoe UI", sans-serif` | ✓ |
| p-input fill (상단 검색) | font-size | `13px` | `13px` | ✓ |
| p-input fill (상단 검색) | font-weight | `400` | `400` | ✓ |
| p-input fill (상단 검색) | line-height | `19.5px` | `19.5px` | ✓ |
| p-input fill (상단 검색) | color | `rgb(233, 240, 247)` | `rgb(233, 240, 247)` | ✓ |
| p-input fill (상단 검색) | background-color | `rgb(34, 50, 68)` | `rgb(34, 50, 68)` | ✓ |
| p-input fill (상단 검색) | box-shadow | `none` | `none` | ✓ |
| p-avatar | width | `28px` | `28px` | ✓ |
| p-avatar | height | `28px` | `28px` | ✓ |
| p-avatar | font-size | `11px` | `11px` | ✓ |
| p-avatar | font-weight | `700` | `700` | ✓ |
| p-avatar | color | `rgb(224, 210, 255)` | `rgb(224, 210, 255)` | ✓ |
| p-avatar | background-color | `rgb(61, 53, 86)` | `rgb(61, 53, 86)` | ✓ |
| p-avatar | border-top-left-radius | `50%` | `50%` | ✓ |
| p-modal | width | `520px` | `520px` | ✓ |
| p-modal | border-top-left-radius | `12px` | `12px` | ✓ |
| p-modal | box-shadow | `rgba(0, 0, 0, 0.35) 0px 16px 48px 0px` | `rgba(0, 0, 0, 0.35) 0px 16px 48px 0px` | ✓ |
| p-modal | background-color | `rgb(25, 37, 50)` | `rgb(25, 37, 50)` | ✓ |
| p-modal-h h2 | font-size | `16px` | `16px` | ✓ |
| p-modal-h h2 | font-weight | `700` | `700` | ✓ |
| p-modal-h h2 | line-height | `24px` | `24px` | ✓ |
| p-modal-h h2 | margin-top | `0px` | `0px` | ✓ |
| p-modal-h h2 | margin-bottom | `0px` | `0px` | ✓ |
| p-modal-h h2 | color | `rgb(233, 240, 247)` | `rgb(233, 240, 247)` | ✓ |
| p-btn ghost icon (모달 닫기) | height | `32px` | `32px` | ✓ |
| p-btn ghost icon (모달 닫기) | padding-left | `0px` | `0px` | ✓ |
| p-btn ghost icon (모달 닫기) | padding-right | `0px` | `0px` | ✓ |
| p-btn ghost icon (모달 닫기) | border-top-width | `1px` | `1px` | ✓ |
| p-btn ghost icon (모달 닫기) | border-top-style | `solid` | `solid` | ✓ |
| p-btn ghost icon (모달 닫기) | border-top-color | `rgba(0, 0, 0, 0)` | `rgba(0, 0, 0, 0)` | ✓ |
| p-btn ghost icon (모달 닫기) | border-top-left-radius | `6px` | `6px` | ✓ |
| p-btn ghost icon (모달 닫기) | font-family | `Pretendard, "Noto Sans KR", system-ui, -apple-system, "Segoe UI", sans-serif` | `Pretendard, "Noto Sans KR", system-ui, -apple-system, "Segoe UI", sans-serif` | ✓ |
| p-btn ghost icon (모달 닫기) | font-size | `13px` | `13px` | ✓ |
| p-btn ghost icon (모달 닫기) | font-weight | `600` | `600` | ✓ |
| p-btn ghost icon (모달 닫기) | line-height | `19.5px` | `19.5px` | ✓ |
| p-btn ghost icon (모달 닫기) | color | `rgb(179, 194, 210)` | `rgb(179, 194, 210)` | ✓ |
| p-btn ghost icon (모달 닫기) | background-color | `rgba(0, 0, 0, 0)` | `rgba(0, 0, 0, 0)` | ✓ |
| p-btn ghost icon (모달 닫기) | box-shadow | `none` | `none` | ✓ |
| p-btn ghost icon (모달 닫기) | width | `32px` | `32px` | ✓ |
| p-field label (모달) | font-size | `12px` | `12px` | ✓ |
| p-field label (모달) | font-weight | `500` | `500` | ✓ |
| p-field label (모달) | color | `rgb(179, 194, 210)` | `rgb(179, 194, 210)` | ✓ |
| p-input (모달) | height | `32px` | `32px` | ✓ |
| p-input (모달) | padding-left | `10px` | `10px` | ✓ |
| p-input (모달) | padding-right | `10px` | `10px` | ✓ |
| p-input (모달) | border-top-width | `1px` | `1px` | ✓ |
| p-input (모달) | border-top-style | `solid` | `solid` | ✓ |
| p-input (모달) | border-top-color | `rgb(59, 77, 96)` | `rgb(59, 77, 96)` | ✓ |
| p-input (모달) | border-top-left-radius | `6px` | `6px` | ✓ |
| p-input (모달) | font-family | `Pretendard, "Noto Sans KR", system-ui, -apple-system, "Segoe UI", sans-serif` | `Pretendard, "Noto Sans KR", system-ui, -apple-system, "Segoe UI", sans-serif` | ✓ |
| p-input (모달) | font-size | `13px` | `13px` | ✓ |
| p-input (모달) | font-weight | `400` | `400` | ✓ |
| p-input (모달) | line-height | `19.5px` | `19.5px` | ✓ |
| p-input (모달) | color | `rgb(233, 240, 247)` | `rgb(233, 240, 247)` | ✓ |
| p-input (모달) | background-color | `rgb(25, 37, 50)` | `rgb(25, 37, 50)` | ✓ |
| p-input (모달) | box-shadow | `none` | `none` | ✓ |
| p-select (모달) | height | `32px` | `32px` | ✓ |
| p-select (모달) | padding-left | `10px` | `10px` | ✓ |
| p-select (모달) | padding-right | `10px` | `10px` | ✓ |
| p-select (모달) | border-top-width | `1px` | `1px` | ✓ |
| p-select (모달) | border-top-style | `solid` | `solid` | ✓ |
| p-select (모달) | border-top-color | `rgb(59, 77, 96)` | `rgb(59, 77, 96)` | ✓ |
| p-select (모달) | border-top-left-radius | `6px` | `6px` | ✓ |
| p-select (모달) | font-family | `Pretendard, "Noto Sans KR", system-ui, -apple-system, "Segoe UI", sans-serif` | `Pretendard, "Noto Sans KR", system-ui, -apple-system, "Segoe UI", sans-serif` | ✓ |
| p-select (모달) | font-size | `13px` | `13px` | ✓ |
| p-select (모달) | font-weight | `400` | `400` | ✓ |
| p-select (모달) | line-height | `normal` | `normal` | ✓ |
| p-select (모달) | color | `rgb(233, 240, 247)` | `rgb(233, 240, 247)` | ✓ |
| p-select (모달) | background-color | `rgb(25, 37, 50)` | `rgb(25, 37, 50)` | ✓ |
| p-select (모달) | box-shadow | `none` | `none` | ✓ |
| p-seg (모달) | height | `32px` | `32px` | ✓ |
| p-seg (모달) | padding-top | `3px` | `3px` | ✓ |
| p-seg (모달) | border-top-left-radius | `999px` | `999px` | ✓ |
| p-seg (모달) | background-color | `rgb(42, 58, 76)` | `rgb(42, 58, 76)` | ✓ |
| p-seg button 눌림 (모달) | height | `26px` | `26px` | ✓ |
| p-seg button 눌림 (모달) | padding-left | `12px` | `12px` | ✓ |
| p-seg button 눌림 (모달) | padding-right | `12px` | `12px` | ✓ |
| p-seg button 눌림 (모달) | border-top-width | `0px` | `0px` | ✓ |
| p-seg button 눌림 (모달) | border-top-style | `none` | `none` | ✓ |
| p-seg button 눌림 (모달) | border-top-color | `rgb(233, 240, 247)` | `rgb(233, 240, 247)` | ✓ |
| p-seg button 눌림 (모달) | border-top-left-radius | `999px` | `999px` | ✓ |
| p-seg button 눌림 (모달) | font-family | `Pretendard, "Noto Sans KR", system-ui, -apple-system, "Segoe UI", sans-serif` | `Pretendard, "Noto Sans KR", system-ui, -apple-system, "Segoe UI", sans-serif` | ✓ |
| p-seg button 눌림 (모달) | font-size | `13px` | `13px` | ✓ |
| p-seg button 눌림 (모달) | font-weight | `600` | `600` | ✓ |
| p-seg button 눌림 (모달) | line-height | `19.5px` | `19.5px` | ✓ |
| p-seg button 눌림 (모달) | color | `rgb(233, 240, 247)` | `rgb(233, 240, 247)` | ✓ |
| p-seg button 눌림 (모달) | background-color | `rgb(25, 37, 50)` | `rgb(25, 37, 50)` | ✓ |
| p-seg button 눌림 (모달) | box-shadow | `rgba(30, 40, 70, 0.12) 0px 1px 2px 0px` | `rgba(30, 40, 70, 0.12) 0px 1px 2px 0px` | ✓ |
| p-seg button 안 눌림 (모달) | height | `26px` | `26px` | ✓ |
| p-seg button 안 눌림 (모달) | padding-left | `12px` | `12px` | ✓ |
| p-seg button 안 눌림 (모달) | padding-right | `12px` | `12px` | ✓ |
| p-seg button 안 눌림 (모달) | border-top-width | `0px` | `0px` | ✓ |
| p-seg button 안 눌림 (모달) | border-top-style | `none` | `none` | ✓ |
| p-seg button 안 눌림 (모달) | border-top-color | `rgb(179, 194, 210)` | `rgb(179, 194, 210)` | ✓ |
| p-seg button 안 눌림 (모달) | border-top-left-radius | `999px` | `999px` | ✓ |
| p-seg button 안 눌림 (모달) | font-family | `Pretendard, "Noto Sans KR", system-ui, -apple-system, "Segoe UI", sans-serif` | `Pretendard, "Noto Sans KR", system-ui, -apple-system, "Segoe UI", sans-serif` | ✓ |
| p-seg button 안 눌림 (모달) | font-size | `13px` | `13px` | ✓ |
| p-seg button 안 눌림 (모달) | font-weight | `600` | `600` | ✓ |
| p-seg button 안 눌림 (모달) | line-height | `19.5px` | `19.5px` | ✓ |
| p-seg button 안 눌림 (모달) | color | `rgb(179, 194, 210)` | `rgb(179, 194, 210)` | ✓ |
| p-seg button 안 눌림 (모달) | background-color | `rgba(0, 0, 0, 0)` | `rgba(0, 0, 0, 0)` | ✓ |
| p-seg button 안 눌림 (모달) | box-shadow | `none` | `none` | ✓ |
| p-btn strong 비활성 (모달) | height | `32px` | `32px` | ✓ |
| p-btn strong 비활성 (모달) | padding-left | `12px` | `12px` | ✓ |
| p-btn strong 비활성 (모달) | padding-right | `12px` | `12px` | ✓ |
| p-btn strong 비활성 (모달) | border-top-width | `1px` | `1px` | ✓ |
| p-btn strong 비활성 (모달) | border-top-style | `solid` | `solid` | ✓ |
| p-btn strong 비활성 (모달) | border-top-color | `rgb(53, 76, 102)` | `rgb(53, 76, 102)` | ✓ |
| p-btn strong 비활성 (모달) | border-top-left-radius | `6px` | `6px` | ✓ |
| p-btn strong 비활성 (모달) | font-family | `Pretendard, "Noto Sans KR", system-ui, -apple-system, "Segoe UI", sans-serif` | `Pretendard, "Noto Sans KR", system-ui, -apple-system, "Segoe UI", sans-serif` | ✓ |
| p-btn strong 비활성 (모달) | font-size | `13px` | `13px` | ✓ |
| p-btn strong 비활성 (모달) | font-weight | `600` | `600` | ✓ |
| p-btn strong 비활성 (모달) | line-height | `19.5px` | `19.5px` | ✓ |
| p-btn strong 비활성 (모달) | color | `rgb(179, 194, 210)` | `rgb(179, 194, 210)` | ✓ |
| p-btn strong 비활성 (모달) | background-color | `rgb(53, 76, 102)` | `rgb(53, 76, 102)` | ✓ |
| p-btn strong 비활성 (모달) | box-shadow | `none` | `none` | ✓ |
| p-table th | height | `36px` | `36px` | ✓ |
| p-table th | padding-left | `12px` | `12px` | ✓ |
| p-table th | font-size | `12px` | `12px` | ✓ |
| p-table th | font-weight | `600` | `600` | ✓ |
| p-table th | color | `rgb(179, 194, 210)` | `rgb(179, 194, 210)` | ✓ |
| p-table th | border-bottom-width | `1px` | `1px` | ✓ |
| p-table th | border-bottom-color | `rgb(59, 77, 96)` | `rgb(59, 77, 96)` | ✓ |
| p-table td | height | `38px` | `38px` | ✓ |
| p-table td | padding-left | `12px` | `12px` | ✓ |
| p-table td | font-size | `13px` | `13px` | ✓ |
| p-table td | font-weight | `400` | `400` | ✓ |
| p-table td | color | `rgb(233, 240, 247)` | `rgb(233, 240, 247)` | ✓ |
| p-toast | height | `44px` | `44px` | ✓ |
| p-toast | padding-left | `12px` | `12px` | ✓ |
| p-toast | border-top-left-radius | `999px` | `999px` | ✓ |
| p-toast | font-size | `13px` | `13px` | ✓ |
| p-toast | color | `rgb(255, 255, 255)` | `rgb(255, 255, 255)` | ✓ |
| p-toast | background-color | `rgb(45, 64, 84)` | `rgb(45, 64, 84)` | ✓ |
| p-toast | box-shadow | `rgba(0, 0, 0, 0.25) 0px 8px 24px 0px` | `rgba(0, 0, 0, 0.25) 0px 8px 24px 0px` | ✓ |
