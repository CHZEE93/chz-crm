# FE-03e 폼·모달 공통 기록

- 작성 2026-12-02 · Frontend (FE-03e) · develop 최신(FE-03d 병합 `b3876f4`) 위에서 작업 — **FE-03d는 이미 develop에 있어 별도 병합 없음**
- 기준: `docs/ux/design-system-mapping.md` §3.5·§11.2·§12 · `docs/ux/screen-spec-draft.md` §1·§3.1·§3.2·§5·§5.1·§7.3·§10 · 디자인 스킬 `SKILL.md` §5(`dfa09e8`) · 승인 목업 `opportunity-detail.html`(활동 기록)·`quotation.html`(수락·사유 확인)·`crm-ext.css` · `docs/architecture/api-conventions.md` §6~§8 · `frontend/docs/fe-03b-api-client.md`·`fe-03d-record-detail.md` §6
- 자동 확인 결과: [`form-check/summary.md`](form-check/summary.md) · [`form-check/contrast.md`](form-check/contrast.md) · [`form-check/mockup-compare.md`](form-check/mockup-compare.md), 스크린샷 `screenshots/form-*.png`·`detail-*.png`
- 도메인 화면·API 함수는 만들지 않았다(PHASE 3). 공통 컴포넌트 + 개발 전용 예시 + 테스트.

## 1. 만든 것

| 영역 | 파일 | 내용 |
|---|---|---|
| 폼 기반 | `src/forms/core.tsx` | `useAppForm`(값·dirty·필수 검사·제출·서버 오류 연결), `FormScope`, `toFormPath`, `isBlank`, `missingReason` |
| 필드 | `src/forms/fields.tsx` | `TextField`·`TextAreaField`·`DecimalField`(금액·수량)·`DateField`(날짜·날짜시각)·`SelectField`·`SegmentField`·`CheckboxField` |
| 콤보박스 | `src/forms/Combobox.tsx` | `ComboboxField` — 비동기 후보, ARIA 1.2, 키보드 |
| 모달·다이얼로그 | `src/forms/modal.tsx` | `ModalForm`(기본·wide·confirm 크기), `ConfirmDialog`(입력 없음/사유), `FormBanner`·`ErrorBanner`, `LeaveGuard`, `InlineForm`, `ContextSection`, `useModalFlow`(모달 교체) |
| 레이어 확장 | `src/ui/Layer.tsx` (FE-03d 파일) | `wide`·`dismissOnBackdrop`·`returnFocus` 추가, 열린 콤보박스의 Esc 양보, 2단 겹침의 초점 복귀. **중복 구현 없음 — 모든 모달이 이 Layer 위** |
| 교체 | `src/detail/StageMoveDialogs.tsx` | FE-03d 임시 구현 → `ConfirmDialog`. props 동일(+선택 `error`) |
| CSS | `src/styles/crm-ext.css` 끝 | `c-` 접두사, `.p-app` 범위 보정, 색은 `var(--p-*)`·`--c-*`만 |
| 개발 전용 예시 | `src/dev/forms/` | `fakeFormServer.ts`(가짜 응답 계층), `demoEnv.tsx`(시나리오 선택·요청 기록), `examples.tsx`(실패 처리·활동 기록·수락 기록·Lead 전환 wide·품목 행), `DevFormsApp.tsx`(/dev/forms) |
| 상세 연결 | `src/dev/list/OpportunityDetailPage.tsx` | 헤더 `활동 기록`·`고객 수락 기록`, 진행 바 `실패 처리`가 예시 모달을 연다. 사유 422는 창 안 사유 칸 아래 |
| 확인 도구 | `scripts/form-check.mjs` (`npm run form-check`) | 라이트·다크 × 1440·1024·390, 대비 전수, 키보드 흐름, 초점, 목업 대조 |
| 테스트 | `tests/forms.test.tsx` | 46개 (§8) |

## 2. 폼 라이브러리 선정

