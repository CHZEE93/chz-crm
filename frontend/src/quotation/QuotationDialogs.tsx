/**
 * 견적 다이얼로그 (V6-FE-a): 조건 수정 · 개정 만들기 · 신규 견적(영업기회에서).
 *
 *   조건 수정   유효 기한* · 고객 담당자 · 조건 문구 → `PATCH …/revisions/{revNo}`(**개정 version**으로 If-Match, 바뀐 필드만)
 *   개정 만들기  사유* → `POST …/actions/revise` `{ fromRevisionNo, reason }`(**계보 version**으로 If-Match + 새 멱등 키). 성공하면 새 개정으로 이동
 *   신규 견적   유효 기한* · 고객 담당자(비우면 서버가 영업기회의 고객 담당자를 쓴다) · 조건 문구 → `POST /quotations`. 성공하면 견적 문서 화면으로 이동(행은 거기서 편집)
 * 오류: 422 필드는 칸 아래, 412는 입력을 둔 채 `최신 내용 불러오기`, 409(`SECOND_QUOTATION_LINEAGE` 등)는 창 안 배너 + 다음 조치(기존 견적 열기).
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { listQuery } from '../api/query';
import type { ListPage } from '../list/useListQuery';
import { describeError } from '../api/errorCatalog';
import type { ContactRow } from '../customer/api';
import { eulReul } from '../customer/text';
import { DateField, ModalForm, TextAreaField, useAppForm } from '../forms';
import { LookupSelect } from '../lookups';
import type { FocusTarget } from '../ui/focus';
import { useToast } from '../ui/toast';
import { lineageRef, prepareCreateQuotation, prepareRevise, prepareUpdateRevision, quotationHref, quotationKeys, quotationQuery, revisionRef, useApi, type QuotationDetail, type QuotationRevisionDetail } from './api';

interface BaseProps {
  onClose: () => void;
  returnFocus?: FocusTarget | null;
}

/** 고객의 활성 담당자 선택(견적 조건·신규 견적 공통) */
function ContactSelect({ accountId, current, hint }: { accountId: string; current: { id: string; name: string } | null; hint?: string }) {
  const api = useApi();
  const query = useQuery({
    ...listQuery<ListPage<ContactRow>>(api, 'contacts', { page: 1, pageSize: 100, sort: 'name', filters: { accountId, status: 'ACTIVE' } }),
    select: (r) => r.data.items,
  });
  return (
    <LookupSelect
      name="contactId"
      label="고객 담당자"
      region="contact-select"
      noun="담당자 목록"
      query={query}
      toOption={(c) => ({ value: c.id, label: c.accessLevel === 'FULL' && c.jobTitle ? `${c.name} · ${c.jobTitle}` : c.name })}
      currentLabel={current?.name}
      placeholder="선택 안 함"
      hint={hint}
    />
  );
}

// ---------------------------------------------------------------- 조건 수정

interface EditValues {
  validUntil: string;
  contactId: string;
  terms: string;
}

export const EDIT_TEXT = {
  title: (no: string, rev: number) => `${no} 개정 ${rev}의 견적 조건을 수정합니다.`,
  done: '견적 조건을 저장했습니다.',
  validUntilHint: '유효 기한은 오늘 이후여야 합니다.',
} as const;

export function ConditionsEditDialog({ detail, rev, onClose, returnFocus, onDone }: BaseProps & { detail: QuotationDetail; rev: QuotationRevisionDetail; onDone?: (r: QuotationRevisionDetail) => void }) {
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const [initial] = useState<EditValues>(() => ({ validUntil: rev.validUntil, contactId: detail.contact?.id ?? '', terms: rev.terms ?? '' }));
  const [version, setVersion] = useState(rev.version);

  const patchOf = (v: EditValues) => ({
    ...(v.validUntil !== initial.validUntil ? { validUntil: v.validUntil } : {}),
    ...(v.contactId !== initial.contactId ? { contactId: v.contactId || null } : {}),
    ...(v.terms !== initial.terms ? { terms: v.terms.trim() || null } : {}),
  });

  const form = useAppForm<EditValues, QuotationRevisionDetail>({
    defaultValues: initial,
    prepare: (v) => prepareUpdateRevision(api, revisionRef(detail.id, { revisionNo: rev.revisionNo, version }), patchOf(v)),
    onSuccess: async (res) => {
      await qc.invalidateQueries({ queryKey: quotationKeys.all });
      toast(EDIT_TEXT.done);
      onDone?.(res.data);
    },
    // 412: 입력은 그대로 두고 최신 견적을 읽어 다음 제출부터 새 개정 version으로
    onReload: async () => {
      const latest = (await qc.fetchQuery({ ...quotationQuery(api, detail.id), staleTime: 0 })).data;
      if (rev.isLatest) setVersion(latest.latestRevision.version);
    },
  });
  const watched = form.methods.watch();
  const noChange = Object.keys(patchOf(watched)).length === 0;

  return (
    <ModalForm form={form} title={EDIT_TEXT.title(detail.quoteNumber, rev.revisionNo)} submitLabel="저장" pendingLabel="저장 중…" blockedReason={noChange ? '변경한 내용이 없습니다.' : null} onClose={onClose} returnFocus={returnFocus}>
      <DateField name="validUntil" label="유효 기한" required hint={EDIT_TEXT.validUntilHint} />
      <ContactSelect accountId={detail.account.id} current={detail.contact} />
      <TextAreaField name="terms" label="조건 문구" maxLength={2000} placeholder="거래 조건(납품·결제 등)" />
    </ModalForm>
  );
}

