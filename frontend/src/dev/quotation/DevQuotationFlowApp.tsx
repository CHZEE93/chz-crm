/**
 * 견적 전이 예시 화면 — **개발 전용**(개발 서버·devtools 모드 빌드에만 있고 운영 빌드에서는 빠진다). `/dev/quotation-flow`.
 *
 * 견적 문서 화면(V6-FE-a)이 병합되기 전에 전이 행위·다이얼로그·개정·상태 이력을 눌러 보는 자리다. 가짜 응답 계층(고정 시계, 계약 fc3849c 기준)을 쓴다.
 * 조건은 주소로 고른다: `?role=manager|rep` · `?q=<계보 id>` · `?rev=<개정 번호>`. 위쪽 목록에서 시나리오(상태·사유)를 바꿔 본다.
 * 헤더의 행위는 실제 화면에 붙일 `QuotationHeaderActions` 그대로다.
 */
import { QueryClientProvider, useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { Link, useSearchParams } from 'react-router';
import { createApiClient } from '../../api/client';
import { createQueryClient } from '../../api/query';
import { ApiProvider } from '../../customer/api';
import { STATUS_LABEL } from '../../quotation-flow/actions';
import { quotationPath, revisionPath, useApi, type QuotationDetail, type QuotationRevisionDetail } from '../../quotation-flow/api';
import { QuotationHeaderActions } from '../../quotation-flow/QuotationActions';
import { RevisionHistory, StatusChip } from '../../quotation-flow/RevisionHistory';
import { LoadingBox } from '../../ui/states';
import { createFakeQuotationServer, type FakeQuotationServer, type QuotationViewerRole } from './fakeQuotationServer';

const servers: Partial<Record<QuotationViewerRole, FakeQuotationServer>> = {};
function serverFor(role: QuotationViewerRole): FakeQuotationServer {
  return (servers[role] ??= createFakeQuotationServer({ role }));
}

/** 시계 고정 — 이력의 `n일 전`이 현재 날짜에 흔들리지 않게 */
const FIXED_NOW = new Date('2026-11-29T03:00:00.000Z');

function Scenario({ id, rev, role }: { id: string; rev?: number; role: QuotationViewerRole }) {
  const api = useApi();
  const [, setSp] = useSearchParams();
  const detail = useQuery({ queryKey: ['quotations', id], queryFn: ({ signal }) => api.get<QuotationDetail>(quotationPath(id), { signal }) });
  const d = detail.data?.data;
  const revNo = rev ?? d?.latestRevisionNo;
  const revision = useQuery({
    queryKey: ['quotations', id, 'revision', revNo],
    enabled: revNo !== undefined,
    queryFn: ({ signal }) => api.get<QuotationRevisionDetail>(revisionPath(id, revNo!), { signal }),
  });
  const r = revision.data?.data;
  if (!d || !r) return <LoadingBox text="견적을 불러오고 있습니다…" />;
  return (
    <section className="p-card" aria-labelledby="devq-h" data-state-region="quote-header" style={{ padding: 16 }}>
      <div className="c-actions" style={{ flexWrap: 'wrap' }}>
        <h2 id="devq-h" style={{ fontSize: 16, margin: 0 }} data-slot="quote-title">
          {d.quoteNumber} 개정 {r.revisionNo}
        </h2>
        <StatusChip status={r.effectiveStatus} />
        <span className="p-spacer" />
        <QuotationHeaderActions
          revision={r}
          lineage={{ id: d.id, version: d.version }}
          opportunityId={d.opportunity.id}
          account={d.account}
          onChanged={(res) => {
            if (res.verb === 'revise') setSp({ role, q: id, rev: String(res.detail.latestRevisionNo) });
          }}
        />
      </div>
      <p className="p-hint" data-slot="quote-meta">
        고객사 {d.account.name} · 기회 {d.opportunity.opportunityNumber} {d.opportunity.name} · 유효기한 {r.validUntil} · 서버 상태 {STATUS_LABEL[r.status]}
      </p>
      <RevisionHistory lineageId={d.id} revisions={d.revisions} now={FIXED_NOW} />
    </section>
  );
}

const SCENARIOS: { id: string; label: string }[] = [
  { id: 'q-1', label: '승인대기(타인 제출)' },
  { id: 'q-2', label: '승인대기(본인 제출)' },
  { id: 'q-3', label: '작성중' },
  { id: 'q-4', label: '작성중(유효기한 경과)' },
  { id: 'q-10', label: '작성중(비활성 품목)' },
  { id: 'q-5', label: '승인됨' },
  { id: 'q-6', label: '승인됨(발송 불가 단계)' },
  { id: 'q-7', label: '발송됨' },
  { id: 'q-8', label: '만료됨(승인대기 중 경과)' },
  { id: 'q-9', label: '철회됨' },
];

export function DevQuotationFlowApp() {
  const [sp] = useSearchParams();
  const role: QuotationViewerRole = sp.get('role') === 'manager' ? 'manager' : 'rep';
  const id = sp.get('q') ?? 'q-1';
  const rev = sp.get('rev') ? Number(sp.get('rev')) : undefined;
  const env = useMemo(() => {
    const server = serverFor(role);
    const client = createQueryClient();
    client.setDefaultOptions({ queries: { retry: false, staleTime: 0 } });
    return { api: createApiClient({ fetch: server.fetch, getCsrfToken: () => 'dev-csrf' }), client };
  }, [role]);
  const href = (over: Record<string, string>) => `?${new URLSearchParams({ role, q: id, ...(rev ? { rev: String(rev) } : {}), ...over }).toString()}`;
  return (
    <div className="c-page" data-dev-quotation="">
      <section className="p-card" aria-labelledby="devq-top" style={{ padding: 16 }}>
        <h1 id="devq-top" style={{ fontSize: 16, margin: 0 }}>
          견적 전이 예시 (개발 전용)
        </h1>
        <p className="p-hint">
          보는 사람:{' '}
          {(['rep', 'manager'] as const).map((r) => (
            <span key={r}>
              {r === role ? <strong>{r === 'rep' ? '영업 담당자' : '영업 관리자'}</strong> : <Link className="p-link" to={href({ role: r })} replace>{r === 'rep' ? '영업 담당자' : '영업 관리자'}</Link>}{' '}
            </span>
          ))}
        </p>
        <nav aria-label="시나리오" className="c-actions" style={{ flexWrap: 'wrap' }}>
          {SCENARIOS.map((s) => (
            <Link key={s.id} className={s.id === id ? 'p-btn primary' : 'p-btn'} to={href({ q: s.id, rev: '' })} replace aria-current={s.id === id ? 'page' : undefined}>
              {s.label}
            </Link>
          ))}
        </nav>
      </section>
      <QueryClientProvider client={env.client}>
        <ApiProvider value={env.api}>
          <Scenario key={`${role}-${id}`} id={id} rev={rev} role={role} />
        </ApiProvider>
      </QueryClientProvider>
    </div>
  );
}