- **react-hook-form 7.92.0**(설치 시점 `npm view` latest, 정확한 버전 고정). peer `react ^16.8 || ^17 || ^18 || ^19`로 React 19.3.1과 맞고, `@types/react`만 요구한다. 공식 문서(react-hook-form.com `useForm`·`useController`·`setError`)와 설치본 타입 정의로 확인했다 — 문서 사이트는 이 환경에서 직접 읽지 못해(스크립트 렌더링) **설치본의 `dist/types`·README로 대신 확인**했다.
- 고른 이유
  1. 서버 422의 필드 경로가 `lines[0].quantity`처럼 배열을 포함한다. RHF의 필드 이름은 점 경로(`lines.0.quantity`)이고 값·오류가 같은 경로 체계의 중첩 객체라, `parseFieldPath` 결과를 이어 붙인 이름으로 `setError`·`get`이 그대로 된다.
  2. 값 저장·변경 여부(`isDirty`, 기본값 대비)·`useWatch`(조건부 필수)·`reset`이 이미 있어, 이 작업에서 직접 짤 부분은 CRM 규칙(필수 사유·서버 오류·멱등 키)뿐이다.
  3. 필드 컴포넌트를 `useController`로 감싸므로 입력 요소는 제어 컴포넌트 — 금액 문자열 Decimal을 그대로 값으로 둔다(`Number` 변환 없음).
- 후보 비교: **TanStack Form**(같은 TanStack 계열)은 필드 단위 API가 좋지만 서버 오류를 필드 경로로 밀어 넣고 dirty·reset을 맞추는 부분은 어차피 직접 짜야 하고, 배열 필드는 `form.Field` 중첩 선언이 필요해 서버 경로 → 필드 연결이 더 길다. **Formik**은 React 19 대응·유지보수 빈도가 낮다. 스키마 검증 라이브러리(Zod 등)는 쓰지 않는다 — 업무 규칙 검증은 서버가 표준이고(api §6.3), 화면은 필수·형식 접근만 한다.
- 사용 범위를 좁게 둔 점: RHF의 `register`·`handleSubmit`·`rules`는 쓰지 않는다. 값·오류·dirty·reset·watch만 쓰고, 제출·필수 검사는 `useAppForm`이 한다(필수 비면 버튼 비활성 + 사유, 서버 오류 정리, 멱등 키 규칙이 한 곳에 모이도록). 나중에 라이브러리를 바꿔도 필드 컴포넌트·`useAppForm`만 건드리면 된다.
- **React Compiler 린트**(`react-hooks/refs`)가 훅 반환값에 ref 콜백이 섞여 있으면 그 객체의 모든 속성 읽기를 막는다. 그래서 `useAppForm`은 `<form id>`·배너 `id` 문자열만 내보내고 요소는 `document.getElementById`로 찾으며, 필드는 RHF의 `ref`를 쓰지 않는다(초점은 `aria-invalid` 요소를 찾아 옮긴다).

설치한 패키지: `react-hook-form@7.92.0`(dependencies) **하나**. 그 밖의 패키지 추가·버전 변경 없음.

## 3. 사용법 (PHASE 3 도메인 폼)

### 3.1 모달 폼 한 개

```tsx
import { ModalForm, SegmentField, TextField, TextAreaField, useAppForm } from '../forms';

function ActivityModal({ opp, onClose, returnFocus }) {
  const api = useApi();           // FE-03b ApiClient
  const toast = useToast();
  const version = useRef(opp.version);
  const form = useAppForm<Values>({
    defaultValues: { type: 'CALL', subject: '', body: '' },
    // 입력으로 보낼 Submission 만들기 — 새 멱등 키는 FE-03b prepareCreate/prepareAction이 정한다
    prepare: (v) => api.prepareCreate(`/opportunities/${opp.id}/activities`, { type: v.type, subject: v.subject.trim() }),
    onSuccess: () => { toast('활동을 기록했습니다.'); onClose(); },     // 모달은 호출부가 내린다
    onReload: async () => { version.current = (await refetchLatest()).version; },  // 412 `최신 내용 불러오기`
    onNextAction: (action, error) => { /* 409 openRelated·revise 같은 화면 이동 조치 */ },
    mapField: (serverPath) => ({ 'followUp.dueDate': 'followUpDue' })[serverPath] ?? toFormPath(serverPath),  // 기본: toFormPath
  });
  return (
    <ModalForm form={form} title="활동을 기록합니다." submitLabel="기록" pendingLabel="기록 중…" onClose={onClose} returnFocus={returnFocus}>
      <SegmentField name="type" label="유형" required options={TYPES} />
      <TextField name="subject" label="제목" required maxLength={100} />
      <TextAreaField name="body" label="내용" />
    </ModalForm>
  );
}
```

