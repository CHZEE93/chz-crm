/**
 * 견적 수락 예시 화면 — **개발 전용**(개발 서버·devtools 모드 빌드에만 있고 운영 빌드에서는 빠진다). `/dev/accept`.
 *
 * 견적 문서 화면이 아직 없어(V6-FE-a 병합 전) 레코드 헤더(공통 `RecordHeader`) 위에 이 단위의 조각 — `고객 수락 기록` 모달 · 수락 증빙 카드 · ERP 요청 상태 칩·조치 필요 배너 —
 * 만 얹어 보여 준다. 응답은 가짜 응답 계층(`fakeAcceptServer`, 계약 ad6bcaa 기준 · 실서버 대조 아님). 연결 방법은 frontend/docs/v6-fe-c-quotation-accept.md.
 */
import { useEffect, useId, useMemo, useState } from 'react';
import { ApiProvider } from '../../customer/api';
import { createApiClient } from '../../api/client';
import { resolveActions, HeaderActions, type ActionSpec } from '../../detail/actions';
import { useModalFlow } from '../../forms';
import { AcceptModal, AcceptanceEvidenceCard, ErpActionBanner, ErpStatusChip, type IntegrationSummary, type QuotationRevisionDetail } from '../../quotation-accept';
import { RecordHeader } from '../../shell/RecordHeader';
import { useSettleFocus } from '../../ui/useSettleFocus';
import { ACCEPT_SCENARIOS, ACCOUNT, createFakeAcceptServer, type AcceptScenario, type FakeAcceptServer } from './fakeAcceptServer';

const SPECS: ActionSpec[] = [{ action: 'accept', label: '▶ 고객 수락 기록', placement: 'primary' }];
const STATUS_LABEL: Record<string, string> = { SENT: '발송됨', ACCEPTED: '수락됨' };
const ERP_STATES: ReadonlyArray<IntegrationSummary | null> = [
  null,
  { requestId: 'dev-request-0001', status: 'PENDING', actionCode: null, externalOrderRef: null, isMock: false },
  { requestId: 'dev-request-0001', status: 'PROCESSING', actionCode: null, externalOrderRef: null, isMock: false },
  { requestId: 'dev-request-0001', status: 'SUCCEEDED', actionCode: null, externalOrderRef: 'SO-2026-0412', isMock: true },
  { requestId: 'dev-request-0001', status: 'RETRYABLE_FAILURE', actionCode: null, externalOrderRef: null, isMock: false },
  { requestId: 'dev-request-0001', status: 'ACTION_REQUIRED', actionCode: 'UNMAPPED_PRODUCT', externalOrderRef: null, isMock: false },
];

/** 고정 시각(서버 시각 15:00 KST 기준)을 현재로 쓴다 — 화면 점검이 현재 날짜에 의존하지 않게 */
const FIXED_NOW = () => new Date('2026-11-29T06:00:00.000Z');

