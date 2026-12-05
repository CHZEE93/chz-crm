/**
 * 고객사 등록·수정 모달 (screen-spec §6 신규 고객사 모달, V1-FE).
 *
 *   필수      표시명*, 소유자*(등록만 — 구성원 조회 `assignable-members`로 고르고 기본값은 로그인 사용자. 본인이면 `ownerUserId`를 생략해 서버가 요청자로 정한다)
 *   선택      분류(코드셋 `ACCOUNT_CLASS`, 보내는 값은 코드값 `id`), 등록번호 3칸(관할·식별자 유형·번호), 웹 도메인, 전화, 주소 목록(행 추가·삭제)
 *   중복      입력 중 `duplicate-candidates` 지연 조회 → 필드 아래 안내(duplicates.tsx). 확정 키 중복·접근 제한은 저장 불가, 약한 후보는 `신규 생성 사유*` 입력 후 등록
 *   수정      PATCH — 바뀐 필드만 보낸다(`addresses`는 바뀌었을 때 목록 전체 교체). 412는 입력을 둔 채 `최신 내용 불러오기`
 *   푸터      `취소` │ `등록완료` `등록 후 담당자 추가`(성공하면 담당자 모달로 교체 — 호출부가 `onSaved`의 `addContact`로 처리)
 *
 * 계약에 없어 두지 않은 것: `requiresNote`인 코드값의 비고 입력(요청에 비고를 보낼 필드가 없다 — 선택만 된다).
 */
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useFieldArray, useWatch } from 'react-hook-form';
import { useCurrentUser } from '../auth/UserContext';
import { CheckboxField, ModalForm, SelectField, TextField, useAppForm, type Option } from '../forms';
import { ACCOUNT_CLASS, LookupSelect, memberLabel, useAssignableMembers, useCodeValues } from '../lookups';
import type { FocusTarget } from '../ui/focus';
import { useToast } from '../ui/toast';
import {
  accountPath,
  prepareCreateAccount,
  prepareUpdateAccount,
  useApi,
  type AccountCreateIn,
  type AccountDetail,
  type AccountPatchIn,
  type AddressIn,
  type AddressOut,
} from './api';
import { DUP_TEXT, DuplicateNote, dupFromError, useAccountDuplicateCheck } from './duplicates';
import { eulReul } from './text';

export interface AddressValues {
  type: AddressIn['type'];
  postalCode: string;
  line1: string;
  line2: string;
  city: string;
  country: string;
  isDefault: boolean;
}

export interface AccountValues {
  name: string;
  /** 등록 때 소유자(수정에서는 쓰지 않는다 — 이관은 따로) */
  ownerUserId: string;
  /** 분류 코드값 id(`''` = 선택 안 함) */
  classificationId: string;
  jurisdiction: 'KR' | '';
  registrationType: 'BRN' | '';
  registrationNo: string;
  websiteDomain: string;
  phone: string;
  addresses: AddressValues[];
  duplicateOverrideReason: string;
}

export const JURISDICTIONS: readonly Option[] = [{ value: 'KR', label: '대한민국' }];
export const REGISTRATION_TYPES: readonly Option[] = [{ value: 'BRN', label: '사업자등록번호' }];
export const ADDRESS_TYPES: readonly Option[] = [
  { value: 'BILLING', label: '청구지' },
  { value: 'SHIPPING', label: '배송지' },
  { value: 'OTHER', label: '기타' },
];
export const DEFAULT_COUNTRY = 'KR';

export const emptyAddress = (isDefault = false): AddressValues => ({ type: 'BILLING', postalCode: '', line1: '', line2: '', city: '', country: DEFAULT_COUNTRY, isDefault });

const t = (s: string | null | undefined) => (s ?? '').trim();

export function valuesOf(a: AccountDetail | null, ownerUserId = ''): AccountValues {
  return {
    name: a?.name ?? '',
    ownerUserId,
    classificationId: a?.classification?.id ?? '',
    jurisdiction: a ? (a.jurisdiction ?? '') : 'KR',
    registrationType: a ? (a.registrationType ?? '') : 'BRN',
    registrationNo: a?.registrationNo ?? '',
    websiteDomain: a?.websiteDomain ?? '',
    phone: a?.phone ?? '',
    addresses: (a?.addresses ?? []).map((x: AddressOut) => ({
      type: x.type,
      postalCode: x.postalCode ?? '',
      line1: x.line1,
      line2: x.line2 ?? '',
      city: x.city ?? '',
      country: x.country,
      isDefault: x.isDefault,
    })),
    duplicateOverrideReason: '',
  };
}

