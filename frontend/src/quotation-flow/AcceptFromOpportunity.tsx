/**
 * 영업기회 헤더의 `고객 수락 기록` (screen-spec §5 · user-flows 흐름 3 `기회 화면에서 수락 기록`, V6-FE-b 연결).
 * 서버 영업기회 `availableActions`의 `acceptLatestQuotation`이 열어 준다. 대상 개정 참조가 응답에 없어 유일한 계보의 최신 개정을 찾고(`findLatestRevisionRef`)
 * 개정 단건을 읽은 뒤 견적 화면과 **같은 모달·같은 명령**(`AcceptModal`)에 넘긴다. 읽는 동안은 아무것도 그리지 않고, 읽기에 실패하거나 견적이 없으면 토스트로 알리고 닫는다.
 * 모달을 연 뒤 상태가 바뀌었으면 서버 거부는 모달 안에 표시된다(모달이 처리).
 */
import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { describeError } from '../api/errorCatalog';
import { AcceptModal } from '../quotation-accept/AcceptModal';
import { findLatestRevisionRef, getRevision } from '../quotation-accept/api';
import type { QuotationRevisionDetail } from '../quotation-accept/api';
import type { FocusTarget } from '../ui/focus';
import { useToast } from '../ui/toast';
import { useApi } from './api';

export function AcceptFromOpportunity({ opportunity, onClose, onDone, returnFocus }: { opportunity: { id: string; account: { id: string; name: string } }; onClose: () => void; onDone: (accepted: QuotationRevisionDetail) => void; returnFocus?: FocusTarget | null }) {
  const api = useApi();
  const toast = useToast();
  const q = useQuery({
    queryKey: ['quotations', 'accept-target', opportunity.id],
    staleTime: 0,
    gcTime: 0,
    queryFn: async ({ signal }) => {
      const ref = await findLatestRevisionRef(api, opportunity.id, signal);
      if (!ref) return null;
      return { quotationId: ref.quotationId, revision: (await getRevision(api, ref.quotationId, ref.revisionNo, signal)).data };
    },
  });
  const failed = q.isError || (q.isSuccess && q.data === null);
  useEffect(() => {
    if (!failed) return;
    toast(q.isError ? describeError(q.error).message : '수락할 견적이 없습니다.', { tone: 'error' });
    onClose();
    // 토스트·닫기는 한 번만
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [failed]);
  if (!q.data) return null;
  return <AcceptModal quotationId={q.data.quotationId} account={opportunity.account} revision={q.data.revision} returnFocus={returnFocus} onClose={onClose} onDone={onDone} />;
}
