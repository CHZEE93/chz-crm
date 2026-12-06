// @vitest-environment jsdom
// 메뉴 버튼 — 스크롤 이벤트와 열림 (행 ⋯ 메뉴 390폭 재발 결함)
// 버튼에 초점이 가며 행이 보이게 밀린 스크롤의 이벤트는 다음 프레임에 도착한다. 메뉴가 그 사이에 열렸어도
// 버튼이 제자리면 닫지 않고, 버튼이 실제로 움직였을 때만 닫는다.
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MenuButton } from '../src/ui/Menu';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function setup(rect: { top: number; left: number }) {
  const state = { ...rect };
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const isButton = this.getAttribute('aria-haspopup') === 'menu';
    const t = isButton ? state.top : 0;
    const l = isButton ? state.left : 0;
    return { top: t, left: l, right: l + 20, bottom: t + 20, width: 20, height: 20, x: l, y: t, toJSON: () => ({}) } as DOMRect;
  });
  render(
    <MenuButton items={[{ label: '하나', onSelect: () => {} }]} menuLabel="행 메뉴" buttonLabel="행 메뉴 열기" className="x">
      ⋯
    </MenuButton>,
  );
  return state;
}

describe('MenuButton 스크롤', () => {
  it('열린 뒤 도착한 스크롤 이벤트라도 버튼이 제자리면 메뉴가 열려 있다', async () => {
    setup({ top: 100, left: 300 });
    await userEvent.setup().click(screen.getByRole('button', { name: '행 메뉴 열기' }));
    expect(screen.getByRole('menu')).toBeTruthy();
    act(() => {
      document.dispatchEvent(new Event('scroll'));
    });
    expect(screen.getByRole('menu')).toBeTruthy();
  });

  it('스크롤로 버튼이 움직이면 메뉴가 닫힌다', async () => {
    const state = setup({ top: 100, left: 300 });
    await userEvent.setup().click(screen.getByRole('button', { name: '행 메뉴 열기' }));
    expect(screen.getByRole('menu')).toBeTruthy();
    state.top = 60;
    act(() => {
      document.dispatchEvent(new Event('scroll'));
    });
    expect(screen.queryByRole('menu')).toBeNull();
  });
});
