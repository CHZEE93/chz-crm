/**
 * 연동 요청 서랍 (V7-FE, screen-spec §9.3) — 목록 행을 누르면 오른쪽에서 여는 480 서랍(FE-03d `Drawer`). 영역 이름 `integration-detail`.
 *
 *   머리   요청 ID · 상태 칩(ErpStatusChip — 견적 화면과 같은 이름·표현)
 *   배너   조치 필요·재시도 대기: 오류 요약(서버 actionMessage) + 할 일(actionGuidance) + 시도 횟수 + 마지막 시도 시각 + 요청 참조 (+ 서버가 준 세부 항목)
 *   본문   요약(견적·고객·금액·외부 참조·모의 주문·다음 시도) → 시도 이력 → 품목 매핑 표(문제 품목에 `매핑 등록`/`매핑 정정`, 고객 매핑 한 줄)
 *   푸터   `재시도`(availableActions.retry — 항목이 없으면 버튼 없음, enabled:false면 비활성 + 사유)
 * 견적 본문·수락 증빙·영업 메모로 가는 링크는 두지 않는다(§9.3 [DE G 보완]). 시각은 서버 값을 기업 시간대로 표기만 한다.
 */
import { useQuery } from '@tanstack/react-query';
import { describeReason } from '../api/errorCatalog';
import { formatMoney } from '../api/decimal';
import { detailQuery } from '../api/query';
import { stampIn } from '../activity/time';
import { useCompanySettings } from '../auth/UserContext';
import { Defs } from '../customer/detailParts';
import { Drawer } from '../detail/Drawer';
import { ErpStatusChip } from '../quotation-accept/ErpStatus';
import { ErrorContent, LoadingBox, stateAttrs } from '../ui/states';
import {
  ACTION_CODE_LABEL,
  DASH,
  INTEGRATION_RESOURCE,
  INTEGRATION_TEXT,
  REGION_DRAWER,
  RESULT_LABEL,
  TRIGGER_LABEL,
  findAction,
  lastAttempt,
  useApi,
  type IntegrationRequestDetail,
  type IntegrationRequestItem,
} from './api';
import type { MappingTarget } from './dialogs';

type Line = IntegrationRequestDetail['lines'][number];

const amount = (v: string, currency: string) => `${formatMoney(v, currency)}${currency === 'KRW' ? '원' : ` ${currency}`}`;

/** 한 행의 문제 표시 — 서버 조치 항목(actionDetail.items)의 행 항목, 없으면 매핑이 비었는지로 */
function lineProblem(d: IntegrationRequestDetail, line: Line): string | null {
  const hit = d.actionDetail?.items.find((i) => i.target === 'LINE' && i.lineNo === line.lineNo);
  if (hit) return hit.message ?? ACTION_CODE_LABEL[hit.code];
  return null;
}

export interface IntegrationDrawerProps {
  /** 목록 항목(서랍이 먼저 그릴 값 — 목록에서 열었으면) */
  item?: IntegrationRequestItem;
  id: string;
  onClose: () => void;
  onRetry: (d: IntegrationRequestDetail) => void;
  onMapping: (d: IntegrationRequestDetail, target: MappingTarget) => void;
}

