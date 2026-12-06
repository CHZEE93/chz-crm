/**
 * 견적 품목 표 편집 (V6-FE-a, screen-spec §7.1) — `save-lines`가 가능하고 폭이 1100 이상일 때만 그린다.
 *
 *   열      순번(+행 메뉴 ⋯) | 품목(검색 선택 + 설명) | 단위(읽기) | 수량 | 단가 | 할인(%) | 세율(읽기 — 서버가 채움) | 공급가액 | 세액 | 합계
 *   품목    기존 `ComboboxField`(상품 검색 — 활성·판매 가능만). 고르면 단가 기본값 = 그 품목의 카탈로그 기준가
 *   행      추가(`행 추가`) · 삭제·위로·아래로(행 `⋯` 메뉴, 키보드로 모두 가능 — 드래그 없음). 최대 200행
 *   금액    **화면에서 계산하지 않는다** — 입력이 멈추면 서버 계산(`useLineCalc`)이 행 금액·합계를 채우고, `errors[]`는 해당 칸 아래에
 *   저장    `PUT …/lines`(행 목록 전체 교체, If-Match = 개정 version). 성공하면 서버 응답이 새 기준(행 id·금액·version)
 *   오류    422 → 칸별(첫 오류 칸으로 초점) · 412 → `다른 사용자가 먼저 수정했습니다` + `최신 내용 불러오기`(내 입력 유지) · 409 → 다음 조치 버튼
 *   보호    저장 안 한 변경이 있으면 표 위에 `저장되지 않은 변경 n건`, 이탈 시 확인(`LeaveGuard`)
 * 요청에는 `taxRate`를 넣지 않는다(`toLineIn`). 기존 행은 id를 유지해 보낸다(스냅샷 유지).
 */
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useFieldArray, useWatch } from 'react-hook-form';
import type { ApiClient } from '../api/client';
import type { ErrorAction } from '../api/errorCatalog';
import { formatDecimal } from '../api/decimal';
import { ComboboxField, DecimalField, FormBanner, FormScope, LeaveGuard, TextField, useAppForm, type ComboOption } from '../forms';
import { MenuButton } from '../ui/Menu';
import { useToast } from '../ui/toast';
import { MAX_LINES, NEAR_LINE_LIMIT, editLineOf, metaOfProduct, preparePutLines, revisionRef, toLineIn, type EditLine, type LineMeta, type QuotationRevisionDetail } from './api';
import { blankLine, changedCount, sameDecimal, trimZeros } from './lineLogic';
import { LineHead, ProductWarning, TotalsBox, TypeMark, money, plain } from './LineTable';
import { baselineOf, useLineCalc } from './useLineCalc';
import type { ProductItem } from '../api/generated';
import { CurrencyUnit } from './LineTable';

interface Values {
  lines: EditLine[];
}

export interface LineEditorProps {
  api: ApiClient;
  quotationId: string;
  rev: QuotationRevisionDetail;
  /** 저장 성공 — 화면이 견적·목록 캐시를 다시 읽고 토스트를 띄운다 */
  onSaved: (saved: QuotationRevisionDetail) => Promise<void> | void;
  /** 412 `최신 내용 불러오기` — 입력은 그대로 두고 최신 견적을 다시 읽는다 */
  onReload: () => Promise<void> | void;
  /** 409 다음 조치(`최신 개정 열기`·`개정 작성`) */
  onNextAction: (action: ErrorAction, error: unknown) => void;
  /** 행 한도(기본 200 — 계약). 시험이 작은 값으로 한도 동작을 본다 */
  maxLines?: number;
}

const FIELD_NAMES = ['product', 'description', 'quantity', 'unitPrice', 'discountRate'] as const;

