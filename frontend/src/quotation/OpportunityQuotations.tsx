/**
 * 영업기회 상세 안의 견적 묶음 (V6-FE-a, screen-spec §5): `견적 n` 탭(계보 1개와 개정 목록) · 관련 패널의 견적 요약 · `＋ 견적 작성` 연결.
 * 영업기회당 견적 계보는 하나다(`SECOND_QUOTATION_LINEAGE`). 이 묶음은 영업기회 단건의 `relatedCounts.quotations`가 숫자일 때만 그린다 — null이면(견적 모듈 전·읽기 권한 없음) 탭도 패널도 없다.
 * 새 견적 버튼은 영업기회 단건 `availableActions`의 `create-quotation`으로만 그린다(없으면 그리지 않고, 비활성이면 사유 + `기존 견적 열기`).
 */
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { listQuery } from '../api/query';
import { describeReason } from '../api/errorCatalog';
import { useCompanySettings } from '../auth/UserContext';
import { DASH, dayIn } from '../customer/lists';
import { OpenLink, RelatedSection } from '../detail/parts';
import type { AvailableAction } from '../detail/actions';
import type { ListPage } from '../list/useListQuery';
import { ErrorContent, LoadingBox, stateAttrs } from '../ui/states';
import { QUOTATION_RESOURCE, revisionListQuery, quotationHref, useApi, type QuotationItem } from './api';
import { QuotationStatusChip, amountText } from './lists';
import { ErpStatusChip, useCanOpenIntegration } from '../quotation-accept/ErpStatus';
import type { IntegrationSummary } from '../api/generated';

export function useOpportunityQuotation(opportunityId: string, enabled: boolean) {
  const api = useApi();
  return useQuery({
    ...listQuery<ListPage<QuotationItem>>(api, QUOTATION_RESOURCE, { page: 1, pageSize: 5, sort: '-updatedAt', filters: { opportunityId } }),
    enabled,
    select: (r) => r.data.items[0] ?? null,
  });
}

/** `create-quotation` 행위 → 새 견적 버튼의 상태. 항목이 없으면 null(버튼을 그리지 않는다) */
export function createState(actions: readonly AvailableAction[]): { enabled: boolean; reason: string | null } | null {
  const a = actions.find((x) => x.action === 'create-quotation');
  if (!a) return null;
  return a.enabled ? { enabled: true, reason: null } : { enabled: false, reason: describeReason(a.reasonCode) };
}

export function CreateQuotationButton({ onCreate, label = '＋ 견적 작성' }: { onCreate: () => void; label?: string }) {
  return (
    <button className="p-link" type="button" onClick={onCreate} data-action="create-quotation" data-focus-key="create-quotation">
      {label}
    </button>
  );
}

/** 관련 패널의 견적 요약 */
export function OpportunityQuotationPanel({ opportunityId, count, actions, onCreate, integration }: { opportunityId: string; count: number; actions: readonly AvailableAction[]; onCreate: () => void; integration?: IntegrationSummary | null }) {
  const canOpenIntegration = useCanOpenIntegration();
  const q = useOpportunityQuotation(opportunityId, true);
  const lineage = q.data ?? null;
  const create = createState(actions);
  return (
    <RelatedSection
      id="r-quote"
      title="견적"
      count={count}
      action={lineage ? <OpenLink to={quotationHref(lineage.id)} label={`${lineage.quoteNumber} 열기`} /> : create?.enabled ? <CreateQuotationButton onCreate={onCreate} /> : undefined}
    >
      <div data-slot="related-quotation">
        {q.isPending ? (
          <p className="p-hint">견적을 불러오고 있습니다…</p>
        ) : q.isError ? (
          <p className="p-hint err">
            견적을 불러오지 못했습니다.{' '}
            <button className="p-link" type="button" onClick={() => void q.refetch()}>
              다시 시도
            </button>
          </p>
        ) : lineage ? (
          <>
            <Link className="p-link" to={quotationHref(lineage.id)} data-slot="related-quotation-link">
              {lineage.quoteNumber}
            </Link>{' '}
            <span className="p-hint">개정 {lineage.latestRevisionNo}</span> <QuotationStatusChip status={lineage.effectiveStatus} />{' '}
            <ErpStatusChip integration={integration} canOpenIntegration={canOpenIntegration} />
            <p className="p-hint">
              공급가액 {amountText(lineage.latestSubtotal, lineage.currency)} · 합계 {amountText(lineage.latestGrandTotal, lineage.currency)} · 유효 기한 {lineage.validUntil}
            </p>
          </>
        ) : (
          <p className="p-hint">작성된 견적이 없습니다.</p>
        )}
      </div>
    </RelatedSection>
  );
}