- `size="wide"` + `context={<ContextSection …/>}` → 860 좌우 분할(왼쪽 읽기 전용 맥락 패널), `size="confirm"`(+`icon`) → 360 확인 다이얼로그 형태의 입력 폼(실패 처리). 푸터 왼쪽 끝 위험 행위는 `danger`, 취소 오른쪽 보조 저장은 `secondary`, 기준값 박스는 `intro`.
- `prepare`는 매번 **최신** 버전(If-Match)을 읽어야 한다(클로저가 최신 `optsRef`로 호출되므로 ref나 최신 쿼리 데이터를 읽으면 된다). 412 → `최신 내용 불러오기` → `onReload`가 끝나면 입력은 그대로 두고 다음 제출부터 새 버전·새 키.
- 화면 안에 놓는 폼(카드·서랍 본문)은 `InlineForm`(같은 배너·필수 사유·전송 중 규칙). 저장 성공 뒤 `useAppForm`이 값을 새 기준으로 `reset`해 `dirty`가 풀린다.

### 3.2 필드

| 컴포넌트 | 값 | 비고 |
|---|---|---|
| `TextField` / `TextAreaField` | `string` | `maxLength`, `placeholder`(예외 — 필요한 정보는 두지 않는다) |
| `DecimalField` | **`string`**(Decimal) | `scale`(금액 KRW 0·USD 2, 수량·단가 4 — `SCALE`), `integerDigits`(기본 15), `suffix`. 타이핑은 자릿수를 넘으면 받지 않고 이유를 알림, 붙여넣기는 `parseDecimalInput`(서버 규칙 코드)으로 검사해 통과해야 들어간다. 입력 중 콤마 없음, 칸을 벗어나면 정수부 콤마·앞 0 정리(값 문자열은 그대로) |
| `DateField` | `YYYY-MM-DD` / `YYYY-MM-DDTHH:mm` | `kind="date"|"datetime"`, `min`·`max` |
| `SelectField` | `string`(빈 값 = 선택 안 함) | `options` |
| `SegmentField` | `string` | 라디오 묶음(`role="radio"`, ←→↑↓ Home End, 로빙 초점), 2–4개 |
| `CheckboxField` | `boolean` | 필수면 체크해야 함 |
| `ComboboxField` | `{ value, label } | null` | `search(q, signal)` — 비동기·취소·경합 처리. `minChars`, `debounceMs` |

공통: `name`(RHF 점 경로 — `lines.0.quantity`), `label`, `required`, `disabled`, `hint`, `validate`(제출 때 도는 형식 검사 → 오류 문구), `autoFocus`. 필드 아래 도움말·오류는 `aria-describedby`, 오류는 `aria-invalid="true"` + `.p-hint.err`(본문 색 글자 + 빨강 ⚠, 입력 테두리 빨강). **조건부 필수는 `required={조건}`만 바꾸면 된다** — 비활성(`disabled`)인 칸은 필수로 세지 않고, 조건부로 나타나는 칸(`{mode === 'X' && <Field/>}`)은 사라질 때 등록이 풀린다.

### 3.3 서버 오류 연결 (FE-03b `describeError`)

