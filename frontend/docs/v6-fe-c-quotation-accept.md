# V6-FE-c 견적 수락 — 고객 수락 기록 모달 · 수락 증빙 카드 · ERP 요청 상태

계약: `backend/openapi/openapi.json` ad6bcaa (Backend C-10 계약 커밋). 명세: `docs/ux/screen-spec-draft.md` §7.2~§7.4, `docs/ux/user-flows.md` 흐름 3.
**실서버 대조 없음** — 수락 핸들러는 ad6bcaa 시점에 미구현(500)이라 가짜 응답 계층(`src/dev/quotation-accept/fakeAcceptServer.ts`)으로만 확인했다.
**(결합 뒤 갱신)** 수락은 V6-FE-b 결합 브랜치에서 문서 화면·영업기회 상세에 연결했고 실서버(641f104)와 대조했다 — 연결된 자리·방법·대조 결과는 `v6-fe-b-quotation-flow.md`("연결된 곳"·"실서버 대조"). 아래 "연결 방법"은 연결 전의 설명이다.

## 만든 것 (`src/quotation-accept/`)

| 파일 | 내용 |
|---|---|
| `api.ts` | `prepareAcceptQuotation(api, {quotationId, revisionNo, version}, body)` — 멱등 키 필수·If-Match = **개정** version · `getRevision` · `useAcceptContacts`(고객의 활성 담당자) · `findLatestRevisionRef(api, opportunityId)`(수락 바로가기용) · `ACCEPT_REFRESH_KEYS` |
| `AcceptModal.tsx` | 고객 수락 기록 모달(§7.3). 필드·사전 검사·서버 오류 문구·멱등 키 규칙은 파일 머리 주석 |
| `AcceptanceEvidenceCard.tsx` | 수락 증빙 카드. 증빙 참조가 비어 오면(= `quotation.evidence.read` 없음) `권한 없음` |
| `ErpStatus.tsx` | `ErpStatusChip`(상태 5종 + null, 성공이면 외부 주문 참조·`모의 주문`) · `ErpActionBanner`(조치 필요) · `useCanOpenIntegration()` |

개발용 예시 `/dev/accept`(devtools 빌드·개발 서버에만 있음), 브라우저 점검 `npm run accept-check`.

## 연결 방법 (코디네이터용 — 한두 줄씩)

### 견적 문서 화면(V6-FE-a) 헤더

```tsx
const flow = useModalFlow<'accept'>();
const settle = useSettleFocus({ open: flow.key !== null, version: revision.version });
const canOpenIntegration = useCanOpenIntegration();

// 1) 주 버튼: availableActions의 accept(최신 SENT일 때만 서버가 준다)를 `▶ 고객 수락 기록`으로 → onAction에서 flow.open('accept')
// 2) 헤더 상태 칩 옆
<ErpStatusChip integration={quotation.integration} canOpenIntegration={canOpenIntegration} />
// 3) 핵심 필드 아래(조치 필요일 때만 그려진다)
<ErpActionBanner integration={quotation.integration} canOpenIntegration={canOpenIntegration} />
// 4) 견적서 탭 맨 아래(수락된 개정에서만 그려진다)
<AcceptanceEvidenceCard revision={revision} />
// 5) 모달
{flow.key === 'accept' && (
  <AcceptModal
    quotationId={quotation.id}
    account={quotation.account}        // { id, name } — 담당자 선택지·안내 문구
    revision={revision}                // 개정 단건(version = If-Match, subtotal·grandTotal·currency·validUntil·sentAt)
    returnFocus={flow.returnFocus}
    onClose={flow.close}
    onDone={() => { settle(); flow.closeSettled(); }}
    onNextAction={(a) => { /* OPEN_LATEST → 최신 개정 열기, REVISE → 개정 작성 */ }}
    onReloaded={(latest) => { /* 선택: 최신 개정을 읽은 뒤 화면 갱신 */ }}
  />
)}
```

- 수락됨에는 주 버튼을 그리지 않는다(§7.2). 서버의 `accept` 항목이 없거나 비활성이면 그 사유를 기존 `resolveActions` 방식대로 쓴다.
- **409로 실패해도 모달은 열린 채여야 한다**: 모달을 `availableActions.accept.enabled`로 조건부 렌더링하지 말고 `flow.key`로만 그린다(상태가 어긋난 걸 안 뒤에도 입력을 유지하는 것이 명세).
- 성공하면 모달이 `quotations`·`opportunities` 조회를 무효화하고 토스트를 띄운 뒤 `onDone(수락된 개정)`을 부른다. 호출부는 닫기만 하면 된다.

### 영업기회 상세 헤더(`acceptLatestQuotation`)

```tsx
// 클릭 시: 유일한 계보의 최신 개정을 찾고(대상 참조가 응답에 없다) 개정 단건을 읽어 같은 모달에 넘긴다
const ref = await findLatestRevisionRef(api, opportunity.id);          // null이면 견적 없음
const { data: revision } = await getRevision(api, ref.quotationId, ref.revisionNo);
// quotation.account는 영업기회의 account({id, name})를 쓴다 → <AcceptModal quotationId={ref.quotationId} account={opportunity.account} revision={revision} … />
```

관련 패널의 견적 요약 `ERP 요청` 칸: `<ErpStatusChip integration={opportunity.integration} />` (영업기회 단건에도 같은 `integration`이 있다).

## 결정·남은 것

- 수락 시각 칸은 비워 둔다(되돌릴 수 없는 행위라 기본값을 채우지 않음). 입력은 기업 시간대(`useCompanySettings().timezone`, 없으면 Asia/Seoul) → UTC로 변환해 보낸다.
- 사전 검사(주입 가능한 `now`)와 서버 판정이 다를 수 있다 — 서버가 최종이다. 서버의 422 문구는 명세 문구로 바꿔 필드 아래에 둔다(channelNote 필수 문구는 명세에 없어 `기타 채널은 사유를 입력해주세요.`로 정함).
- 담당자 기본 선택은 하지 않는다(견적의 고객 담당자를 미리 고르는 것은 연결 때 `defaultValues` 확장으로 가능).
- 계약의 `IntegrationSummary`에는 요청 id가 없어 배너의 `(요청 참조 …)`는 호출부가 `requestRef`를 넘길 때만 붙는다. 없으면 생략.
- 조치 사유는 요약의 `actionCode`(코드 문자열)를 그대로 보인다 — 코드별 문구는 문서에 없다.
- 연동 요청 화면 링크는 `/admin/integrations`(`integration.read` 권한이 있을 때만 활성) — 요청 단건 딥링크는 요약에 id가 없어 불가.
