// 실서버 대조 시험 공통 — 노드에는 쿠키 저장소가 없어 Set-Cookie를 직접 들고 다닌다(브라우저의 같은 출처 쿠키 대신).
// 비밀번호·이메일은 환경 변수로만 받는다(저장소·로그에 두지 않는다). live-backend.test.ts의 같은 이름 도우미와 같은 동작.
import { createHash } from 'node:crypto';
import { closeSync, openSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createApiClient } from '../../src/api';
import type { MeOut } from '../../src/api/generated';

export function liveClient(base: string) {
  let cookie = '';
  let csrf: string | null = null;
  const origin = new URL(base).origin;
  const f: typeof fetch = async (input, init) => {
    const headers = new Headers(init?.headers);
    if (cookie) headers.set('Cookie', cookie);
    headers.set('Origin', origin);
    const res = await fetch(input, { ...init, headers });
    for (const c of res.headers.getSetCookie?.() ?? []) {
      const [pair] = c.split(';');
      const [name, value] = pair!.split('=');
      cookie = /max-age=0|expires=thu, 01 jan 1970/i.test(c) || !value ? '' : `${name}=${value}`;
    }
    return res;
  };
  const api = createApiClient({ baseUrl: `${base}/api/v1`, fetch: f, getCsrfToken: () => csrf, onUnauthenticated: () => {} });
  return { api, base, fetch: f, csrf: () => csrf, setCsrf: (t: string | null) => (csrf = t), getCookie: () => cookie, setCookie: (v: string) => (cookie = v) };
}

/**
 * 로그인. 같은 실행의 시험 파일들(병렬 작업자)이 사용자마다 한 번만 로그인하도록 세션 쿠키를 임시 파일에 나눠 쓴다 —
 * 같은 IP의 로그인은 분당 20회 제한이라(owner-decisions §6) 파일마다 로그인하면 live 단계가 429로 흔들린다. 쿠키가 만료·무효면 다시 로그인한다.
 */
export async function liveSignIn(base: string, email: string, password: string) {
  const c = liveClient(base);
  const file = path.join(tmpdir(), `chz-live-session-${createHash('sha1').update(`${base}|${email}`).digest('hex').slice(0, 12)}.json`);
  const reuse = async () => {
    try {
      c.setCookie((JSON.parse(readFileSync(file, 'utf8')) as { cookie: string }).cookie);
      c.setCsrf((await c.api.get<MeOut>('/auth/me')).data.csrfToken);
      return true;
    } catch {
      c.setCookie('');
      return false;
    }
  };
  if (await reuse()) return c;
  // 동시에 시작한 파일들이 모두 로그인하지 않게, 먼저 잡은 파일만 로그인하고 나머지는 그 세션을 기다린다(잠금 파일, 오래된 잠금은 버린다)
  const lock = `${file}.lock`;
  try {
    if (Date.now() - statSync(lock).mtimeMs > 30_000) unlinkSync(lock);
  } catch {
    /* 잠금 없음 */
  }
  let mine = false;
  try {
    closeSync(openSync(lock, 'wx'));
    mine = true;
  } catch {
    for (let i = 0; i < 100 && !(await reuse()); i += 1) await new Promise((r) => setTimeout(r, 200));
    if (c.getCookie()) return c;
  }
  try {
    // 잠금을 잡은 사이에 앞선 파일이 이미 로그인을 마쳤을 수 있다(확인 → 잠금 사이의 틈) — 다시 확인해 같은 사용자의 중복 로그인을 막는다.
    // 같은 IP의 로그인은 분당 20회 제한이라 live 단계 전체가 17회 안팎으로 빠듯하다(파일이 늘면 이 틈이 429로 드러난다).
    if (mine && (await reuse())) return c;
    const me = (await c.api.post<MeOut>('/auth/login', { email, password })).data;
    c.setCsrf(me.csrfToken);
    try {
      writeFileSync(file, JSON.stringify({ cookie: c.getCookie() }));
    } catch {
      /* 쓰지 못해도 이 파일만 직접 로그인한 것 */
    }
    return c;
  } finally {
    if (mine) {
      try {
        unlinkSync(lock);
      } catch {
        /* 이미 없음 */
      }
    }
  }
}