| 응답 | 표시 |
|---|---|
| 422 `errors[]` | `field` 경로로 해당 필드 아래(서버 문구가 표준인 필드 코드는 서버 문구 그대로, 문서 문구가 있는 `LINE_COUNT_EXCEEDED` 등은 문서 문구). **폼 순서상 첫 오류 필드로 초점**. 폼 상단 배너 `n개 항목을 확인해주세요.`(n = 전체 오류 수). 필드에 대응하지 않는 오류(경로 없음·등록되지 않은 이름·`MALFORMED_JSON` 같은 배너 코드)는 배너 안 목록 |
| 409 | 배너: 원인 문구 + `related[]` 목록 + **다음 조치 버튼**(서버 `nextAction` → 이름) + 요청 참조·복사. `reload`는 폼이 처리(`onReload`), `retryLater`는 같은 키 재전송, 그 밖(`openRelated`·`revise` …)은 `onNextAction(action, error)` |
| 412 | 배너 `다른 사용자가 먼저 수정했습니다.` + `최신 내용 불러오기`. **입력은 그대로**. 자동 덮어쓰기 없음 |
| 네트워크·응답 유실 | 배너(`서버에 연결하지 못했습니다…`) + `다시 시도`(같은 키) — 버튼은 복구되고 입력 유지 |
| 409 `IDEMPOTENCY_IN_PROGRESS` | `처리 중입니다. 잠시 후 결과를 확인해주세요.` + `새로고침`(= 같은 키로 다시 보내 최초 결과를 받음) |
| 500 등 | 문서 문구 + 요청 참조. 응답을 받았으므로 `다시 시도`(같은 키) 대상이 아니다 — 주 버튼을 다시 누르면 새 요청 |

오류가 그려진 뒤 초점: 필드 오류가 있으면 첫 오류 필드, 없으면 배너(`role="alert"`, `tabIndex=-1`) — 키보드로 바로 다음 조치 버튼에 닿는다.

### 3.4 제출 규칙

- **필수가 비면**(공백만 포함) 주 버튼 `disabled` + 푸터 왼쪽 한 줄 `필수 항목(제목, 기한)을 입력해주세요.`(3개까지 나열, 넘으면 `외 n개`; `aria-describedby`로 버튼에 연결). 권한 등 입력과 무관한 사유는 `blockedReason`.
- **제출 중**: 버튼 비활성 + 제자리 스피너 + 진행형 문구(`기록 중…`), 폼 전체 `fieldset disabled`·`aria-busy`, `Esc`·`✕`·`취소`도 잠긴다. 두 번째 제출(더블 클릭·Enter 연타·다른 경로의 submit)은 동기 가드로 나가지 않는다.
- **멱등 키**(FE-03b `Submission`): 같은 입력 + 직전 시도가 응답 유실(`canResend` — 네트워크·502~504·409 처리 중)이면 `resend()` = 같은 키·같은 본문·같은 If-Match. **입력이 바뀌었거나 서버가 응답한 실패(422·409·412·500)면 새 `prepare` = 새 키.** 입력 비교는 키 순서 무관 직렬화(`stableStringify`).
- **저장되지 않은 변경**(`isDirty` — 처음 값과 같게 되돌리면 변경 없음): `✕`·`취소`·`Esc` → `변경한 내용을 버리고 닫을까요?`(2단 겹침, `계속 입력` / `버리고 닫기`). 화면 이탈은 `LeaveGuard`가 라우터 `useBlocker`(+ `beforeunload`)로 `이 화면을 떠나면 입력한 내용이 사라집니다.` 확인.

### 3.5 모달·확인 다이얼로그

| 종류 | 컴포넌트 | 폭 | 딤 클릭 |
|---|---|---|---|
| 기본 모달 | `ModalForm` | 520 | 닫히지 않음 |
| wide 좌우 분할 | `ModalForm size="wide" context=…` | 860(왼쪽 260 보조 표면, 720 이하 한 열) | 닫히지 않음 |
| 입력이 있는 확인 창(실패 처리 등) | `ModalForm size="confirm" icon` / `ConfirmDialog reason=…` | 360 | **닫히지 않음** |
| 입력 없는 확인 창 | `ConfirmDialog` | 360 | **닫힘** |
| 서랍 | `Drawer`(FE-03d) | 480 | 닫히지 않음 |

