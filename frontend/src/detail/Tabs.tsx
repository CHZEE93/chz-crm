/**
 * 탭 (screen-spec §1 키보드, design-system-mapping §7) — WAI-ARIA 탭: `role=tablist`/`tab`/`tabpanel`,
 * `←` `→` `Home` `End`로 바로 전환(선택과 동시에 초점), 선택된 탭만 탭 순서(`tabindex=0`)에 들어간다.
 * 건수 배지(`활동 12`)는 `count`. 선택 탭은 **URL 검색 파라미터 `tab`과 동기화**한다(`useTabParam`):
 * 새로고침·링크 공유로 같은 탭이 열리고, 기본 탭은 URL에 쓰지 않는다. 탭을 바꿔도 기록 항목을 쌓지 않는다(replace) —
 * 뒤로가기는 탭이 아니라 목록으로 간다. 목록 맥락(기록 상태)·다른 검색 파라미터·해시는 보존한다.
 */
import { useCallback, useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router';

export interface TabDef {
  id: string;
  label: string;
  /** 건수 배지 */
  count?: number | string | null;
}

export const TAB_PARAM = 'tab';

/** URL ↔ 선택 탭. 정의에 없는 값은 기본(첫) 탭으로 읽는다 */
export function useTabParam(tabs: readonly TabDef[], param: string = TAB_PARAM): [string, (id: string) => void] {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const first = tabs[0]!.id;
  const raw = params.get(param);
  const selected = raw && tabs.some((t) => t.id === raw) ? raw : first;
  const select = useCallback(
    (id: string) => {
      const next = new URLSearchParams(location.search);
      if (id === first) next.delete(param);
      else next.set(param, id);
      const search = next.toString();
      void navigate({ pathname: location.pathname, search: search ? `?${search}` : '', hash: location.hash }, { replace: true, state: location.state });
    },
    [navigate, param, first, location.pathname, location.search, location.hash, location.state],
  );
  return [selected, select];
}

export interface TabsProps {
  tabs: readonly TabDef[];
  selectedId: string;
  onSelect: (id: string) => void;
  /** tablist의 접근 이름 */
  label: string;
  /** 탭·패널 id 접두사(`TabPanel`과 같은 값, `useTabIds`) */
  idPrefix: string;
}

export const tabId = (prefix: string, id: string) => `${prefix}-tab-${id}`;
export const panelId = (prefix: string, id: string) => `${prefix}-panel-${id}`;

/** 탭·패널 id 접두사 */
export function useTabIds(): string {
  return useId().replace(/:/g, '');
}

export function Tabs({ tabs, selectedId, onSelect, label, idPrefix }: TabsProps) {
  const ref = useRef<HTMLDivElement>(null);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    // 초점이 있는 탭 기준 — 키를 빠르게 누를 때 선택(URL) 갱신이 늦어도 어긋나지 않는다
    const focused = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>('[role="tab"]')?.dataset.tab;
    const i = tabs.findIndex((t) => t.id === (focused ?? selectedId));
    let n = -1;
    if (e.key === 'ArrowRight') n = (i + 1) % tabs.length;
    else if (e.key === 'ArrowLeft') n = (i - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') n = 0;
    else if (e.key === 'End') n = tabs.length - 1;
    if (n < 0) return;
    e.preventDefault();
    onSelect(tabs[n]!.id);
    ref.current?.querySelectorAll<HTMLElement>('[role="tab"]')[n]?.focus();
  };
  return (
    <div className="c-tabs" role="tablist" aria-label={label} ref={ref} onKeyDown={onKeyDown}>
      {tabs.map((t) => {
        const on = t.id === selectedId;
        return (
          <button
            key={t.id}
            type="button"
            role="tab"
            id={tabId(idPrefix, t.id)}
            aria-controls={panelId(idPrefix, t.id)}
            aria-selected={on}
            tabIndex={on ? 0 : -1}
            data-tab={t.id}
            onClick={() => onSelect(t.id)}
          >
            {t.label}
            {t.count !== undefined && t.count !== null && (
              <>
                {' '}
                <span className="c-tabn">{t.count}</span>
              </>
            )}
          </button>
        );
      })}
    </div>
  );
}

/** 탭 패널 — 선택된 패널만 내용을 그린다(안의 조회는 그 탭을 열 때 시작) */
export function TabPanel({ idPrefix, id, selected, children, keepMounted }: { idPrefix: string; id: string; selected: boolean; children: ReactNode; /** 숨겨도 내용을 지우지 않는다(편집 중인 입력이 탭을 옮겨도 남게) */ keepMounted?: boolean }) {
  return (
    <div className="c-tabpanel" role="tabpanel" id={panelId(idPrefix, id)} aria-labelledby={tabId(idPrefix, id)} tabIndex={0} hidden={!selected}>
      {selected || keepMounted ? children : null}
    </div>
  );
}
