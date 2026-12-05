/**
 * 담당자 등록·수정 모달 (V1-FE). 담당자는 한 고객에 속한다(DE A1) — 등록 때 고객을 고르고, 수정에서는 바꿀 수 없다(계약 V-20).
 *
 *   필수      고객*(활성 고객 콤보박스), 이름*, 소유자*(등록만 — 구성원 조회로 고르고 기본값은 로그인 사용자, 본인이면 `ownerUserId` 생략)
 *   선택      직책, 업무 이메일, 업무 전화 (계약의 연락 수단은 이 둘뿐)
 *   중복      같은 고객 안의 같은 업무 이메일은 후보로 알리되 등록은 허용한다(DE A3) — `contacts/duplicate-candidates`
 *   409       `ACCOUNT_ARCHIVED`(보관 고객에는 추가 불가)·`CONTACT_NOT_IN_ACCOUNT` — 공통 오류 배너
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { useWatch } from 'react-hook-form';
import { useCurrentUser } from '../auth/UserContext';
import { ComboboxField, ModalForm, TextField, useAppForm, type ComboOption } from '../forms';
import { LookupSelect, memberLabel, useAssignableMembers } from '../lookups';
import type { FocusTarget } from '../ui/focus';
import { useToast } from '../ui/toast';
import {
  contactPath,
  fetchContactDuplicates,
  prepareCreateContact,
  prepareUpdateContact,
  useApi,
  type AccountRow,
  type ContactCreateIn,
  type ContactDetail,
  type ContactPatchIn,
} from './api';
import { DUP_TIMING } from './duplicates';
import { eulReul } from './text';

export interface ContactValues {
  account: ComboOption | null;
  /** 등록 때 소유자(수정에서는 쓰지 않는다 — 이관은 따로) */
  ownerUserId: string;
  name: string;
  jobTitle: string;
  businessEmail: string;
  businessPhone: string;
}

const t = (s: string | null | undefined) => (s ?? '').trim();

export function contactValuesOf(c: ContactDetail | null, account?: { id: string; name: string } | null, ownerUserId = ''): ContactValues {
  const acc = c ? c.account : account;
  return {
    account: acc ? { value: acc.id, label: acc.name } : null,
    ownerUserId,
    name: c?.name ?? '',
    jobTitle: c?.jobTitle ?? '',
    businessEmail: c?.businessEmail ?? '',
    businessPhone: c?.businessPhone ?? '',
  };
}

export function buildContactCreate(v: ContactValues, me?: string): ContactCreateIn {
  const body: ContactCreateIn = { accountId: v.account!.value, name: t(v.name) };
  if (v.ownerUserId && v.ownerUserId !== me) body.ownerUserId = v.ownerUserId;
  if (t(v.jobTitle)) body.jobTitle = t(v.jobTitle);
  if (t(v.businessEmail)) body.businessEmail = t(v.businessEmail);
  if (t(v.businessPhone)) body.businessPhone = t(v.businessPhone);
  return body;
}

export function buildContactPatch(initial: ContactValues, v: ContactValues): ContactPatchIn {
  const body: ContactPatchIn = {};
  if (t(v.name) !== t(initial.name)) body.name = t(v.name);
  if (t(v.jobTitle) !== t(initial.jobTitle)) body.jobTitle = t(v.jobTitle) || null;
  if (t(v.businessEmail) !== t(initial.businessEmail)) body.businessEmail = t(v.businessEmail) || null;
  if (t(v.businessPhone) !== t(initial.businessPhone)) body.businessPhone = t(v.businessPhone) || null;
  return body;
}

export interface ContactFormModalProps {
  /** 있으면 수정 */
  contact?: ContactDetail;
  /** 등록 때 고객을 미리 고른다(고객 상세의 `담당자 추가`·`등록 후 담당자 추가`) — 그래도 바꿀 수 있다 */
  account?: { id: string; name: string } | null;
  onClose: () => void;
  returnFocus?: FocusTarget | null;
  onSaved?: (contact: ContactDetail) => void;
}