- 초점 가둠·`Esc`(맨 위 레이어만)·닫은 뒤 연 요소로 복귀(다시 그려졌으면 같은 `data-focus-key`의 새 요소, 사라졌으면 `data-focus-region`의 첫 요소)는 모두 `ui/Layer`. 모달을 열 때 첫 입력 칸에 초점(없으면 머리 ✕가 첫 초점이 되므로 `ModalForm`이 표시), `ConfirmDialog`는 사유 칸이 있으면 그 칸, 없으면 `취소`.
- 2단 겹침: 위 레이어를 닫으면 초점은 그 레이어를 연 요소(아래 레이어 안, 예: 입력하던 칸)로 돌아간다.
- **모달 교체(연속 업무)**: `useModalFlow<'a'|'b'>()` → `open(key)`로 처음 열 때 초점 요소를 기억, `replace(next)`로 같은 자리에서 다음 모달(닫으면서 열림), `ModalForm returnFocus={flow.returnFocus}`. 마지막 모달을 닫으면 **처음 연 요소**로 돌아간다.
- `StageMoveDialogs`: 다음 단계 = 입력 없는 확인 창(딤 클릭으로 닫힘), 이전 단계 = 사유 필수 확인 창(딤으로 닫히지 않음). 서버가 사유를 422로 거부하면 `error` prop으로 사유 칸 아래에 표시(`OpportunityDetailPage`가 422만 창 안에 두고 나머지는 FE-03d처럼 헤더 한 줄).

### 3.6 FE-03d 경계가 이렇게 풀렸다

| FE-03d §6 | FE-03e |
|---|---|
| `StageMoveDialogs` props 동일 교체 | 완료(`ConfirmDialog`). 문구·`data-action="move-*"`·`MOVE_TEXT` 그대로, 기존 테스트 53개 그대로 통과(활동 기록 서랍 자리 1개만 모달로 갱신) |
| `ui/Layer` 위에 얹기 | `wide`·`dismissOnBackdrop`·`returnFocus` 속성 추가, 다른 동작은 그대로 |
| `onAction` 자리 | `logActivity`·`acceptLatestQuotation`·`fail`이 예시 모달을 연다(`useModalFlow`). 나머지(`edit`·`addTask`·`createQuotation`·`reassign`)는 서랍 자리 유지(PHASE 3) |
| `HeaderError`와 412 | 412 처리는 모달 폼 안(`FormBanner`)에서. 헤더 한 줄 `HeaderError`는 변경 없음 |
| 역행 사유 422 | 사유 칸 아래 표시 |

## 4. 동작 규칙 (정한 것)

- 오류 안내문은 본문 색 + 빨강 ⚠ 아이콘(`.p-hint.err`·`.c-form-banner`), 위험 행위 글자는 본문 색 + 빨강 테두리/아이콘(`FailDialog` 진입 버튼 `p-btn danger`), 배너 안 링크(`복사`)는 위험 배경 위라 본문 색 + 밑줄.
- 필수 `*`는 라벨 뒤 `.p-req::after`(빨강 아님), 라벨은 입력 위. 비활성 컨트롤·placeholder는 승인 예외.
- 타입: 폼 값은 모두 `string`·`boolean`·`{value,label}|null` — 금액·수량은 문자열 Decimal 그대로 서버로(`DecimalField` → 본문).
- 콤보박스: `↓`/`↑` 열기·이동(처음·끝에서 돈다), `Enter` 선택(폼 제출로 번지지 않음), `Esc` 목록만 닫음(모달은 `ui/Layer`가 확장 상태의 콤보박스에서는 Esc를 넘긴다), `Tab` 닫고 이동. 글자를 고치면 선택이 풀려(null) 다시 필수가 비고, 칸을 벗어나면 선택하지 않은 글자는 지워진다. 앞 요청은 `AbortSignal`로 취소, 늦게 온 옛 응답은 버린다.
- 입력이 있는 360 확인 창에서 `Esc`·`취소`는 변경 확인 없이 닫는다(사유 한 줄 — 입력 유실 비용이 작다). 입력이 여러 칸인 `ModalForm`(`size="confirm"` 포함)은 변경 확인을 건다.