function Screen({ server, canReadEvidence, onReset }: { server: FakeAcceptServer; canReadEvidence: boolean; onReset: () => void }) {
  const api = useMemo(() => createApiClient({ fetch: server.fetch, getCsrfToken: () => 'dev-csrf' }), [server]);
  const [rev, setRev] = useState<QuotationRevisionDetail>(server.revision());
  const [integration, setIntegration] = useState<IntegrationSummary | null>(server.integration());
  const [canOpen, setCanOpen] = useState(false);
  const flow = useModalFlow<'accept'>();
  const settle = useSettleFocus({ open: flow.key !== null, version: rev.version });
  const scenarioId = useId();
  const [scenario, setScenario] = useState<AcceptScenario>(server.scenario());
  const resolved = resolveActions(rev.status === 'SENT' ? SPECS : [], rev.availableActions); // 수락됨에는 주 버튼이 없다(§7.2)
  const sync = (r: QuotationRevisionDetail) => {
    setRev(r);
    setIntegration(server.integration());
  };

  return (
    <ApiProvider value={api}>
      <div className="c-page" data-dev-accept="">
        <RecordHeader
          crumbs={[{ label: '견적', to: '/dev/accept' }, { label: rev.quoteNumber }]}
          title={rev.quoteNumber}
          titleId="rec-name"
          status={
            <>
              <span className={rev.status === 'ACCEPTED' ? 'p-chip done' : 'p-chip info'} data-chip="quotation-status">
                {STATUS_LABEL[rev.status] ?? rev.status}
              </span>
              <ErpStatusChip integration={integration} canOpenIntegration={canOpen} />
            </>
          }
          actions={<HeaderActions actions={resolved} onAction={() => flow.open('accept')} />}
          fields={[
            { label: '고객사', value: ACCOUNT.name },
            { label: '개정', value: `개정 ${rev.revisionNo}` },
            { label: '유효기한', value: rev.validUntil },
            { label: '합계', value: '83,600,000원' },
          ]}
          error={<ErpActionBanner integration={integration} canOpenIntegration={canOpen} requestRef="req-0412" />}
        >
          <section className="p-card c-accept-dev-body" style={{ padding: 16 }}>
            <h2 className="c-sec-h">개발용 예시 (견적 문서 화면 병합 전)</h2>
            <div className="c-devforms-row" data-dev-only="">
              <label htmlFor={scenarioId}>수락 응답 시나리오</label>
              <select
                id={scenarioId}
                className="p-select"
                value={scenario}
                onChange={(e) => {
                  setScenario(e.target.value as AcceptScenario);
                  server.setScenario(e.target.value as AcceptScenario);
                }}
              >
                {ACCEPT_SCENARIOS.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
              <label className="c-check-row">
                <input type="checkbox" checked={canOpen} onChange={(e) => setCanOpen(e.target.checked)} /> 연동 운영 권한(칩·배너 링크)
              </label>
              <label className="c-check-row">
                <input type="checkbox" checked={canReadEvidence} onChange={() => onReset()} data-field="evidence-permission" /> 증빙 조회 권한(바꾸면 처음부터)
              </label>
              <button
                className="p-btn"
                type="button"
                onClick={() => {
                  server.reset();
                  sync(server.revision());
                }}
              >
                처음부터
              </button>
            </div>
          </section>
          <AcceptanceEvidenceCard revision={rev} timezone="Asia/Seoul" />
          <section className="p-card c-accept-dev-body" style={{ padding: 16 }} aria-labelledby="erp-states-h">
            <h2 id="erp-states-h" className="c-sec-h">
              ERP 요청 상태 표시 — 상태별
            </h2>
            <ul className="c-dev-erp-list" style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 8 }} data-slot="erp-states">
              {ERP_STATES.map((s, i) => (
                <li key={i} data-erp-sample={s?.status ?? 'null'}>
                  {s ? <ErpStatusChip integration={s} canOpenIntegration={canOpen} /> : <span className="p-hint">integration = null (수락 전)</span>}
                </li>
              ))}
            </ul>
            <ErpActionBanner integration={ERP_STATES[5]} canOpenIntegration={canOpen} requestRef="req-0412" />
          </section>
        </RecordHeader>
      </div>
      {flow.key === 'accept' && (
        <AcceptModal
          quotationId={rev.quotationId}
          account={ACCOUNT}
          revision={rev}
          now={FIXED_NOW}
          timezone="Asia/Seoul"
          returnFocus={flow.returnFocus}
          onClose={flow.close}
          onReloaded={sync}
          onNextAction={() => flow.close()}
          onDone={(accepted) => {
            sync(accepted);
            settle();
            flow.closeSettled();
          }}
        />
      )}
    </ApiProvider>
  );
}

export function DevAcceptApp() {
  const [canReadEvidence, setCanReadEvidence] = useState(true);
  const server = useMemo(() => {
    return createFakeAcceptServer({ canReadEvidence });
  }, [canReadEvidence]);
  useEffect(() => {
    (window as unknown as { __chzDevAcceptServer?: FakeAcceptServer }).__chzDevAcceptServer = server; // 화면 점검이 시나리오를 바꾸는 자리
  }, [server]);
  return <Screen key={String(canReadEvidence)} server={server} canReadEvidence={canReadEvidence} onReset={() => setCanReadEvidence((v) => !v)} />;
}
