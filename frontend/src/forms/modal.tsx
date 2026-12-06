/**
 * 모달·확인 다이얼로그 (FE-03e) — FE-03d `ui/Layer`(초점 가둠·Esc·딤 규칙·초점 복귀)를 그대로 쓰고, 머리·본문·푸터·배너·변경 보호를 얹는다.
 *
 *   ModalForm      기본(520) · `size="wide"`(860 좌우 분할, 왼쪽 `context` = 읽기 전용 맥락 패널) · `size="confirm"`(360 입력이 있는 확인 창)
 *   ConfirmDialog  입력 없는 확인 창(360) · 사유 입력이 있는 확인 창(선택·필수)
 *   FormBanner     폼 상단 오류 배너(422 요약·필드 아닌 오류 목록 / 409 원인 + 다음 조치 / 412 / 네트워크·서버) + 요청 참조·복사
 *   LeaveGuard     저장되지 않은 변경이 있을 때 화면 이탈(라우터 이동·새로고침) 확인
 *   useModalFlow   모달 교체(연속 업무) — 닫으면서 다음 모달을 같은 자리에서 연다. 처음 연 요소로 초점이 돌아간다
 *
 * 닫기 규칙(오너 결정): 입력이 없는 확인 창만 딤(바깥) 클릭으로 닫힌다. 입력이 있는 모달·확인 창·서랍은 딤으로 닫지 않는다.
 * `Esc`·`✕`·`취소`는 입력이 바뀌었으면 `변경한 내용을 버리고 닫을까요?` 확인(2단 겹침)을 먼저 띄운다. 전송 중에는 닫히지 않는다.
 */
import { useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { UNSAFE_DataRouterContext, useBlocker } from 'react-router';
import { message, type ErrorAction, type ErrorDisplay, type FieldMessage } from '../api/errorCatalog';
import { describeError } from '../api/errorCatalog';
import { captureFocus, releaseFocus, type FocusTarget } from '../ui/focus';
import { Layer } from '../ui/Layer';
import { FormScope, validationSummary, type AppForm, type FormProblem } from './core';
import type { FieldValues } from 'react-hook-form';

// ---------------------------------------------------------------- 요청 참조

export function RequestRef({ traceId }: { traceId: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <span className="c-ref">
      요청 참조 <code className="c-ref-code">{traceId}</code>{' '}
      <button className="p-link" type="button" onClick={() => void navigator.clipboard?.writeText(traceId).then(() => setCopied(true))}>
        {copied ? '복사됨' : '복사'}
      </button>
    </span>
  );
}

// ---------------------------------------------------------------- 오류 배너

export interface BannerAction {
  label: string;
  onClick: () => void;
  key: string;
}

/** 배너 한 줄: ⚠(빨강 아이콘) + 본문 색 문장. 다음 조치 버튼은 오른쪽 */
export function ErrorBanner({
  display,
  summary,
  extra,
  actions,
  bannerId,
  related,
}: {
  display: ErrorDisplay;
  /** 문장 대신 쓸 요약(422: `n개 항목을 확인해주세요.`) */
  summary?: string;
  extra?: FieldMessage[];
  actions?: BannerAction[];
  bannerId?: string;
  related?: ErrorDisplay['related'];
}) {
  return (
    <div className="p-banner-err c-form-banner" role="alert" tabIndex={-1} id={bannerId} data-slot="form-banner" data-error-kind={display.kind} data-error-code={display.code ?? undefined}>
      <span className="c-ico-danger" aria-hidden="true">
        ⚠
      </span>
      <div className="c-err-text c-banner-body">
        <span>{summary ?? display.message}</span>
        {extra && extra.length > 0 && (
          <ul className="c-banner-list">
            {extra.map((m, i) => (
              <li key={`${m.field}-${i}`}>{m.message}</li>
            ))}
          </ul>
        )}
        {related && related.length > 0 && (
          <ul className="c-banner-list">
            {related.map((r) => (
              <li key={`${r.type}-${r.id}`}>{r.label || r.id}</li>
            ))}
          </ul>
        )}
        {display.traceId && <RequestRef traceId={display.traceId} />}
      </div>
      <span className="p-spacer" />
      {actions && actions.length > 0 && (
        <span className="c-banner-actions">
          {actions.map((a) => (
            <button key={a.key} className="p-btn" type="button" onClick={a.onClick} data-action={a.key}>
              {a.label}
            </button>
          ))}
        </span>
      )}
    </div>
  );
}

function problemActions<V extends FieldValues>(p: FormProblem, form: AppForm<V>): BannerAction[] {
  const out: BannerAction[] = [];
  const d = p.display;
  if (p.versionConflict) {
    out.push({ key: 'reload', label: message('action.reload'), onClick: () => void form.reload() });
    return out;
  }
  if (d.action?.label) {
    const a: ErrorAction = d.action;
    out.push({ key: `next-${a.nextAction}`, label: form.nextActionLabels?.[a.nextAction] ?? a.label ?? '', onClick: () => form.nextAction(a) });
  }
  if (p.canResend && !out.some((o) => o.key === 'next-RETRY_LATER')) {
    out.push({ key: 'retry', label: message('action.retry'), onClick: () => form.retry() });
  }
  return out;
}

/** 폼 상단 오류 배너 — `useAppForm`의 `problem`을 그린다. 없으면 아무것도 그리지 않는다 */
export function FormBanner<V extends FieldValues>({ form }: { form: AppForm<V> }) {
  const p = form.problem;
  if (!p) return null;
  const validation = p.display.kind === 'validation' && p.display.code === 'VALIDATION_ERROR';
  return (
    <ErrorBanner
      display={p.display}
      summary={validation ? validationSummary(p.display.fieldMessages.length) : undefined}
      extra={p.extra}
      related={p.display.kind === 'conflict' ? p.display.related : undefined}
      actions={problemActions(p, form)}
      bannerId={form.bannerId}
    />
  );
}

// ---------------------------------------------------------------- 이탈 보호

export const DISCARD_TEXT = {
  title: '변경한 내용을 버리고 닫을까요?',
  hint: '저장하지 않은 입력이 사라집니다.',
  keep: '계속 입력',
  discard: '버리고 닫기',
  leaveTitle: '이 화면을 떠나면 입력한 내용이 사라집니다.',
  leave: '나가기',
} as const;

function LeaveGuardInner({ when }: { when: boolean }) {
  const blocker = useBlocker(when);
  useEffect(() => {
    if (!when) return;
    const h = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [when]);
  if (blocker.state !== 'blocked') return null;
  return (
    <ConfirmDialog
      icon
      title={DISCARD_TEXT.leaveTitle}
      confirmLabel={DISCARD_TEXT.leave}
      cancelLabel={DISCARD_TEXT.keep}
      onConfirm={() => blocker.proceed()}
      onCancel={() => blocker.reset()}
    />
  );
}

/** 저장되지 않은 변경이 있으면 라우터 이동·새로고침·탭 닫기 전에 확인한다. 데이터 라우터 밖(일부 테스트)에서는 새로고침 확인만 건다 */
export function LeaveGuard({ when }: { when: boolean }) {
  const router = useContext(UNSAFE_DataRouterContext);
  useEffect(() => {
    if (router || !when) return;
    const h = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [router, when]);
  return router ? <LeaveGuardInner when={when} /> : null;
}

// ---------------------------------------------------------------- 확인 다이얼로그

export interface ConfirmReason {
  label: string;
  required?: boolean;
  multiline?: boolean;
  maxLength?: number;
  /** 서버 422 `errors[].field`가 이 값이면 사유 칸 아래에 표시(기본 `reason`) */
  errorField?: string;
  hint?: ReactNode;
}

export interface ConfirmDialogProps {
  /** 서술문 제목(`'협상' 단계로 이동합니다.`) */
  title: string;
  /** 제목 앞 ⚠(위험 행위 확인) */
  icon?: boolean;
  body?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  pendingLabel?: string;
  /** 사유 입력(없으면 입력 없는 확인 창 — 딤 클릭으로 닫힌다) */
  reason?: ConfirmReason;
  busy?: boolean;
  /** 서버 오류: 422는 사유 칸 아래, 그 밖은 창 안 배너 */
  error?: unknown;
  /** 412 배너의 `최신 내용 불러오기` */
  onReload?: () => void;
  onConfirm: (input: { reason?: string }) => void;
  onCancel: () => void;
  returnFocus?: FocusTarget | null;
  /** 버튼 식별자(테스트·자동 확인용) */
  actions?: { confirm?: string; cancel?: string };
}

/**
 * 확인 다이얼로그(폭 360). 입력 없음 → 딤 클릭·`Esc`·`취소`로 닫힌다. 사유 입력 있음 → 딤 클릭으로는 닫히지 않는다(`Esc`·`취소`는 닫는다 — 사유 한 줄은 변경 확인을 두지 않는다).
 * 첫 초점: 사유 칸이 있으면 그 칸, 없으면 `취소`(실수로 Enter가 실행하지 않게).
 */
export function ConfirmDialog({ title, icon, body, confirmLabel = '확인', cancelLabel = '취소', pendingLabel, reason, busy, error, onReload, onConfirm, onCancel, returnFocus, actions }: ConfirmDialogProps) {
  const titleId = useId();
  const fieldId = useId();
  const [text, setText] = useState('');
  const bannerId = `${useId()}-banner`;
  const d = error ? describeError(error) : null;
  const reasonField = reason?.errorField ?? 'reason';
  const fieldErrors = d ? d.fieldMessages.filter((m) => m.display === 'field' && m.field === reasonField) : [];
  const otherErrors = d ? d.fieldMessages.filter((m) => !(m.display === 'field' && m.field === reasonField)) : [];
  const reasonError = fieldErrors[0]?.message ?? null;
  const ok = !reason?.required || text.trim().length > 0;
  const showBanner = !!d && (d.fieldMessages.length === 0 || otherErrors.length > 0);

  useEffect(() => {
    if (!error) return;
    if (reasonError) document.getElementById(fieldId)?.focus();
    else document.getElementById(bannerId)?.focus();
  }, [error, reasonError, fieldId, bannerId]);

  const submit = () => {
    if (!ok || busy) return;
    onConfirm(reason ? { reason: text.trim() } : {});
  };
  const errId = `${fieldId}-err`;
  const hintId = `${fieldId}-hint`;

  return (
    <Layer kind="confirm" labelledBy={titleId} onClose={onCancel} busy={busy} dismissOnBackdrop={reason ? false : undefined} returnFocus={returnFocus}>
      <form
        className="c-modal-form"
        noValidate
        aria-busy={busy || undefined}
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <fieldset className="c-fieldset" disabled={busy}>
          <div className="p-modal-h">
            <h2 id={titleId}>{icon && <span className="c-confirm-ic" aria-hidden="true">⚠ </span>}{title}</h2>
          </div>
          {(body || reason || showBanner) && (
            <div className="p-modal-b">
              {showBanner && d && <ErrorBanner display={d} summary={d.kind === 'validation' && d.code === 'VALIDATION_ERROR' ? validationSummary(d.fieldMessages.length) : undefined} extra={otherErrors} bannerId={bannerId} actions={d.kind === 'versionConflict' && onReload ? [{ key: 'reload', label: message('action.reload'), onClick: onReload }] : undefined} />}
              {body && <div className="c-confirm-body">{body}</div>}
              {reason && (
                <div className="p-field">
                  <label className={reason.required ? 'p-req' : undefined} htmlFor={fieldId}>
                    {reason.label}
                  </label>
                  {reason.multiline ? (
                    <textarea id={fieldId} className="p-input c-textarea" value={text} maxLength={reason.maxLength} onChange={(e) => setText(e.target.value)} aria-invalid={reasonError ? true : undefined} aria-describedby={[reason.hint ? hintId : null, reasonError ? errId : null].filter(Boolean).join(' ') || undefined} data-autofocus="" />
                  ) : (
                    <input id={fieldId} className="p-input" type="text" value={text} maxLength={reason.maxLength} onChange={(e) => setText(e.target.value)} autoComplete="off" aria-invalid={reasonError ? true : undefined} aria-describedby={[reason.hint ? hintId : null, reasonError ? errId : null].filter(Boolean).join(' ') || undefined} data-autofocus="" />
                  )}
                  {reason.hint && (
                    <span className="p-hint" id={hintId}>
                      {reason.hint}
                    </span>
                  )}
                  {reasonError && (
                    <span className="p-hint err" id={errId} data-field-error="">
                      {reasonError}
                    </span>
                  )}
                </div>
              )}
            </div>
          )}
          <div className="p-modal-f">
            <span className="p-spacer" />
            <button className="p-btn ghost" type="button" onClick={onCancel} data-action={actions?.cancel}>
              {cancelLabel}
            </button>
            <button className="p-btn strong" type="submit" disabled={!ok || busy} data-action={actions?.confirm}>
              {busy ? (
                <>
                  <span className="c-spin" aria-hidden="true" /> {pendingLabel ?? confirmLabel}
                </>
              ) : (
                confirmLabel
              )}
            </button>
          </div>
        </fieldset>
      </form>
    </Layer>
  );
}

// ---------------------------------------------------------------- 맥락 패널(wide 모달 왼쪽)

/** 왼쪽 읽기 전용 맥락 패널의 묶음(`.p-modal-ctx h3`) */
export function ContextSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3>{title}</h3>
      {children}
    </section>
  );
}

// ---------------------------------------------------------------- 모달 폼

/**
 * 모달을 열 때 첫 입력 칸에 초점을 두도록 표시한다. `ui/Layer`는 `data-autofocus`를 먼저 찾고 없으면 첫 초점 요소(머리의 ✕)로 가기 때문이다.
 * 자식의 레이아웃 효과가 부모(Layer)의 효과보다 먼저 도므로, Layer 안에 둔 이 요소가 먼저 표시를 붙인다. 칸이 직접 `autoFocus`를 주면 그것을 쓴다.
 */
function FirstFieldFocus() {
  const marker = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const root = marker.current?.closest('[role="dialog"]');
    const body = root?.querySelector('.p-modal-b');
    if (!body || body.querySelector('[data-autofocus]')) return;
    body.querySelector<HTMLElement>('input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [role="radio"][tabindex="0"]')?.setAttribute('data-autofocus', '');
  }, []);
  return <span ref={marker} hidden />;
}

