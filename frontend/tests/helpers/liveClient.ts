// 실서버 대조 시험 공통 — 노드에는 쿠키 저장소가 없어 Set-Cookie를 직접 들고 다닌다(브라우저의 같은 출처 쿠키 대신).
// 비밀번호·이메일은 환경 변수로만 받는다(저장소·로그에 두지 않는다). live-backend.test.ts의 같은 이름 도우미와 같은 동작.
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
  return { api, setCsrf: (t: string | null) => (csrf = t) };
}

export async function liveSignIn(base: string, email: string, password: string) {
  const c = liveClient(base);
  const me = (await c.api.post<MeOut>('/auth/login', { email, password })).data;
  c.setCsrf(me.csrfToken);
  return c;
}
