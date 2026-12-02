/**
 * FE-02 확인 페이지 — pallet.css(.p-*) + 배치용 Tailwind 공존 확인용 한 장.
 * 화면 기능이 아니다. FE-03a에서 개발 전용 경로 /dev/check 로 옮겼다(src/app/routes.tsx DEV_ROUTES — 운영 빌드에는 없음).
 *
 * 마크업은 스킬 예제(index.html + preview.js, CHZ_SKILLS@dfa09e8)의 .p-* 구조를 그대로 따른다.
 *  - data-cmp: scripts/compare.mjs 가 "스킬 조건(pallet.css만, 레이어 없음)"과 계산 스타일을 비교하는 요소.
 *    이 요소들에는 Tailwind 클래스를 붙이지 않는다.
 *  - data-tw: Tailwind 유틸리티가 .p-* 와 같은 요소·부모에서 의도대로 먹는지 확인하는 요소.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { currentTheme, getPreference, setPreference, type ThemePreference } from '../theme/theme';

function Section({ title, children, tw }: { title: string; children: ReactNode; tw?: string }) {
  return (
    <section className="p-card">
      <div className="p-card-h">
        <h2>{title}</h2>
      </div>
      <div className={tw ?? 'flex flex-wrap items-center gap-2 px-3.5 pb-3.5'}>{children}</div>
    </section>
  );
}

function ThemeSwitch() {
  const [pref, setPref] = useState<ThemePreference>(getPreference);
  const [, force] = useState(0);
  const choose = (p: ThemePreference) => {
    setPref(p);
    setPreference(p); // 저장 + 반영(FE-05: 앱과 같은 한 경로)
    force((n) => n + 1);
  };
  const root = document.documentElement;
  return (
    <div className="flex flex-wrap items-center gap-3">
      <div className="p-seg" role="group" aria-label="화면 테마" data-testid="theme-switch">
        {(
          [
            ['system', '시스템 설정 따름'],
            ['light', '라이트'],
            ['dark', '다크'],
          ] as const
        ).map(([value, label]) => (
          <button key={value} type="button" aria-pressed={pref === value} onClick={() => choose(value)}>
            {label}
          </button>
        ))}
      </div>
      <span className="p-hint" data-testid="theme-state">
        data-theme=<b>{currentTheme(root)}</b> · color-scheme=<b>{root.style.colorScheme || '(미설정)'}</b>
      </span>
    </div>
  );
}

export function CheckPage() {
  const [modalOpen, setModalOpen] = useState(false);
  const [toastOpen, setToastOpen] = useState(false);
  const [seg, setSeg] = useState('카드');

  useEffect(() => {
    if (!modalOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setModalOpen(false);
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [modalOpen]);

  return (
    <main className="grid max-w-[1200px] gap-3 p-3" data-testid="check-page">
      <header className="flex flex-wrap items-center gap-3">
        <h1 className="m-0 text-lg font-bold">FE-02 확인 페이지</h1>
        <span className="p-hint">pallet.css @ dfa09e8 (layer pallet) + Tailwind utilities</span>
        <span className="flex-1" />
        <ThemeSwitch />
      </header>

      <div data-cmp-root className="grid gap-3">
        <Section title="버튼">
          <button className="p-btn" type="button" data-cmp="btn">기본</button>
          <button className="p-btn primary" type="button" data-cmp="btn-primary">Primary</button>
          <button className="p-btn strong" type="button" data-cmp="btn-strong">Strong</button>
          <button className="p-btn outline" type="button" data-cmp="btn-outline">＋ 아웃라인</button>
          <button className="p-btn danger" type="button" data-cmp="btn-danger">위험</button>
          <button className="p-btn ghost" type="button" data-cmp="btn-ghost">고스트</button>
          <button className="p-btn tint" type="button" data-cmp="btn-tint">틴트</button>
          <button className="p-btn primary" type="button" disabled data-cmp="btn-primary-disabled">비활성 Primary</button>
          <button className="p-btn strong" type="button" disabled data-cmp="btn-strong-disabled">비활성 Strong</button>
          <button className="p-btn" type="button" disabled data-cmp="btn-disabled">비활성 기본</button>
          <button className="p-btn icon" type="button" aria-label="닫기" data-cmp="btn-icon">✕</button>
          <button className="p-link" type="button" data-cmp="link">링크 버튼</button>
          <button className="p-link danger" type="button" data-cmp="link-danger">실패 처리</button>
        </Section>

        <Section title="입력 · 셀렉트 · 세그먼트" tw="grid grid-cols-3 gap-3 px-3.5 pb-3.5">
          <div className="p-field" data-cmp="field">
            <label className="p-req" htmlFor="f-name" data-cmp="field-label">고객사명</label>
            <input className="p-input" id="f-name" placeholder="예: 가나다 산업" data-cmp="input" />
            <span className="p-hint" data-cmp="hint">사업자등록번호와 함께 저장됩니다.</span>
          </div>
          <div className="p-field">
            <label htmlFor="f-fill">채운 입력</label>
            <input className="p-input fill" id="f-fill" placeholder="고객사 검색" data-cmp="input-fill" />
            <span className="p-hint err" data-cmp="hint-err">필수 입력입니다.</span>
          </div>
          <div className="p-field">
            <label htmlFor="f-under">밑줄 검색</label>
            <input className="p-input under" id="f-under" placeholder="검색" data-cmp="input-under" />
            <span className="p-hint ok" data-cmp="hint-ok">사용 가능</span>
          </div>
          <div className="p-field">
            <label htmlFor="f-dis">비활성 입력</label>
            <input className="p-input" id="f-dis" disabled defaultValue="수정 불가" data-cmp="input-disabled" />
          </div>
          <div className="p-field">
            <label htmlFor="f-sel">단계</label>
            <select className="p-select" id="f-sel" defaultValue="제안" data-cmp="select">
              <option>발굴</option>
              <option>제안</option>
              <option>협상</option>
            </select>
          </div>
          <div className="p-field">
            <label htmlFor="f-sel2">비활성 셀렉트</label>
            <select className="p-select" id="f-sel2" disabled data-cmp="select-disabled">
              <option>선택</option>
            </select>
          </div>
          <div className="p-field">
            <span className="p-label p-req">결제수단</span>
            <div className="p-seg" data-cmp="seg">
              {['카드', '현금', '할인금'].map((h) => (
                <button key={h} type="button" aria-pressed={seg === h} onClick={() => setSeg(h)} data-cmp={`seg-${h}`}>
                  {h}
                </button>
              ))}
            </div>
          </div>
          <div className="p-field">
            <span className="p-label">수량</span>
            <span>
              <input className="p-qty" defaultValue="1" aria-label="수량" data-cmp="qty" />
            </span>
          </div>
        </Section>

        <Section title="표" tw="px-0 pb-2">
          <table className="p-table" data-cmp="table">
            <thead>
              <tr>
                <th data-cmp="th">고객사</th>
                <th>담당자</th>
                <th className="num">예상 금액</th>
                <th>상태</th>
                <th />
              </tr>
            </thead>
            <tbody>
              <tr data-cmp="tr">
                <td data-cmp="td">가나다 산업</td>
                <td>김담당</td>
                <td className="num" data-cmp="td-num">12,000,000</td>
                <td><span className="p-st wait" data-cmp="st-wait">대기</span></td>
                <td><button className="p-link row-act" type="button">열기</button></td>
              </tr>
              <tr aria-selected="true" data-cmp="tr-selected">
                <td>라마바 정밀</td>
                <td>이담당</td>
                <td className="num">3,450,000</td>
                <td><span className="p-st doing" data-cmp="st-doing">진행중</span></td>
                <td><button className="p-link row-act" type="button">열기</button></td>
              </tr>
              <tr>
                <td>사아자 물산 <mark data-cmp="mark">검색</mark></td>
                <td>박담당</td>
                <td className="num">980,000</td>
                <td><span className="p-st priority" data-cmp="st-priority">우선대기</span></td>
                <td><button className="p-link row-act" type="button">열기</button></td>
              </tr>
            </tbody>
          </table>
        </Section>

        <Section title="칩 · 상태 · 아바타">
          <span className="p-chip info" data-cmp="chip-info">정보</span>
          <span className="p-chip line" data-cmp="chip-line">선</span>
          <span className="p-chip gray" data-cmp="chip-gray">회색</span>
          <span className="p-chip done" data-cmp="chip-done">완료</span>
          <span className="p-chip request" data-cmp="chip-request">요청</span>
          <span className="p-chip check" data-cmp="chip-check">점검</span>
          <span className="p-chip success" data-cmp="chip-success">성공</span>
          <span className="p-chip fail" data-cmp="chip-fail">실패</span>
          <span className="p-new" data-cmp="new">새 글</span>
          <span className="p-tag-red" data-cmp="tag-red">긴급</span>
          <span className="p-avatar" data-cmp="avatar">은솔</span>
          <span className="p-avatar blue" data-cmp="avatar-blue">민</span>
          <span className="p-avatar pink" data-cmp="avatar-pink">하</span>
        </Section>

        <Section title="큐 그룹 · 금액 목록 · 일정 슬롯 (고정 색 확인용)" tw="grid grid-cols-3 items-start gap-3 px-3.5 pb-3.5">
          <div className="p-group" data-cmp="group">
            <div className="p-group-h" data-cmp="group-h">
              제안 <span className="n">2</span>
              <span className="p-spacer" />
            </div>
            <button className="p-row2" type="button" data-cmp="row2">
              <span className="l1">
                <span className="name">가나다 산업</span>
                <span className="p-st wait">대기</span>
              </span>
              <span className="l2">12,000,000원 · 김담당</span>
            </button>
            <button className="p-row2" type="button" aria-selected="true" data-cmp="row2-selected">
              <span className="l1">
                <span className="name" data-cmp="row2-selected-name">라마바 정밀</span>
              </span>
              <span className="l2">3,450,000원 · 이담당</span>
            </button>
          </div>
          <div className="p-box">
            <div className="p-dl">
              <div className="sum"><span>합계</span><span className="amt accent">15,450,000원</span></div>
              <div className="sub" data-cmp="dl-sub"><span>공급가액</span><span className="amt">14,045,455원</span></div>
              <div className="p-orders">
                <div className="p-order" data-cmp="order"><span className="ic">◇</span><span className="nm"><span className="code">P-01</span>표준 부품</span><span /><span className="qty">2</span></div>
              </div>
            </div>
          </div>
          <div className="grid gap-1">
            <button className="p-slot" type="button" data-cmp="slot"><span className="t"><span>09:00</span></span><span className="bk">미팅</span></button>
            <button className="p-slot red" type="button" data-cmp="slot-red"><span className="t"><span>10:00</span></span><span className="bk">휴무</span></button>
            <button className="p-slot full" type="button" data-cmp="slot-full"><span className="t"><span>11:00</span></span><span className="bk">마감</span></button>
          </div>
        </Section>

        <Section title="브라우저 기본값에 기대는 스킬 요소 (리셋 충돌 확인용)" tw="grid grid-cols-2 items-start gap-3 px-3.5 pb-3.5">
          {/* .p-modal-ctx h3 은 font-weight를, .p-empty 는 문단 여백을 브라우저 기본값에 맡긴다 */}
          <div className="p-modal-ctx" data-cmp="modal-ctx">
            <h3 data-cmp="ctx-h3">맥락 패널 제목(h3)</h3>
            <span className="p-hint">pallet.css는 h3의 굵기를 지정하지 않는다.</span>
          </div>
          <div className="p-empty" data-cmp="empty">
            <b data-cmp="empty-b">결과가 없습니다</b>
            <span data-cmp="empty-span">검색 조건을 바꿔 보세요.</span>
          </div>
        </Section>

        <Section title="모달 · 토스트">
          <button className="p-btn" type="button" onClick={() => setModalOpen(true)} data-testid="open-modal">모달 열기</button>
          <button className="p-btn" type="button" onClick={() => setToastOpen(true)} data-testid="open-toast">토스트 보기</button>
          <div className="p-banner-err" data-cmp="banner-err">
            <span>다른 사용자가 먼저 수정했습니다.</span>
            <span className="p-spacer" />
            <button className="p-link" type="button">다시 불러오기</button>
          </div>
        </Section>
      </div>

      <section className="p-card" data-testid="tw-checks">
        <div className="p-card-h"><h2>Tailwind 유틸리티 공존</h2></div>
        <div className="grid gap-3 px-3.5 pb-3.5">
          <div className="p-card grid grid-cols-3 gap-3 p-3" data-tw="card-grid">
            <div className="p-box">p-card + grid grid-cols-3 gap-3 p-3</div>
            <div className="p-box">같은 요소</div>
            <div className="p-box">세 칸</div>
          </div>
          <div className="p-box p-4" data-tw="box-padding">p-box(10px 12px) + p-4 → 유틸리티가 이겨 16px</div>
          <div className="flex items-center justify-end gap-2" data-tw="btn-flex-parent">
            <button className="p-btn ghost" type="button">취소</button>
            <button className="p-btn strong" type="button">저장</button>
          </div>
          <button className="p-btn primary w-full justify-center" type="button" data-tw="btn-wfull">w-full justify-center</button>
          <div className="rounded-card border border-line bg-surface-box p-3 text-text-2" data-tw="theme-color">
            bg-surface-box · text-text-2 · border-line · rounded-card (var(--p-*) 참조)
          </div>
          <a href="#tw-checks" className="text-c-text-link" data-tw="c-text-link">text-c-text-link (var(--c-text-link))</a>
        </div>
      </section>

      {modalOpen && (
        <div className="p-overlay" data-testid="overlay" onClick={(e) => e.target === e.currentTarget && setModalOpen(false)}>
          <div className="p-modal" role="dialog" aria-modal="true" aria-labelledby="modalTitle" data-cmp="modal">
            <div className="p-modal-h" data-cmp="modal-h">
              <h2 id="modalTitle" data-cmp="modal-title">신규 고객사 등록</h2>
              <button className="p-btn ghost icon" type="button" aria-label="닫기" onClick={() => setModalOpen(false)} data-cmp="modal-close">✕</button>
            </div>
            <div className="p-modal-b" data-cmp="modal-b">
              <div className="p-field">
                <label className="p-req" htmlFor="m-name">고객사명</label>
                <input className="p-input" id="m-name" data-cmp="modal-input" />
              </div>
              <div className="p-field">
                <span className="p-label p-req">구분</span>
                <div className="p-seg">
                  <button type="button" aria-pressed="true">법인</button>
                  <button type="button" aria-pressed="false">개인</button>
                </div>
              </div>
              <div className="p-field">
                <label htmlFor="m-stage">단계</label>
                <select className="p-select" id="m-stage">
                  <option>발굴</option>
                </select>
              </div>
            </div>
            <div className="p-modal-f" data-cmp="modal-f">
              <span className="p-spacer" />
              <button className="p-btn ghost" type="button" onClick={() => setModalOpen(false)}>취소</button>
              <button className="p-btn strong" type="button" onClick={() => setModalOpen(false)} data-cmp="modal-ok">등록</button>
            </div>
          </div>
        </div>
      )}

      {toastOpen && (
        <div className="p-toast" role="status" data-cmp="toast">
          <span>단계를 제안으로 옮겼습니다.</span>
          <button type="button" onClick={() => setToastOpen(false)} data-cmp="toast-btn">되돌리기</button>
        </div>
      )}
    </main>
  );
}