export interface ModalFormProps<V extends FieldValues> {
  /** 서술문 제목(`활동을 기록합니다.`) */
  title: string;
  form: AppForm<V>;
  /** `modal` 520 · `wide` 860(좌우 분할) · `confirm` 360(입력이 있는 확인 창) */
  size?: 'modal' | 'wide' | 'confirm';
  /** wide: 왼쪽 읽기 전용 맥락 패널 내용 */
  context?: ReactNode;
  contextLabel?: string;
  /** 제목 앞 ⚠(확인 창) */
  icon?: boolean;
  /** 필드 위 기준값 박스·안내(`.p-box`) */
  intro?: ReactNode;
  submitLabel: string;
  pendingLabel?: string;
  /** 푸터 왼쪽 끝 위험 행위(빨강 아웃라인) */
  danger?: ReactNode;
  /** 취소 오른쪽의 보조 저장(파랑 아웃라인) */
  secondary?: ReactNode;
  /** 입력과 무관한 사유로 제출할 수 없을 때(권한 없음 등) — 주 버튼 비활성 + 이 문장을 사유 줄에 */
  blockedReason?: string | null;
  /** 닫기(취소·✕·Esc·이탈 확인 후). 저장 성공은 호출부가 모달을 내려 닫는다 */
  onClose: () => void;
  returnFocus?: FocusTarget | null;
  children: ReactNode;
}

