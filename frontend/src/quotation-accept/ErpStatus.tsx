/**
 * ERP 요청 상태 표시 (screen-spec §7.4, user-flows 흐름 3 행 13·예외 표, V6-FE-c) — 견적·영업기회 응답의 `integration` 요약을 받아 그리는 순수 컴포넌트.
 *
 *   칩(견적 상태 옆)  대기 `ERP 요청 대기`(주황 글자) · 처리중 `ERP 처리중`(파랑 tint) · 성공 `ERP 성공`(청록) + 외부 주문 참조, Mock이면 `모의 주문` 병기
 *                   · 재시도 대기 `ERP 재시도 대기`(주황 글자) · 조치 필요 `ERP 조치 필요`(살구색 칩). `integration`이 null이면 아무것도 그리지 않는다(수락 전).
 *   안내           재시도 대기 `자동으로 다시 시도합니다.`(칩 옆 글자) · 조치 필요 → `ErpActionBanner`(핵심 필드 아래)
 *   링크           칩은 연동 운영 권한(`integration.read`)이 있을 때만 `ERP 연동 요청` 화면으로 가는 링크다(`canOpenIntegration`). 없으면 글자 칩(영업 담당자는 요약만 본다).
 * 값은 서버가 준 것만 쓴다 — 상태를 화면에서 추측하지 않는다. `요청 참조`는 견적 번호 + 개정 번호(PM 결정) — 호출부가 `requestRef`로 넘긴다. 링크는 요약의 `requestId`로 그 요청을 연다.
 */
import { Link } from 'react-router';
import { useCurrentUser } from '../auth/UserContext';
import { PERM } from '../auth/user';
import { integrationRequestPath } from '../integration/api';
import type { IntegrationStatus, IntegrationSummary } from './api';

/** 연동 요청 화면 목록 경로(요청 id를 모를 때). 요약에 `requestId`가 있으면 `integrationRequestPath(id)`로 그 요청의 서랍을 연다 */
export const INTEGRATION_PATH = '/admin/integrations';

/**
 * 조치 사유 코드별 사용자에게 보일 한 줄 — integration-contract §5.0 표(v1.0.14). 영업 담당자는 이 요약과 문의 안내만 본다(§7.4).
 * 표에 없는 코드는 일반 문구 + 코드 병기.
 */
export const ACTION_SUMMARY: Readonly<Record<string, string>> = {
  UNMAPPED_CUSTOMER: 'ERP에서 이 고객을 찾을 수 없습니다.',
  UNMAPPED_ITEM: 'ERP에서 견적 품목을 찾을 수 없습니다.',
  UOM_MISMATCH: '견적의 판매 단위와 ERP 품목 단위가 일치하지 않습니다.',
  AMOUNT_MISMATCH: 'ERP가 계산한 금액이 고객 수락 견적과 일치하지 않습니다.',
  REJECTED: 'ERP가 수주 요청을 거부했습니다.',
  RETRY_EXHAUSTED: '자동 재시도 3회 후에도 ERP 수주 처리를 완료하지 못했습니다.',
};
export const GENERIC_ACTION = '수주 요청에 조치가 필요합니다.';

/** 조치 사유 한 줄(알 수 없는 코드는 일반 문구 + 코드) */
export function actionSummaryOf(code: string): string {
  return ACTION_SUMMARY[code] ?? `${GENERIC_ACTION} (${code})`;
}

export const ERP_TEXT = {
  chip: { PENDING: 'ERP 요청 대기', PROCESSING: 'ERP 처리중', SUCCEEDED: 'ERP 성공', RETRYABLE_FAILURE: 'ERP 재시도 대기', ACTION_REQUIRED: 'ERP 조치 필요' } satisfies Record<
    IntegrationStatus,
    string
  >,
  mock: '모의 주문',
  orderRef: '외부 주문 참조',
  retry: '자동으로 다시 시도합니다.',
  banner: 'ERP 수주 요청에 조치가 필요합니다. 수락과 성공 처리는 유지됩니다.',
  actionReason: '조치 사유',
  contactOperator: '연동 운영자에게 문의해주세요.',
  openLabel: 'ERP 연동 요청 화면에서 확인',
} as const;