export function LineEditor({ api, quotationId, rev, onSaved, onReload, onNextAction, maxLines = MAX_LINES }: LineEditorProps) {
  const toast = useToast();
  const currency = rev.currency;
  const initial = useMemo<Values>(() => ({ lines: rev.lines.map(editLineOf) }), [rev]);
  // 이 값이 If-Match가 되는 개정 version — 폼 옵션은 매 렌더 최신 값을 읽는다(useAppForm)
  const form = useAppForm<Values, QuotationRevisionDetail>({
    defaultValues: initial,
    prepare: (v) => preparePutLines(api, revisionRef(quotationId, rev), { lines: v.lines.map(toLineIn) }),
    onSuccess: async (res) => {
      await onSaved(res.data);
      toast('견적을 저장했습니다.');
    },
    onReload,
    onNextAction,
  });
  const { methods } = form;
  const { fields, append, remove, move } = useFieldArray({ control: methods.control, name: 'lines', keyName: 'rid' });
  const watched = useWatch({ control: methods.control, name: 'lines' }) as EditLine[] | undefined;
  const rows = useMemo(() => watched ?? [], [watched]);

  // ---------------------------------------------------------------- 기준(저장된 값) 동기화
  // 개정이 바뀌어(저장 성공·최신 내용 불러오기·다른 개정) 서버 값이 달라지면, 입력이 없을 때만 폼을 서버 값으로 맞춘다 — 입력 중인 내용은 지우지 않는다.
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

  const rowKeys = rows.map((r) => r.key).join('|');
  // 계산 오류 → 칸 아래. 입력이 바뀌면(계산 중) 이전 오류는 걷는다
  const shownCalcErrors = useRef<string[]>([]);
  useEffect(() => {
    for (const name of shownCalcErrors.current) methods.clearErrors(name as never);
    shownCalcErrors.current = [];
    for (const [key, list] of calc.lineErrors) {
      const i = rows.findIndex((r) => r.key === key);
      if (i < 0) continue;
      for (const e of list) {
        const name = `lines.${i}.${e.field === 'productId' ? 'product' : e.field}`;
        if (!(FIELD_NAMES as readonly string[]).includes(name.split('.')[2]!)) continue;
        methods.setError(name as never, { type: 'calc', message: e.message });
        shownCalcErrors.current.push(name);
      }
    }
    // 행의 순서·구성이 바뀌면(키 목록) 오류를 새 위치에 다시 붙인다. 입력 값만 바뀐 때는 다시 걸지 않는다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [calc.lineErrors, rowKeys, methods]);

  // ---------------------------------------------------------------- 품목 검색·선택
  const metaCache = useRef(new Map<string, LineMeta>());
  const search = useMemo(
    () => async (q: string, signal: AbortSignal): Promise<readonly ComboOption[]> => {
      const res = await api.get<{ items: ProductItem[] }>('/products', { query: { q: q.trim() || undefined, isActive: true, pageSize: 30, sort: 'code' }, signal });
      const items = res.data.items.filter((p) => p.isSellable); // 활성·판매 가능만 새로 고를 수 있다
      for (const p of items) metaCache.current.set(p.id, metaOfProduct(p));
      return items.map((p) => ({ value: p.id, label: `${p.code} ${p.name}`, detail: `${p.uomCode} · ${formatDecimal(trimZeros(p.basePrice))}` }));
    },
    [api],
  );
  // 품목을 고르면 단가 기본값 = 카탈로그 기준가, 단위·종류 표시를 채운다(이벤트 구독 — 효과로 값을 덮어쓰지 않는다)
  useEffect(() => {
    const sub = methods.watch((values, info) => {
      const m = info.name ? /^lines\.(\d+)\.product$/.exec(info.name) : null;
      if (!m || info.type !== 'change') return;
      const i = Number(m[1]);
      const row = values.lines?.[i] as EditLine | undefined;
      const picked = row?.product;
      if (!row || !picked) return;
      const meta = metaCache.current.get(picked.value);
      if (!meta || row.meta?.productCode === meta.productCode) return;
      methods.setValue(`lines.${i}.meta` as never, meta as never, { shouldDirty: true });
      methods.setValue(`lines.${i}.unitPrice` as never, trimZeros(meta.basePrice) as never, { shouldDirty: true });
    });
    return () => sub.unsubscribe();
  }, [methods]);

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
  const addLine = () => {
    if (atLimit) return;
    const line = blankLine();
    append(line, { shouldFocus: false });
    focusSel.current = `[data-line-key="${line.key}"] input[role="combobox"]`;
  };
  const removeLine = (i: number) => {
    remove(i);
    focusSel.current = '[data-action="add-line"]';
    toast(`${i + 1}행 품목을 삭제했습니다.`);
  };

  const changes = changedCount(baselineRows, rows);
  const errCount = countErrors(methods.formState.errors.lines);
  const saveBlocked = changes === 0 ? '변경한 내용이 없습니다.' : null;
  const hint = saveBlocked ?? form.reason;
  const reasonId = 'q-save-reason';

  return (
    <FormScope form={form}>
      <section className="p-card c-qcard" aria-labelledby="q-lines-h" data-state-region="quotation-lines" data-state={rows.length === 0 ? 'empty' : undefined} id={form.formId}>
        <div className="p-card-h c-qhead">
          <h2 id="q-lines-h">
            품목 <span data-slot="line-count">{rows.length} / {maxLines}</span>
          </h2>
          {errCount > 0 && (
            <span className="p-chip request" data-slot="error-chip">
              검증 오류 {errCount}
            </span>
          )}
          <span className="c-spacer" />
          {changes > 0 && (
            <span className="p-hint c-qunsaved" role="status" data-slot="unsaved-note">
              저장되지 않은 변경 {changes}건
            </span>
          )}
          <button className="p-btn" type="button" onClick={addLine} aria-disabled={atLimit || undefined} data-action="add-line" data-focus-key="add-line">
            ＋ 행 추가
          </button>
          <button className="p-btn strong" type="button" onClick={() => !saveBlocked && form.canSubmit && form.onSubmit()} disabled={!!saveBlocked || !form.canSubmit} aria-describedby={hint ? reasonId : undefined} data-action="save-lines">
            {form.busy ? (
              <>
                <span className="c-spin" aria-hidden="true" /> 저장 중…
              </>
            ) : (
              '저장'
            )}
          </button>
        </div>
        <div className="c-qmsgs">
          <FormBanner form={form} />
          {hint && (
            <p className={saveBlocked ? "c-sr" : "p-hint"} id={reasonId} data-slot="submit-reason">
              {hint}
            </p>
          )}
          {atLimit ? (
            <p className="p-hint err" data-slot="limit-note">
              한 견적에 품목은 {maxLines}개까지 넣을 수 있습니다.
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

        <div className="c-qlines-wrap">
          <table className="c-qlines c-qlines-edit" data-slot="lines-edit">
            <caption className="c-sr">견적 품목 편집</caption>
            <LineHead />
            <tbody>
              {fields.length === 0 && (
                <tr>
                  <td colSpan={10} className="c-qempty" data-slot="lines-empty">
                    품목을 1개 이상 추가해주세요.
                  </td>
                </tr>
              )}
              {fields.map((f, i) => {
                const row = rows[i] ?? (f as unknown as EditLine);
                const a = calc.amountOf(row.key);
                const meta = row.product ? row.meta : null;
                const taxRate = a?.taxRate ?? meta?.taxRate ?? null;
                const priceChanged = !!meta && row.unitPrice !== '' && !sameDecimal(row.unitPrice, meta.basePrice);
                const stale = calc.stale ? ' c-stale' : '';
                return (
                  <tr key={f.rid} data-line-key={row.key} data-line-id={row.id ?? undefined}>
                    <td className="c-qno">
                      <span>{i + 1}</span>
                      <MenuButton
                        className="p-btn ghost icon c-qmenu"
                        menuLabel={`${i + 1}행 메뉴`}
                        buttonLabel={`${i + 1}행 메뉴`}
                        alignEnd
                        data-focus-key={`line-menu-${i}`}
                        items={[
                          { label: '위로 이동', disabled: i === 0, onSelect: () => move(i, i - 1) },
                          { label: '아래로 이동', disabled: i === fields.length - 1, onSelect: () => move(i, i + 1) },
                          { label: '행 삭제', danger: true, onSelect: () => removeLine(i) },
                        ]}
                      >
                        ⋯
                      </MenuButton>
                    </td>
                    <td className="c-qprodcell">
                      <div className="c-qcell">
                        <ComboboxField name={`lines.${i}.product`} label={`${i + 1}행 품목`} required search={search} placeholder="코드 또는 이름으로 품목 검색" emptyText="해당하는 품목이 없습니다. 품목 코드나 이름으로 검색해보세요." />
                      </div>
                      {meta && (
                        <span className="c-qmeta">
                          <TypeMark type={meta.type} />
                          <ProductWarning isActive={meta.isActive} isSellable={meta.isSellable} />
                        </span>
                      )}
                      <div className="c-qcell">
                        <TextField name={`lines.${i}.description`} label={`${i + 1}행 설명`} placeholder="설명(선택)" maxLength={1000} />
                      </div>
                    </td>
                    <td data-col="uom">{meta?.uomCode ?? '—'}</td>
                    <td className="c-qnum">
                      <div className="c-qcell">
                        <DecimalField name={`lines.${i}.quantity`} label={`${i + 1}행 수량`} required scale={4} integerDigits={6} />
                      </div>
                    </td>
                    <td className="c-qnum">
                      <div className="c-qcell">
                        <DecimalField name={`lines.${i}.unitPrice`} label={`${i + 1}행 단가`} required scale={4} integerDigits={9} />
                      </div>
                      {priceChanged && (
                        <span className="c-qwarn c-qprice" title={`카탈로그 기준가 ${formatDecimal(trimZeros(meta.basePrice))}`} data-slot="price-changed">
                          단가 수정됨 · 기준가 {formatDecimal(trimZeros(meta.basePrice))}
                        </span>
                      )}
                    </td>
                    <td className="c-qnum">
                      <div className="c-qcell">
                        <DecimalField name={`lines.${i}.discountRate`} label={`${i + 1}행 할인율`} scale={2} integerDigits={3} />
                      </div>
                    </td>
                    <td className="c-qnum" data-col="taxRate">
                      {taxRate === null ? '—' : plain(taxRate)}
                    </td>
                    <td className={`c-qnum c-qstrong${stale}`} data-col="lineNet">
                      {money(a?.lineNet, currency)}
                    </td>
                    <td className={`c-qnum${stale}`} data-col="lineTax">
                      {money(a?.lineTax, currency)}
                    </td>
                    <td className={`c-qnum${stale}`} data-col="lineTotal">
                      {money(a?.lineTotal, currency)}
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
        <span className="c-sr">
          통화 <CurrencyUnit currency={currency} />
        </span>
      </section>
      <LeaveGuard when={changes > 0 && !form.busy} />
    </FormScope>
  );
}

/** `errors.lines`(행 배열 → 칸 오류)의 칸 오류 수 */
function countErrors(errs: unknown): number {
  if (!Array.isArray(errs)) return 0;
  let n = 0;
  for (const row of errs) if (row && typeof row === 'object') n += Object.values(row as Record<string, unknown>).filter(Boolean).length;
  return n;
}
