/**
 * 상단바 56 (스킬 patterns §1, ui-sitemap §2.1): 페이지 제목 │ 통합 검색 … 알림 · 아바타 메뉴.
 * FE-03d: 화면별 아웃라인 버튼(`＋ 신규 …`) 자리를 없앴다 — 목록 머리의 주 버튼과 겹쳤고(FE-03c 지적), 승인된 목업 상단바에도 없다.
 * 통합 검색 동작과 알림 내용은 이후 작업이다 — 여기서는 자리만 둔다.
 */
import { useEffect } from 'react';
import { useCurrentHandle } from '../app/handle';
import { AvatarMenu } from './AvatarMenu';
import { Icon } from './icons';

export function TopBar() {
  const handle = useCurrentHandle();
  const title = handle?.title ?? 'CHZ CRM';

  useEffect(() => {
    document.title = `${title} · CHZ CRM`;
  }, [title]);

  return (
    <header className="p-top">
      <h1>{title}</h1>
      <input className="p-input fill c-search" type="text" placeholder="통합 검색" aria-label="통합 검색" data-slot="global-search" />
      <span className="p-spacer" />
      <button className="c-iconbtn" type="button" aria-label="알림" title="알림">
        <Icon name="bell" />
      </button>
      <AvatarMenu />
    </header>
  );
}
