/**
 * 폼·모달 예시 — **개발 전용** (FE-03e). 승인된 화면 구조의 모달·확인 다이얼로그를 공통 컴포넌트(`src/forms/`)로 조립한 것.
 * PHASE 3의 도메인 폼이 같은 모양으로 만들어진다(사용법: frontend/docs/fe-03e-forms-modals.md).
 *
 *   FailDialog      실패 처리 다이얼로그 — 견적 철회 사유* + 기회 실패 사유*(+ `기타`면 메모*)를 **한 번에** 저장, 한쪽이 실패하면 둘 다 입력 유지 (screen-spec §5)
 *   ActivityModal   활동 기록 모달 (§5.1) — 유형·발생 시각·제목 필수, `후속 Task 만들기`가 켜지면 Task 칸 활성
 *   AcceptModal     고객 수락 기록 모달 (§7.3) — 증빙 참조 한 줄, 수락 시각 범위, `기타` 채널이면 사유 필수
 *   ConvertModal    Lead 전환 wide 분할 모달 (§3.2) — 왼쪽 읽기 전용 맥락 패널, 신규/기존 고객사(콤보박스)
 *   LinesExample    품목 행 입력(배열 경로 `lines[0].quantity` 오류·Decimal 입력 제한) — 견적 편집 표가 아니라 필드 매핑 시연
 * 요청은 가짜 응답 계층(`fakeFormServer.ts`)으로 간다 — 시나리오 선택 상자로 422·409·412·네트워크·느린 응답·응답 유실을 바꿔 본다.
 */
import { useWatch } from 'react-hook-form';
import { useRef } from 'react';
import type { FocusTarget } from '../../ui/focus';
import { useToast } from '../../ui/toast';
import {
  CheckboxField,
  ComboboxField,
  ContextSection,
  DateField,
  DecimalField,
  InlineForm,
  ModalForm,
  SegmentField,
  SelectField,
  TextAreaField,
  TextField,
  toFormPath,
  useAppForm,
  type ComboOption,
  type Option,
} from '../../forms';
import { SCALE } from '../../api/decimal';
import { useDemoEnv } from './demoEnv';

interface Common {
  onClose: () => void;
  /** 저장 성공 뒤(모달은 이 함수가 아니라 호출부가 내린다) */
  onDone?: () => void;
  returnFocus?: FocusTarget | null;
}

const trim = (s: unknown) => (typeof s === 'string' ? s.trim() : '');

