// @vitest-environment jsdom
/**
 * V6-FE-c 수락 증빙 카드·ERP 요청 상태 칩·조치 필요 배너·수락 바로가기 조회 — 순수 표시 컴포넌트와 조회 함수. 가짜 응답 계층(계약 ad6bcaa) — **실서버 대조 아님**.
 */
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { createApiClient } from '../src/api/client';
import { PERM } from '../src/auth/user';
import { UserProvider } from '../src/auth/UserContext';
import { OPPORTUNITY_ID, QUOTATION_ID, createFakeAcceptServer } from '../src/dev/quotation-accept/fakeAcceptServer';
import { AcceptanceEvidenceCard, ERP_TEXT, ErpActionBanner, ErpStatusChip, findLatestRevisionRef, useCanOpenIntegration, type IntegrationSummary, type QuotationRevisionDetail } from '../src/quotation-accept';
import { REP } from './helpers/acceptEnv';

afterEach(() => cleanup());

const summary = (o: Partial<IntegrationSummary> = {}): IntegrationSummary => ({ requestId: 'req-0001', status: 'PENDING', actionCode: null, externalOrderRef: null, isMock: false, ...o });
const withUser = (ui: React.ReactNode) => <UserProvider initialUser={REP}>{ui}</UserProvider>;
const inRouter = (ui: React.ReactNode) => render(<MemoryRouter>{ui}</MemoryRouter>);