## 5. 목업과의 차이

비교는 `form-check/mockup-compare.md`(계산 스타일 464건: 활동 기록·수락·사유 확인 모달의 딤·모달·머리·제목·✕·본문·필드·라벨·입력·셀렉트·세그먼트·도움말·푸터·버튼·기준값 박스, 라이트·다크 — **다름 0건**). 계산 스타일이 같다는 뜻이고, 구조·동작은 아래가 다르다.

| 항목 | 목업 | 앱 | 이유 |
|---|---|---|---|
| 푸터 사유 줄 | 없음(버튼만 비활성) | 푸터 왼쪽 `.p-hint` 한 줄 | design-system-mapping §3.5 스킬 확장, 접근성 |
| 모달 상단 배너 | 없음 | `.p-banner-err` 안 원인 + 다음 조치 + 요청 참조 | screen-spec §10, 목업 states.html 배너 형식 |
| 확인 창 ⚠ | 본문 위 20px 아이콘 + 굵은 질문 | 제목 앞 ⚠ + 서술문 제목 | user-flows 흐름 2 행동 4 `⚠ 이 영업기회를 실패로 처리합니다.`(서술문 제목). 입력 없는 확인 창(다음 단계)은 FE-03d처럼 아이콘 없음 |
| `ConfirmDialog` ✕ | 있음 | 없음(`ModalForm confirm`은 있음) | FE-03d 확인 창 유지(취소 버튼이 있다) |
| 시각 입력 | 텍스트 `2026-11-29 14:20` | 브라우저 날짜시각 입력(`datetime-local`) | 형식 오류를 입력 단계에서 막는다. 모양은 `.p-input` 그대로 |
| 증빙 공백만 | 클릭하면 칸 아래 오류 | 주 버튼 비활성 + 사유 줄(필수가 빈 것으로 본다) | SKILL §5 "필수가 비면 비활성". 형식 오류(`EVIDENCE_REF_REQUIRED`)는 서버가 422로 칸 아래에 |
| 기타 채널 사유 | 칸 `hidden` 토글 | 조건부 렌더링(선택하면 나타나고 필수) | screen-spec §7.3 "`기타` 채널이면 사유 칸이 나타나고 필수" |
| 사유 입력 | 한 줄 `input` | 단계 역행·실패 처리는 `textarea` | FE-03d·screen-spec 유지(사유는 여러 줄) |
| wide 분할 모달 | 목업 없음 | `.p-modal.wide` > `.p-modal-split` + `.p-modal-ctx` | 스킬 pallet.css + screen-spec §3.2 와이어프레임 |

## 6. 설계 이탈 · 문서에 답이 없어 정한 것

**설계 이탈: 없음**(구조·보안·데이터 무결성에 영향 없음). 아래는 문서에 답이 없어 Frontend가 정한 것 — 구현 화면에서 오너가 확인한다.