/** 지금 시각(기업 시간대 가정 — 예시) `YYYY-MM-DDTHH:mm` */
export function nowLocal(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

// ---------------------------------------------------------------- 실패 처리 다이얼로그

export const FAIL_REASONS: readonly Option[] = [
  { value: 'PRICE', label: '예산/가격' },
  { value: 'COMPETITOR', label: '경쟁사' },
  { value: 'HOLD', label: '프로젝트 보류·취소' },
  { value: 'MISMATCH', label: '요구 불일치' },
  { value: 'NO_RESPONSE', label: '무응답' },
  { value: 'OTHER', label: '기타' },
];

export interface FailDialogProps extends Common {
  opportunity: { id: string; name: string; version: number };
  /** 철회 대상(유효한 견적). 없으면 실패 사유만 */
  quotation: { number: string; revision: number; statusLabel: string; draftRevisions?: number[]; canWithdraw: boolean } | null;
}

interface FailValues {
  withdrawReason: string;
  failReasonCode: string;
  failNote: string;
}

export function FailDialog({ opportunity, quotation, onClose, onDone, returnFocus }: FailDialogProps) {
  const { api, refetchVersion } = useDemoEnv();
  const toast = useToast();
  const version = useRef(opportunity.version);
  const form = useAppForm<FailValues, unknown>({
    defaultValues: { withdrawReason: '', failReasonCode: '', failNote: '' },
    prepare: (v) =>
      api.prepareAction(
        `/opportunities/${encodeURIComponent(opportunity.id)}/actions/fail`,
        { version: version.current },
        { failReasonCode: v.failReasonCode, ...(trim(v.failNote) ? { failNote: trim(v.failNote) } : {}), ...(quotation ? { withdrawReason: trim(v.withdrawReason) } : {}) },
      ),
    onSuccess: () => {
      toast('실패 처리했습니다.');
      onDone?.();
      onClose();
    },
    onReload: async () => {
      version.current = await refetchVersion(`opportunities/${opportunity.id}`); // 입력은 그대로 두고 최신 버전만
    },
  });
  const code = useWatch({ control: form.methods.control, name: 'failReasonCode' });
  const drafts = quotation?.draftRevisions ?? [];
  return (
    <ModalForm
      form={form}
      size="confirm"
      icon
      title="이 영업기회를 실패로 처리합니다."
      submitLabel="확인"
      pendingLabel="처리 중…"
      blockedReason={quotation && !quotation.canWithdraw ? '견적 철회 권한이 없어 실패 처리할 수 없습니다.' : null}
      onClose={onClose}
      returnFocus={returnFocus}
      intro={
        quotation ? (
          <div className="p-box" data-slot="withdraw-target">
            <div>
              <b>철회 대상</b> {quotation.number} 개정 {quotation.revision} ({quotation.statusLabel})
            </div>
            {drafts.length > 0 && <span className="p-hint">작성중인 개정 {drafts.join(', ')}은 함께 철회됩니다.</span>}
          </div>
        ) : undefined
      }
    >
      {quotation && <TextAreaField name="withdrawReason" label="견적 철회 사유" required />}
      <SelectField name="failReasonCode" label="기회 실패 사유" required options={FAIL_REASONS} />
      <TextAreaField name="failNote" label="메모" required={code === 'OTHER'} hint={code === 'OTHER' ? '기타를 고르면 메모를 입력해야 합니다.' : undefined} />
    </ModalForm>
  );
}

// ---------------------------------------------------------------- 활동 기록 모달

export const ACTIVITY_TYPES: readonly Option[] = [
  { value: 'CALL', label: '통화' },
  { value: 'EMAIL', label: '이메일' },
  { value: 'VISIT', label: '방문' },
  { value: 'MEETING', label: '미팅' },
];

export interface ActivityModalProps extends Common {
  opportunity: { id: string; name: string };
  /** 관련 담당자(연결된 고객 소속만) */
  contacts: readonly Option[];
  assignees: readonly Option[];
  /** 기본 발생 시각(예시·테스트에서 고정) */
  now?: string;
  /** 모달 교체 예시: `기록 후 …` 보조 버튼 */
  secondary?: { label: string; onClick: () => void };
}

interface ActivityValues {
  type: string;
  occurredAt: string;
  contactId: string;
  subject: string;
  body: string;
  followUpOn: boolean;
  followUpTitle: string;
  followUpDue: string;
  followUpAssignee: string;
}

const ACTIVITY_MAP: Record<string, string> = {
  'followUp.title': 'followUpTitle',
  'followUp.dueDate': 'followUpDue',
  'followUp.assignee': 'followUpAssignee',
};

export function ActivityModal({ opportunity, contacts, assignees, now, onClose, onDone, returnFocus, secondary }: ActivityModalProps) {
  const { api } = useDemoEnv();
  const toast = useToast();
  const after = useRef<'close' | 'secondary'>('close');
  const form = useAppForm<ActivityValues, unknown>({
    defaultValues: { type: 'CALL', occurredAt: now ?? nowLocal(), contactId: '', subject: '', body: '', followUpOn: false, followUpTitle: '', followUpDue: '', followUpAssignee: '' },
    mapField: (p) => ACTIVITY_MAP[p] ?? toFormPath(p),
    prepare: (v) =>
      api.prepareCreate(`/opportunities/${encodeURIComponent(opportunity.id)}/activities`, {
        type: v.type,
        occurredAt: v.occurredAt,
        subject: trim(v.subject),
        ...(trim(v.body) ? { body: trim(v.body) } : {}),
        ...(v.contactId ? { contactId: v.contactId } : {}),
        ...(v.followUpOn ? { followUp: { title: trim(v.followUpTitle), dueDate: v.followUpDue, assignee: v.followUpAssignee } } : {}),
      }),
    onSuccess: () => {
      toast('활동을 기록했습니다.');
      onDone?.();
      if (after.current === 'secondary') secondary?.onClick();
      else onClose();
    },
  });
  const on = useWatch({ control: form.methods.control, name: 'followUpOn' });
  return (
    <ModalForm
      form={form}
      title="활동을 기록합니다."
      submitLabel="기록"
      pendingLabel="기록 중…"
      onClose={onClose}
      returnFocus={returnFocus}
      secondary={
        secondary ? (
          <button
            className="p-btn outline"
            type="button"
            disabled={form.missing.length > 0 || form.busy}
            onClick={() => {
              after.current = 'secondary';
              form.onSubmit();
            }}
            data-action="secondary"
          >
            {secondary.label}
          </button>
        ) : undefined
      }
    >
      <SegmentField name="type" label="유형" required options={ACTIVITY_TYPES} />
      <div className="c-form-row">
        <DateField name="occurredAt" label="발생 시각" kind="datetime" required />
        <SelectField name="contactId" label="관련 담당자" options={contacts} placeholder="선택 안 함" />
      </div>
      <TextField name="subject" label="제목" required maxLength={100} />
      <TextAreaField name="body" label="내용" />
      <CheckboxField name="followUpOn" label="후속 Task 만들기" />
      <div className="c-form-sub" data-slot="follow-up">
        <TextField name="followUpTitle" label="Task 제목" required={on} disabled={!on} />
        <div className="c-form-row">
          <DateField name="followUpDue" label="기한" required={on} disabled={!on} />
          <SelectField name="followUpAssignee" label="담당자" required={on} disabled={!on} options={assignees} />
        </div>
      </div>
    </ModalForm>
  );
}

// ---------------------------------------------------------------- 고객 수락 기록 모달

export const ACCEPT_CHANNELS: readonly Option[] = [
  { value: 'EMAIL', label: '이메일' },
  { value: 'SIGNED_DOC', label: '서명문서' },
  { value: 'PURCHASE_ORDER', label: '구매주문서' },
  { value: 'OTHER', label: '기타' },
];

export interface AcceptModalProps extends Common {
  quotation: { id: string; version: number; number: string; revision: number; supply: string; total: string; validUntil: string; sentAt: string };
  contacts: readonly Option[];
  accountName: string;
  recorder: string;
  /** 수락 시각 상한(현재) — 예시·테스트에서 고정 */
  now?: string;
}

interface AcceptValues {
  contactId: string;
  channel: string;
  channelNote: string;
  acceptedAt: string;
  evidenceRef: string;
}

export function AcceptModal({ quotation, contacts, accountName, recorder, now, onClose, onDone, returnFocus }: AcceptModalProps) {
  const { api, refetchVersion } = useDemoEnv();
  const toast = useToast();
  const version = useRef(quotation.version);
  const max = now ?? nowLocal();
  const form = useAppForm<AcceptValues, unknown>({
    defaultValues: { contactId: '', channel: 'EMAIL', channelNote: '', acceptedAt: max, evidenceRef: '' },
    prepare: (v) =>
      api.prepareAction(
        `/quotations/${encodeURIComponent(quotation.id)}/actions/accept`,
        { version: version.current },
        { contactId: v.contactId, channel: v.channel, ...(v.channel === 'OTHER' ? { channelNote: trim(v.channelNote) } : {}), acceptedAt: v.acceptedAt, evidenceRef: trim(v.evidenceRef) },
      ),
    onSuccess: () => {
      toast('수락을 기록했습니다. 영업기회가 성공 처리되었습니다.');
      onDone?.();
      onClose();
    },
    onReload: async () => {
      version.current = await refetchVersion(`quotations/${quotation.id}`);
    },
    onNextAction: () => onClose(), // `최신 개정 열기` — 예시는 모달만 닫는다(실제 화면은 해당 견적으로 이동)
  });
  const channel = useWatch({ control: form.methods.control, name: 'channel' });
  return (
    <ModalForm
      form={form}
      title="고객 수락을 기록합니다."
      submitLabel="수락 기록"
      pendingLabel="기록 중…"
      onClose={onClose}
      returnFocus={returnFocus}
      intro={
        <>
          <div className="p-box" data-slot="quotation-summary">
            <div>
              <b>
                {quotation.number} 개정 {quotation.revision}
              </b>{' '}
              · 공급가액 {quotation.supply}원 · 합계 {quotation.total}원
            </div>
            <span className="p-hint">유효기한 {quotation.validUntil} (Asia/Seoul)</span>
          </div>
          <span className="p-hint">ⓘ 수락을 기록하면 영업기회가 성공으로 종결되고 ERP 수주 요청이 생성됩니다. 기록 후에는 되돌릴 수 없습니다.</span>
        </>
      }
    >
      <SelectField name="contactId" label="고객 담당자" required options={contacts} hint={`${accountName}의 활성 담당자만 고를 수 있습니다.`} />
      <SegmentField name="channel" label="채널" required options={ACCEPT_CHANNELS} />
      {channel === 'OTHER' && <TextField name="channelNote" label="기타 채널 사유" required />}
      <DateField
        name="acceptedAt"
        label="실제 수락 시각"
        kind="datetime"
        required
        min={quotation.sentAt}
        max={max}
        hint={`발송(${quotation.sentAt.replace('T', ' ')}) 이후, 현재 이전. 대시보드의 기간 내 수락 수는 기록한 시각을 기준으로 집계됩니다.`}
      />
      <TextField name="evidenceRef" label="증빙 참조" required placeholder="문서 번호 또는 URL" hint="증빙 문서를 나중에 찾을 수 있는 문서 번호나 URL을 적어주세요." />
      <dl className="c-kv c-narrow">
        <dt>기록자</dt>
        <dd>{recorder} (자동)</dd>
      </dl>
    </ModalForm>
  );
}

// ---------------------------------------------------------------- Lead 전환 wide 분할 모달

export interface ConvertModalProps extends Common {
  lead: { id: string; version: number; name: string; title: string; company: string; source: string; receivedAt: string; recent: { at: string; text: string }[] };
  owners: readonly Option[];
}

interface ConvertValues {
  accountMode: string;
  accountName: string;
  account: ComboOption | null;
  contactName: string;
  contactPhone: string;
  opportunityName: string;
  ownerId: string;
  expectedAmount: string;
  expectedCloseDate: string;
}

const CONVERT_MAP: Record<string, string> = { 'account.name': 'accountName', 'account.id': 'account', 'opportunity.name': 'opportunityName', 'contact.name': 'contactName', 'contact.phone': 'contactPhone' };

export function ConvertModal({ lead, owners, onClose, onDone, returnFocus }: ConvertModalProps) {
  const { api, refetchVersion } = useDemoEnv();
  const toast = useToast();
  const version = useRef(lead.version);
  const form = useAppForm<ConvertValues, unknown>({
    defaultValues: { accountMode: 'NEW', accountName: lead.company, account: null, contactName: lead.name, contactPhone: '', opportunityName: '', ownerId: '', expectedAmount: '', expectedCloseDate: '' },
    mapField: (p) => CONVERT_MAP[p] ?? toFormPath(p),
    prepare: (v) =>
      api.prepareAction(
        `/leads/${encodeURIComponent(lead.id)}/actions/convert`,
        { version: version.current },
        {
          account: v.accountMode === 'NEW' ? { mode: 'NEW', name: trim(v.accountName) } : { mode: 'EXISTING', id: v.account?.value },
          contact: { name: trim(v.contactName), phone: trim(v.contactPhone) },
          opportunity: { name: trim(v.opportunityName), ownerId: v.ownerId, ...(v.expectedAmount ? { expectedAmount: v.expectedAmount } : {}), ...(v.expectedCloseDate ? { expectedCloseDate: v.expectedCloseDate } : {}) },
        },
      ),
    onSuccess: () => {
      toast(`${lead.name} Lead를 전환했습니다.`);
      onDone?.();
      onClose();
    },
    onReload: async () => {
      version.current = await refetchVersion(`leads/${lead.id}`);
    },
  });
  const mode = useWatch({ control: form.methods.control, name: 'accountMode' });
  const searchAccounts = async (q: string, signal: AbortSignal): Promise<ComboOption[]> => {
    const res = await api.get<{ items: { id: string; label: string; detail: string }[] }>('/dev/accounts', { query: { q }, signal });
    return res.data.items.map((i) => ({ value: i.id, label: i.label, detail: i.detail }));
  };
  return (
    <ModalForm
      form={form}
      size="wide"
      title="Lead를 고객으로 전환합니다."
      submitLabel="전환"
      pendingLabel="전환 중…"
      onClose={onClose}
      returnFocus={returnFocus}
      contextLabel="Lead 정보"
      context={
        <>
          <ContextSection title="Lead 요약">
            <div>
              <b>
                {lead.name} {lead.title}
              </b>
              <div>{lead.company}</div>
              <div>
                {lead.source} · {lead.receivedAt}
              </div>
            </div>
          </ContextSection>
          <ContextSection title="최근 활동">
            <ul>
              {lead.recent.map((r) => (
                <li key={r.at + r.text}>
                  <span className="p-hint">{r.at}</span> {r.text}
                </li>
              ))}
            </ul>
          </ContextSection>
          <span className="p-hint">활동 기록은 Lead에 남고 기회에서도 볼 수 있습니다.</span>
        </>
      }
    >
      <SegmentField
        name="accountMode"
        label="고객사"
        required
        options={[
          { value: 'NEW', label: '신규 고객사 생성' },
          { value: 'EXISTING', label: '기존 고객사 연결' },
        ]}
      />
      {mode === 'NEW' ? (
        <TextField name="accountName" label="고객사 이름" required />
      ) : (
        <ComboboxField name="account" label="기존 고객사" required search={searchAccounts} placeholder="고객사 이름 또는 코드" hint="기존 고객·담당자 값은 덮어쓰지 않습니다." />
      )}
      <div className="c-form-row">
        <TextField name="contactName" label="담당자 이름" required />
        <TextField name="contactPhone" label="연락 수단" required inputMode="tel" placeholder="010-0000-0000" />
      </div>
      <div className="c-form-sub">
        <h3 className="c-form-sub-h">영업기회 (함께 생성됩니다)</h3>
        <TextField name="opportunityName" label="기회명" required maxLength={80} />
        <SelectField name="ownerId" label="소유자" required options={owners} />
        <div className="c-form-row">
          <DecimalField name="expectedAmount" label="예상 공급가액" scale={0} suffix="원" />
          <DateField name="expectedCloseDate" label="예상 수주일" kind="date" />
        </div>
      </div>
    </ModalForm>
  );
}

// ---------------------------------------------------------------- 품목 행 입력(배열 경로·Decimal)

interface LinesValues {
  lines: { quantity: string; unitPrice: string }[];
}

export function LinesExample({ onSaved }: { onSaved?: () => void }) {
  const { api } = useDemoEnv();
  const toast = useToast();
  const form = useAppForm<LinesValues, unknown>({
    defaultValues: { lines: [{ quantity: '', unitPrice: '' }, { quantity: '', unitPrice: '' }] },
    prepare: (v) => api.prepareCreate('/dev/quotation-lines', { lines: v.lines.map((l) => ({ quantity: l.quantity, unitPrice: l.unitPrice })) }),
    onSuccess: () => {
      toast('품목을 저장했습니다.');
      onSaved?.();
    },
  });
  return (
    <InlineForm form={form} label="품목 행 입력 예시" submitLabel="저장" pendingLabel="저장 중…">
      {[0, 1].map((i) => (
        <div className="c-form-row" key={i} data-line={i}>
          <DecimalField name={`lines.${i}.quantity`} label={`품목 ${i + 1} 수량`} scale={SCALE.quantity} required hint="소수점 아래 4자리까지" />
          <DecimalField name={`lines.${i}.unitPrice`} label={`품목 ${i + 1} 단가`} scale={SCALE.unitPrice} suffix="원" required />
        </div>
      ))}
    </InlineForm>
  );
}

// 예시 데이터(영업기회 OP-0412 상세와 같은 사람들 — 모두 가상)
export const DEMO_CONTACT_OPTIONS: readonly Option[] = [
  { value: 'C-01', label: '김도윤 부장' },
  { value: 'C-02', label: '이서아 대리' },
];
export const DEMO_USER_OPTIONS: readonly Option[] = [
  { value: 'u-eunsol', label: '지은솔' },
  { value: 'u-minjae', label: '한민재' },
];

