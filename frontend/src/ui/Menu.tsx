/**
 * 메뉴 버튼 + 떠 있는 메뉴(스킬 `.p-pop`·`.p-menu-item`) — 행 끝 `⋯` 빠른 행위, 셀렉트형 필터(`분류 ⌄`)에 쓴다.
 *
 * 키보드(WAI-ARIA 메뉴 버튼): 열면 첫 항목(선택된 항목이 있으면 그것)에 초점, `↑` `↓` `Home` `End`로 이동,
 * `Enter`·`Space`로 고름, `Esc`로 닫음, `Tab`은 닫고 다음 요소로.
 * 닫은 뒤 초점(screen-spec §1 키보드, FE-03a 아바타 메뉴와 같은 규칙): `Esc`·항목 선택 → 연 버튼으로.
 * 바깥 클릭 → 누른 곳이 초점을 받지 않는 곳일 때만 연 버튼으로(다른 컨트롤을 눌렀으면 거기에 둔다).
 * 위험 항목(`실패 처리` 등)은 본문 색 글자 + 앞 빨강 ⚠(design-system-mapping §11.2 C).
 */
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

export interface MenuItem {
  label: string;
  onSelect: () => void;
  /** 선택형 메뉴(menuitemradio)의 현재 값 */
  checked?: boolean;
  danger?: boolean;
  disabled?: boolean;
  /** 항목 오른쪽 보조 글자 — 비활성 사유(`availableActions`의 reasonCode 문구) */
  hint?: string;
}

export interface MenuButtonProps {
  items: readonly MenuItem[];
  /** 메뉴의 접근 이름 */
  menuLabel: string;
  /** 버튼 접근 이름(글자가 기호뿐일 때) */
  buttonLabel?: string;
  className: string;
  children: ReactNode;
  /** 메뉴를 버튼 오른쪽 끝에 맞춘다(행 끝 ⋯) */
  alignEnd?: boolean;
  /** 선택형(menuitemradio) */
  selectable?: boolean;
  'data-focus-key'?: string;
  /** 열림·닫힘 알림 — 항목이 열릴 때 늦게 정해지는 메뉴(카드 `⋯`의 단건 조회)가 시작 신호로 쓴다 */
  onOpenChange?: (open: boolean) => void;
}

