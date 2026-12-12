/**
 * 공통 코드 (V9-FE, screen-spec §9.6 `트리(코드 그룹) + 편집기`) — `/admin/codes`, 영역 이름 `code-values`(편집기) · `code-sets`(그룹).
 * 코드 그룹은 오른쪽 관련 패널 자리(기존 `c-rec-cols` 두 열 — 새 스타일을 만들지 않는다), 선택한 그룹은 URL `?set=<코드>`.
 * 편집기: 코드 · 표시명 · 순서 · 메모 필수 · 상태 표와 `＋ 코드 추가`. 행의 `편집`이 단건(availableActions 포함)을 열어
 * 수정 · 사용/사용 안 함 · 삭제(위험, 확인 창)를 서버 행위 목록대로 그린다. 시스템 코드값은 코드·메모 필수가 잠기고 삭제할 수 없다.
 * 사용 중인 코드는 삭제 대신 비활성(409 CODE_IN_USE 문구).
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLayoutEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import type { ApiClient } from '../api/client';
import { describeError } from '../api/errorCatalog';
import { isApiErrorOf } from '../api/problem';
import { useApi } from '../customer/api';
import { ActionButton, resolveActions, type ActionSpec } from '../detail/actions';
import { RelatedPanel, RelatedSection } from '../detail/parts';
import { CheckboxField, ConfirmDialog, ModalForm, TextField, useAppForm, useModalFlow } from '../forms';
import { ForbiddenState } from '../pages/states';
import type { FocusTarget } from '../ui/focus';
import { EmptyContent, ErrorContent, LoadingBox, stateAttrs } from '../ui/states';
import { useToast } from '../ui/toast';
import { useSettleFocus } from '../ui/useSettleFocus';
import { CODES_RESOURCE, deleteValue, prepareCreateValue, preparePatchValue, prepareSetValueActive, setsQuery, valueQuery, valuesQuery, type CodeSet, type CodeValue, type CodeValueDetail } from './codes';

const ACTION_SPECS: readonly ActionSpec[] = [
  { action: 'activate', label: '사용으로 바꾸기', placement: 'secondary' },
  { action: 'deactivate', label: '사용 안 함으로 바꾸기', placement: 'secondary', danger: true },
  { action: 'delete', label: '삭제', placement: 'secondary', danger: true },
];

type Flow = 'create' | 'edit' | 'toggle' | 'delete';

export function CodesPage() {
  const api = useApi();
  const sets = useQuery({ ...setsQuery(api) });
  const [sp, setSp] = useSearchParams();
  const list = sets.data?.data.items;
  if (!list) {
    if (isApiErrorOf(sets.error, 'forbidden')) return <ForbiddenState traceId={describeError(sets.error).traceId ?? undefined} />;
    return (
      <div className="c-page">
        <section className="p-card" aria-label="공통 코드" {...stateAttrs(sets.isError ? 'error' : 'loading', 'code-sets')}>
          {sets.isError ? <ErrorContent error={sets.error} title="코드 그룹을 불러오지 못했습니다." onRetry={() => void sets.refetch()} /> : <LoadingBox text="코드 그룹을 불러오고 있습니다…" />}
        </section>
      </div>
    );
  }
  const current = list.find((s) => s.code === sp.get('set')) ?? list[0];
  return <Editor api={api} sets={list} current={current} onPick={(code) => setSp({ set: code }, { replace: true })} />;
}

function Editor({ api, sets, current, onPick }: { api: ApiClient; sets: CodeSet[]; current: CodeSet | undefined; onPick: (code: string) => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const flow = useModalFlow<Flow>();
  const [target, setTarget] = useState<CodeValue | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const values = useQuery({ ...valuesQuery(api, current?.id ?? ''), enabled: !!current });
  const rows = [...(values.data?.data.items ?? [])].sort((a, b) => a.sortOrder - b.sortOrder || a.code.localeCompare(b.code));
  const addRef = useRef<HTMLButtonElement>(null);
  const settle = useSettleFocus({ open: flow.key !== null, version: rows.length, find: () => addRef.current });

  const refresh = async () => {
    await Promise.all([qc.invalidateQueries({ queryKey: [CODES_RESOURCE, 'values'] }), qc.invalidateQueries({ queryKey: [CODES_RESOURCE, 'value'] }), qc.invalidateQueries({ queryKey: [CODES_RESOURCE, 'sets'] })]);
  };
  const openTarget = (v: CodeValue, key: Flow) => {
    setTarget(v);
    setErr(null);
    if (key === 'edit') flow.open('edit');
    else flow.replace(key);
  };
  const latestOf = async (v: CodeValue) => (await qc.fetchQuery({ ...valueQuery(api, v.codeSetId, v.id), staleTime: 0 })).data;

  const run = async (job: () => Promise<unknown>, done: string, settled: boolean) => {
    setBusy(true);
    setErr(null);
    try {
      await job();
      await refresh();
      if (settled) {
        settle();
        flow.closeSettled();
      } else flow.close();
      toast(done);
    } catch (e) {
      setErr(e); // 409(시스템 코드·사용 중)·412·403 모두 확인 창 안 배너 — 창은 그대로
    } finally {
      setBusy(false);
    }
  };

  const kind = values.isError ? 'error' : values.isPending ? 'loading' : rows.length === 0 ? 'empty' : undefined;
  return (
    <div className="c-page">
      <div className="c-rec-cols" data-slot="code-body">
        <section className="p-card c-rec-main" aria-labelledby="codes-title" {...stateAttrs(kind, 'code-values')}>
          <div className="p-card-h">
            <h2 id="codes-title">{current ? current.name : '공통 코드'}</h2>
            {current && <span className="p-count">{rows.length}</span>}
            <span className="c-spacer" />
            {current && (
              <button ref={addRef} className="p-btn primary" type="button" onClick={() => flow.open('create')} data-action="new-code" data-focus-key="new-code">
                ＋ 코드 추가
              </button>
            )}
          </div>
          {!current ? (
            <EmptyContent title="코드 그룹이 없습니다." />
          ) : values.isError ? (
            <ErrorContent error={values.error} title="코드를 불러오지 못했습니다." onRetry={() => void values.refetch()} />
          ) : values.isPending ? (
            <LoadingBox text="코드를 불러오고 있습니다…" />
          ) : rows.length === 0 ? (
            <EmptyContent title="이 그룹에 코드가 없습니다." hint="상단의 코드 추가 버튼으로 등록해보세요." />
          ) : (
            <div className="c-gridbody">
              <table className="p-table" aria-labelledby="codes-title">
                <thead>
                  <tr>
                    <th scope="col">코드</th>
                    <th scope="col">표시명</th>
                    <th scope="col" className="num">
                      순서
                    </th>
                    <th scope="col" className="c-hide-sm">
                      메모 필수
                    </th>
                    <th scope="col">상태</th>
                    <th scope="col">
                      <span className="c-sr">편집</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((v) => (
                    <tr key={v.id} data-row-id={v.id}>
                      <td>
                        {v.code}
                        {v.isSystem && (
                          <>
                            {' '}
                            <span className="p-chip line">시스템</span>
                          </>
                        )}
                      </td>
                      <td>{v.label}</td>
                      <td className="num">{v.sortOrder}</td>
                      <td className="c-hide-sm">{v.requiresNote ? '필요' : '—'}</td>
                      <td>
                        <span className={`p-chip ${v.isActive ? 'success' : 'gray'}`}>{v.isActive ? '사용' : '사용 안 함'}</span>
                      </td>
                      <td>
                        <button className="p-btn ghost" type="button" aria-label={`코드 편집: ${v.label}`} data-action="edit-code" data-focus-key={`edit-${v.id}`} onClick={() => openTarget(v, 'edit')}>
                          편집
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
        <RelatedPanel label="코드 그룹">
          <RelatedSection id="code-groups" title="코드 그룹" count={sets.length}>
            <ul className="c-dup-list" data-state-region="code-sets">
              {sets.map((s) => (
                <li key={s.id}>
                  <button className={`p-btn ${s.id === current?.id ? 'strong' : 'ghost'}`} type="button" aria-current={s.id === current?.id ? 'true' : undefined} data-set={s.code} onClick={() => onPick(s.code)}>
                    {s.name} ({s.valueCount})
                    {s.isSystem ? ' · 시스템' : ''}
                  </button>
                </li>
              ))}
            </ul>
          </RelatedSection>
        </RelatedPanel>
      </div>

      {current && flow.key === 'create' && (
        <CodeValueModal
          api={api}
          mode="create"
          set={current}
          returnFocus={flow.returnFocus}
          onClose={flow.close}
          onSaved={(s) => {
            void refresh();
            flow.close();
            toast(`'${s.label}' 코드를 추가했습니다.`);
          }}
        />
      )}
      {current && flow.key === 'edit' && target && (
        <CodeValueModal
          api={api}
          mode="edit"
          set={current}
          value={target}
          reload={() => latestOf(target)}
          returnFocus={flow.returnFocus}
          onClose={flow.close}
          onSaved={(s) => {
            void refresh();
            flow.close();
            toast(`'${s.label}' 코드를 수정했습니다.`);
          }}
          onAction={(a) => openTarget(target, a)}
        />
      )}
      {flow.key === 'toggle' && target && (
        <ConfirmDialog
          title={target.isActive ? `'${target.label}' 코드를 사용 안 함으로 바꿉니다.` : `'${target.label}' 코드를 사용으로 바꿉니다.`}
          icon={target.isActive}
          body={target.isActive ? '새 입력에서 이 코드를 고를 수 없게 됩니다. 이미 저장된 값은 그대로이고, 언제든 다시 사용으로 바꿀 수 있습니다.' : '새 입력에서 이 코드를 다시 고를 수 있습니다.'}
          confirmLabel={target.isActive ? '사용 안 함으로 바꾸기' : '사용으로 바꾸기'}
          pendingLabel="처리 중…"
          busy={busy}
          error={err}
          onReload={() => void latestOf(target).then((d) => setTarget({ ...target, ...d })).then(() => setErr(null))}
          onConfirm={() => void run(() => prepareSetValueActive(api, target, !target.isActive).send(), target.isActive ? `'${target.label}' 코드를 사용 안 함으로 바꿨습니다.` : `'${target.label}' 코드를 사용으로 바꿨습니다.`, false)}
          onCancel={flow.close}
          returnFocus={flow.returnFocus}
          actions={{ confirm: 'toggle-confirm', cancel: 'toggle-cancel' }}
        />
      )}
      {flow.key === 'delete' && target && (
        <ConfirmDialog
          title={`'${target.label}' 코드를 삭제합니다.`}
          icon
          body="삭제하면 되돌릴 수 없습니다. 시스템 코드와 사용 중인 코드는 삭제할 수 없고, 사용 중인 코드는 사용 안 함으로만 바꿀 수 있습니다."
          confirmLabel="삭제"
          pendingLabel="삭제 중…"
          busy={busy}
          error={err}
          onReload={() => void latestOf(target).then((d) => setTarget({ ...target, ...d })).then(() => setErr(null))}
          onConfirm={() => void run(() => deleteValue(api, target), `'${target.label}' 코드를 삭제했습니다.`, true)}
          onCancel={flow.close}
          returnFocus={flow.returnFocus}
          actions={{ confirm: 'delete-confirm', cancel: 'delete-cancel' }}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------- 등록·수정 모달

interface Values {
  code: string;
  label: string;
  sortOrder: string;
  requiresNote: boolean;
}

type ModalProps = {
  api: ApiClient;
  set: CodeSet;
  onClose: () => void;
  returnFocus?: FocusTarget | null;
  onSaved: (saved: CodeValueDetail) => void;
} & ({ mode: 'create' } | { mode: 'edit'; value: CodeValue; reload: () => Promise<CodeValueDetail>; onAction: (a: 'toggle' | 'delete') => void });

const intOrNull = (v: unknown) => (typeof v === 'string' && /^\d{1,9}$/.test(v.trim()) ? null : '순서는 0 이상의 정수로 입력해주세요.');

function CodeValueModal(props: ModalProps) {
  const { api, set, onClose, returnFocus, onSaved } = props;
  const edit = props.mode === 'edit';
  const value = edit ? props.value : null;
  const detail = useQuery({ ...valueQuery(api, set.id, value?.id ?? ''), enabled: edit });
  const latest = useRef<CodeValue | null>(value);
  const fresh = detail.data?.data;
  useLayoutEffect(() => {
    if (fresh && latest.current && fresh.version > latest.current.version) latest.current = fresh;
  });
  const actions = resolveActions(ACTION_SPECS, fresh?.availableActions);
  const canUpdate = !edit || !fresh || fresh.availableActions.some((a) => a.action === 'update' && a.enabled);
  const locked = !!value?.isSystem;

  const form = useAppForm<Values, CodeValueDetail>({
    defaultValues: { code: value?.code ?? '', label: value?.label ?? '', sortOrder: String(value?.sortOrder ?? 0), requiresNote: value?.requiresNote ?? false },
    prepare: (v) => {
      if (props.mode === 'edit') {
        const cur = latest.current!;
        const body: Record<string, unknown> = {};
        if (!cur.isSystem && v.code.trim() !== cur.code) body.code = v.code.trim();
        if (v.label.trim() !== cur.label) body.label = v.label.trim();
        if (Number(v.sortOrder) !== cur.sortOrder) body.sortOrder = Number(v.sortOrder);
        if (!cur.isSystem && v.requiresNote !== cur.requiresNote) body.requiresNote = v.requiresNote;
        return preparePatchValue(api, cur, body);
      }
      return prepareCreateValue(api, set.id, { code: v.code.trim(), label: v.label.trim(), sortOrder: Number(v.sortOrder), requiresNote: v.requiresNote });
    },
    onSuccess: (res) => onSaved(res.data),
    onReload: async () => {
      if (props.mode !== 'edit') return;
      latest.current = await props.reload();
    },
  });

  return (
    <ModalForm
      form={form}
      title={edit ? '코드를 수정합니다.' : `'${set.name}'에 코드를 추가합니다.`}
      submitLabel="저장"
      pendingLabel="저장 중…"
      onClose={onClose}
      returnFocus={returnFocus}
      blockedReason={!canUpdate ? '이 코드를 수정할 수 없습니다.' : edit && !form.dirty ? '변경한 내용이 없습니다.' : null}
      intro={
        edit ? (
          <>
            <span className="p-hint">
              상태: {value!.isActive ? '사용' : '사용 안 함'}
              {locked ? ' · 시스템 코드는 코드와 메모 필수를 바꿀 수 없고 삭제할 수 없습니다.' : ''}
            </span>
            <span data-slot="code-actions">
              {[...actions.secondary].map((a) =>
                a.action === 'delete' ? null : <ActionButton key={a.action} action={a} onAction={() => props.mode === 'edit' && props.onAction('toggle')} />,
              )}
            </span>
          </>
        ) : undefined
      }
      danger={(() => {
        const del = edit ? actions.secondary.find((a) => a.action === 'delete') : undefined;
        return del && props.mode === 'edit' ? <ActionButton action={del} onAction={() => props.onAction('delete')} /> : undefined;
      })()}
    >
      <TextField name="code" label="코드" required maxLength={64} disabled={locked} autoFocus hint="그룹 안에서 겹치지 않는 값입니다." />
      <TextField name="label" label="표시명" required maxLength={100} />
      <TextField name="sortOrder" label="순서" required inputMode="text" maxLength={9} validate={intOrNull} hint="작은 숫자가 먼저 보입니다." />
      <CheckboxField name="requiresNote" label="선택하면 메모를 필수로 받음" disabled={locked} />
    </ModalForm>
  );
}
