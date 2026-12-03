/**
 * 로그인 입력(이메일·비밀번호) — /login 화면과 세션 만료 모달이 같이 쓴다 (FE-04, FE-03e 폼 공통 위).
 *
 * 실패 안내 (screen-spec §10 로그인 실패):
 *  - 401(없는 계정·틀린 비밀번호·비활성 …은 서버가 모두 같은 401) → 이유를 구분하지 않는 한 문장
 *  - 429 계정 잠금 → `로그인 시도가 많아 잠시 잠겼습니다. …` + 서버가 준 남은 시간(`Retry-After`). 수치(20회·1분)는 문구에 넣지 않는다
 *  - 429 같은 IP의 과도한 시도 → `요청이 많습니다. 잠시 후 다시 시도하세요.` (+ 남은 시간)
 * 서버는 두 429를 같은 코드(`RATE_LIMITED`)로 보내서 본문 문구(`detail`)로 가른다 — 백엔드 문서에 구분 코드가 없다(보고).
 * 비밀번호는 입력 칸·요청 본문에만 있다. 오류 객체·로그·요청 정보에는 들어가지 않는다(ApiError.request는 메서드·URL뿐).
 */
import { useEffect, useRef, useState } from 'react';
import type { UseFormReturn } from 'react-hook-form';
import { Submission, describeError, isApiError, type ApiResponse } from '../api';
import { ErrorBanner, FormScope, TextField, useAppForm, type AppForm } from '../forms';
import type { AuthSession } from './me';

export interface LoginValues {
  email: string;
  password: string;
}

export const LOGIN_TEXT = {
  badCredentials: '이메일 또는 비밀번호가 올바르지 않습니다.',
  locked: '로그인 시도가 많아 잠시 잠겼습니다. 잠시 후 다시 시도하거나 운영 관리자에게 문의하세요.',
  tooManyRequests: '요청이 많습니다. 잠시 후 다시 시도하세요.',
  retryReady: '지금 다시 시도할 수 있습니다.',
} as const;

/** 서버가 계정 잠금 429에 쓰는 본문 문구의 앞부분(백엔드 routes.py `AccountLocked`) — IP 제한 문구와 가르는 유일한 단서 */
const LOCK_DETAIL_MARK = '로그인 실패';

export type LoginNoticeKind = 'badCredentials' | 'locked' | 'tooManyRequests' | 'other';

export interface LoginNotice {
  kind: LoginNoticeKind;
  message: string;
  /** 429일 때 서버가 준 남은 초(`Retry-After`). 없으면 null */
  retryAfterSeconds: number | null;
}

export function loginNotice(error: unknown): LoginNotice {
  if (isApiError(error)) {
    const p = error.problem;
    if (p.kind === 'unauthenticated') return { kind: 'badCredentials', message: LOGIN_TEXT.badCredentials, retryAfterSeconds: null };
    if (p.kind === 'rateLimited') {
      const locked = (p.detail ?? '').includes(LOCK_DETAIL_MARK);
      return { kind: locked ? 'locked' : 'tooManyRequests', message: locked ? LOGIN_TEXT.locked : LOGIN_TEXT.tooManyRequests, retryAfterSeconds: p.retryAfterSeconds };
    }
  }
  return { kind: 'other', message: describeError(error).message, retryAfterSeconds: null };
}

/** 남은 시간 문구: 60초 미만 `n초`, 이상 `m분 s초`(0초는 생략) */
export function formatRemaining(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  if (s < 60) return `${s}초`;
  const m = Math.floor(s / 60);
  const r = s % 60;
  return r ? `${m}분 ${r}초` : `${m}분`;
}

/** 로그인 호출을 폼의 제출 단위로 감싼다 — 멱등 키·If-Match를 보내지 않는 평범한 POST(`/auth/login`) */
function loginSubmission(values: LoginValues, login: (email: string, password: string) => Promise<{ session: AuthSession; userChanged: boolean }>) {
  return new Submission<{ session: AuthSession; userChanged: boolean }>({ key: 'login', path: '/auth/login', body: undefined, ifMatch: null }, async () => {
    const data = await login(values.email.trim(), values.password);
    const res: ApiResponse<{ session: AuthSession; userChanged: boolean }> = {
      data,
      status: 200,
      version: null,
      etag: null,
      traceId: null,
      location: null,
      headers: new Headers(),
    };
    return res;
  });
}

