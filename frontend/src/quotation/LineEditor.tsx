/**
 * 견적 품목 표 편집 (screen-spec §7·§7.1, 목업 `quotation.html`) — `save-lines`가 가능하고 폭이 1100 이상일 때만 그린다.
 *
 *   카드 머리  `품목` · `n / 200` · `검증 오류 n` 칩 · `카탈로그에서 추가`(서랍). 저장은 **헤더의 `임시 저장`**(+ `저장되지 않은 변경 n건`) — 헤더가 내준 자리(`headerSlot`)에 포털로 그린다
 *   행(한 줄)  종류 아이콘 | 회색 코드 + 품목명 | 단위 | 수량 | 단가 | 할인% | 세율%(읽기) | 공급가액(굵게) | 세액 | `⋯`(위로·아래로·설명 편집) `✕`(삭제)
 *             수량·단가·할인은 밑줄형 인라인 입력(`UnderlineDecimal`). **이미 추가된 행의 품목은 바꾸지 않는다**(스냅샷 값 표시 — 바꾸려면 지우고 새로 추가). 설명은 `설명 편집`으로(값이 있을 때만 품목명 아래 보조 줄)
 *   행 추가    표 위 품목 검색(`ItemSearch`, Enter → 새 행 수량 칸으로 초점) · `카탈로그에서 추가` 서랍(`CatalogDrawer`). 200행이면 추가 차단 + 문구
 *   삭제       `✕` → 토스트 `품목을 삭제했습니다.` + `되돌리기`(저장 전 편집이라 허용 — 업무 전이의 되돌리기 금지와 다르다). 원래 자리로 복원
 *   금액       **화면에서 계산하지 않는다** — 입력이 멈추면 서버 계산(`useLineCalc`)이 행 금액·합계를 채우고, `errors[]`는 해당 칸 아래
 *   저장       `PUT …/lines`(행 목록 전체 교체, If-Match = 개정 version). 성공하면 서버 응답이 새 기준(행 id·금액·version)
 *   오류       422 → 칸별(첫 오류 칸으로 초점) · 412 → `다른 사용자가 먼저 수정했습니다` + `최신 내용 불러오기`(확인 뒤 내 변경을 버리고 최신 행으로) · 409 → 다음 조치 버튼
 * 요청 행은 `toLineIn` 한 곳에서만 만든다(QuotationLineIn 필드만 — 금액·세율은 보내지 않는다).
 */
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useFieldArray, useWatch } from 'react-hook-form';
import type { ApiClient } from '../api/client';
import type { ErrorAction } from '../api/errorCatalog';
import { formatDecimal } from '../api/decimal';
import type { ProductItem } from '../api/generated';
import { ConfirmDialog, FormBanner, FormScope, LeaveGuard, useAppForm, useModalFlow } from '../forms';
import { Layer } from '../ui/Layer';
import { MenuButton } from '../ui/Menu';
import { useToast } from '../ui/toast';
import { MAX_LINES, NEAR_LINE_LIMIT, editLineOf, preparePutLines, revisionRef, toLineIn, type EditLine, type QuotationRevisionDetail } from './api';
import { CatalogDrawer, ItemSearch } from './ItemPicker';
import { changedCount, lineFromProduct, sameDecimal, trimZeros } from './lineLogic';
import { ItemsColgroup, ItemsHead, ProductWarning, TotalsBox, TypeMark, money, plain } from './LineTable';
import { UnderlineDecimal } from './UnderlineDecimal';
import { baselineOf, useLineCalc } from './useLineCalc';

interface Values {
  lines: EditLine[];
}