export function IntegrationDrawer({ item, id, onClose, onRetry, onMapping }: IntegrationDrawerProps) {
  const api = useApi();
  const tz = useCompanySettings()?.timezone;
  const q = useQuery(detailQuery<IntegrationRequestDetail>(api, INTEGRATION_RESOURCE, id));
  const d = q.data?.data;
  const head = d ?? item;
  const retry = findAction(d, 'retry');
  const mapping = findAction(d, 'update-mappings');
  const canMap = !!mapping?.enabled;
  const last = d ? lastAttempt(d) : null;

  return (
    <Drawer
      title={`요청 ${id}`}
      status={
        head ? (
          <ErpStatusChip
            integration={{
              status: head.status,
              actionCode: head.actionCode,
              externalOrderRef: null,
              isMock: false,
            }}
          />
        ) : undefined
      }
      region={REGION_DRAWER}
      onClose={onClose}
      footer={
        <>
          {retry && !retry.enabled && (
            <span className="p-hint" id="integration-retry-reason" data-slot="retry-reason">
              {describeReason(retry.reasonCode)}
            </span>
          )}
          {retry && (
            <button
              className="p-btn strong"
              type="button"
              disabled={!retry.enabled}
              aria-describedby={!retry.enabled ? 'integration-retry-reason' : undefined}
              onClick={() => d && onRetry(d)}
              data-action="retry"
            >
              재시도
            </button>
          )}
          <button className="p-btn ghost" type="button" onClick={onClose} data-action="drawer-dismiss">
            닫기
          </button>
        </>
      }
    >
      <div {...stateAttrs(q.isError && !q.data ? 'error' : !d ? 'loading' : undefined, `${REGION_DRAWER}-load`)}>
        {q.isError && !q.data && <ErrorContent error={q.error} title="연동 요청을 불러오지 못했습니다." onRetry={() => void q.refetch()} />}
        {!d && !q.isError && <LoadingBox text="연동 요청을 불러오는 중입니다." />}
      </div>
      {d && (
        <div className="c-tablewrap" data-slot="integration-body">
          <div data-slot="integration-summary" id="integration-summary">
            <Banner d={d} lastAt={last ? (last.finishedAt ?? last.startedAt) : null} tz={tz} />
            <Defs
              items={[
                { label: '요청 ID', value: d.id },
                {
                  label: '견적',
                  value: `${d.quotation.quoteNumber} 개정 ${d.quotation.revisionNo}`,
                },
                {
                  label: '고객사',
                  value: `${d.customer.name} (${d.customer.accountNumber})`,
                },
                { label: '합계', value: amount(d.grandTotal, d.currency) },
                {
                  label: '외부 주문 참조',
                  value: d.externalOrderRef ? (
                    <span data-slot="order-ref">
                      {d.externalOrderRef}{' '}
                      {d.isMock && (
                        <span className="p-chip gray" data-chip="mock">
                          모의 주문
                        </span>
                      )}
                    </span>
                  ) : d.isMock ? (
                    <span className="p-chip gray" data-chip="mock">
                      모의 주문
                    </span>
                  ) : null,
                },
                {
                  label: '자동 시도',
                  value: `${d.autoAttempts} / ${d.maxAutoRetries}회`,
                },
                ...(d.nextAttemptAt
                  ? [
                      {
                        label: '다음 시도',
                        value: stampIn(d.nextAttemptAt, tz),
                      },
                    ]
                  : []),
                ...(d.claimExpiresAt
                  ? [
                      {
                        label: '점유 만료',
                        value: stampIn(d.claimExpiresAt, tz),
                      },
                    ]
                  : []),
                { label: '요청 시각', value: stampIn(d.createdAt, tz) },
              ]}
            />
          </div>
          <Attempts d={d} tz={tz} />
          <MappingTable d={d} canMap={canMap} reason={mapping && !mapping.enabled ? describeReason(mapping.reasonCode) : null} onMapping={(t) => onMapping(d, t)} />
        </div>
      )}
    </Drawer>
  );
}

function Banner({ d, lastAt, tz }: { d: IntegrationRequestDetail; lastAt: string | null; tz?: string }) {
  if (d.status === 'ACTION_REQUIRED') {
    return (
      <div className="p-banner-err c-form-banner" role="status" data-slot="integration-banner" data-erp-status="ACTION_REQUIRED">
        <span className="c-ico-danger" aria-hidden="true">
          ⚠
        </span>
        <div className="c-err-text c-banner-body">
          <span data-slot="action-message">{d.actionMessage ?? INTEGRATION_TEXT.genericAction}</span>
          {d.actionGuidance && <span data-slot="action-guidance">{d.actionGuidance}</span>}
          {d.actionDetail?.items.map((i, n) => (
            <span key={n} data-slot="action-item">
              {i.target === 'CUSTOMER' ? '고객' : `행 ${i.lineNo ?? ''}`}: {i.message ?? ACTION_CODE_LABEL[i.code]}
            </span>
          ))}
          {d.actionDetail?.message && <span>{d.actionDetail.message}</span>}
          <span data-slot="banner-meta">
            시도 {d.attempts.length}회{lastAt ? ` · 마지막 시도 ${stampIn(lastAt, tz)}` : ''} · 요청 참조 {d.id}
          </span>
        </div>
      </div>
    );
  }
  if (d.status === 'RETRYABLE_FAILURE') {
    return (
      <p className="p-hint" data-slot="retry-note">
        {INTEGRATION_TEXT.autoRetry}
        {d.nextAttemptAt ? ` 다음 시도 ${stampIn(d.nextAttemptAt, tz)}` : ''}
      </p>
    );
  }
  return null;
}