const addressIn = (x: AddressValues): AddressIn => ({
  type: x.type,
  line1: t(x.line1),
  line2: t(x.line2) || null,
  city: t(x.city) || null,
  postalCode: t(x.postalCode) || null,
  country: t(x.country),
  isDefault: x.isDefault,
});

const sameAddresses = (a: AddressValues[], b: AddressValues[]) => JSON.stringify(a.map(addressIn)) === JSON.stringify(b.map(addressIn));

/** 등록 본문: 값이 있는 칸만. 등록번호 3칸은 번호가 있을 때만 함께 보낸다 */
export function buildAccountCreate(v: AccountValues, needsReason: boolean, me?: string): AccountCreateIn {
  const body: AccountCreateIn = { name: t(v.name) };
  if (v.ownerUserId && v.ownerUserId !== me) body.ownerUserId = v.ownerUserId;
  if (v.classificationId) body.classificationCode = v.classificationId;
  if (t(v.registrationNo)) {
    body.registrationNo = t(v.registrationNo);
    body.registrationType = v.registrationType || null;
    body.jurisdiction = v.jurisdiction || null;
  }
  if (t(v.websiteDomain)) body.websiteDomain = t(v.websiteDomain);
  if (t(v.phone)) body.phone = t(v.phone);
  if (v.addresses.length) body.addresses = v.addresses.map(addressIn);
  if (needsReason && t(v.duplicateOverrideReason)) body.duplicateOverrideReason = t(v.duplicateOverrideReason);
  return body;
}

/** 수정 본문: 바뀐 필드만(지운 칸은 null). 주소는 바뀌었을 때 목록 전체 */
export function buildAccountPatch(initial: AccountValues, v: AccountValues): AccountPatchIn {
  const body: AccountPatchIn = {};
  if (t(v.name) !== t(initial.name)) body.name = t(v.name);
  const regChanged = t(v.registrationNo) !== t(initial.registrationNo) || v.registrationType !== initial.registrationType || v.jurisdiction !== initial.jurisdiction;
  if (regChanged) {
    body.registrationNo = t(v.registrationNo) || null;
    body.registrationType = t(v.registrationNo) ? v.registrationType || null : null;
    body.jurisdiction = t(v.registrationNo) ? v.jurisdiction || null : null;
  }
  if (v.classificationId !== initial.classificationId) body.classificationCode = v.classificationId || null;
  if (t(v.websiteDomain) !== t(initial.websiteDomain)) body.websiteDomain = t(v.websiteDomain) || null;
  if (t(v.phone) !== t(initial.phone)) body.phone = t(v.phone) || null;
  if (!sameAddresses(initial.addresses, v.addresses)) body.addresses = v.addresses.map(addressIn);
  return body;
}

export interface AccountFormModalProps {
  /** 있으면 수정, 없으면 등록 */
  account?: AccountDetail;
  onClose: () => void;
  returnFocus?: FocusTarget | null;
  /** 저장 성공 — 모달은 이 함수가 아니라 호출부가 내린다(`등록 후 담당자 추가`면 `addContact`) */
  onSaved?: (account: AccountDetail, opts: { addContact: boolean }) => void;
}