1. **`ui/Layer`(FE-03d 파일)에 속성 3개와 동작 2개를 더했다** — `wide`·`dismissOnBackdrop`·`returnFocus`; 열린 콤보박스의 Esc 양보(`aria-expanded="true"`인 요소에 초점이 있으면 레이어를 닫지 않음); 2단 겹침에서 위 레이어를 닫을 때 아래 레이어 안의 연 요소로 초점 복귀(교체는 새 레이어가 쥠). FE-03d의 기존 동작·테스트는 그대로.
2. **이전 단계(역행) 사유 창을 520 모달에서 360 확인 다이얼로그로** 바꿨다 — skill SKILL §5 "확인 다이얼로그는 폭 약 360, 사유 입력"과 `design-system-mapping §3.5 확인 다이얼로그`(단계 역행 사유 포함)에 맞췄다. 입력이 있으므로 딤 클릭으로는 안 닫힌다(오너 결정 유지).
3. **실패 처리 다이얼로그는 360 `confirm` 크기에 입력 3칸**(견적 철회 사유·기회 실패 사유·메모)을 둔다 — 문서가 "다이얼로그"라고만 하고 폭이 없다. 폭이 좁아 정보가 많으면 `ModalForm`의 `size`를 `modal`로 올리면 된다(한 줄).
4. **폼 상단 배너는 본문 맨 위**(스크롤과 함께 움직임)에 두고, 오류 뒤 초점이 배너(필드 오류가 없을 때) 또는 첫 오류 필드로 간다. 머리 아래 고정하지 않았다.
5. **필수 사유 줄**은 빈 필수 라벨을 문서 순서(등록 순서 = 대체로 위에서 아래, 나중에 나타난 조건부 칸은 뒤)로 3개까지 나열한다.
6. **Decimal 입력**: 입력 중 콤마 없음, 칸을 벗어나면 정수부 콤마. 음수 입력은 받지 않는다(금액·수량 필드). 서버 자릿수(`SCALE`)를 `scale`로 넘긴다.
7. **`DateField`는 브라우저 기본 날짜 선택**을 쓴다(자체 달력 없음). design-system-mapping §12의 "날짜 선택"을 별도 달력 컴포넌트로 만들지는 않았다 — 필요하면 PHASE 3에서 요구를 받아 교체(필드 인터페이스는 값 문자열이라 안쪽만 바꾸면 된다).
8. **토글(스위치) 컴포넌트**: design-system-mapping §12 FE-03e 항목에 있으나 이 작업 지시의 필드 목록에 없어 만들지 않았다(`CheckboxField`로 대체 가능). 필요한 화면이 생기면 같은 `useField` 위에 추가.
9. **전송 중 `fieldset disabled`**로 입력까지 잠근다 — 보내는 본문이 고정(`Submission`)이라 전송 중 편집은 의미가 없고, 응답이 올 때까지 같은 키·본문을 보장한다.
10. **FE-03d 상세 예시의 `FormScenarioBar`**(개발 전용)를 화면 맨 아래에 붙였다. 위에 두면 FE-03d 목업 대조(헤더 위치)가 바뀐다.

## 7. 개발 전용 예시 — 여는 방법

| URL | 볼 수 있는 것 |
|---|---|
| `/dev/forms` | `활동 기록`·`고객 수락 기록`·`실패 처리`(견적 있음/없음)·`Lead 전환`(wide 분할)·품목 행 입력(배열 경로 오류·Decimal 제한). 위쪽 `폼 응답 시나리오`와 서버가 받은 **요청 기록**(멱등 키 앞 8자·If-Match·결과·`같은 키 = 최초 결과`) |
| `/dev/list/opportunities/OP-0412` | FE-03d 상세: 헤더 `활동 기록`, 주 버튼 `고객 수락 기록`, 진행 바 `실패 처리`가 같은 모달·다이얼로그를 연다. 화면 맨 아래에 같은 시나리오 선택·요청 기록 |

`npm run dev` → `http://localhost:5173/dev/forms`(백엔드 없이). 시나리오(다음 제출부터 적용): 정상(0.4초) · 느린 응답(3초) · 422 필드 오류 · 409 업무 규칙 · 409 처리 중 · 412 · 네트워크 오류 · 응답 유실(처리됐지만 응답이 안 옴 → `다시 시도`가 같은 키로 보내 최초 결과를 받는다 — 저장 1건) · 500. 운영 빌드에서는 빠진다(`scripts/check-dev-only.mjs`가 새 표식도 검사).

## 8. 확인 결과 (직접 실행한 것)

