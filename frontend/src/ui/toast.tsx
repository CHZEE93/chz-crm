/**
 * 성공 토스트 (화면 상태 5종의 `success`) — 하단 가운데 다크 pill, 문장 한 줄(스킬 `.p-toast`, screen-spec §1 피드백).
 * 업무 전이에는 `되돌리기`를 두지 않는다. 오류는 토스트가 아니라 발생 위치의 배너·힌트로 알린다(design-system-mapping §4.3).
 *
 * 라이브 영역(`role="status"`, `data-state-region="toast"`)은 늘 DOM에 있고 안의 토스트만 바뀐다 —
 * 처음부터 있던 라이브 영역이어야 보조 기술이 새 문장을 읽는다.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

export const TOAST_MS = 4000;
export const ACTION_TOAST_MS = 8000;

/** `tone: 'error'`는 낙관적 갱신 실패 등(screen-spec §10 오류 토스트 변형) — 글자 앞 ⚠로 색에만 기대지 않는다 */
export type ToastOptions = {
  tone?: 'error';
  /** 토스트 안의 버튼 하나(예: 저장 전 편집의 `되돌리기`). 업무 전이에는 쓰지 않는다. 누르면 토스트가 닫힌다. 버튼이 있으면 읽고 누를 시간을 위해 더 오래 둔다 */
  action?: { label: string; onAction: () => void };
};
type Show = (message: string, opts?: ToastOptions) => void;
const ToastContext = createContext<Show | null>(null);

export function ToastProvider({ children, duration = TOAST_MS }: { children: ReactNode; duration?: number }) {
  const [toast, setToast] = useState<{ id: number; message: string; tone?: 'error'; action?: ToastOptions['action'] } | null>(null);
  const show = useCallback<Show>((message, opts) => setToast((t) => ({ id: (t?.id ?? 0) + 1, message, tone: opts?.tone, action: opts?.action })), []);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), toast.action ? Math.max(duration, ACTION_TOAST_MS) : duration);
    return () => clearTimeout(timer);
  }, [toast, duration]);
  const value = useMemo(() => show, [show]);
  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="c-toast-live" role="status" aria-live="polite" data-state-region="toast" data-state={toast ? (toast.tone === 'error' ? 'error' : 'success') : undefined}>
        {toast && (
          <div className="p-toast" key={toast.id} data-tone={toast.tone}>
            {toast.tone === 'error' && <span aria-hidden="true">⚠ </span>}
            <span>{toast.message}</span>
            {toast.action && (
              <>
                {' '}
                <button
                  type="button"
                  onClick={() => {
                    toast.action!.onAction();
                    setToast(null);
                  }}
                >
                  {toast.action.label}
                </button>
              </>
            )}
          </div>
        )}
      </div>
    </ToastContext.Provider>
  );
}

/** 성공 토스트 띄우기. Provider 밖(테스트 등)에서는 아무 일도 하지 않는다 */
export function useToast(): Show {
  return useContext(ToastContext) ?? noop;
}

function noop() {}