export function AccountFormModal({ account, onClose, returnFocus, onSaved }: AccountFormModalProps) {
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const user = useCurrentUser();
  const editing = !!account;
  const [initial] = useState(() => valuesOf(account ?? null, user.id));
  const [version, setVersion] = useState(account?.version ?? 0);
  const after = useRef<'close' | 'addContact'>('close');
  const [latestNote, setLatestNote] = useState<string[]>([]);
  /** `신규 생성 사유` 칸이 보이는 중인가(보일 때만 본문에 담는다) */
  const reasonShown = useRef(false);
  const members = useAssignableMembers(api);
  const classes = useCodeValues(api, ACCOUNT_CLASS);

  const form = useAppForm<AccountValues, AccountDetail>({
    defaultValues: initial,
    prepare: (v) =>
      editing
        ? prepareUpdateAccount(api, { id: account.id, version: version }, buildAccountPatch(initial, v))
        : prepareCreateAccount(api, buildAccountCreate(v, reasonShown.current, user.id)),
    onSuccess: async (res) => {
      await qc.invalidateQueries({ queryKey: ['accounts'] });
      toast(editing ? `${res.data.name}${eulReul(res.data.name)} 수정했습니다.` : `${res.data.name}${eulReul(res.data.name)} 등록했습니다.`);
      onSaved?.(res.data, { addContact: after.current === 'addContact' });
    },
    // 409 DUPLICATE_ACCOUNT의 다음 조치(서버 nextAction `SELECT_EXISTING`): 같은 등록번호의 기존 고객을 새 탭으로 연다(입력 중인 모달을 잃지 않게)
    onNextAction: (a, err) => {
      const id = dupFromError(err)?.firmActive?.id;
      if (a.nextAction === 'SELECT_EXISTING' && id) window.open(accountPath(id), '_blank', 'noopener');
    },
    // 등록 화면의 중복 조치는 Lead 전환용 `기존 고객 연결로 바꾸기`가 아니라 screen-spec §6 표의 `열기` 계열
    nextActionLabels: { SELECT_EXISTING: '기존 고객 열기' },
    // 412: 입력은 그대로 두고 최신 상세를 불러와 다음 제출부터 새 버전으로 보낸다. 바뀐 값은 나란히 알린다
    onReload: async () => {
      if (!account) return;
      await qc.refetchQueries({ queryKey: ['accounts', 'detail', account.id], exact: true });
      const latest = qc.getQueryData<{ data: AccountDetail }>(['accounts', 'detail', account.id])?.data;
      if (!latest) return;
      setVersion(latest.version);
      const now = valuesOf(latest);
      const notes: string[] = [];
      if (now.name !== initial.name) notes.push(`표시명 「${now.name}」`);
      if (now.registrationNo !== initial.registrationNo) notes.push(`등록번호 「${now.registrationNo || '없음'}」`);
      if (now.classificationId !== initial.classificationId) notes.push(`분류 「${latest.classification?.label ?? '없음'}」`);
      if (now.websiteDomain !== initial.websiteDomain) notes.push(`웹 도메인 「${now.websiteDomain || '없음'}」`);
      if (now.phone !== initial.phone) notes.push(`전화 「${now.phone || '없음'}」`);
      if (!sameAddresses(now.addresses, initial.addresses)) notes.push('주소 목록');
      setLatestNote(notes);
    },
  });

  const watched = useWatch({ control: form.methods.control }) as AccountValues;
  const check = useAccountDuplicateCheck(watched, account?.id);
  // 저장 때 받은 409(같은 정보)가 확인 결과보다 나중이면 그 결과를 우선한다
  const server = dupFromError(form.problem?.error);
  const model = server ?? check.model;
  // 서버가 사유를 요구했는데(422 REASON_REQUIRED) 확인 조회가 아직 몰랐던 경우에도 칸을 보인다
  const askedReason = !!form.problem?.extra.some((m) => m.field === 'duplicateOverrideReason');
  const showReason = !editing && (model.needsReason || askedReason);
  useEffect(() => {
    reasonShown.current = showReason;
  });
  const normalized = check.normalizedRegistrationNo;

  const noChange = editing && Object.keys(buildAccountPatch(initial, watched)).length === 0;
  const blockedReason = model.blockedReason ?? (noChange ? '변경한 내용이 없습니다.' : null);
  const hasNo = t(watched.registrationNo) !== '';

  const canAddContact = !editing && form.canSubmit && !blockedReason;

  return (
    <ModalForm
      form={form}
      title={editing ? '고객사를 수정합니다.' : '고객사를 등록합니다.'}
      submitLabel={editing ? '저장' : '등록완료'}
      pendingLabel={editing ? '저장 중…' : '등록 중…'}
      blockedReason={blockedReason}
      onClose={onClose}
      returnFocus={returnFocus}
      secondary={
        editing ? undefined : (
          <button
            className="p-btn"
            type="button"
            disabled={!canAddContact}
            data-action="save-and-add-contact"
            onClick={() => {
              after.current = 'addContact';
              form.onSubmit();
            }}
          >
            등록 후 담당자 추가
          </button>
        )
      }
    >
      {latestNote.length > 0 && (
        <p className="p-hint c-latest-note" data-slot="latest-values" role="status">
          다른 사용자가 바꾼 최신 값: {latestNote.join(', ')}. 입력한 내용은 그대로 남아 있습니다.
        </p>
      )}
      <TextField name="name" label="표시명" required maxLength={200} autoFocus />
      <DuplicateNote model={model} field="name" />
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
          hint="기본값은 등록하는 나입니다. 등록 뒤에는 소유자 이관으로 바꿉니다."
        />
      )}
      <LookupSelect
        name="classificationId"
        label="분류"
        region="classification-select"
        noun="분류 목록"
        emptyText="등록된 분류가 없습니다."
        query={classes}
        toOption={(c) => ({ value: c.id, label: c.label })}
        currentLabel={account?.classification?.label}
        placeholder="선택 안 함"
      />
      <fieldset className="c-form-group">
        <legend className="c-form-sub-h">등록번호</legend>
        <div className="c-form-row">
          <SelectField name="jurisdiction" label="관할" options={JURISDICTIONS} placeholder="선택" required={hasNo} />
          <SelectField name="registrationType" label="식별자 유형" options={REGISTRATION_TYPES} placeholder="선택" required={hasNo} />
        </div>
        <TextField name="registrationNo" label="등록번호" maxLength={40} inputMode="text" autoComplete="off" hint="하이픈은 있어도 없어도 됩니다." />
        <DuplicateNote model={model} field="registration" normalized={normalized} />
      </fieldset>
      <TextField name="websiteDomain" label="웹 도메인" maxLength={200} inputMode="url" autoComplete="off" placeholder="example.co.kr" />
      <DuplicateNote model={model} field="websiteDomain" />
      <TextField name="phone" label="전화" maxLength={40} inputMode="tel" autoComplete="off" />
      <DuplicateNote model={model} field="phone" />
      {showReason && <TextField name="duplicateOverrideReason" label={DUP_TEXT.reasonLabel} required maxLength={500} hint={DUP_TEXT.reasonHint} />}
      <AddressList />
    </ModalForm>
  );
}