export function ContactFormModal({ contact, account, onClose, returnFocus, onSaved }: ContactFormModalProps) {
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const user = useCurrentUser();
  const editing = !!contact;
  const members = useAssignableMembers(api);
  const [initial] = useState(() => contactValuesOf(contact ?? null, account, user.id));
  const [version, setVersion] = useState(contact?.version ?? 0);
  const [latestNote, setLatestNote] = useState<string[]>([]);

  const form = useAppForm<ContactValues, ContactDetail>({
    defaultValues: initial,
    prepare: (v) => (editing ? prepareUpdateContact(api, { id: contact.id, version: version }, buildContactPatch(initial, v)) : prepareCreateContact(api, buildContactCreate(v, user.id))),
    onSuccess: async (res) => {
      await qc.invalidateQueries({ queryKey: ['contacts'] });
      await qc.invalidateQueries({ queryKey: ['accounts'] }); // 고객 상세의 담당자 건수·주요 담당자
      toast(`${res.data.name}${eulReul(res.data.name)} ${editing ? '수정했습니다.' : '등록했습니다.'}`);
      onSaved?.(res.data);
    },
    onReload: async () => {
      if (!contact) return;
      await qc.refetchQueries({ queryKey: ['contacts', 'detail', contact.id], exact: true });
      const latest = qc.getQueryData<{ data: ContactDetail }>(['contacts', 'detail', contact.id])?.data;
      if (!latest) return;
      setVersion(latest.version);
      const now = contactValuesOf(latest);
      const notes: string[] = [];
      if (now.name !== initial.name) notes.push(`이름 「${now.name}」`);
      if (now.jobTitle !== initial.jobTitle) notes.push(`직책 「${now.jobTitle || '없음'}」`);
      if (now.businessEmail !== initial.businessEmail) notes.push(`업무 이메일 「${now.businessEmail || '없음'}」`);
      if (now.businessPhone !== initial.businessPhone) notes.push(`업무 전화 「${now.businessPhone || '없음'}」`);
      setLatestNote(notes);
    },
  });

  const watched = useWatch({ control: form.methods.control }) as ContactValues;
  const accountId = watched.account?.value ?? '';
  const email = t(watched.businessEmail);
  const debounced = useDebouncedPair(accountId, email);
  const dup = useQuery({
    queryKey: ['contacts', 'duplicates', debounced],
    enabled: !!debounced.accountId && !!debounced.email,
    staleTime: 0,
    retry: false,
    queryFn: ({ signal }) => fetchContactDuplicates(api, { accountId: debounced.accountId, businessEmail: debounced.email, excludeContactId: contact?.id }, signal),
  });
  const candidates = debounced.accountId && debounced.email ? (dup.data?.data.candidates ?? []) : [];

  const noChange = editing && Object.keys(buildContactPatch(initial, watched)).length === 0;

  const searchAccounts = async (q: string, signal: AbortSignal): Promise<readonly ComboOption[]> => {
    const res = await api.get<{ items: AccountRow[] }>('/accounts', { query: { q: q.trim() || undefined, status: 'ACTIVE', pageSize: 20, sort: 'name' }, signal });
    return res.data.items.map((a) => ({ value: a.id, label: a.name, detail: a.accountNumber }));
  };

  return (
    <ModalForm
      form={form}
      title={editing ? '담당자를 수정합니다.' : '담당자를 등록합니다.'}
      submitLabel={editing ? '저장' : '등록완료'}
      pendingLabel={editing ? '저장 중…' : '등록 중…'}
      blockedReason={noChange ? '변경한 내용이 없습니다.' : null}
      onClose={onClose}
      returnFocus={returnFocus}
    >
      {latestNote.length > 0 && (
        <p className="p-hint c-latest-note" data-slot="latest-values" role="status">
          다른 사용자가 바꾼 최신 값: {latestNote.join(', ')}. 입력한 내용은 그대로 남아 있습니다.
        </p>
      )}
      {editing ? (
        <div className="p-field" data-slot="account-fixed">
          <span className="c-field-label">고객사</span>
          <span className="c-static-value">{contact.account.name}</span>
          <span className="p-hint">담당자의 소속 고객은 바꿀 수 없습니다.</span>
        </div>
      ) : (
        <ComboboxField name="account" label="고객사" required search={searchAccounts} placeholder="고객사 이름 또는 고객 코드" hint="활성 고객만 고를 수 있습니다." autoFocus={!account} />
      )}
      <TextField name="name" label="이름" required maxLength={100} autoFocus={editing || !!account} />
      {!editing && (
        <LookupSelect
          name="ownerUserId"
          label="소유자"
          region="owner-select"
          noun="소유자 목록"
          required
          query={members}
          toOption={(m) => ({ value: m.userId, label: memberLabel(m) })}
          currentLabel={user.name}
          hint="기본값은 등록하는 나입니다. 등록 뒤에는 `소유자 이관`으로 바꿉니다."
        />
      )}
      <TextField name="jobTitle" label="직책" maxLength={100} />
      <TextField name="businessEmail" label="업무 이메일" type="email" inputMode="email" autoComplete="off" maxLength={254} />
      {candidates.length > 0 && (
        <div className="c-dup" data-dup-field="contact-email" aria-live="polite">
          <p className="p-hint" data-dup="contact-weak">
            같은 고객에 같은 업무 이메일의 담당자가 있습니다. 등록은 할 수 있습니다.
          </p>
          <ul className="c-dup-list">
            {candidates.map((c) => (
              <li className="c-dup-row" key={c.id} data-candidate-id={c.id}>
                <span className="c-dup-name">{c.name}</span>
                <span className="p-hint">{c.businessEmail}</span>
                <Link className="p-link" to={contactPath(c.id)} target="_blank" rel="noopener" aria-label={`${c.name} 열기`}>
                  이 담당자 열기
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
      <TextField name="businessPhone" label="업무 전화" inputMode="tel" autoComplete="off" maxLength={40} />
    </ModalForm>
  );
}

/** 고객·이메일이 멈춘 뒤 한 번만 확인(입력 중 매 글자 요청하지 않는다) */
function useDebouncedPair(accountId: string, email: string) {
  const [v, setV] = useState({ accountId, email });
  useEffect(() => {
    const timer = setTimeout(() => setV({ accountId, email }), DUP_TIMING.debounceMs);
    return () => clearTimeout(timer);
  }, [accountId, email]);
  return v;
}
