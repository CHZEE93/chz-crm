/**
 * 소유자 이관 모달 (screen-spec §6, V1-FE-b) — 고객사·담당자 상세 `⋯` → `소유자 이관`(`availableActions`의 `transfer`가 있을 때만).
 *
 *   새 소유자*  구성원 조회(`assignable-members`)로 고른다. 현재 소유자는 선택지에서 뺀다. 이름 · 역할을 함께 보인다.
 *   요청        `POST …/actions/transfer` `{ ownerUserId }` + If-Match(지금 보는 상세의 version) + 새 멱등 키. 계약에 사유 필드는 없다(`TransferIn`).
 *   오류        412 `최신 내용 불러오기`(상세를 다시 읽고 다음 제출부터 새 버전) · 409 `INACTIVE_ASSIGNEE`(비활성 사용자 — 필드 아래) · 403 등은 모달 배너(FE-03e 공통).
 *   성공        토스트 + 조회 캐시 무효화 → 호출부가 모달을 내리고 초점을 돌린다. 이관 뒤 내 접근 수준이 SUMMARY가 되면 상세가 요약 보기로 바뀐다(호출부).
 * 업무 전이라 `되돌리기`는 없다. 상태 영역: `owner-select`(구성원 조회: loading·error·ready).
 */
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ModalForm, useAppForm } from '../forms';
import type { TransferIn } from '../api/generated';
import { LookupSelect, memberLabel, useAssignableMembers } from '../lookups';
import type { FocusTarget } from '../ui/focus';
import { useToast } from '../ui/toast';
import { opportunityPath, type OpportunityDetail } from '../opportunity/api';
import { accountPath, contactPath, useApi, type AccountDetail, type ContactDetail } from './api';

/** Lead(V2-FE)도 같은 모달·같은 본문(`{ ownerUserId }`)을 쓴다 — 경로만 `/leads/{id}/actions/transfer`. 이름은 회사명이라 호출부가 `name`으로 넘긴다 */
export interface LeadTransferTarget {
  id: string;
  version: number;
  name: string;
  owner: { id: string; name: string | null };
}
export type TransferTarget =
  | { kind: 'account'; detail: AccountDetail }
  | { kind: 'contact'; detail: ContactDetail }
  | { kind: 'opportunity'; detail: OpportunityDetail }
  | { kind: 'lead'; detail: LeadTransferTarget };

const leadActionPath = (id: string) => `/leads/${encodeURIComponent(id)}`;
const NOUN = { account: '고객사', contact: '담당자', opportunity: '영업기회', lead: 'Lead' } as const;
const RESOURCE = { account: 'accounts', contact: 'contacts', opportunity: 'opportunities', lead: 'leads' } as const;
const PATH = { account: accountPath, contact: contactPath, opportunity: opportunityPath, lead: leadActionPath } as const;

export const TRANSFER_TEXT = {
  title: (kind: TransferTarget['kind'], name: string) => `'${name}' ${NOUN[kind]}의 소유자를 이관합니다.`,
  label: '새 소유자',
  submit: '이관',
  pending: '이관 중…',
  done: (name: string, owner: string) => `${name}의 소유자를 ${owner}(으)로 이관했습니다.`,
  loading: '소유자 목록을 불러온 뒤 이관할 수 있습니다.',
  none: '이관할 수 있는 다른 구성원이 없습니다.',
} as const;

interface Props {
  target: TransferTarget;
  onClose: () => void;
  returnFocus?: FocusTarget | null;
  /** 성공 — 호출부가 모달을 내린다 */
  onDone?: (detail: Transferred) => void;
}

type Transferred = AccountDetail | ContactDetail | OpportunityDetail | { owner: { name: string | null } };

interface Values {
  ownerUserId: string;
}

export function TransferDialog({ target, onClose, returnFocus, onDone }: Props) {
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const members = useAssignableMembers(api);
  const { kind, detail } = target;
  const resource = RESOURCE[kind];
  const [version, setVersion] = useState(detail.version);

  const form = useAppForm<Values, Transferred>({
    defaultValues: { ownerUserId: '' },
    // 두 응답(AccountDetail·ContactDetail)에서 이 창이 읽는 것은 새 소유자 이름뿐이다 — `prepareAccountAction`·`prepareContactTransfer`와 같은 경로·본문
    prepare: (v) => api.prepareAction<Transferred>(`${PATH[kind](detail.id)}/actions/transfer`, { version }, { ownerUserId: v.ownerUserId } satisfies TransferIn),
    onSuccess: async (res) => {
      await Promise.all([qc.invalidateQueries({ queryKey: ['accounts'] }), qc.invalidateQueries({ queryKey: ['contacts'] }), qc.invalidateQueries({ queryKey: ['opportunities'] }), qc.invalidateQueries({ queryKey: ['leads'] })]);
      toast(TRANSFER_TEXT.done(detail.name, res.data.owner.name ?? ''));
      onDone?.(res.data);
    },
    // 412: 최신 상세를 다시 읽고 다음 제출부터 새 버전으로(고른 새 소유자는 그대로)
    onReload: async () => {
      await qc.refetchQueries({ queryKey: [resource, 'detail', detail.id], exact: true });
      const latest = qc.getQueryData<{ data: { version: number } }>([resource, 'detail', detail.id])?.data;
      if (latest) setVersion(latest.version);
    },
  });
  const others = members.data?.filter((m) => m.userId !== detail.owner.id) ?? [];
  const blockedReason = members.isPending || members.isError ? TRANSFER_TEXT.loading : others.length === 0 ? TRANSFER_TEXT.none : null;

  return (
    <ModalForm
      form={form}
      title={TRANSFER_TEXT.title(kind, detail.name)}
      submitLabel={TRANSFER_TEXT.submit}
      pendingLabel={TRANSFER_TEXT.pending}
      blockedReason={blockedReason}
      onClose={onClose}
      returnFocus={returnFocus}
      intro={
        <p className="c-transfer-current" data-slot="current-owner">
          현재 소유자: <b>{detail.owner.name ?? '—'}</b>
        </p>
      }
    >
      <LookupSelect
        name="ownerUserId"
        label={TRANSFER_TEXT.label}
        region="owner-select"
        noun="소유자 목록"
        required
        query={members}
        toOption={(m) => ({ value: m.userId, label: memberLabel(m) })}
        exclude={detail.owner.id}
        placeholder="구성원 선택"
        autoFocus
      />
    </ModalForm>
  );
}
