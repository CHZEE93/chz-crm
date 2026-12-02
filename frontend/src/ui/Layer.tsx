/**
 * 떠 있는 레이어(서랍·확인 창·사유 창)의 공통 동작 (FE-03d) — screen-spec §1 서랍·키보드.
 *
 *   - `role="dialog"` + `aria-modal="true"`, 뒤 화면은 딤(`.c-drawer-ov` / `.p-overlay`)
 *   - 초점 가둠: 열리면 레이어 안 첫 요소(`data-autofocus`가 있으면 그것)에 초점, `Tab`·`Shift+Tab`은 레이어 안에서만 돈다,
 *     밖으로 나간 초점은 되돌린다
 *   - `Esc`로 닫기(맨 위 레이어만), 어두운 배경(딤) 클릭은 입력이 없는 확인 창(`confirm`)만 닫는다(오너 결정 — 서랍·입력 모달은 입력 유실 방지로 닫지 않음). 전송 중(`busy`)에는 둘 다 닫지 않는다. 닫으면 연 요소로 초점 복귀(`ui/focus.ts` — 다시 그려졌으면 같은 키의 새 요소, 사라졌으면 영역의 첫 요소)
 *   - 셸(.p-app)로 포털 — 본문의 스크롤·sticky 안에서 잘리지 않고, .p-app 범위의 대비 보정 CSS가 그대로 적용된다
 *
 * FE-03e의 폼·모달 공통이 이 컴포넌트를 쓰거나 같은 동작으로 교체한다(경계: frontend/docs/fe-03d-record-detail.md §6).
 */
import { useLayoutEffect, useRef, useState, type MouseEvent, type PointerEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { captureFocus, focusableIn, restoreFocus } from './focus';

const stack: symbol[] = [];

export interface LayerProps {
  /** `drawer` = 오른쪽 480 서랍, `modal` = 가운데 모달(확인 창 `confirm` 폭 360) */
  kind: 'drawer' | 'modal' | 'confirm';
  /** 레이어 이름(제목 요소 id) */
  labelledBy: string;
  onClose: () => void;
  children: ReactNode;
  /** 닫을 수 없는 동안(전송 중) Esc를 무시한다 */
  busy?: boolean;
}

export function Layer({ kind, labelledBy, onClose, busy, children }: LayerProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [opener] = useState(() => captureFocus());
  const closeRef = useRef(onClose);
  const busyRef = useRef(!!busy);
  useLayoutEffect(() => {
    closeRef.current = onClose;
    busyRef.current = !!busy;
  });

  useLayoutEffect(() => {
    const id = Symbol('layer');
    stack.push(id);
    const root = ref.current!;
    const first = root.querySelector<HTMLElement>('[data-autofocus]') ?? focusableIn(root)[0] ?? root;
    first.focus();

    const onKey = (e: KeyboardEvent) => {
      if (stack[stack.length - 1] !== id) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (!busyRef.current) closeRef.current();
        return;
      }
      if (e.key !== 'Tab') return;
      const items = focusableIn(root);
      if (!items.length) {
        e.preventDefault();
        return;
      }
      const a = document.activeElement as HTMLElement | null;
      const i = a ? items.indexOf(a) : -1;
      if (e.shiftKey && (i <= 0 || !root.contains(a))) {
        e.preventDefault();
        items[items.length - 1]!.focus();
      } else if (!e.shiftKey && (i === items.length - 1 || !root.contains(a))) {
        e.preventDefault();
        items[0]!.focus();
      }
    };
    const onFocusIn = (e: FocusEvent) => {
      if (stack[stack.length - 1] !== id) return;
      if (e.target instanceof Node && !root.contains(e.target)) (focusableIn(root)[0] ?? root).focus();
    };
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('focusin', onFocusIn);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('focusin', onFocusIn);
      const at = stack.indexOf(id);
      if (at >= 0) stack.splice(at, 1);
      // 닫은 뒤 연 요소로 돌아간다 — 같은 화면 갱신에서 연 요소가 새로 그려질 수 있으므로 그리기가 끝난 뒤(마이크로태스크)에 찾는다.
      // 위에 다른 레이어가 남아 있거나 새로 열렸으면 그 레이어가 초점을 쥔다.
      queueMicrotask(() => {
        if (!stack.length) restoreFocus(opener);
      });
    };
  }, [opener]);

  const dialog = (
    <div className={kind === 'drawer' ? 'c-drawer c-layer' : kind === 'confirm' ? 'p-modal confirm c-layer' : 'p-modal c-layer'} role="dialog" aria-modal="true" aria-labelledby={labelledBy} tabIndex={-1} ref={ref}>
      {children}
    </div>
  );
  // 딤을 누르면 입력이 없는 확인 창만 닫는다. 전송 중에는 닫지 않는다.
  // 누름과 뗌이 모두 배경일 때만 — 레이어 안에서 끌어 선택하다 배경에서 떼도 닫히지 않게, 그리고 누른 뒤 브라우저의 초점 이동이 끝난 다음(click)에
  // 닫아야 닫은 뒤 초점이 연 요소로 돌아간다(누름 시점에 닫으면 곧이어 초점이 body로 풀린다).
  const downOnBackdrop = useRef(false);
  const onBackdropDown = (e: PointerEvent<HTMLDivElement>) => {
    downOnBackdrop.current = e.target === e.currentTarget;
  };
  const onBackdropClick = (e: MouseEvent<HTMLDivElement>) => {
    const hit = downOnBackdrop.current && e.target === e.currentTarget;
    downOnBackdrop.current = false;
    if (hit && !busy && kind === 'confirm') onClose(); // 입력이 없는 확인 창만 — 서랍·모달은 딤 클릭으로 닫지 않는다(입력 유실 방지)
  };
  return createPortal(
    kind === 'drawer' ? (
      <div className="c-drawer-ov" data-layer="drawer" onPointerDown={onBackdropDown} onClick={onBackdropClick}>
        {dialog}
      </div>
    ) : (
      <div className="p-overlay" data-layer="modal" onPointerDown={onBackdropDown} onClick={onBackdropClick}>
        {dialog}
      </div>
    ),
    document.querySelector<HTMLElement>('.p-app') ?? document.body,
  );
}