export function MenuButton({ items, menuLabel, buttonLabel, className, children, alignEnd, selectable, onOpenChange, ...rest }: MenuButtonProps) {
  const [open, setOpenState] = useState(false);
  const setOpen = (v: boolean) => {
    setOpenState(v);
    onOpenChange?.(v);
  };
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
  // 메뉴 위치를 잡은 때의 버튼 좌표 — 스크롤로 버튼이 실제로 움직였을 때만 닫는다(아래 onScroll)
  const anchorRef = useRef<{ top: number; left: number } | null>(null);

  const close = (focusButton: boolean) => {
    setOpen(false);
    setPos(null);
    if (focusButton) btnRef.current?.focus();
  };

  // 위치: 버튼 아래, 화면 밖으로 나가지 않게
  useLayoutEffect(() => {
    if (!open || !btnRef.current || !menuRef.current) return;
    const r = btnRef.current.getBoundingClientRect();
    anchorRef.current = { top: r.top, left: r.left };
    const w = menuRef.current.offsetWidth;
    const h = menuRef.current.offsetHeight;
    let left = alignEnd ? r.right - w : r.left;
    left = Math.max(8, Math.min(left, window.innerWidth - w - 8));
    let top = r.bottom + 4;
    if (top + h > window.innerHeight - 8 && r.top - h - 4 > 8) top = r.top - h - 4;
    setPos({ top, left });
  }, [open, alignEnd]);

  // 열리면 초점: 선택된 항목 → 첫 항목
  useEffect(() => {
    if (!open || !pos) return;
    const els = menuItems(menuRef.current);
    const checked = els.find((el) => el.getAttribute('aria-checked') === 'true');
    // 쓸 수 있는 항목이 아직 없으면(불러오는 중) 메뉴 자체가 초점을 받아 Esc가 동작한다
    (checked ?? els[0] ?? menuRef.current)?.focus();
  }, [open, pos]);

  // 불러오는 동안 메뉴 자체에 있던 초점은 항목이 생기면 첫 항목으로
  const enabledCount = items.filter((it) => !it.disabled).length;
  useEffect(() => {
    if (!open || !menuRef.current || document.activeElement !== menuRef.current) return;
    menuItems(menuRef.current)[0]?.focus();
  }, [open, enabledCount]);

  // 바깥 클릭·스크롤·창 크기 변경으로 닫기
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (menuRef.current?.contains(t) || btnRef.current?.contains(t)) return;
      const focusable = (t as Element).closest?.('a[href], button, input, select, textarea, [tabindex]');
      close(false);
      // 초점을 받지 않는 곳을 눌렀으면 연 버튼으로 — mousedown의 기본 동작(초점 해제)이 끝난 뒤에 옮긴다
      if (!focusable) setTimeout(() => btnRef.current?.focus(), 0);
    };
    const onScroll = (e: Event) => {
      if (menuRef.current?.contains(e.target as Node)) return;
      // 스크롤 이벤트는 다음 프레임에 전달된다 — 메뉴를 열기 전에 끝난 스크롤(방금 버튼에 초점이 가며 행이 보이게 밀린 것)의
      // 이벤트가 메뉴가 열린 뒤 도착해도 버튼이 제자리면 닫지 않는다. 메뉴는 fixed라 버튼이 움직였을 때만 떨어진다
      const a = anchorRef.current;
      const r = btnRef.current?.getBoundingClientRect();
      if (a && r && Math.abs(r.top - a.top) < 0.5 && Math.abs(r.left - a.left) < 0.5) return;
      close(false);
    };
    const onResize = () => close(false);
    document.addEventListener('pointerdown', onDown, true);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
    };
  }, [open]);

  const onMenuKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const els = menuItems(menuRef.current);
    const i = els.indexOf(document.activeElement as HTMLElement);
    const go = (n: number) => {
      e.preventDefault();
      els[(n + els.length) % els.length]?.focus();
    };
    if (e.key === 'ArrowDown') go(i + 1);
    else if (e.key === 'ArrowUp') go(i - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(els.length - 1);
    else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close(true);
    } else if (e.key === 'Tab') close(false);
  };

  const onButtonKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setOpen(true);
    }
  };

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className={className}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={buttonLabel}
        onClick={(e) => {
          e.stopPropagation();
          if (open) close(false);
          else setOpen(true);
        }}
        onKeyDown={onButtonKeyDown}
        data-focus-key={rest['data-focus-key']}
      >
        {children}
      </button>
      {open && (
        <div
          ref={menuRef}
          id={menuId}
          className="p-pop"
          role="menu"
          tabIndex={-1}
          aria-label={menuLabel}
          onKeyDown={onMenuKeyDown}
          onClick={(e) => e.stopPropagation()}
          // 위치를 재기 전에는 보이지 않게(깜빡임 방지). 좌표는 CSSOM으로만 넣는다(CSP style-src 'self')
          style={pos ? { top: pos.top, left: pos.left } : { visibility: 'hidden', top: 0, left: 0 }}
        >
          {items.map((it, i) => (
            <button
              key={i}
              type="button"
              className={it.danger ? 'p-menu-item danger' : 'p-menu-item'}
              role={selectable ? 'menuitemradio' : 'menuitem'}
              aria-checked={selectable ? !!it.checked : undefined}
              disabled={it.disabled}
              tabIndex={-1}
              onClick={() => {
                close(true);
                it.onSelect();
              }}
            >
              {it.label}
              {it.hint && <small>{it.hint}</small>}
            </button>
          ))}
        </div>
      )}
    </>
  );
}

function menuItems(menu: HTMLElement | null): HTMLElement[] {
  return menu ? [...menu.querySelectorAll<HTMLElement>('[role^="menuitem"]:not(:disabled)')] : [];
}
