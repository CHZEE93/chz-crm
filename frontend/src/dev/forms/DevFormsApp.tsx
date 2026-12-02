/**
 * 폼·모달 예시 화면 — **개발 전용**(개발 서버·devtools 모드 빌드에만 있고 운영 빌드에서는 빠진다). `/dev/forms`.
 *
 * 공통 컴포넌트(src/forms/)로 만든 모달·다이얼로그를 눌러 볼 수 있다. 위쪽 `폼 응답 시나리오`에서 422·409·412·네트워크 오류·느린 응답·응답 유실을 고르고
 * 제출해 보면, 서버가 받은 요청 기록(멱등 키·If-Match·결과)이 아래에 쌓인다 — 같은 키 재전송과 새 키 전송을 눈으로 확인한다.
 * FE-03d 영업기회 상세 예시(`/dev/list/opportunities/OP-0412`)의 `활동 기록`·`실패 처리`·`고객 수락 기록`도 같은 모달을 연다.
 */
import { FormScenarioBar } from './demoEnv';
import { useModalFlow } from '../../forms';
import { ACTIVITY_TYPES, AcceptModal, ActivityModal, ConvertModal, DEMO_CONTACT_OPTIONS, DEMO_USER_OPTIONS, FailDialog, LinesExample } from './examples';

type Key = 'fail' | 'failNoQuote' | 'activity' | 'accept' | 'convert';

export function DevFormsApp() {
  const flow = useModalFlow<Key>();
  const common = { onClose: flow.close, returnFocus: flow.returnFocus };
  return (
    <>
      <div className="c-page" data-dev-forms="">
        <FormScenarioBar />
        <section className="p-card c-devforms" aria-labelledby="devForms-h" style={{ padding: 16 }}>
          <h1 id="devForms-h" style={{ fontSize: 16, margin: 0 }}>
            폼·모달 예시 (개발 전용)
          </h1>
          <div className="c-devforms-row">
            <button className="p-btn" type="button" data-focus-key="open-activity" onClick={() => flow.open('activity')}>
              활동 기록
            </button>
            <button className="p-btn" type="button" data-focus-key="open-accept" onClick={() => flow.open('accept')}>
              고객 수락 기록
            </button>
            <button className="p-btn danger" type="button" data-focus-key="open-fail" onClick={() => flow.open('fail')}>
              실패 처리 (유효한 견적 있음)
            </button>
            <button className="p-btn danger" type="button" data-focus-key="open-fail-nq" onClick={() => flow.open('failNoQuote')}>
              실패 처리 (견적 없음)
            </button>
            <button className="p-btn" type="button" data-focus-key="open-convert" onClick={() => flow.open('convert')}>
              Lead 전환 (wide 분할)
            </button>
          </div>
          <p className="p-hint">
            유형 {ACTIVITY_TYPES.map((t) => t.label).join('·')} — 입력하다 `Esc`·`✕`·`취소`를 누르면 변경 확인(2단 겹침)이 뜨고, 딤(바깥)을 눌러도 입력이 있는 모달은 닫히지 않습니다. `활동 기록`의 `기록 후 수락 기록`은 모달 교체(연속 업무) 예시입니다.
          </p>
        </section>
        <section className="p-card c-devforms" aria-labelledby="devLines-h" style={{ padding: 16 }}>
          <h2 id="devLines-h" style={{ fontSize: 14, margin: 0 }}>
            품목 행 입력 — 배열 경로 오류·Decimal 입력 제한
          </h2>
          <p className="p-hint">시나리오를 `422 필드 오류`로 두고 저장하면 `lines[0].quantity`·`lines[1].unitPrice` 오류가 해당 칸 아래에 붙고 첫 오류 칸으로 초점이 갑니다.</p>
          <LinesExample />
        </section>
      </div>

      {flow.key === 'activity' && (
        <ActivityModal
          {...common}
          opportunity={{ id: 'OP-0412', name: '세림전자 라인 증설' }}
          contacts={DEMO_CONTACT_OPTIONS}
          assignees={DEMO_USER_OPTIONS}
          secondary={{ label: '기록 후 수락 기록', onClick: () => flow.replace('accept') }}
        />
      )}
      {flow.key === 'accept' && (
        <AcceptModal
          {...common}
          quotation={{ id: 'Q-0098', version: 7, number: 'Q-0098', revision: 2, supply: '76,000,000', total: '83,600,000', validUntil: '2026-12-15', sentAt: '2026-11-27T10:00' }}
          contacts={DEMO_CONTACT_OPTIONS}
          accountName="세림전자"
          recorder="지은솔"
          now="2026-12-01T09:00"
        />
      )}
      {flow.key === 'fail' && <FailDialog {...common} opportunity={{ id: 'OP-0412', name: '세림전자 라인 증설', version: 7 }} quotation={{ number: 'Q-0098', revision: 2, statusLabel: '발송됨', draftRevisions: [3], canWithdraw: true }} />}
      {flow.key === 'failNoQuote' && <FailDialog {...common} opportunity={{ id: 'OP-0413', name: '대성기계 컨베이어 부품', version: 7 }} quotation={null} />}
      {flow.key === 'convert' && (
        <ConvertModal
          {...common}
          lead={{
            id: 'L-0021',
            version: 7,
            name: '박서연',
            title: '과장',
            company: '대성기계(주)',
            source: '웹 문의',
            receivedAt: '11-24',
            recent: [
              { at: '11-25', text: '전화 — 요구 사양 확인' },
              { at: '11-26', text: '이메일 — 카탈로그 발송' },
            ],
          }}
          owners={DEMO_USER_OPTIONS}
        />
      )}
    </>
  );
}