| 확인 | 명령 | 결과 |
|---|---|---|
| 린트·타입 | `npm run lint`, `npm run typecheck` | 통과 |
| 단위 테스트 | `npm test` | 17파일 중 16파일 394개 통과, 1파일 3개 건너뜀(`live-backend` — 백엔드 필요, 기존). 신규 `tests/forms.test.tsx` 46개 |
| 빌드 | `npm run build` | 통과(CSS 검사·개발 전용 코드 없음 검사 포함) |
| 타입 생성 일치 | `npm run check:api` | 일치 |
| 스킬 비교 | `SKILL_EXAMPLE_DIR=<폴더> npm run compare` | 계산 스타일 차이 0건·Tailwind 실패 0건·콘솔 0건 |
| 셸·목록·상세 | `npm run shell-check` · `list-check` · `detail-check` | 모두 통과, 콘솔 0건, 예외 아닌 대비 미달 0건, 목업 대조 다름 0건(상세 540건·목록 182건). 상세 확인은 `활동 기록`이 서랍이 아니라 모달이 된 것만 갱신 |
| 폼·모달 | `npm run form-check` | 통과 — 콘솔 오류·경고 0건, 대비 7,760건 중 4.5 미달 105건은 모두 승인 예외(Primary 버튼 글자·비활성 컨트롤·상태 글자·칩, 예외 아닌 것 0건), 목업 대조 464건 다름 0건, 키보드·초점 흐름 통과 |
| 전체 CI | `CRM_CI_PROJECT=fe03e CRM_CI_DB_HOST_PORT=55471 bash scripts/ci.sh` (WSL, Docker Desktop 소켓 `DOCKER_HOST`) | **종료 코드 0** — backend PASS, frontend lint·typecheck·test·check:api·build PASS |

테스트 범위(`tests/forms.test.tsx`): 필수·비활성 사유·조건부 필수 · 422 필드 경로(배열 `lines[0].quantity` 포함)·`mapField`·첫 오류 초점·요약 · 409 배너 + 다음 조치·처리 중 · 412 입력 유지 + 새 버전 · 제출 중 중복 방지·잠금 · 멱등 키(응답 유실 = 같은 키 + 서버 재생, 입력 변경 = 새 키, 서버 응답 실패 = 새 키) · 닫기 규칙(딤·Esc·변경 확인 2단·확인 창 딤) · 초점 가둠·복귀·모달 교체 · 콤보박스 키보드·경합·상태 글자 · Decimal 타이핑·붙여넣기·정규화 · 세그먼트 로빙 · wide 분할 구조 · 라우터 이탈 보호 · `StageMoveDialogs` 교체.

브라우저(`form-check`) 키보드 흐름: `Enter`로 열기 → 첫 입력 칸에 초점 → Tab 30번 모달 안 → 입력 → `Enter` 제출 → 422 → 첫 오류 칸 초점·`3개 항목을 확인해주세요.` → 수정 → `Enter` → 성공 토스트·모달 닫힘·초점이 연 버튼으로 → 입력 없는 Esc → 닫힘·복귀 → 입력 후 딤 클릭 안 닫힘 → Esc 변경 확인(2단) → Esc 확인 창만 닫힘·입력하던 칸 → 버리고 닫기 → 연 버튼.

## 9. 알려진 한계

- `DateField`는 브라우저 기본 위젯이라 달력 내부의 대비는 이 확인의 범위 밖이다(그려진 텍스트 노드만 검사).
- 다크 테마의 기본 날짜 위젯 모양은 브라우저가 정한다(`color-scheme: dark`만 지정).
- 모달 높이가 화면보다 크면 본문이 스크롤된다(`.p-modal-b`). 푸터는 항상 보인다.
- `useAppForm`의 필수 사유 순서는 등록 순서다 — 필드가 조건부로 나중에 생기면 뒤에 붙는다.

## 10. 다음 작업에 넘길 것

- **PHASE 3 도메인 폼**: §3.1 패턴. `prepare`에서 `api.prepareAction`/`prepareCreate`, `mapField`로 서버 경로 ≠ 폼 이름인 곳만 보정, 412는 `refetchAfterVersionConflict`로 `onReload`.
- **FE-04**: 로그인 모달은 `Layer`/`ModalForm`을 쓰고, 세션 만료(401) 때 입력 중이던 폼은 그대로 둔다(모달 위 모달 = 2단).
- **FE-05**: 새 색은 쓰지 않았다(`--p-*`·`--c-*`만). 테마 전환 뒤 `form-check`를 다시 돌리면 된다.
- 토글·자체 달력이 필요하면 §6 7·8번.
