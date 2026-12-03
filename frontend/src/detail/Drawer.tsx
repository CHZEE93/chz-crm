/**
 * 서랍(drawer) — 오른쪽에서 여는 480 폭 떠 있는 레이어 (screen-spec §1 서랍, §8, design-system-mapping §7).
 * 머리(제목·상태·✕) / 본문(스크롤) / 푸터(버튼). 모달과 같은 초점 규칙(`ui/Layer.tsx`): 초점 가둠 · `Esc`·`✕`·`닫기`로 닫기 ·
 * 닫은 뒤 연 요소로 초점 복귀. 한 번에 하나 — 호출부가 상태를 하나만 둔다. 뒤 화면은 딤.
 * 그림자는 이 레이어에만(`--p-shadow-modal`).
 *
 * 푸터를 주지 않으면 `닫기` 버튼 하나. 처리 버튼이 있는 서랍(Task `완료 처리` 등)은 `footer`에 `<button>`들을 넣는다 —
 * 폼·확인 모달은 FE-03e.
 */
import { useId, type ReactNode } from 'react';
import { Layer } from '../ui/Layer';

export interface DrawerProps {
  title: string;
  /** 제목 옆 상태(칩·글자) */
  status?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  /** 푸터 버튼들(오른쪽 끝 정렬). 없으면 `닫기` */
  footer?: ReactNode;
  /** 서랍 본문 영역 이름(`data-state-region`) */
  region?: string;
}

export function Drawer({ title, status, onClose, children, footer, region }: DrawerProps) {
  const titleId = useId();
  return (
    <Layer kind="drawer" labelledBy={titleId} onClose={onClose}>
      <div className="c-drawer-h">
        <h2 id={titleId}>{title}</h2>
        {status}
        <button className="p-btn ghost icon" type="button" onClick={onClose} aria-label="닫기" data-action="drawer-close">
          ✕
        </button>
      </div>
      <div className="c-drawer-b" data-state-region={region}>
        {children}
      </div>
      <div className="c-drawer-f">
        <span className="c-spacer" />
        {footer ?? (
          <button className="p-btn ghost" type="button" onClick={onClose} data-action="drawer-dismiss">
            닫기
          </button>
        )}
      </div>
    </Layer>
  );
}
