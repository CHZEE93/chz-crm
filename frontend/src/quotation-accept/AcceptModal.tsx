/**
 * 고객 수락 기록 모달 (screen-spec §7.3, user-flows 흐름 3 `수락 기록 모달 필드`, V6-FE-c) — FE-03e 모달 폼.
 *
 *   필드   고객 담당자*(그 고객의 활성 담당자) · 채널*(이메일|서명문서|구매주문서|기타 — 기타면 사유* 칸이 나타난다) · 실제 수락 시각*(기업 시간대) · 증빙 참조*(한 줄 문자열) · 기록자(로그인 사용자, 읽기 전용)
 *   전송   `POST …/revisions/{revNo}/actions/accept` — If-Match = 개정 version, 멱등 키 필수.
 *          같은 입력의 재시도(응답 유실·처리 중) = 같은 키, 입력을 고친 재제출 = 새 키(useAppForm의 규칙). 누르는 즉시 버튼 비활성 + 스피너(이중 제출 없음).
 *   실패   견적·기회·요청은 바뀌지 않고 모달과 입력이 그대로 남는다. 422는 필드 아래(첫 오류 칸으로 초점), 409·412는 모달 배너(원인 + 다음 조치).
 *   성공   `onDone(개정)` — 호출부가 모달을 내리고(`useModalFlow().closeSettled`) 견적을 갱신한다. 토스트는 여기서 띄운다.
 * 증빙 문자열·수락 정보는 콘솔·로그·URL·저장소에 남기지 않는다. 파일 선택·업로드 UI는 없다(오너 결정 B-2).
 */
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { formatMoney } from '../api/decimal';
import type { ErrorAction } from '../api/errorCatalog';
import { useCompanySettings, useCurrentUser } from '../auth/UserContext';
import { DateField, ModalForm, SegmentField, TextAreaField, TextField, useAppForm, useFormScope } from '../forms';
import { LookupSelect } from '../lookups';
import type { FocusTarget } from '../ui/focus';
import { useToast } from '../ui/toast';
import { useApi } from '../customer/api';
import { isoToZonedLocal, zonedLocalToIso } from '../task/tasks';
import { ACCEPT_REFRESH_KEYS, CHANNEL_OPTIONS, getRevision, prepareAcceptQuotation, useAcceptContacts, type AcceptChannel, type QuotationAcceptIn, type QuotationRevisionDetail } from './api';

export const ACCEPT_TEXT = {
  title: '고객 수락을 기록합니다.',
  submit: '수락 기록',
  pending: '기록 중…',
  warning: 'ⓘ 수락을 기록하면 영업기회가 성공으로 종결되고 ERP 수주 요청이 생성됩니다. 기록 후에는 되돌릴 수 없습니다.',
  contact: '고객 담당자',
  contactNone: '이 고객에 활성 담당자가 없습니다.',
  contactInvalid: '이 고객의 활성 담당자를 선택해주세요.',
  channel: '채널',
  channelNote: '채널 사유',
  noteRequired: '기타 채널은 사유를 입력해주세요.',
  acceptedAt: '실제 수락 시각',
  acceptedAtNote: '실제 수락 시각은 표시·증빙용입니다. 대시보드의 기간 내 수락 수는 기록한 시각을 기준으로 집계됩니다.',
  evidence: '증빙 참조',
  evidencePlaceholder: '문서 번호 또는 URL',
  evidenceHint: '증빙 문서를 나중에 찾을 수 있는 문서 번호나 URL을 적어주세요.',
  evidenceInvalid: '증빙 문서 번호나 URL을 입력해주세요.',
  recorder: '기록자',
  recorderAuto: '(자동)',
  done: '수락을 기록했습니다. 영업기회가 성공 처리되었습니다.',
} as const;

export interface AcceptValues {
  contactId: string;
  channel: '' | AcceptChannel;
  channelNote: string;
  /** `datetime-local` 값(기업 시간대의 벽시계) */
  customerAcceptedAt: string;
  evidenceRef: string;
}

export const EMPTY_ACCEPT_VALUES: AcceptValues = { contactId: '', channel: '', channelNote: '', customerAcceptedAt: '', evidenceRef: '' };

const DEFAULT_TZ = 'Asia/Seoul';

/** `MM-DD HH:mm`(기업 시간대) — 발송 시각 안내용 */
export function shortStamp(iso: string, timezone = DEFAULT_TZ): string {
  return isoToZonedLocal(iso, timezone).slice(5).replace('T', ' ');
}

/** 수락 시각 범위 안내 문구(user-flows 표). 발송 시각을 모르면 `현재 이전`만 */
export function acceptedAtRangeText(sentAt: string | null, timezone = DEFAULT_TZ): string {
  return sentAt ? `발송 시각(${shortStamp(sentAt, timezone)}) 이후, 현재 이전이어야 합니다.` : '현재 이전이어야 합니다.';
}