/**
 * 모달 폼. 필수가 비면 주 버튼 비활성 + 사유 한 줄(푸터 왼쪽), 제출 중 버튼 비활성 + 제자리 스피너.
 * 닫기: 입력이 바뀌었으면 확인(2단), 딤 클릭으로는 닫히지 않는다.
 */
export function ModalForm<V extends FieldValues>({ title, form, size = 'modal', context, contextLabel = '맥락 정보', icon, intro, submitLabel, pendingLabel, danger, secondary, blockedReason, onClose, returnFocus, children }: ModalFormProps<V>) {
  const titleId = useId();
  const reasonId = useId();
  const [discard, setDiscard] = useState(false);

  const requestClose = useCallback(() => {
    if (form.busy) return;
    if (form.dirty) setDiscard(true);
    else onClose();
  }, [form.busy, form.dirty, onClose]);

  const hint = blockedReason ?? form.reason;
  const disabled = !!blockedReason || form.missing.length > 0 || form.busy;
  const body = (
    <>
      <FormBanner form={form} />
      {intro}
      {children}
    </>
  );

  return (
    <>
      <Layer kind={size === 'confirm' ? 'confirm' : 'modal'} wide={size === 'wide'} dismissOnBackdrop={false} labelledBy={titleId} onClose={requestClose} busy={form.busy} returnFocus={returnFocus}>
        <FormScope form={form}>
          <FirstFieldFocus />
          <form className="c-modal-form" id={form.formId} onSubmit={form.onSubmit} noValidate aria-busy={form.busy || undefined} data-slot="modal-form">
            <fieldset className="c-fieldset" disabled={form.busy}>
              <div className="p-modal-h">
                <h2 id={titleId}>
                  {icon && (
                    <span className="c-confirm-ic" aria-hidden="true">
                      ⚠{' '}
                    </span>
                  )}
                  {title}
                </h2>
                <button className="p-btn ghost icon" type="button" aria-label="닫기" onClick={requestClose}>
                  ✕
                </button>
              </div>
              {size === 'wide' && context ? (
                <div className="p-modal-split">
                  <aside className="p-modal-ctx" aria-label={contextLabel}>
                    {context}
                  </aside>
                  <div className="p-modal-b">
                    {body}
                  </div>
                </div>
              ) : (
                <div className="p-modal-b">
                  {body}
                </div>
              )}
              <div className="p-modal-f">
                {danger}
                <span className="p-hint c-f-hint" id={reasonId} data-slot="submit-reason">
                  {hint}
                </span>
                <span className="p-spacer" />
                <button className="p-btn ghost" type="button" onClick={requestClose} data-action="cancel">
                  취소
                </button>
                {secondary}
                <button className="p-btn strong" type="submit" disabled={disabled} aria-describedby={hint ? reasonId : undefined} data-action="submit">
                  {form.busy ? (
                    <>
                      <span className="c-spin" aria-hidden="true" /> {pendingLabel ?? submitLabel}
                    </>
                  ) : (
                    submitLabel
                  )}
                </button>
              </div>
            </fieldset>
          </form>
        </FormScope>
      </Layer>
      {discard && (
        <ConfirmDialog
          icon
          title={DISCARD_TEXT.title}
          body={DISCARD_TEXT.hint}
          confirmLabel={DISCARD_TEXT.discard}
          cancelLabel={DISCARD_TEXT.keep}
          onConfirm={() => {
            setDiscard(false);
            onClose();
          }}
          onCancel={() => setDiscard(false)}
          actions={{ confirm: 'discard', cancel: 'keep-editing' }}
        />
      )}
      <LeaveGuard when={form.dirty && !form.busy} />
    </>
  );
}

