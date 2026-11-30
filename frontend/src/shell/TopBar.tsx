/**
 * 상단바 56 (스킬 patterns §1, ui-sitemap §2.1): 페이지 제목 │ 통합 검색 │ 화면별 아웃라인 버튼 … 알림 · 아바타 메뉴.
 * 통합 검색 동작, 아웃라인 버튼이 여는 모달, 알림 내용은 이후 작업이다 — 여기서는 자리만 둔다.
 */
import { useEffect } from 'react';
import { useCurrentUser } from '../auth/UserContext';
import { canAny } from '../auth/user';
import { useCurrentHandle } from '../app/handle';
import { AvatarMenu } from './AvatarMenu';
import { Icon } from './icons';

export function TopBar() {
  const handle = useCurrentHandle();
  const user = useCurrentUser();
  const title = handle?.title ?? 'CHZ CRM';
  const action = handle?.screen?.action;
  const showAction = action && canAny(user, handle?.screen?.perm) && canAny(user, action.perm);

  useEffect(() => {
    document.title = `${title} · CHZ CRM`;
  }, [title]);

  return (
    <header className="p-top">
      <h1>{title}</h1>
      <input className="p-input fill c-search" type="text" placeholder="통합 검색" aria-label="통합 검색" data-slot="global-search" />
      {showAction && (
        <button className="p-btn outline" type="button" data-slot="page-action">
          ＋ {action.label}
        </button>
      )}
      <span className="p-spacer" />
      <button className="c-iconbtn" type="button" aria-label="알림" title="알림">
        <Icon name="bell" />
      </button>
      <AvatarMenu />
    </header>
  );
}