/** 시각 칸 아래 안내(user-flows 표의 한 줄) */
export function acceptedAtHint(sentAt: string | null, timezone = DEFAULT_TZ): string {
  return sentAt ? `발송(${shortStamp(sentAt, timezone)}) 이후, 현재 이전` : '현재 이전';
}

/** 수락 시각 사전 검사 — 서버가 최종 판정한다(발송 시각 이상·현재 이하). `now`는 호출부가 주입한다 */
export function checkAcceptedAt(local: string, o: { sentAt: string | null; now: Date; timezone?: string }): string | null {
  if (!local) return null;
  const iso = zonedLocalToIso(local, o.timezone ?? DEFAULT_TZ);
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return acceptedAtRangeText(o.sentAt, o.timezone);
  if (t > o.now.getTime() || (o.sentAt && t < Date.parse(o.sentAt))) return acceptedAtRangeText(o.sentAt, o.timezone);
  return null;
}

/** 증빙 참조 사전 형식 검사: 줄바꿈·제어문자 금지, `http(s)://`로 시작하면 URL 형식이어야 한다. 서버가 최종 판정한다 */
export function checkEvidenceRef(raw: string): string | null {
  const v = raw.trim();
  if (!v) return null; // 비어 있음은 필수 검사가 막는다
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(v)) return ACCEPT_TEXT.evidenceInvalid;
  if (/^https?:/i.test(v)) {
    if (/\s/.test(v)) return ACCEPT_TEXT.evidenceInvalid;
    try {
      const u = new URL(v);
      if (!u.host) return ACCEPT_TEXT.evidenceInvalid;
    } catch {
      return ACCEPT_TEXT.evidenceInvalid;
    }
  }
  return null;
}

/** 요청 본문 — `기타`가 아니면 사유는 보내지 않는다. 입력은 앞뒤 공백을 자른다 */
export function buildAcceptBody(v: AcceptValues, timezone = DEFAULT_TZ): QuotationAcceptIn {
  const body: QuotationAcceptIn = {
    contactId: v.contactId,
    channel: v.channel as AcceptChannel,
    customerAcceptedAt: zonedLocalToIso(v.customerAcceptedAt, timezone),
    evidenceRef: v.evidenceRef.trim(),
  };
  if (v.channel === 'OTHER') body.channelNote = v.channelNote.trim();
  return body;
}

export interface AcceptModalProps {
  quotationId: string;
  /** 견적의 고객 — 담당자 선택지 조회·안내 문구에 쓴다 */
  account: { id: string; name: string };
  /** 수락 대상 개정(최신 SENT). `version`이 If-Match, 나머지는 요약 박스·시각 안내에 쓴다 */
  revision: Pick<QuotationRevisionDetail, 'revisionNo' | 'version' | 'quoteNumber' | 'subtotal' | 'grandTotal' | 'currency' | 'validUntil' | 'sentAt'>;
  /** 성공 — 호출부가 모달을 내리고 견적·영업기회를 갱신한다(`useModalFlow().closeSettled` + `useSettleFocus`) */
  onDone: (accepted: QuotationRevisionDetail) => void;
  onClose: () => void;
  returnFocus?: FocusTarget | null;
  /** 409 배너의 화면 이동 조치(`OPEN_LATEST` 최신 개정 열기 · `REVISE` 개정 작성). `RELOAD`는 이 모달이 처리한다 */
  onNextAction?: (action: ErrorAction, error: unknown) => void;
  /** 412·`최신 내용 불러오기` 뒤 — 읽어 온 최신 개정을 호출부에 알린다(화면 갱신용). 입력은 그대로 남는다 */
  onReloaded?: (latest: QuotationRevisionDetail) => void;
  /** 시각 사전 검사의 `현재` — 테스트가 주입한다(기본: 지금) */
  now?: () => Date;
  /** 기업 시간대(기본: 회사 설정, 없으면 Asia/Seoul) */
  timezone?: string;
}

const won = (amount: string, currency: string) => `${formatMoney(amount, currency)}${currency === 'KRW' ? '원' : ` ${currency}`}`;

