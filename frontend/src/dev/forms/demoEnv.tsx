/**
 * 폼 예시의 환경(가짜 서버 + API 클라이언트) — **개발 전용**.
 * /dev/forms 와 FE-03d 영업기회 상세 예시가 같은 환경(모듈 하나)을 쓴다. 시나리오는 sessionStorage에 남는다.
 * 테스트는 `DemoEnvProvider`로 자기 서버(지연 0)를 넣는다.
 */
import { createContext, useContext, useEffect, useId, useSyncExternalStore } from 'react';
import { createApiClient, type ApiClient } from '../../api/client';
import { FORM_SCENARIOS, createFakeFormServer, type FakeFormServer, type FormScenario } from './fakeFormServer';

export interface DemoEnv {
  api: ApiClient;
  server: FakeFormServer;
  /** 412 `최신 내용 불러오기` — 실제 화면은 상세를 다시 조회한다(`refetchAfterVersionConflict`). 여기서는 서버 버전을 읽어 온다 */
  refetchVersion: (resource: string) => Promise<number>;
}

const SCENARIO_KEY = 'chz-crm-dev-form-scenario';

export function createDemoEnv(server: FakeFormServer, latencyMs = 300): DemoEnv {
  return {
    server,
    api: createApiClient({ fetch: server.fetch, getCsrfToken: () => 'dev-csrf' }),
    refetchVersion: (resource) => new Promise((resolve) => setTimeout(() => resolve(server.versionOf(resource)), latencyMs)),
  };
}

let shared: DemoEnv | null = null;
export function sharedDemoEnv(): DemoEnv {
  if (!shared) {
    let initial: FormScenario = 'normal';
    try {
      const v = sessionStorage.getItem(SCENARIO_KEY) as FormScenario | null;
      if (v && FORM_SCENARIOS.some((s) => s.value === v)) initial = v;
    } catch {
      /* 무시 */
    }
    shared = createDemoEnv(createFakeFormServer({ initialScenario: initial }));
  }
  return shared;
}

const Ctx = createContext<DemoEnv | null>(null);
export const DemoEnvProvider = Ctx.Provider;
export function useDemoEnv(): DemoEnv {
  return useContext(Ctx) ?? sharedDemoEnv();
}

/** 시나리오 선택 + 서버가 받은 요청 기록(멱등 키 재사용·새 키를 눈으로 확인) */
export function FormScenarioBar() {
  const { server } = useDemoEnv();
  const id = useId();
  const scenario = useSyncExternalStore(server.subscribe, server.scenario);
  const log = useSyncExternalStore(
    server.subscribe,
    () => server.log.length + ':' + (server.log[server.log.length - 1]?.outcome ?? ''),
  );
  void log;
  useEffect(() => {
    (window as unknown as { __chzDevFormServer?: FakeFormServer }).__chzDevFormServer = server;
  }, [server]);
  const rows = server.log.slice(-5).reverse();
  return (
    <section className="p-card c-devpanel c-devforms" data-dev-only="" aria-label="폼 응답 시나리오">
      <div className="c-devforms-row">
        <b>개발용 예시</b>
        <label htmlFor={id}>폼 응답 시나리오</label>
        <select
          id={id}
          className="p-select"
          value={scenario}
          onChange={(e) => {
            server.setScenario(e.target.value as FormScenario);
            try {
              sessionStorage.setItem(SCENARIO_KEY, e.target.value);
            } catch {
              /* 무시 */
            }
          }}
        >
          {FORM_SCENARIOS.map((s) => (
            <option key={s.value} value={s.value}>
              {s.label}
            </option>
          ))}
        </select>
        <span className="p-hint">다음 제출부터 적용</span>
        <span className="c-spacer" />
        <button className="p-btn" type="button" onClick={() => server.reset()}>
          요청 기록 지우기
        </button>
      </div>
      <ol className="c-reqlog" aria-label="서버가 받은 요청(최근 5건)">
        {rows.length === 0 && <li>아직 요청이 없습니다.</li>}
        {rows.map((r) => (
          <li key={r.seq} data-replayed={r.replayed || undefined}>
            <span>#{r.seq}</span>
            <span>
              {r.method} {r.path.replace('/api/v1', '')}
            </span>
            <span>
              멱등 키 <code>{r.key ? r.key.slice(0, 8) : '—'}</code>
            </span>
            <span>If-Match {r.ifMatch ?? '—'}</span>
            <span>
              결과 {r.outcome}
              {r.replayed ? ' · 같은 키 = 최초 결과' : ''}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}