export function useLoginForm(opts: {
  defaultEmail?: string;
  login: (email: string, password: string) => Promise<{ session: AuthSession; userChanged: boolean }>;
  onSuccess: (r: { session: AuthSession; userChanged: boolean }) => void;
}): AppForm<LoginValues> {
  const form = useAppForm<LoginValues, { session: AuthSession; userChanged: boolean }>({
    defaultValues: { email: opts.defaultEmail ?? '', password: '' },
    prepare: (v) => loginSubmission(v, opts.login),
    onSuccess: (res) => opts.onSuccess(res.data),
  });
  // 서버가 거절한 시도(401·429 …)는 비밀번호 칸을 비운다(이메일은 유지). 응답을 받지 못한 실패(`canResend`)는 같은 입력으로 다시 시도할 수 있게 둔다
  const err = form.problem?.error;
  const resendable = form.problem?.canResend ?? false;
  const cleared = useRef<unknown>(null);
  const { setValue } = form.methods as UseFormReturn<LoginValues>;
  useEffect(() => {
    if (err && !resendable && cleared.current !== err) {
      cleared.current = err;
      setValue('password', '');
    }
  }, [err, resendable, setValue]);
  return form;
}

const errorIds = new WeakMap<object, number>();
let nextErrorId = 0;
/** 오류마다 하나씩 — 새 429가 오면 남은 시간 세기를 다시 시작한다 */
function errorId(e: unknown): number {
  if (typeof e !== 'object' || e === null) return 0;
  let id = errorIds.get(e);
  if (id === undefined) errorIds.set(e, (id = ++nextErrorId));
  return id;
}

/** 429의 남은 시간을 1초마다 줄여 보여 준다. 읽기 도우미에는 매초 알리지 않는다(aria-live off) */
function Countdown({ seconds }: { seconds: number }) {
  const [until] = useState(() => Date.now() + seconds * 1000);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);
  const left = Math.max(0, Math.ceil((until - now) / 1000));
  return (
    <span aria-live="off" data-slot="login-retry">
      {left > 0 ? `${formatRemaining(left)} 후 다시 시도할 수 있습니다.` : LOGIN_TEXT.retryReady}
    </span>
  );
}

/** 로그인 실패 안내(배너). 서버 오류가 없으면 아무것도 그리지 않는다 */
export function LoginNoticeBanner({ form }: { form: AppForm<LoginValues> }) {
  const p = form.problem;
  if (!p) return null;
  const n = loginNotice(p.error);
  const d = describeError(p.error);
  const retry = p.canResend && n.kind === 'other';
  return (
    <ErrorBanner
      display={{ ...d, message: n.message }}
      bannerId={form.bannerId}
      actions={retry ? [{ key: 'retry', label: '다시 시도', onClick: () => form.retry() }] : undefined}
    />
  );
}

/** 이메일·비밀번호 칸 (autocomplete 힌트로 비밀번호 관리자가 동작한다) */
export function LoginFields({ form, autoFocus }: { form: AppForm<LoginValues>; autoFocus?: 'email' | 'password' }) {
  const p = form.problem;
  const n = p ? loginNotice(p.error) : null;
  return (
    <FormScope form={form}>
      {n && n.retryAfterSeconds !== null && (
        <p className="p-hint c-login-retry" role="status">
          <Countdown key={errorId(p?.error)} seconds={n.retryAfterSeconds} />
        </p>
      )}
      <TextField name="email" label="이메일" required type="email" inputMode="email" autoComplete="username" autoFocus={autoFocus === 'email'} maxLength={320} />
      <TextField name="password" label="비밀번호" required type="password" autoComplete="current-password" autoFocus={autoFocus === 'password'} maxLength={1024} />
    </FormScope>
  );
}