/** 주소 목록 편집 — 행 추가·삭제. 저장하면 목록 전체가 교체된다 */
function AddressList() {
  const { fields, append, remove } = useFieldArray({ name: 'addresses' });
  return (
    <fieldset className="c-form-group" data-slot="addresses">
      <legend className="c-form-sub-h">주소</legend>
      {fields.length === 0 && <p className="p-hint">등록된 주소가 없습니다.</p>}
      {fields.map((f, i) => (
        <div className="c-address-row" key={f.id} role="group" aria-label={`주소 ${i + 1}`} data-address-row={i}>
          <div className="c-form-row">
            <SelectField name={`addresses.${i}.type`} label="유형" options={ADDRESS_TYPES} required />
            <TextField name={`addresses.${i}.postalCode`} label="우편번호" maxLength={20} />
          </div>
          <TextField name={`addresses.${i}.line1`} label="주소" required maxLength={200} />
          <TextField name={`addresses.${i}.line2`} label="상세 주소" maxLength={200} />
          <div className="c-form-row">
            <TextField name={`addresses.${i}.city`} label="도시" maxLength={100} />
            <TextField name={`addresses.${i}.country`} label="국가 코드" required maxLength={2} hint="두 글자 대문자(예: KR)" />
          </div>
          <div className="c-address-actions">
            <CheckboxField name={`addresses.${i}.isDefault`} label="기본 주소" />
            <button className="p-btn ghost" type="button" onClick={() => remove(i)} aria-label={`주소 ${i + 1} 삭제`}>
              삭제
            </button>
          </div>
        </div>
      ))}
      <button className="p-btn outline" type="button" onClick={() => append(emptyAddress(fields.length === 0))} data-action="add-address">
        ＋ 주소 추가
      </button>
    </fieldset>
  );
}