/** `견적 n` 탭 — 계보 1개와 개정 목록 */
export function OpportunityQuotationTab({ opportunityId, actions, onCreate }: { opportunityId: string; actions: readonly AvailableAction[]; onCreate: () => void }) {
  const api = useApi();
  const tz = useCompanySettings()?.timezone;
  const q = useOpportunityQuotation(opportunityId, true);
  const lineage = q.data ?? null;
  const revs = useQuery({ ...revisionListQuery(api, lineage?.id ?? ''), enabled: !!lineage });
  const create = createState(actions);

  if (q.isPending) {
    return (
      <div {...stateAttrs('loading', 'opportunity-quotations')}>
        <LoadingBox text="견적을 불러오고 있습니다…" />
      </div>
    );
  }
  if (q.isError) {
    return (
      <div {...stateAttrs('error', 'opportunity-quotations')}>
        <ErrorContent error={q.error} title="견적을 불러오지 못했습니다." onRetry={() => void q.refetch()} />
      </div>
    );
  }
  if (!lineage) {
    return (
      <section className="p-card" aria-label="견적" {...stateAttrs('empty', 'opportunity-quotations')}>
        <div className="p-empty">
          <b>작성된 견적이 없습니다.</b>
          {create?.enabled && <CreateQuotationButton onCreate={onCreate} />}
          {create && !create.enabled && <span className="p-hint">{create.reason}</span>}
        </div>
      </section>
    );
  }
  return (
    <section className="p-card" aria-labelledby="oq-h" data-state-region="opportunity-quotations">
      <div className="p-card-h">
        <h2 id="oq-h">
          {lineage.quoteNumber} <QuotationStatusChip status={lineage.effectiveStatus} />
        </h2>
        <span className="c-spacer" />
        <Link className="p-link" to={quotationHref(lineage.id)} data-action="open-quotation">
          견적 열기
        </Link>
      </div>
      {create && !create.enabled && (
        <p className="p-hint c-qro" data-slot="create-blocked">
          {create.reason}{' '}
          <Link className="p-link" to={quotationHref(lineage.id)}>
            기존 견적 열기
          </Link>
        </p>
      )}
      {revs.isPending ? (
        <LoadingBox text="개정 목록을 불러오고 있습니다…" />
      ) : revs.isError ? (
        <ErrorContent error={revs.error} title="개정 목록을 불러오지 못했습니다." onRetry={() => void revs.refetch()} />
      ) : (
        <div className="c-qlines-wrap c-qlines-ro">
          <table className="c-qlines c-qrevs" data-slot="revision-table">
            <caption className="c-sr">견적 개정 목록</caption>
            <thead>
              <tr>
                <th scope="col">개정</th>
                <th scope="col">상태</th>
                <th scope="col">작성일</th>
                <th scope="col">유효 기한</th>
                <th scope="col" className="c-qnum">
                  공급가액
                </th>
                <th scope="col" className="c-qnum">
                  합계
                </th>
                <th scope="col" />
              </tr>
            </thead>
            <tbody>
              {revs.data.data.items.map((r) => (
                <tr key={r.id} data-revision={r.revisionNo}>
                  <td>개정 {r.revisionNo}</td>
                  <td>
                    <QuotationStatusChip status={r.effectiveStatus} />
                  </td>
                  <td>{r.createdAt ? dayIn(r.createdAt, tz) : DASH}</td>
                  <td>{r.validUntil}</td>
                  <td className="c-qnum">{amountText(r.subtotal, revs.data.data.currency)}</td>
                  <td className="c-qnum">{amountText(r.grandTotal, revs.data.data.currency)}</td>
                  <td>
                    <Link className="p-link" to={quotationHref(lineage.id, { rev: r.isLatest ? null : r.revisionNo })} aria-label={`개정 ${r.revisionNo} 열기`}>
                      열기
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