function Attempts({ d, tz }: { d: IntegrationRequestDetail; tz?: string }) {
  return (
    <section aria-label="시도 이력" data-slot="attempts">
      <h3 className="c-sec-h">시도 이력</h3>
      {d.attempts.length === 0 ? (
        <p className="p-hint">아직 시도한 기록이 없습니다.</p>
      ) : (
        <div className="c-tablewrap">
          <table className="p-table" aria-label="시도 이력">
            <thead>
              <tr>
                <th scope="col">번호</th>
                <th scope="col">구분</th>
                <th scope="col">시작</th>
                <th scope="col">결과</th>
              </tr>
            </thead>
            <tbody>
              {[...d.attempts]
                .sort((a, b) => b.attemptNo - a.attemptNo)
                .map((a) => (
                  <tr key={a.attemptNo} data-attempt={a.attemptNo}>
                    <td>{a.attemptNo}</td>
                    <td>{TRIGGER_LABEL[a.trigger]}</td>
                    <td>{stampIn(a.startedAt, tz)}</td>
                    <td>
                      {a.result ? RESULT_LABEL[a.result] : '진행 중'}
                      {a.actionCode && <span className="p-hint"> {ACTION_CODE_LABEL[a.actionCode]}</span>}
                      {a.error && <span className="p-hint"> {a.error}</span>}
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

function MappingTable({ d, canMap, reason, onMapping }: { d: IntegrationRequestDetail; canMap: boolean; reason: string | null; onMapping: (t: MappingTarget) => void }) {
  const custProblem = d.actionDetail?.items.find((i) => i.target === 'CUSTOMER');
  const custMapped = !!d.customerMapping.erpCustomerId;
  return (
    <section aria-label="매핑" data-slot="mapping">
      <h3 className="c-sec-h">매핑</h3>
      {reason && (
        <p className="p-hint" data-slot="mapping-reason">
          {reason}
        </p>
      )}
      <p className="p-hint">{INTEGRATION_TEXT.mappingNote}</p>
      <p data-slot="customer-mapping">
        <span>
          고객 매핑: {custMapped ? d.customerMapping.erpCustomerId : '미매핑'}
          {custProblem && <span className="p-hint"> {custProblem.message ?? ACTION_CODE_LABEL[custProblem.code]}</span>}
        </span>{' '}
        {canMap && (
          <button className="p-btn" type="button" onClick={() => onMapping({ kind: 'customer' })} data-action="map-customer" data-focus-key="map-customer">
            {custMapped ? '매핑 정정' : '매핑 등록'}
          </button>
        )}
      </p>
      <div className="c-tablewrap">
        <table className="p-table" aria-label="품목 매핑">
          <thead>
            <tr>
              <th scope="col">품목</th>
              <th scope="col">계약 단위</th>
              <th scope="col">대상 Item</th>
              <th scope="col">대상 단위</th>
              <th scope="col">문제</th>
              {canMap && (
                <th scope="col">
                  <span className="c-sr">매핑</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {d.lines.map((l) => {
              const problem = lineProblem(d, l);
              const mapped = !!l.mapping.erpItemId;
              return (
                <tr key={l.lineNo} data-line={l.lineNo} data-problem={problem ? '' : undefined}>
                  <td>
                    {l.productCode} {l.productName}
                  </td>
                  <td>{l.uomCode}</td>
                  <td>{l.mapping.erpItemId ?? DASH}</td>
                  <td>{l.mapping.erpUom ?? DASH}</td>
                  <td>{problem ?? DASH}</td>
                  {canMap && (
                    <td>
                      <button
                        className="p-btn"
                        type="button"
                        onClick={() => onMapping({ kind: 'line', line: l })}
                        data-action="map-line"
                        data-focus-key={`map-line-${l.lineNo}`}
                        aria-label={`${l.productCode} ${mapped ? '매핑 정정' : '매핑 등록'}`}
                      >
                        {mapped ? '매핑 정정' : '매핑 등록'}
                      </button>
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