export interface LineEditorProps {
  api: ApiClient;
  quotationId: string;
  rev: QuotationRevisionDetail;
  /** 저장 성공 — 화면이 견적·목록 캐시를 다시 읽는다(토스트는 이 편집기가 띄운다) */
  onSaved: (saved: QuotationRevisionDetail) => Promise<void> | void;
  /** 412 `최신 내용 불러오기` — 최신 견적을 다시 읽는다 */
  onReload: () => Promise<void> | void;
  /** 409 다음 조치(`최신 개정 열기`·`개정 작성`) */
  onNextAction: (action: ErrorAction, error: unknown) => void;
  /** 행 한도(기본 200 — 계약). 시험이 작은 값으로 한도 동작을 본다 */
  maxLines?: number;
  /** 헤더 액션 줄 안의 자리 — 여기에 `저장되지 않은 변경 n건`과 `임시 저장`을 그린다 */
  headerSlot?: HTMLElement | null;
  /** `저장되지 않은 변경 n건`을 따로 그릴 자리(명세 §7 배치: 변경 수 → 철회 → 임시 저장 → 승인 요청). 없으면 `headerSlot`에 같이 그린다 */
  noteSlot?: HTMLElement | null;
  /** 저장되지 않은 변경 수가 바뀔 때(승인 요청은 먼저 저장을 요구한다) */
  onChanges?: (n: number) => void;
}

const CELL_FIELDS = ['quantity', 'unitPrice', 'discountRate'] as const;
export const LIMIT_TEXT = (n: number) => `한 견적에 품목은 ${n}개까지 넣을 수 있습니다.`;