export function AcceptModal({ quotationId, account, revision, onDone, onClose, returnFocus, onNextAction, onReloaded, now = () => new Date(), timezone }: AcceptModalProps) {
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const user = useCurrentUser();
  const companyTz = useCompanySettings()?.timezone;
  const tz = timezone ?? companyTz ?? DEFAULT_TZ;
  const [version, setVersion] = useState(revision.version);
  const contacts = useAcceptContacts(api, account.id);

  const form = useAppForm<AcceptValues, QuotationRevisionDetail>({
    defaultValues: EMPTY_ACCEPT_VALUES,
    prepare: (v) => prepareAcceptQuotation(api, { quotationId, revisionNo: revision.revisionNo, version }, buildAcceptBody(v, tz)),
    onSuccess: async (res) => {
      await Promise.all(ACCEPT_REFRESH_KEYS.map((k) => qc.invalidateQueries({ queryKey: [...k] })));
      toast(ACCEPT_TEXT.done);
      onDone(res.data);
    },
    onReload: async () => {
      const latest = (await qc.fetchQuery({ queryKey: ['quotations', quotationId, 'revisions', revision.revisionNo], queryFn: () => getRevision(api, quotationId, revision.revisionNo), staleTime: 0 })).data;
      setVersion(latest.version);
      await Promise.all(ACCEPT_REFRESH_KEYS.map((k) => qc.invalidateQueries({ queryKey: [...k] })));
      onReloaded?.(latest);
    },
    onNextAction: (a, e) => onNextAction?.(a, e),
  });

  const watched = form.methods.watch('channel');
  const other = watched === 'OTHER';
  const sentAt = revision.sentAt;
  const nowRef = useRef(now);
  useLayoutEffect(() => {
    nowRef.current = now;
  });
  const contactBlocked = contacts.data && contacts.data.length === 0 ? ACCEPT_TEXT.contactNone : null;

  return (
    <ModalForm
      form={form}
      title={ACCEPT_TEXT.title}
      submitLabel={ACCEPT_TEXT.submit}
      pendingLabel={ACCEPT_TEXT.pending}
      blockedReason={contactBlocked}
      onClose={onClose}
      returnFocus={returnFocus}
      intro={
        <>
          <div className="p-box" data-slot="accept-summary">
            <div>
              {revision.quoteNumber} 개정 {revision.revisionNo} · 공급가액 {won(revision.subtotal, revision.currency)} · 합계 {won(revision.grandTotal, revision.currency)}
            </div>
            <div className="p-hint">
              유효기한 {revision.validUntil} ({tz})
            </div>
          </div>
          <p className="p-hint c-accept-warning" data-slot="accept-warning">
            {ACCEPT_TEXT.warning}
          </p>
        </>
      }
    >
      <ServerFieldTexts sentAt={sentAt} timezone={tz} />
      <LookupSelect
        name="contactId"
        label={ACCEPT_TEXT.contact}
        region="accept-contact-select"
        noun="담당자 목록"
        required
        query={contacts}
        toOption={(c) => ({ value: c.id, label: c.accessLevel === 'FULL' && c.jobTitle ? `${c.name} ${c.jobTitle}` : c.name })}
        placeholder="담당자 선택"
        hint={`${account.name}의 활성 담당자`}
        emptyText={ACCEPT_TEXT.contactNone}
        autoFocus
      />
      <SegmentField name="channel" label={ACCEPT_TEXT.channel} required options={CHANNEL_OPTIONS} />
      {other && <TextAreaField name="channelNote" label={ACCEPT_TEXT.channelNote} required maxLength={1000} />}
      <DateField
        name="customerAcceptedAt"
        label={ACCEPT_TEXT.acceptedAt}
        kind="datetime"
        required
        hint={
          <>
            {acceptedAtHint(sentAt, tz)}
            <br />
            {ACCEPT_TEXT.acceptedAtNote}
          </>
        }
        validate={(v) => checkAcceptedAt(String(v ?? ''), { sentAt, now: nowRef.current(), timezone: tz })}
      />
      <TextField name="evidenceRef" label={ACCEPT_TEXT.evidence} required maxLength={2048} placeholder={ACCEPT_TEXT.evidencePlaceholder} hint={ACCEPT_TEXT.evidenceHint} inputMode="text" validate={(v) => checkEvidenceRef(String(v ?? ''))} />
      <div className="p-field" data-slot="accept-recorder">
        <span className="p-label">{ACCEPT_TEXT.recorder}</span>
        <span className="c-static-value">
          {user.name} {ACCEPT_TEXT.recorderAuto}
        </span>
      </div>
    </ModalForm>
  );
}

/**
 * 서버 422(필드 오류)의 문구를 문서 문구로 바꿔 필드 아래에 둔다 — 서버가 어떤 코드를 줘도 화면 문구는 user-flows 표를 따른다.
 *   contactId → 활성 담당자 선택 안내 · customerAcceptedAt → 범위 안내(발송 시각 포함) · evidenceRef → 증빙 입력 안내 · channelNote → 사유 필수
 */
function ServerFieldTexts({ sentAt, timezone }: { sentAt: string | null; timezone: string }) {
  const { problem, methods } = useFormScope();
  const last = useRef<unknown>(null);
  useEffect(() => {
    if (!problem || last.current === problem.error) return;
    last.current = problem.error;
    const text: Record<string, string> = {
      contactId: ACCEPT_TEXT.contactInvalid,
      customerAcceptedAt: acceptedAtRangeText(sentAt, timezone),
      evidenceRef: ACCEPT_TEXT.evidenceInvalid,
      channelNote: ACCEPT_TEXT.noteRequired,
    };
    for (const fm of problem.display.fieldMessages) {
      const msg = fm.display === 'field' ? text[fm.field] : undefined;
      if (msg) methods.setError(fm.field, { type: 'server', message: msg });
    }
  }, [problem, methods, sentAt, timezone]);
  return null;
}