/** 칩 모양 — 색만으로 구분하지 않는다(글자가 상태를 말한다). 스킬 칩 클래스를 그대로 쓴다 */
const CHIP_CLASS: Record<IntegrationStatus, string> = {
  PENDING: 'p-st wait',
  PROCESSING: 'p-st doing',
  SUCCEEDED: 'p-st priority',
  RETRYABLE_FAILURE: 'p-st wait',
  ACTION_REQUIRED: 'p-chip check',
};

/** 연동 운영 권한이 있는가(링크 활성 조건). 호출부가 `canOpenIntegration`을 직접 줄 수도 있다 */
export function useCanOpenIntegration(): boolean {
  return useCurrentUser().permissions.includes(PERM.integrationRead);
}

export interface ErpStatusChipProps {
  integration: IntegrationSummary | null | undefined;
  /** 연동 요청 화면으로 가는 링크 활성(연동 운영 권한). 없으면 글자 칩 */
  canOpenIntegration?: boolean;
}

export function ErpStatusChip({ integration, canOpenIntegration = false }: ErpStatusChipProps) {
  if (!integration) return null;
  const { status } = integration;
  const label = ERP_TEXT.chip[status];
  const chip = (
    <span className={CHIP_CLASS[status]} data-chip="erp" data-erp-status={status}>
      {status === 'ACTION_REQUIRED' && <span aria-hidden="true">⚠ </span>}
      {label}
    </span>
  );
  return (
    <span className="c-erp-status" data-slot="erp-status">
      {canOpenIntegration ? (
        <Link className="c-erp-link" to={integrationRequestPath(integration.requestId)} aria-label={`${label} — ${ERP_TEXT.openLabel}`} data-slot="erp-link">
          {chip}
        </Link>
      ) : (
        chip
      )}
      {status === 'SUCCEEDED' && integration.externalOrderRef && (
        <span className="c-erp-ref" data-slot="erp-order-ref">
          {integration.externalOrderRef}
        </span>
      )}
      {status === 'SUCCEEDED' && integration.isMock && (
        <span className="p-chip gray" data-chip="mock">
          {ERP_TEXT.mock}
        </span>
      )}
      {status === 'RETRYABLE_FAILURE' && (
        <span className="p-hint" data-slot="erp-retry-note">
          {ERP_TEXT.retry}
        </span>
      )}
    </span>
  );
}

export interface ErpActionBannerProps {
  integration: IntegrationSummary | null | undefined;
  canOpenIntegration?: boolean;
  /** 요청 참조(호출부가 아는 값 — 요약에는 없다). 있으면 `(요청 참조 …)`로 붙는다 */
  requestRef?: string | null;
}

/** 조치 필요일 때만: 견적 화면 핵심 필드 아래 배너. 영업 담당자는 요약(조치 사유 코드)만 본다 */
export function ErpActionBanner({ integration, canOpenIntegration = false, requestRef }: ErpActionBannerProps) {
  if (integration?.status !== 'ACTION_REQUIRED') return null;
  return (
    <div className="p-banner-err c-form-banner" role="status" data-slot="erp-action-banner" data-erp-status="ACTION_REQUIRED">
      <span className="c-ico-danger" aria-hidden="true">
        ⚠
      </span>
      <div className="c-err-text c-banner-body">
        <span>
          {ERP_TEXT.banner}
          {requestRef ? ` (요청 참조 ${requestRef})` : ''}
        </span>
        {integration.actionCode && (
          <span data-slot="erp-action-code">
            {ERP_TEXT.actionReason}: {actionSummaryOf(integration.actionCode)}
          </span>
        )}
        {!canOpenIntegration && <span data-slot="erp-contact">{ERP_TEXT.contactOperator}</span>}
      </div>
      <span className="p-spacer" />
      {canOpenIntegration && (
        <span className="c-banner-actions">
          <Link className="p-btn" to={integrationRequestPath(integration.requestId)} data-action="open-integration">
            {ERP_TEXT.openLabel}
          </Link>
        </span>
      )}
    </div>
  );
}