export function LineEditor({ api, quotationId, rev, onSaved, onReload, onNextAction, maxLines = MAX_LINES, headerSlot, noteSlot, onChanges }: LineEditorProps) {
  const toast = useToast();
  const currency = rev.currency;
  const initial = useMemo<Values>(() => ({ lines: rev.lines.map(editLineOf) }), [rev]);
  const form = useAppForm<Values, QuotationRevisionDetail>({
    defaultValues: initial,
    // 이 값이 If-Match가 되는 개정 version — 폼 옵션은 매 렌더 최신 값을 읽는다(useAppForm)
    prepare: (v) => preparePutLines(api, revisionRef(quotationId, rev), { lines: v.lines.map(toLineIn) }),
    onSuccess: async (res) => {
      await onSaved(res.data);
      toast('견적을 저장했습니다.');
    },
    onReload,
    onNextAction,
  });
  const { methods } = form;
  const { fields, append, remove, move, insert } = useFieldArray({ control: methods.control, name: 'lines', keyName: 'rid' });
  const watched = useWatch({ control: methods.control, name: 'lines' }) as EditLine[] | undefined;
  const rows = useMemo(() => watched ?? [], [watched]);
  const latestRev = useRef(rev);
  useLayoutEffect(() => {
    latestRev.current = rev;
  });

  // ---------------------------------------------------------------- 기준(저장된 값) 동기화
  // 개정이 바뀌어(저장 성공·다른 개정) 서버 값이 달라지면, 입력이 없을 때만 폼을 서버 값으로 맞춘다 — 입력 중인 내용은 지우지 않는다.
  const applied = useRef(rev.version);
  const dirty = methods.formState.isDirty;
  useEffect(() => {
    if (dirty || applied.current === rev.version) return;
    applied.current = rev.version;
    methods.reset({ lines: rev.lines.map(editLineOf) });
  }, [dirty, rev, methods]);

  const baselineRows = useMemo(() => rev.lines.map(editLineOf), [rev]);
  const baseline = useMemo(() => baselineOf(rev, baselineRows), [rev, baselineRows]);
  const calc = useLineCalc({ api, quotationId, revisionNo: rev.revisionNo, rows, baseline });

  // 계산 오류 → 칸 아래(수량·단가·할인). 그 밖의 칸(품목 등) 오류는 행의 품목 줄 아래. 입력이 바뀌면(계산 중) 이전 오류는 걷는다
  const rowKeys = rows.map((r) => r.key).join('|');
  const shownCalcErrors = useRef<string[]>([]);
  useEffect(() => {
    for (const name of shownCalcErrors.current) methods.clearErrors(name as never);
    shownCalcErrors.current = [];
    for (const [key, list] of calc.lineErrors) {
      const i = rows.findIndex((r) => r.key === key);
      if (i < 0) continue;
      for (const e of list) {
        if (!(CELL_FIELDS as readonly string[]).includes(e.field)) continue;
        const name = `lines.${i}.${e.field}`;
        methods.setError(name as never, { type: 'calc', message: e.message });
        shownCalcErrors.current.push(name);
      }
    }
    // 행의 순서·구성이 바뀌면(키 목록) 오류를 새 위치에 다시 붙인다. 입력 값만 바뀐 때는 다시 걸지 않는다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [calc.lineErrors, rowKeys, methods]);

  // ---------------------------------------------------------------- 행 조작·초점
  const focusSel = useRef<string | null>(null);
  useLayoutEffect(() => {
    const sel = focusSel.current;
    if (!sel) return;
    focusSel.current = null;
    document.querySelector<HTMLElement>(sel)?.focus();
  });
  const atLimit = fields.length >= maxLines;
  const nearLimit = maxLines === MAX_LINES ? NEAR_LINE_LIMIT : maxLines + 1; // 작은 한도를 쓰는 시험은 `가까움` 안내를 건너뛴다
  /** 상품을 행으로 추가 — 초점은 새 행 수량 칸. 한도면 막고 false */
  const addProduct = (p: ProductItem): boolean => {
    if (methods.getValues('lines').length >= maxLines) {
      toast(LIMIT_TEXT(maxLines));
      return false;
    }
    const line = lineFromProduct(p);
    append(line, { shouldFocus: false });
    focusSel.current = `[data-line-key="${line.key}"] input[data-f="quantity"]`;
    return true;
  };
  const removeLine = (i: number) => {
    const line = rows[i]!;
    const nextKey = rows[i + 1]?.key ?? rows[i - 1]?.key;
    remove(i);
    focusSel.current = nextKey ? `[data-line-key="${nextKey}"] [data-action="delete-line"]` : '[data-focus-key="catBtn"]';
    toast('품목을 삭제했습니다.', {
      action: {
        label: '되돌리기',
        onAction: () => {
          insert(Math.min(i, methods.getValues('lines').length), line, { shouldFocus: false });
          focusSel.current = `[data-line-key="${line.key}"] [data-action="delete-line"]`;
        },
      },
    });
  };

  // ---------------------------------------------------------------- 창
  const flow = useModalFlow<'catalog'>();
  const [descIndex, setDescIndex] = useState<number | null>(null);
  const [confirmReload, setConfirmReload] = useState(false);
  const [reloading, setReloading] = useState(false);

  const changes = changedCount(baselineRows, rows);
  /** 칸 오류가 있는 행(계산·저장 응답) + 비활성 품목 행 — 카드 머리 `검증 오류 n` */
  const badKeys = new Set<string>();
  rows.forEach((r, i) => {
    const e = (methods.formState.errors.lines as unknown as Record<string, unknown>[] | undefined)?.[i];
    if (e && Object.values(e).some(Boolean)) badKeys.add(r.key);
    if (r.meta && (!r.meta.isActive || !r.meta.isSellable)) badKeys.add(r.key);
  });
  for (const k of calc.lineErrors.keys()) badKeys.add(k);
  const errCount = (rows.length === 0 ? 1 : 0) + badKeys.size;
  useEffect(() => {
    onChanges?.(changes);
    return () => onChanges?.(0);
  }, [changes, onChanges]);
  const saveBlocked = changes === 0 ? '변경한 내용이 없습니다.' : null;
  const hint = saveBlocked ?? form.reason;
  const reasonId = useId();
  const emptyReason = calc.phase === 'done' && calc.totals.grandTotal === null ? '잘못된 행이 있어 합계를 계산하지 못했습니다.' : null;

  const confirmDiscard = async () => {
    setReloading(true);
    try {
      await form.reload(); // 최신 견적을 다시 읽는다
      // 확인했으므로 내 변경을 버리고 서버의 최신 행으로 바꾼다
      const latest = latestRev.current;
      applied.current = latest.version;
      methods.reset({ lines: latest.lines.map(editLineOf) });
    } finally {
      setReloading(false);
      setConfirmReload(false);
    }
  };

  const noteNode =
    changes > 0 ? (
      <span className="p-hint c-qunsaved" role="status" data-slot="unsaved-note">
        저장되지 않은 변경 {changes}건
      </span>
    ) : null;
  const noteInSlot = noteSlot && createPortal(noteNode, noteSlot);

  const slotNode =
    headerSlot &&
    createPortal(
      <>
        {!noteSlot && noteNode}
        <button
          className="p-btn"
          type="button"
          onClick={() => !saveBlocked && form.canSubmit && form.onSubmit()}
          disabled={!!saveBlocked || !form.canSubmit}
          aria-describedby={hint ? reasonId : undefined}
          data-action="save-lines"
          data-focus-key="act-save"
        >
          {form.busy ? (
            <>
              <span className="c-spin" aria-hidden="true" /> 저장 중…
            </>
          ) : (
            '임시 저장'
          )}
        </button>
      </>,
      headerSlot,
    );

  return (
    <FormScope form={form}>
      {noteInSlot}
      {slotNode}
      <section className="p-card" aria-labelledby="q-lines-h" data-state-region="quotation-lines" data-state={rows.length === 0 ? 'empty' : undefined} id={form.formId} data-focus-region="">
        <div className="p-card-h">
          <h2 id="q-lines-h">품목</h2>
          <span className="p-count" data-slot="line-count">
            {rows.length} / {maxLines}
          </span>
          {errCount > 0 && (
            <span className="p-chip check" data-slot="error-chip">
              검증 오류 {errCount}
            </span>
          )}
          <span className="p-spacer" />
          <button className="p-btn outline" type="button" onClick={() => flow.open('catalog')} data-action="open-catalog" data-focus-key="catBtn">
            카탈로그에서 추가
          </button>
        </div>
        <div className="c-qmsgs">
          {/* 412 `최신 내용 불러오기`는 내 변경을 버리게 되므로 확인을 거친다(캡처 단계에서 가로챈다) */}
          <div
            onClickCapture={(e) => {
              if ((e.target as HTMLElement).closest('[data-action="reload"]')) {
                e.stopPropagation();
                setConfirmReload(true);
              }
            }}
          >
            <FormBanner form={form} />
          </div>
          {hint && (
            <p className={saveBlocked ? 'c-sr' : 'p-hint'} id={reasonId} data-slot="submit-reason">
              {hint}
            </p>
          )}
          {atLimit ? (
            <p className="p-hint err" data-slot="limit-note">
              {LIMIT_TEXT(maxLines)}
            </p>
          ) : fields.length >= nearLimit ? (
            <p className="p-hint" data-slot="limit-note">
              품목 {fields.length} / {maxLines} — 한도에 가깝습니다.
            </p>
          ) : null}
          {calc.tableErrors.map((m, i) => (
            <p key={i} className="p-hint err" data-slot="table-error">
              {m}
            </p>
          ))}
        </div>
        <div className="c-isearch-row" data-edit-row="">
          <ItemSearch api={api} onAdd={addProduct} />
        </div>

        <div className="c-itemswrap">
          <table className="c-items c-items-edit" data-slot="lines-edit">
            <caption className="c-sr">견적 품목 편집</caption>
            <ItemsColgroup editable />
            <ItemsHead editable />
            <tbody>
              {fields.length === 0 && (
                <tr>
                  <td className="ic">
                    <TypeMark type="GOODS" />
                  </td>
                  <td colSpan={9}>
                    <span className="p-placeholder-err" data-state="empty" data-state-region="quotation-items" data-slot="lines-empty">
                      품목을 1개 이상 추가해주세요.
                    </span>
                  </td>
                </tr>
              )}
              {fields.map((f, i) => {
                // 행 식별은 fields(삭제·이동과 같은 커밋에 맞는 값)에서 — useWatch 값은 한 커밋 늦을 수 있다
                const fieldRow = f as unknown as EditLine;
                const live = rows[i];
                const row = live && live.key === fieldRow.key ? live : fieldRow;
                const a = calc.amountOf(row.key);
                const meta = row.meta;
                const taxRate = a?.taxRate ?? meta?.taxRate ?? null;
                const priceChanged = !!meta && row.unitPrice !== '' && !sameDecimal(row.unitPrice, meta.basePrice);
                const stale = calc.stale ? ' c-stale' : '';
                const otherErrors = (calc.lineErrors.get(row.key) ?? []).filter((e) => !(CELL_FIELDS as readonly string[]).includes(e.field));
                const code = meta?.productCode ?? row.product?.label ?? '';
                const name = meta?.productName ?? '';
                return (
                  <tr key={f.rid} data-line-key={row.key} data-line-id={row.id ?? undefined}>
                    <td className="ic">{meta ? <TypeMark type={meta.type} /> : null}</td>
                    <td title={`${code} ${name}`} className="c-edit-cell">
                      <span className="code">{code}</span>
                      {name}
                      {meta && <ProductWarning isActive={meta.isActive} isSellable={meta.isSellable} />}
                      {row.description.trim() !== '' && (
                        <span className="c-item-tag c-qdesc" data-slot="line-description">
                          {row.description}
                        </span>
                      )}
                      {otherErrors.map((e, k) => (
                        <span key={k} className="p-hint err c-item-msg">
                          {e.message}
                        </span>
                      ))}
                    </td>
                    <td data-col="uom">{meta?.uomCode ?? '—'}</td>
                    <td className="c-edit-cell">
                      <UnderlineDecimal name={`lines.${i}.quantity`} field="quantity" label={`${i + 1}행 수량`} required scale={4} integerDigits={6} />
                    </td>
                    <td className="c-edit-cell">
                      <UnderlineDecimal name={`lines.${i}.unitPrice`} field="unitPrice" label={`${i + 1}행 단가`} required scale={4} integerDigits={9} />
                      {priceChanged && (
                        <span className="c-item-tag c-tag-orange" title={`카탈로그 기준가 ${formatDecimal(trimZeros(meta.basePrice))}`} data-slot="price-changed">
                          단가 수정됨
                        </span>
                      )}
                    </td>
                    <td className="c-edit-cell">
                      <UnderlineDecimal name={`lines.${i}.discountRate`} field="discountRate" label={`${i + 1}행 할인율`} scale={2} integerDigits={3} />
                    </td>
                    <td className="num" data-col="taxRate" title="기업 기본 세율을 복사한 값. 행에서 고칠 수 없습니다.">
                      {taxRate === null ? '—' : plain(taxRate)}
                    </td>
                    <td className={`num c-supply${stale}`} data-col="lineNet">
                      {money(a?.lineNet, currency)}
                    </td>
                    <td className={`num${stale}`} data-col="lineTax">
                      {money(a?.lineTax, currency)}
                    </td>
                    <td className="c-del">
                      <MenuButton
                        className="p-btn ghost icon c-qmenu"
                        menuLabel={`${i + 1}행 메뉴`}
                        buttonLabel={`${i + 1}행 메뉴`}
                        alignEnd
                        data-focus-key={`line-menu-${i}`}
                        items={[
                          { label: '위로 이동', disabled: i === 0, onSelect: () => move(i, i - 1) },
                          { label: '아래로 이동', disabled: i === fields.length - 1, onSelect: () => move(i, i + 1) },
                          { label: '설명 편집', onSelect: () => setDescIndex(i) },
                        ]}
                      >
                        ⋯
                      </MenuButton>
                      <button className="p-btn ghost icon" type="button" data-action="delete-line" aria-label={`${i + 1}행 삭제`} onClick={() => removeLine(i)}>
                        ✕
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <TotalsBox
          currency={currency}
          totals={calc.totals}
          phase={calc.phase}
          errors={calc.totalsErrors}
          emptyReason={emptyReason}
          failure={
            calc.phase === 'failed' ? (
              <p className="p-hint err c-qcalc" role="alert" data-slot="calc-failed">
                금액을 계산하지 못했습니다. 표시된 금액은 이전 값입니다.{' '}
                <button className="p-link" type="button" onClick={calc.retry} data-action="calc-retry">
                  다시 계산
                </button>
              </p>
            ) : undefined
          }
        />
      </section>
      <LeaveGuard when={changes > 0 && !form.busy} />
      {flow.key === 'catalog' && <CatalogDrawer api={api} onAdd={addProduct} onClose={flow.close} returnFocus={flow.returnFocus} />}
      {descIndex !== null && rows[descIndex] && (
        <DescriptionDialog
          name={`${rows[descIndex]!.meta?.productCode ?? ''} ${rows[descIndex]!.meta?.productName ?? ''}`.trim()}
          initial={rows[descIndex]!.description}
          onCancel={() => setDescIndex(null)}
          onApply={(text) => {
            methods.setValue(`lines.${descIndex}.description` as never, text as never, { shouldDirty: true });
            setDescIndex(null);
          }}
        />
      )}
      {confirmReload && (
        <ConfirmDialog
          icon
          title="최신 내용을 불러옵니다."
          body={`내가 바꾼 ${changes}건은 사라지고 품목 표가 서버의 최신 내용으로 바뀝니다. 저장하지 않은 변경은 되돌릴 수 없습니다.`}
          confirmLabel="변경을 버리고 불러오기"
          pendingLabel="불러오는 중…"
          cancelLabel="계속 편집"
          busy={reloading}
          onConfirm={() => void confirmDiscard()}
          onCancel={() => setConfirmReload(false)}
          actions={{ confirm: 'discard-reload', cancel: 'keep-editing' }}
        />
      )}
    </FormScope>
  );
}

/** 행 설명 편집(작은 확인 창) — 계약에는 있으나 명세 표에 없는 칸이라 행 `⋯` 메뉴에서만 연다. 비우면 보조 줄이 사라진다 */
function DescriptionDialog({ name, initial, onApply, onCancel }: { name: string; initial: string; onApply: (text: string) => void; onCancel: () => void }) {
  const titleId = useId();
  const fieldId = useId();
  const [text, setText] = useState(initial);
  return (
    <Layer kind="confirm" labelledBy={titleId} onClose={onCancel} dismissOnBackdrop={false}>
      <form
        className="c-modal-form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          onApply(text.trim());
        }}
      >
        <div className="p-modal-h">
          <h2 id={titleId}>{name ? `${name} 설명을 편집합니다.` : '품목 설명을 편집합니다.'}</h2>
        </div>
        <div className="p-modal-b">
          <div className="p-field">
            <label htmlFor={fieldId}>설명</label>
            <textarea id={fieldId} className="p-input c-textarea" value={text} maxLength={1000} onChange={(e) => setText(e.target.value)} data-autofocus="" />
            <span className="p-hint">견적서에 품목명 아래 보조 줄로 보입니다. 최대 1000자.</span>
          </div>
        </div>
        <div className="p-modal-f">
          <span className="p-spacer" />
          <button className="p-btn ghost" type="button" onClick={onCancel} data-action="cancel-description">
            취소
          </button>
          <button className="p-btn strong" type="submit" data-action="apply-description">
            적용
          </button>
        </div>
      </form>
    </Layer>
  );
}
