/**
 * 상품 상세 (V5-FE) — FE-03d 레코드 상세. `/products/:id`, 영역 이름 `product-detail`.
 * 헤더: 브레드크럼·이전/다음 · 코드+명칭·상태 칩 · 액션(`productActions` — 수정, 활성/비활성) · 핵심 필드.
 * 탭은 두지 않는다 — 이번 단위에 데이터가 있는 탭이 없다(변경 이력·견적 사용 이력은 계약에 없음).
 * 활성/비활성은 확인 다이얼로그 → 행위 호출. 되돌리기 버튼은 없다(반대 행위가 같은 자리에 나온다). 삭제는 없다.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { api as defaultApi, type ApiClient } from '../api';
import { formatDecimal } from '../api/decimal';
import { describeError } from '../api/errorCatalog';
import { isApiErrorOf } from '../api/problem';
import { detailQuery, refetchAfterVersionConflict } from '../api/query';
import { useCurrentUser } from '../auth/UserContext';
import { HeaderActions, resolveActions, type ActionSpec } from '../detail/actions';
import { HeaderError, InfoBanner } from '../detail/parts';
import { ConfirmDialog, useModalFlow } from '../forms';
import { useRecordNav } from '../list/useRecordNav';
import { RecordHeader } from '../shell/RecordHeader';
import { ForbiddenState } from '../pages/states';
import { ErrorContent, LoadingBox, stateAttrs } from '../ui/states';
import { useToast } from '../ui/toast';
import { ProductFormModal } from './ProductForm';
import { ERP_LOCK_REASON, PRODUCT_RESOURCE, TYPE_LABEL, erpLocked, prepareSetActive, productActions, productList, type Product } from './products';

const SPECS: readonly ActionSpec[] = [
  { action: 'edit', label: '수정', placement: 'secondary' },
  { action: 'deactivate', label: '비활성', placement: 'secondary', danger: true },
  { action: 'activate', label: '활성으로 전환', placement: 'primary' },
];

export function ProductDetailPage({ api = defaultApi }: { api?: ApiClient }) {
  const { id = '' } = useParams();
  const q = useQuery({ ...detailQuery<Product>(api, PRODUCT_RESOURCE, id) });
  const r = useRecordNav(productList, api, id);
  const p = q.data?.data;
  const crumbs = [{ label: '상품', to: r.listTo }, { label: p ? `${p.code} ${p.name}` : id }];
  const recordNav = { noun: '상품', state: r.nav, notice: r.notice };

  if (!p) {
    if (isApiErrorOf(q.error, 'forbidden')) return <ForbiddenState traceId={describeError(q.error).traceId ?? undefined} />;
    const notFound = isApiErrorOf(q.error, 'notFound');
    const kind = q.isError ? 'error' : 'loading';
    return (
      <div className="c-page" {...stateAttrs(kind, 'product-detail')}>
        <RecordHeader crumbs={crumbs} recordNav={recordNav} />
        <section className="p-card">
          {kind === 'loading' ? (
            <LoadingBox text="상품을 불러오고 있습니다…" />
          ) : notFound ? (
            <div className="p-empty">
              <b>상품을 찾을 수 없습니다.</b>
              <span>삭제되었거나 접근할 수 없습니다.{describeError(q.error).traceId ? ` (요청 참조 ${describeError(q.error).traceId})` : ''}</span>
              <Link className="p-link" to={r.listTo}>
                목록으로
              </Link>
            </div>
          ) : (
            <ErrorContent error={q.error} title="상품을 불러오지 못했습니다." onRetry={() => void q.refetch()} />
          )}
        </section>
      </div>
    );
  }
  return <Loaded p={p} api={api} crumbs={crumbs} recordNav={recordNav} />;
}

type Flow = 'edit' | 'toggle';

function Loaded({ p, api, crumbs, recordNav }: { p: Product; api: ApiClient; crumbs: { label: string; to?: string }[]; recordNav: React.ComponentProps<typeof RecordHeader>['recordNav'] }) {
  const qc = useQueryClient();
  const toast = useToast();
  const user = useCurrentUser();
  const flow = useModalFlow<Flow>();
  const [busy, setBusy] = useState(false);
  const [toggleError, setToggleError] = useState<unknown>(null);
  const [headerError, setHeaderError] = useState<unknown>(null);

  const actions = resolveActions(SPECS, productActions(p, user));
  const refetchDetail = async () => (await qc.fetchQuery({ ...detailQuery<Product>(api, PRODUCT_RESOURCE, p.id), staleTime: 0 })).data;
  const refresh = () => qc.invalidateQueries({ queryKey: [PRODUCT_RESOURCE] });

  const toggle = async () => {
    const next = !p.isActive;
    setBusy(true);
    setToggleError(null);
    try {
      await prepareSetActive(api, p, next).send();
      await refresh();
      flow.close();
      toast(next ? `'${p.name}' 상품을 활성으로 바꿨습니다.` : `'${p.name}' 상품을 비활성으로 바꿨습니다.`);
    } catch (e) {
      if (isApiErrorOf(e, 'versionConflict')) {
        setToggleError(e); // 창 안 배너 + 최신 내용 불러오기
      } else {
        flow.close();
        setHeaderError(e);
      }
    } finally {
      setBusy(false);
    }
  };

  const reloadAfterConflict = async () => {
    await refetchAfterVersionConflict<Product>(qc, toggleError, PRODUCT_RESOURCE, p.id);
    setToggleError(null);
  };

  const status = p.isActive ? <span className="p-chip success">활성</span> : <span className="p-chip gray">비활성</span>;

  return (
    <div className="c-page" {...{ 'data-record': 'product' }}>
      <RecordHeader
        crumbs={crumbs}
        recordNav={recordNav}
        title={`${p.code} ${p.name}`}
        titleId="rec-name"
        status={status}
        actions={
          <HeaderActions
            actions={actions}
            onAction={(a) => {
              setHeaderError(null);
              if (a.action === 'edit') flow.open('edit');
              else flow.open('toggle');
            }}
          />
        }
        fields={[
          { label: '유형', value: TYPE_LABEL[p.type] },
          { label: '판매 단위', value: `${p.uomName} (${p.uomCode})` },
          { label: '기준가', value: formatDecimal(p.basePrice, { scale: 4 }) },
          { label: '기본 세율', value: p.defaultTaxRate === null ? '없음' : `${formatDecimal(p.defaultTaxRate, { scale: 2 })}%` },
          { label: '판매 가능', value: p.isSellable ? '가능' : '불가' },
          { label: '원본', value: p.masterSource, hideSm: true },
        ]}
        error={headerError ? <HeaderError error={headerError} region="product-detail" onAction={() => { setHeaderError(null); void refresh(); }} onDismiss={() => setHeaderError(null)} /> : undefined}
      >
        <section className="p-card" aria-labelledby="h-basic" data-state-region="product-detail">
          <div className="p-card-h">
            <h2 id="h-basic">기본 정보</h2>
          </div>
          <dl className="c-kv c-cols2">
            <dt>코드</dt>
            <dd>{p.code}</dd>
            <dt>명칭</dt>
            <dd>{p.name}</dd>
            <dt>유형</dt>
            <dd>{TYPE_LABEL[p.type]}</dd>
            <dt>판매 단위</dt>
            <dd>
              {p.uomName} ({p.uomCode})
            </dd>
            <dt>기준가</dt>
            <dd>{formatDecimal(p.basePrice, { scale: 4 })}</dd>
            <dt>기본 세율</dt>
            <dd>{p.defaultTaxRate === null ? '없음' : `${p.defaultTaxRateCode ?? ''} ${formatDecimal(p.defaultTaxRate, { scale: 2 })}%`.trim()}</dd>
            <dt>판매 가능</dt>
            <dd>{p.isSellable ? '가능' : '불가'}</dd>
            <dt>상태</dt>
            <dd>{p.isActive ? '활성' : '비활성'}</dd>
          </dl>
          {!p.isActive && <InfoBanner>비활성 상품은 새 견적 행에서 선택할 수 없습니다. 이전 견적의 값은 그대로입니다.</InfoBanner>}
          {erpLocked(p) && <InfoBanner>{ERP_LOCK_REASON}</InfoBanner>}
        </section>
      </RecordHeader>

      {flow.key === 'edit' && (
        <ProductFormModal
          mode="edit"
          api={api}
          product={p}
          reload={async () => {
            await qc.invalidateQueries({ queryKey: [PRODUCT_RESOURCE, 'list'] });
            return refetchDetail();
          }}
          onClose={flow.close}
          returnFocus={flow.returnFocus}
          onSaved={(saved) => {
            void refresh();
            flow.close();
            toast(`'${saved.name}' 상품을 수정했습니다.`);
          }}
        />
      )}
      {flow.key === 'toggle' && (
        <ConfirmDialog
          title={p.isActive ? `'${p.name}' 상품을 비활성으로 바꿉니다.` : `'${p.name}' 상품을 활성으로 바꿉니다.`}
          icon={p.isActive}
          body={p.isActive ? '비활성 상품은 새 견적 행에서 선택할 수 없습니다. 이전 견적의 값은 그대로입니다. 언제든 다시 활성으로 바꿀 수 있습니다.' : '활성으로 바꾸면 새 견적 행에서 선택할 수 있습니다.'}
          confirmLabel={p.isActive ? '비활성으로 바꾸기' : '활성으로 바꾸기'}
          pendingLabel="처리 중…"
          busy={busy}
          error={toggleError}
          onReload={() => void reloadAfterConflict()}
          onConfirm={() => void toggle()}
          onCancel={() => {
            setToggleError(null);
            flow.close();
          }}
          returnFocus={flow.returnFocus}
          actions={{ confirm: 'toggle-confirm', cancel: 'toggle-cancel' }}
        />
      )}
    </div>
  );
}