// ---------------------------------------------------------------- 개정 만들기

interface ReviseValues {
  reason: string;
}

export const REVISE_TEXT = {
  title: (no: string) => `${no}의 새 개정을 만듭니다.`,
  intro: '현재 개정의 내용을 복사한 새 작성중 개정이 만들어지고, 이전 개정은 그대로 남습니다.',
  reason: '개정 사유',
  submit: '개정 만들기',
  done: (rev: number) => `개정 ${rev}${eulReul(String(rev))} 작성했습니다.`,
} as const;

export function ReviseDialog({ detail, onClose, returnFocus, onDone }: BaseProps & { detail: QuotationDetail; onDone?: (d: QuotationDetail) => void }) {
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const [version, setVersion] = useState(detail.version);

  const form = useAppForm<ReviseValues, QuotationDetail>({
    defaultValues: { reason: '' },
    // If-Match = 계보 version(개정 version이 아니다)
    prepare: (v) => prepareRevise(api, lineageRef({ id: detail.id, version }), { fromRevisionNo: detail.latestRevisionNo, reason: v.reason.trim() }),
    onSuccess: async (res) => {
      await qc.invalidateQueries({ queryKey: quotationKeys.all });
      toast(REVISE_TEXT.done(res.data.latestRevisionNo));
      onDone?.(res.data);
    },
    onReload: async () => {
      const latest = (await qc.fetchQuery({ ...quotationQuery(api, detail.id), staleTime: 0 })).data;
      setVersion(latest.version);
    },
  });

  return (
    <ModalForm form={form} title={REVISE_TEXT.title(detail.quoteNumber)} submitLabel={REVISE_TEXT.submit} pendingLabel="만드는 중…" onClose={onClose} returnFocus={returnFocus} intro={<p className="p-hint">{REVISE_TEXT.intro}</p>}>
      <TextAreaField name="reason" label={REVISE_TEXT.reason} required maxLength={1000} autoFocus />
    </ModalForm>
  );
}

// ---------------------------------------------------------------- 신규 견적

interface CreateValues {
  validUntil: string;
  contactId: string;
  terms: string;
}

export const CREATE_TEXT = {
  title: (name: string) => `'${name}' 영업기회의 견적을 작성합니다.`,
  contactHint: '비워 두면 영업기회의 고객 담당자가 지정됩니다.',
  submit: '작성',
  done: (no: string) => `견적 ${no}${eulReul(no)} 작성했습니다. 품목은 견적 화면에서 입력합니다.`,
} as const;

export interface CreateTarget {
  id: string;
  name: string;
  account: { id: string; name: string };
  primaryContact: { id: string; name: string } | null;
}

export function CreateQuotationDialog({ opportunity, onClose, returnFocus, onOpenExisting }: BaseProps & { opportunity: CreateTarget; onOpenExisting: (quotationId: string) => void }) {
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();

  const form = useAppForm<CreateValues, QuotationDetail>({
    defaultValues: { validUntil: '', contactId: opportunity.primaryContact?.id ?? '', terms: '' },
    prepare: (v) =>
      prepareCreateQuotation(api, {
        opportunityId: opportunity.id,
        validUntil: v.validUntil,
        ...(v.contactId ? { contactId: v.contactId } : {}),
        ...(v.terms.trim() ? { terms: v.terms.trim() } : {}),
      }),
    onSuccess: async (res) => {
      await Promise.all([qc.invalidateQueries({ queryKey: quotationKeys.all }), qc.invalidateQueries({ queryKey: ['opportunities'] })]);
      toast(CREATE_TEXT.done(res.data.quoteNumber));
      onClose();
      void navigate(quotationHref(res.data.id));
    },
    // 409 SECOND_QUOTATION_LINEAGE: related[]의 기존 견적을 연다
    onNextAction: (a, err) => {
      if (a.effect !== 'openRelated') return;
      const rel = describeError(err).related.find((r) => r.type === 'quotation') ?? describeError(err).related[0];
      if (rel) onOpenExisting(rel.id); // 창을 닫은 뒤 이동은 화면이 정한다(입력이 있는 창의 이탈 확인을 거치지 않게)
    },
  });

  return (
    <ModalForm form={form} title={CREATE_TEXT.title(opportunity.name)} submitLabel={CREATE_TEXT.submit} pendingLabel="작성 중…" onClose={onClose} returnFocus={returnFocus}>
      <DateField name="validUntil" label="유효 기한" required autoFocus hint={EDIT_TEXT.validUntilHint} />
      <ContactSelect accountId={opportunity.account.id} current={opportunity.primaryContact} hint={CREATE_TEXT.contactHint} />
      <TextAreaField name="terms" label="조건 문구" maxLength={2000} placeholder="거래 조건(납품·결제 등)" />
    </ModalForm>
  );
}
