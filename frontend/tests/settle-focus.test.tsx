// @vitest-environment jsdom
/**
 * 행위 성공으로 연 버튼이 사라질 때의 초점 (ui/useSettleFocus + useModalFlow.closeSettled).
 * 창 닫힘과 화면 갱신(재조회 렌더)의 순서가 어느 쪽이든 목적지는 하나다: 헤더 액션 영역의 다음 행위(`재개`).
 * 종결 칩처럼 초점을 받을 대상이 아닌 요소로는 가지 않는다. 갱신 없이 닫히기만 했다면(행위 실패 등) 옮기지 않는다.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { useModalFlow } from '../src/forms/modal';
import { Layer } from '../src/ui/Layer';
import { useSettleFocus } from '../src/ui/useSettleFocus';

afterEach(() => cleanup());

const flip = () => fireEvent.click(screen.getByRole('button', { name: '갱신 도착' })); // 재조회 결과가 렌더에 반영되는 시점을 테스트가 정한다

function Harness({ withActions = true }: { withActions?: boolean }) {
  const [version, setVersion] = useState(1);
  const flow = useModalFlow<'lose'>();
  const settle = useSettleFocus({ open: flow.key !== null, version });
  const closed = version === 2;
  return (
    <div>
      <h2 id="rec-name">레코드</h2>
      <button type="button" tabIndex={-1} onClick={() => setVersion(2)}>
        갱신 도착
      </button>
      <div data-slot="stage-bar" data-focus-region="">
        <span tabIndex={0} data-testid="chip">
          {closed ? '실패 칩' : '진행'}
        </span>
        {!closed && (
          <button type="button" data-focus-key="act-lose" onClick={() => flow.open('lose')}>
            실패 처리
          </button>
        )}
      </div>
      <div data-slot="record-actions" data-focus-region="">
        {withActions && closed && (
          <button type="button" data-focus-key="act-reopen">
            재개
          </button>
        )}
      </div>
      {flow.key === 'lose' && (
        <Layer kind="modal" labelledBy="t" onClose={flow.close} returnFocus={flow.returnFocus}>
          <h3 id="t">사유</h3>
          <button type="button" onClick={() => { settle(); flow.closeSettled(); }}>
            완료
          </button>
          <button type="button" onClick={flow.close}>
            취소
          </button>
        </Layer>
      )}
    </div>
  );
}

const openDialog = () => {
  const lose = screen.getByRole('button', { name: '실패 처리' });
  lose.focus();
  fireEvent.click(lose);
};

describe('성공으로 닫힐 때 초점 목적지', () => {
  it('갱신이 먼저(창이 열린 채 레코드가 갱신된 뒤 닫힘) → 재개', async () => {
    render(<Harness />);
    openDialog();
    await act(async () => flip());
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '완료' })));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '재개' }));
  });

  it('닫힘이 먼저(창이 닫힌 뒤 레코드가 갱신) → 같은 재개', async () => {
    render(<Harness />);
    openDialog();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '완료' })));
    await act(async () => flip());
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '재개' }));
  });

  it('헤더에 행위가 하나도 없으면 레코드 이름(종결 칩이 아니다)', async () => {
    render(<Harness withActions={false} />);
    openDialog();
    await act(async () => flip());
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '완료' })));
    expect(document.activeElement).toBe(document.getElementById('rec-name'));
    expect(document.activeElement).not.toBe(screen.getByTestId('chip'));
  });

  it('갱신 없이 취소로 닫으면 연 버튼으로 돌아간다(기존 복귀 규칙 그대로)', async () => {
    render(<Harness />);
    openDialog();
    const lose = screen.getByRole('button', { name: '실패 처리' });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '취소' })));
    expect(document.activeElement).toBe(lose);
  });
});