describe('ERP 요청 상태 칩', () => {
  it.each([
    ['PENDING', 'ERP 요청 대기'],
    ['PROCESSING', 'ERP 처리중'],
    ['SUCCEEDED', 'ERP 성공'],
    ['RETRYABLE_FAILURE', 'ERP 재시도 대기'],
    ['ACTION_REQUIRED', 'ERP 조치 필요'],
  ] as const)('%s → `%s`', (status, text) => {
    inRouter(<ErpStatusChip integration={summary({ status })} />);
    const chip = document.querySelector('[data-chip="erp"]')!;
    expect(chip.textContent?.replace('⚠ ', '')).toBe(text);
    expect(chip.getAttribute('data-erp-status')).toBe(status);
  });

  it('integration이 null(수락 전)이면 아무것도 그리지 않는다', () => {
    const { container } = inRouter(<ErpStatusChip integration={null} />);
    expect(container.innerHTML).toBe('');
  });

  it('성공: 외부 주문 참조, Mock이면 `모의 주문` 병기 — 성공이 아니면 참조·모의 표시가 없다', () => {
    const { unmount } = inRouter(<ErpStatusChip integration={summary({ status: 'SUCCEEDED', externalOrderRef: 'SO-2026-0412', isMock: true })} />);
    expect(screen.getByText('SO-2026-0412')).toBeTruthy();
    expect(screen.getByText(ERP_TEXT.mock)).toBeTruthy();
    unmount();
    inRouter(<ErpStatusChip integration={summary({ status: 'SUCCEEDED', externalOrderRef: 'SO-1', isMock: false })} />);
    expect(screen.queryByText(ERP_TEXT.mock)).toBeNull();
    cleanup();
    inRouter(<ErpStatusChip integration={summary({ status: 'PENDING', externalOrderRef: 'SO-9', isMock: true })} />);
    expect(screen.queryByText('SO-9')).toBeNull();
    expect(screen.queryByText(ERP_TEXT.mock)).toBeNull();
  });

  it('재시도 대기만 `자동으로 다시 시도합니다.` 안내', () => {
    const { unmount } = inRouter(<ErpStatusChip integration={summary({ status: 'RETRYABLE_FAILURE' })} />);
    expect(screen.getByText(ERP_TEXT.retry)).toBeTruthy();
    unmount();
    inRouter(<ErpStatusChip integration={summary({ status: 'PENDING' })} />);
    expect(screen.queryByText(ERP_TEXT.retry)).toBeNull();
  });

  it('연동 운영 권한이 있을 때만 칩이 연동 요청 화면 링크 — 없으면 글자 칩(링크 없음)', () => {
    const { unmount } = inRouter(<ErpStatusChip integration={summary()} canOpenIntegration />);
    expect(screen.getByRole('link').getAttribute('href')).toBe('/admin/integrations?request=req-0001');
    unmount();
    inRouter(<ErpStatusChip integration={summary()} canOpenIntegration={false} />);
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('권한 훅: integration.read 가 있으면 true', () => {
    function Probe() {
      return <span data-testid="p">{String(useCanOpenIntegration())}</span>;
    }
    const { unmount } = render(
      <UserProvider initialUser={REP}>
        <Probe />
      </UserProvider>,
    );
    expect(screen.getByTestId('p').textContent).toBe('false');
    unmount();
    render(
      <UserProvider initialUser={{ ...REP, permissions: [...REP.permissions, PERM.integrationRead] }}>
        <Probe />
      </UserProvider>,
    );
    expect(screen.getByTestId('p').textContent).toBe('true');
  });
});

describe('ERP 조치 필요 배너', () => {
  it('조치 필요일 때만 — 문구·(요청 참조 …)·조치 사유 요약, 링크는 권한이 있을 때만', () => {
    const { unmount } = inRouter(<ErpActionBanner integration={summary({ status: 'ACTION_REQUIRED', actionCode: 'UNMAPPED_PRODUCT' })} requestRef="req-77" />);
    const banner = document.querySelector('[data-slot="erp-action-banner"]')!;
    expect(banner.textContent).toContain('ERP 수주 요청에 조치가 필요합니다. 수락과 성공 처리는 유지됩니다. (요청 참조 req-77)');
    expect(banner.textContent).toContain('수주 요청에 조치가 필요합니다. (UNMAPPED_PRODUCT)'); // 표에 없는 코드: 일반 문구 + 코드
    expect(banner.textContent).toContain('연동 운영자에게 문의해주세요.'); // 권한 없음 — 글자만 + 문의 안내
    expect(screen.queryByRole('link')).toBeNull();
    unmount();
    inRouter(<ErpActionBanner integration={summary({ status: 'ACTION_REQUIRED' })} canOpenIntegration />);
    expect(screen.getByRole('link').getAttribute('href')).toBe('/admin/integrations?request=req-0001');
    expect(document.querySelector('[data-slot="erp-action-banner"]')!.textContent).not.toContain('요청 참조');
  });

  it.each(['PENDING', 'PROCESSING', 'SUCCEEDED', 'RETRYABLE_FAILURE'] as const)('%s 이면 그리지 않는다. null도', (status) => {
    const { container } = inRouter(<ErpActionBanner integration={summary({ status })} />);
    expect(container.innerHTML).toBe('');
    cleanup();
    const again = inRouter(<ErpActionBanner integration={null} />);
    expect(again.container.innerHTML).toBe('');
  });
});

describe('수락 증빙 카드', () => {
  const accepted = {
    acceptedContact: { id: 'ct-1', name: '김도윤' },
    acceptanceChannel: 'OTHER',
    acceptanceChannelNote: '전화 승인',
    customerAcceptedAt: '2026-11-29T05:20:00.000Z',
    acceptedRecordedAt: '2026-11-29T06:00:00.000Z',
    acceptedRecordedBy: { id: 'u-eunsol', name: '지은솔' },
    acceptanceEvidenceRef: 'CNT-2026-114',
  } satisfies Partial<QuotationRevisionDetail>;

  it('권한 있음: 증빙 참조 문자열·담당자·채널(+사유)·수락 시각·기록 시각·기록자(기업 시간대)', () => {
    render(withUser(<AcceptanceEvidenceCard revision={accepted} timezone="Asia/Seoul" />));
    const card = document.querySelector('[data-slot="accept-evidence"]')!;
    expect(card.querySelector('[data-slot="evidence-ref"]')!.textContent).toBe('CNT-2026-114');
    expect(card.querySelector('[data-slot="evidence-ref"]')!.getAttribute('data-state')).toBe('value');
    expect(card.textContent).toContain('김도윤');
    expect(card.textContent).toContain('기타 — 전화 승인');
    expect(card.textContent).toContain('2026-11-29 14:20');
    expect(card.textContent).toContain('2026-11-29 15:00');
    expect(card.textContent).toContain('지은솔');
    expect(card.querySelector('a')).toBeNull(); // 증빙은 문자열 — 링크로 열지 않는다
  });

  it('권한 없음(값이 비어 옴): 증빙 자리에 `권한 없음` — 값을 채우지 않고 나머지는 그대로 보인다', () => {
    render(withUser(<AcceptanceEvidenceCard revision={{ ...accepted, acceptanceEvidenceRef: null }} timezone="Asia/Seoul" />));
    const ref = document.querySelector('[data-slot="evidence-ref"]')!;
    expect(ref.getAttribute('data-state')).toBe('no-permission');
    expect(ref.textContent).toContain('권한 없음');
    expect(document.body.textContent).not.toContain('CNT-2026-114');
    expect(document.body.textContent).toContain('김도윤');
  });

  it('수락되지 않은 개정(수락 필드가 비어 있음)에는 그리지 않는다', () => {
    const { container } = render(withUser(<AcceptanceEvidenceCard revision={{ acceptedContact: null, acceptanceChannel: null, acceptanceChannelNote: null, customerAcceptedAt: null, acceptedRecordedAt: null, acceptedRecordedBy: null, acceptanceEvidenceRef: null }} />));
    expect(container.innerHTML).toBe('');
  });
});

describe('수락 바로가기 조회', () => {
  it('영업기회의 견적 → 최신 개정 참조, 견적이 없으면 null (GET /quotations?opportunityId=)', async () => {
    const server = createFakeAcceptServer();
    const api = createApiClient({ fetch: server.fetch });
    await expect(findLatestRevisionRef(api, OPPORTUNITY_ID)).resolves.toEqual({ quotationId: QUOTATION_ID, revisionNo: 2, quoteNumber: 'Q-0098', effectiveStatus: 'SENT' });
    await expect(findLatestRevisionRef(api, 'op-none')).resolves.toBeNull();
  });
});