// ---------------------------------------------------------------- 모달이 아닌 폼

/** 화면 안에 놓는 폼(카드·서랍 본문). 같은 배너·필수 사유·전송 중 규칙. 이탈 보호는 `LeaveGuard`가 건다 */
export function InlineForm<V extends FieldValues>({ form, submitLabel, pendingLabel, children, label }: { form: AppForm<V>; submitLabel: string; pendingLabel?: string; children: ReactNode; label: string }) {
  const reasonId = useId();
  return (
    <FormScope form={form}>
      <form className="c-inline-form" id={form.formId} onSubmit={form.onSubmit} noValidate aria-label={label} aria-busy={form.busy || undefined} data-slot="inline-form">
        <fieldset className="c-fieldset" disabled={form.busy}>
          <FormBanner form={form} />
          {children}
          <div className="c-inline-f">
            <button className="p-btn strong" type="submit" disabled={form.missing.length > 0 || form.busy} aria-describedby={form.reason ? reasonId : undefined} data-action="submit">
              {form.busy ? (
                <>
                  <span className="c-spin" aria-hidden="true" /> {pendingLabel ?? submitLabel}
                </>
              ) : (
                submitLabel
              )}
            </button>
            <span className="p-hint" id={reasonId} data-slot="submit-reason">
              {form.reason}
            </span>
          </div>
        </fieldset>
      </form>
      <LeaveGuard when={form.dirty && !form.busy} />
    </FormScope>
  );
}

// ---------------------------------------------------------------- 모달 교체(연속 업무)

/**
 * 연속 업무: `replace(next)`로 지금 모달을 내리고 같은 자리에서 다음 모달을 연다(`등록 후 접수`).
 * 초점 복귀 대상은 처음 `open`한 요소로 고정된다 — 마지막 모달을 닫으면 거기로 돌아간다.
 *
 * ```tsx
 * const flow = useModalFlow<'activity' | 'accept'>();
 * <button onClick={() => flow.open('activity')}>…</button>
 * {flow.key === 'activity' && <ActivityModal returnFocus={flow.returnFocus} onDone={() => flow.replace('accept')} onClose={flow.close} />}
 * ```
 */
export function useModalFlow<K extends string>() {
  const [cur, setCur] = useState<{ key: K; returnFocus: FocusTarget | null } | null>(null);
  const curRef = useRef(cur);
  useLayoutEffect(() => {
    curRef.current = cur;
  });
  // 초점 대상이 없어도 표식 객체는 둔다 — `close({ settled })`가 Layer의 자동 복귀를 끌 수 있게(복귀할 곳이 body면 아무 일도 하지 않는다)
  const grab = (): FocusTarget => captureFocus() ?? { el: document.body, key: null, region: null };
  const open = useCallback((key: K) => setCur({ key, returnFocus: grab() }), []);
  const replace = useCallback((key: K) => setCur((c) => ({ key, returnFocus: c?.returnFocus ?? grab() })), []);
  const close = useCallback(() => setCur(null), []);
  /** 행위가 성공해 연 버튼이 사라지는 닫힘 — Layer가 초점을 되돌리지 않는다(초점은 `useSettleFocus`가 정한다) */
  const closeSettled = useCallback(() => {
    releaseFocus(curRef.current?.returnFocus ?? null);
    setCur(null);
  }, []);
  return { key: cur?.key ?? null, returnFocus: cur?.returnFocus ?? null, open, replace, close, closeSettled };
}
