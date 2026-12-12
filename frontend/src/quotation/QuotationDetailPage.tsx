/**
 * 견적 문서 화면 (`/quotes/:lineageId`, screen-spec §7, V6-FE-a) — '문서 편집' 유형. 영역 이름 `quotation-detail`(불러오는 중·오류·없음), `quotation-revision`(다른 개정 불러오기), `quotation-lines`(품목 표).
 *
 *   헤더   견적 번호 · `개정 n ⌄` 선택 · 상태 칩(유효 상태) · 액션(`개정 작성`, 편집 표의 `임시 저장`·변경 수는 헤더 자리에 포털) · 핵심 필드(고객사·영업기회 링크, 유효기한, 합계, 작성)
 *          견적 조건 카드 머리 `수정`. 최신이 아닌 개정은 읽기 전용 + 정보 띠 `최신 개정은 개정 n입니다. 열기`. 개정은 URL(`?rev=n`, 없으면 최신)이 정한다
 *   탭     `견적서`(조건 → 품목 표 → 합계 → 수락됨이면 `수락 증빙` 카드) · `개정·상태 이력`(개정 목록 + 상태 이력·발송 기록·만료 기록)
 *   품목   `save-lines`가 가능하고 폭 ≥ 1100이면 편집(`LineEditor`), 아니면 읽기 전용 + 사유 한 줄(또는 폭 안내)
 * 상태 전이·수락(V6-FE-b·c): 헤더 버튼·다이얼로그는 `quotation-flow`의 `useQuotationActions`(screen-spec §7.2 표 + 서버 availableActions)가 그린다.
 * 헤더 순서(§7): 저장되지 않은 변경 n건 → 보조(철회 등) → 임시 저장 → 주 버튼 → `⋯`. ERP 상태 칩은 상태 칩 옆, 조치 필요 배너는 핵심 필드 아래.
 */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import type { ApiClient } from "../api/client";
import {
  describeError,
  describeReason,
  type ErrorAction,
} from "../api/errorCatalog";
import { isApiErrorOf } from "../api/problem";
import { formatDecimal } from "../api/decimal";
import { stampIn } from "../activity/time";
import { useCompanySettings } from "../auth/UserContext";
import { DetailLoadFrame } from "../customer/detailParts";
import { accountPath } from "../customer/api";
import { DASH, dayIn } from "../customer/lists";
import {
  HeaderActions,
  resolveActions,
  type ActionSpec,
} from "../detail/actions";
import { InfoBanner, NarrowNote } from "../detail/parts";
import {
  TabPanel,
  Tabs,
  useTabIds,
  useTabParam,
  type TabDef,
} from "../detail/Tabs";
import { useModalFlow } from "../forms";
import { AcceptanceEvidenceCard } from "../quotation-accept/AcceptanceEvidenceCard";
import {
  ErpActionBanner,
  ErpStatusChip,
  useCanOpenIntegration,
} from "../quotation-accept/ErpStatus";
import {
  ActionNotice,
  useQuotationActions,
} from "../quotation-flow/QuotationActions";
import { useRecordNav } from "../list/useRecordNav";
import { opportunityPath } from "../opportunity/api";
import { ForbiddenState } from "../pages/states";
import { RecordHeader } from "../shell/RecordHeader";
import { MenuButton } from "../ui/Menu";
import { ErrorContent, LoadingBox, stateAttrs } from "../ui/states";
import {
  MAX_LINES,
  STATUS_LABEL,
  editLineOf,
  quotationHref,
  quotationKeys,
  quotationQuery,
  revisionQuery,
  useApi,
  type QuotationDetail,
  type QuotationRevisionDetail,
  type QuotationRevisionSummary,
} from "./api";
import { LineEditor } from "./LineEditor";
import {
  LinesReadOnly,
  TotalsBox,
  money,
  useWide,
  CurrencyUnit,
} from "./LineTable";
import { QuotationStatusChip, quotationList } from "./lists";
import { useNow } from "./now";
import { ConditionsEditDialog } from "./QuotationDialogs";
import { baselineOf } from "./useLineCalc";

const TABS: readonly TabDef[] = [
  { id: "document", label: "견적서" },
  { id: "history", label: "개정·상태 이력" },
];

/** `?rev=n` → 개정 번호(양의 정수만) */
function revParam(v: string | null): number | null {
  return v && /^[1-9][0-9]{0,5}$/.test(v) ? Number(v) : null;
}

export function QuotationDetailPage() {
  const { lineageId = "" } = useParams();
  const api = useApi();
  const [sp] = useSearchParams();
  const q = useQuery(quotationQuery(api, lineageId));
  const r = useRecordNav(quotationList, api, lineageId);
  const detail = q.data?.data;
  const wanted = revParam(sp.get("rev"));
  const crumbs = [
    { label: "견적", to: r.listTo },
    { label: detail ? detail.quoteNumber : lineageId },
  ];
  const recordNav = { noun: "견적", state: r.nav, notice: r.notice };

  if (!detail) {
    if (isApiErrorOf(q.error, "forbidden"))
      return (
        <ForbiddenState traceId={describeError(q.error).traceId ?? undefined} />
      );
    return (
      <DetailLoadFrame
        q={q}
        region="quotation-detail"
        noun="견적"
        crumbs={crumbs}
        recordNav={recordNav}
        listTo={r.listTo}
      />
    );
  }
  return (
    <WithRevision
      detail={detail}
      wanted={wanted}
      api={api}
      crumbs={crumbs}
      recordNav={recordNav}
    />
  );
}

type RecordNav = React.ComponentProps<typeof RecordHeader>["recordNav"];
type Crumbs = React.ComponentProps<typeof RecordHeader>["crumbs"];

/** 열 개정: 최신이면 단건 응답에 들어 있는 `latestRevision`, 아니면 개정 단건을 따로 읽는다 */
function WithRevision({
  detail,
  wanted,
  api,
  crumbs,
  recordNav,
}: {
  detail: QuotationDetail;
  wanted: number | null;
  api: ApiClient;
  crumbs: Crumbs;
  recordNav: RecordNav;
}) {
  const other =
    wanted !== null && wanted !== detail.latestRevisionNo ? wanted : null;
  const rq = useQuery({
    ...revisionQuery(api, detail.id, other ?? 0),
    enabled: other !== null,
  });
  const rev = other === null ? detail.latestRevision : rq.data?.data;
  return (
    <Loaded
      detail={detail}
      rev={rev ?? null}
      revQuery={other !== null ? rq : null}
      api={api}
      crumbs={crumbs}
      recordNav={recordNav}
    />
  );
}

type Flow = "edit";

function Loaded({
  detail,
  rev,
  revQuery,
  api,
  crumbs,
  recordNav,
}: {
  detail: QuotationDetail;
  rev: QuotationRevisionDetail | null;
  revQuery: { isError: boolean; error: unknown; refetch: () => unknown } | null;
  api: ApiClient;
  crumbs: Crumbs;
  recordNav: RecordNav;
}) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const tz = useCompanySettings()?.timezone;
  const now = useNow();
  const idPrefix = useTabIds();
  const [tab, selectTab] = useTabParam(TABS);
  const [, setSp] = useSearchParams();
  /** 헤더 액션 줄 안의 자리 — 편집 표가 저장되지 않은 변경 n건과 임시 저장을 여기에 그린다 */
  const [headerSlot, setHeaderSlot] = useState<HTMLElement | null>(null);
  const [noteSlot, setNoteSlot] = useState<HTMLElement | null>(null);
  const [unsaved, setUnsaved] = useState(0);
  const onChanges = useCallback((n: number) => setUnsaved(n), []);
  const flow = useModalFlow<Flow>();
  const canOpenIntegration = useCanOpenIntegration();

  const shown = rev ?? detail.latestRevision;
  const isLatest = rev ? rev.isLatest : true;
  const currency = detail.currency;
  // 최신 개정이면 전이·수락·개정 작성 버튼(서버 availableActions + 명세 §7.2 표), 아니면 `최신 개정 열기`
  const qa = useQuotationActions({
    revision: shown,
    lineage: { id: detail.id, version: detail.version },
    opportunityId: detail.opportunity.id,
    account: detail.account,
    unsavedChanges: unsaved,
    onOpenLatest: () => void navigate(quotationHref(detail.id)),
    onChanged: (r) => {
      if (r.verb === "revise") void navigate(quotationHref(r.detail.id)); // 새 개정(최신)으로
    },
  });
  const olderSpecs: readonly ActionSpec[] = [
    {
      action: "open-latest",
      label: "최신 개정 열기",
      placement: "primary",
      local: true,
      to: quotationHref(detail.id),
    },
  ];
  const olderActions = resolveActions(olderSpecs, []);

  const selectRevision = (no: number) => {
    setSp(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (no === detail.latestRevisionNo) next.delete("rev");
        else next.set("rev", String(no));
        return next;
      },
      { replace: false },
    );
  };

  const overdue =
    shown.effectiveStatus === "DRAFT" &&
    new Date(shown.expiresAt).getTime() <= now.getTime();
  const status = (
    <>
      <RevisionSelect
        revisions={detail.revisions}
        current={shown.revisionNo}
        latest={detail.latestRevisionNo}
        tz={tz}
        onSelect={selectRevision}
      />
      <QuotationStatusChip status={shown.effectiveStatus} />
      <ErpStatusChip
        integration={detail.integration}
        canOpenIntegration={canOpenIntegration}
      />
      {overdue && (
        <span className="c-qwarn" data-slot="validity-passed">
          <span aria-hidden="true">⚠ </span>유효기간 경과
        </span>
      )}
    </>
  );

  // 409 다음 조치: 최신 개정 열기 · 개정 작성
  const onNextAction = (a: ErrorAction, error: unknown) => {
    if (a.nextAction === "OPEN_LATEST") void navigate(quotationHref(detail.id));
    else if (a.effect === "revise") qa.flow.open("revise");
    else if (a.effect === "openRelated") {
      const rel = describeError(error).related[0];
      if (rel) void navigate(quotationHref(rel.id));
    }
  };

  const reload = async () => {
    await qc.invalidateQueries({ queryKey: quotationKeys.all });
  };

  return (
    <div
      className="c-page"
      data-record="quotation"
      data-status={shown.effectiveStatus}
    >
      <RecordHeader
        crumbs={crumbs}
        recordNav={recordNav}
        title={detail.quoteNumber}
        titleId="rec-name"
        status={status}
        actions={
          isLatest ? (
            <HeaderActions
              actions={qa.actions}
              onAction={qa.onAction}
              lead={<span className="c-q-lead" ref={setNoteSlot} />}
              beforePrimary={<span className="c-q-lead" ref={setHeaderSlot} />}
            />
          ) : (
            <HeaderActions actions={olderActions} onAction={() => undefined} />
          )
        }
        error={
          isLatest ? (
            <>
              <ActionNotice
                actions={qa.actions}
                opportunityId={detail.opportunity.id}
              />
              <ErpActionBanner
                integration={detail.integration}
                canOpenIntegration={canOpenIntegration}
                requestRef={`${detail.quoteNumber} 개정 ${shown.revisionNo}`}
              />
            </>
          ) : (
            <InfoBanner>
              <span data-slot="older-revision">
                최신 개정은 개정 {detail.latestRevisionNo}입니다.
              </span>{" "}
              <Link
                className="p-link"
                to={quotationHref(detail.id)}
                data-action="open-latest"
              >
                열기
              </Link>
            </InfoBanner>
          )
        }
        fields={[
          {
            label: "고객사",
            value: (
              <Link className="p-link" to={accountPath(detail.account.id)}>
                {detail.account.name}
              </Link>
            ),
          },
          {
            label: "영업기회",
            value: (
              <Link
                className="p-link"
                to={opportunityPath(detail.opportunity.id)}
              >
                {detail.opportunity.opportunityNumber} {detail.opportunity.name}
              </Link>
            ),
          },
          { label: "유효기한", value: shown.validUntil },
          {
            label: "합계",
            value: (
              <>
                {money(shown.grandTotal, currency)}{" "}
                <CurrencyUnit currency={currency} />
              </>
            ),
          },
          { label: "작성", value: detail.createdBy.name ?? DASH, hideSm: true },
        ]}
      >
        <section className="p-card c-rec-main c-qmain" aria-label="견적 내용">
          <Tabs
            tabs={TABS}
            selectedId={tab}
            onSelect={selectTab}
            label="견적 내용"
            idPrefix={idPrefix}
          />
          <TabPanel
            idPrefix={idPrefix}
            id="document"
            selected={tab === "document"}
            keepMounted
          >
            {rev === null ? (
              revQuery?.isError ? (
                <div {...stateAttrs("error", "quotation-revision")}>
                  <ErrorContent
                    error={revQuery.error}
                    title="개정을 불러오지 못했습니다."
                    onRetry={() => void revQuery.refetch()}
                  />
                </div>
              ) : (
                <div {...stateAttrs("loading", "quotation-revision")}>
                  <LoadingBox text="개정을 불러오고 있습니다…" />
                </div>
              )
            ) : (
              <DocumentTab
                detail={detail}
                rev={rev}
                api={api}
                tz={tz}
                onReload={reload}
                onNextAction={onNextAction}
                onSaved={reload}
                onOpenRevise={() => qa.flow.open("revise")}
                onEdit={() => flow.open("edit")}
                headerSlot={headerSlot}
                noteSlot={noteSlot}
                onChanges={onChanges}
              />
            )}
          </TabPanel>
          <TabPanel
            idPrefix={idPrefix}
            id="history"
            selected={tab === "history"}
          >
            {tab === "history" && (
              <HistoryTab detail={detail} api={api} tz={tz} now={now} />
            )}
          </TabPanel>
        </section>
      </RecordHeader>

      {flow.key === "edit" && rev && (
        <ConditionsEditDialog
          detail={detail}
          rev={rev}
          returnFocus={flow.returnFocus}
          onClose={flow.close}
          onDone={flow.close}
        />
      )}
      {qa.dialogs}
    </div>
  );
}

// ---------------------------------------------------------------- 개정 선택

function RevisionSelect({
  revisions,
  current,
  latest,
  tz,
  onSelect,
}: {
  revisions: readonly QuotationRevisionSummary[];
  current: number;
  latest: number;
  tz?: string;
  onSelect: (no: number) => void;
}) {
  return (
    <MenuButton
      className="p-btn c-dropbtn"
      menuLabel="개정 선택"
      selectable
      data-focus-key="revision-select"
      items={revisions.map((r) => ({
        label: `개정 ${r.revisionNo} · ${STATUS_LABEL[r.effectiveStatus]} · ${dayIn(r.createdAt, tz)}${r.revisionNo === latest ? " · 최신" : ""}`,
        checked: r.revisionNo === current,
        onSelect: () => r.revisionNo !== current && onSelect(r.revisionNo),
      }))}
    >
      개정 {current}
    </MenuButton>
  );
}

// ---------------------------------------------------------------- 문서 탭

/** 품목 표를 못 고치는 사유(표 위 한 줄). 고칠 수 있으면 null */
export function readOnlyReason(
  detail: QuotationDetail,
  rev: QuotationRevisionDetail,
): { text: string; action: "latest" | "revise" | null } | null {
  const a = rev.availableActions.find((x) => x.action === "save-lines");
  if (a?.enabled) return null;
  if (!a) return { text: "이 견적을 수정할 권한이 없습니다.", action: null };
  const code = a.reasonCode;
  if (code === "NOT_LATEST_REVISION")
    return { text: describeReason(code), action: "latest" };
  if (code === "QUOTATION_NOT_EDITABLE")
    return {
      text: describeReason(code),
      action: detail.availableActions.some(
        (x) => x.action === "revise" && x.enabled,
      )
        ? "revise"
        : null,
    };
  if (
    code === "INVALID_STATE_TRANSITION" &&
    detail.opportunity.status !== "OPEN"
  )
    return {
      text: "종료된 영업기회의 견적은 수정할 수 없습니다.",
      action: null,
    };
  return { text: describeReason(code), action: null };
}

function DocumentTab({
  detail,
  rev,
  api,
  tz,
  onReload,
  onSaved,
  onNextAction,
  onOpenRevise,
  onEdit,
  headerSlot,
  noteSlot,
  onChanges,
}: {
  detail: QuotationDetail;
  rev: QuotationRevisionDetail;
  api: ApiClient;
  tz?: string;
  onReload: () => Promise<void>;
  onSaved: () => Promise<void>;
  onNextAction: (a: ErrorAction, e: unknown) => void;
  onOpenRevise: () => void;
  onEdit: () => void;
  headerSlot: HTMLElement | null;
  noteSlot: HTMLElement | null;
  onChanges: (n: number) => void;
}) {
  const wide = useWide();
  const reason = readOnlyReason(detail, rev);
  const editable = reason === null;
  const update = rev.availableActions.find((a) => a.action === "update");
  const updateReason =
    update && !update.enabled ? describeReason(update.reasonCode) : null;
  return (
    <div className="c-qdoc" data-slot="quotation-document">
      <section className="p-card" aria-labelledby="q-cond-h">
        <div className="p-card-h">
          <h2 id="q-cond-h">견적 조건</h2>
          <span className="p-spacer" />
          {update && (
            <button
              className="p-link"
              type="button"
              onClick={() => !updateReason && onEdit()}
              aria-disabled={updateReason ? true : undefined}
              title={updateReason ?? undefined}
              data-action="update"
              data-focus-key="act-update"
            >
              수정
            </button>
          )}
        </div>
        <dl className="c-kv c-cols2">
          <dt>유효기한</dt>
          <dd>{rev.validUntil}</dd>
          <dt>거래 조건</dt>
          <dd>
            {rev.terms ? <span className="c-qterms">{rev.terms}</span> : DASH}
          </dd>
          <dt>고객 담당자</dt>
          <dd>{detail.contact?.name ?? DASH}</dd>
          <dt>통화</dt>
          <dd>
            {rev.currency} ({rev.currency === "KRW" ? "원" : rev.currency})
          </dd>
        </dl>
      </section>
      {editable && wide ? (
        <LineEditor
          api={api}
          quotationId={detail.id}
          rev={rev}
          onSaved={() => onSaved()}
          onReload={onReload}
          onNextAction={onNextAction}
          headerSlot={headerSlot}
          noteSlot={noteSlot}
          onChanges={onChanges}
        />
      ) : (
        <ReadOnlyLines
          detail={detail}
          rev={rev}
          reason={reason}
          narrow={editable && !wide}
          onOpenRevise={onOpenRevise}
          tz={tz}
        />
      )}
      <AcceptanceEvidenceCard revision={rev} />
    </div>
  );
}

/** 잠긴 견적·좁은 폭: 입력 칸이 글자로 바뀐 표 + 카드 머리의 사유(작성중 상태에서만 수정할 수 있습니다. 등) */
function ReadOnlyLines({
  detail,
  rev,
  reason,
  narrow,
  onOpenRevise,
}: {
  detail: QuotationDetail;
  rev: QuotationRevisionDetail;
  reason: ReturnType<typeof readOnlyReason>;
  narrow: boolean;
  onOpenRevise: () => void;
  tz?: string;
}) {
  const baseline = baselineOf(rev, rev.lines.map(editLineOf));
  return (
    <section
      className="p-card"
      aria-labelledby="q-lines-h"
      data-state-region="quotation-lines"
      data-state={rev.lines.length === 0 ? "empty" : undefined}
    >
      <div className="p-card-h">
        <h2 id="q-lines-h">품목</h2>
        <span className="p-count" data-slot="line-count">
          {rev.lines.length} / {MAX_LINES}
        </span>
        <span className="p-spacer" />
        {reason && (
          <span className="c-lock" data-slot="readonly-reason">
            {reason.text}{" "}
            {reason.action === "latest" && (
              <Link
                className="p-link"
                to={quotationHref(detail.id)}
                data-action="open-latest-reason"
              >
                최신 개정 열기
              </Link>
            )}
            {reason.action === "revise" && (
              <button
                className="p-link"
                type="button"
                onClick={onOpenRevise}
                data-action="revise-reason"
              >
                개정 작성
              </button>
            )}
          </span>
        )}
      </div>
      {narrow && <NarrowNote />}
      <LinesReadOnly lines={rev.lines} currency={rev.currency} />
      <TotalsBox
        currency={rev.currency}
        totals={baseline.totals}
        phase="idle"
      />
    </section>
  );
}

// ---------------------------------------------------------------- 개정 이력 탭

function HistoryTab({
  detail,
  api,
  tz,
  now,
}: {
  detail: QuotationDetail;
  api: ApiClient;
  tz?: string;
  now: Date;
}) {
  return (
    <section
      className="p-card"
      aria-labelledby="q-hist-h"
      data-state-region="quotation-history"
    >
      <div className="p-card-h">
        <h2 id="q-hist-h">개정·상태 이력</h2>
        <span className="p-count">{detail.revisions.length}개 개정</span>
        <span className="p-hint">
          승인·반려·철회 사유 포함. 조회만으로는 이력이 생기지 않습니다.
        </span>
      </div>
      <ul className="c-qhist" data-slot="revision-history">
        {detail.revisions.map((r) => (
          <HistoryItem
            key={r.id}
            detail={detail}
            r={r}
            api={api}
            tz={tz}
            now={now}
          />
        ))}
      </ul>
      {detail.revisions.length === 1 && (
        <p className="p-hint c-qhist-note">이전 개정이 없습니다.</p>
      )}
    </section>
  );
}

/** n일 전 — 기업 시간대의 달력 날짜 차(주입한 시각 기준) */
function daysAgo(iso: string, now: Date, tz?: string): string {
  const d =
    (Date.parse(dayIn(now.toISOString(), tz)) - Date.parse(dayIn(iso, tz))) /
    86_400_000;
  return d <= 0 ? "오늘" : `${Math.round(d)}일 전`;
}

function HistoryItem({
  detail,
  r,
  api,
  tz,
  now,
}: {
  detail: QuotationDetail;
  r: QuotationRevisionSummary;
  api: ApiClient;
  tz?: string;
  now: Date;
}) {
  const [open, setOpen] = useState(false);
  const isLatest = r.revisionNo === detail.latestRevisionNo;
  // 최신 개정의 이력은 단건 응답에 있다. 다른 개정은 펼칠 때 개정 단건을 읽는다
  const q = useQuery({
    ...revisionQuery(api, detail.id, r.revisionNo),
    enabled: open && !isLatest,
  });
  const full = isLatest ? detail.latestRevision : q.data?.data;
  const history = full?.statusHistory;
  const panelId = `hist-${r.revisionNo}`;
  return (
    <li data-revision={r.revisionNo}>
      <div className="c-qhist-h">
        <b>개정 {r.revisionNo}</b>{" "}
        <span className="p-hint">({daysAgo(r.createdAt, now, tz)})</span>
        <QuotationStatusChip status={r.effectiveStatus} />
        <span className="p-hint">
          {r.createdBy.name ?? DASH} · {dayIn(r.createdAt, tz)} · 유효 기한{" "}
          {r.validUntil} · 합계 {formatDecimal(r.grandTotal)}{" "}
          {detail.currency === "KRW" ? "원" : detail.currency}
        </span>
        <span className="c-spacer" />
        <Link
          className="p-link"
          to={quotationHref(detail.id, { rev: isLatest ? null : r.revisionNo })}
          aria-label={`개정 ${r.revisionNo} 열기`}
        >
          열기
        </Link>
        <button
          className="p-link"
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setOpen((v) => !v)}
          data-action="toggle-history"
        >
          {open ? "상태 이력 접기" : "상태 이력 보기"}
        </button>
      </div>
      {open && (
        <div id={panelId} className="c-qhist-b">
          {!history ? (
            q.isError ? (
              <ErrorContent
                error={q.error}
                title="상태 이력을 불러오지 못했습니다."
                onRetry={() => void q.refetch()}
              />
            ) : (
              <LoadingBox text="상태 이력을 불러오고 있습니다…" />
            )
          ) : (
            <>
              {full?.sentAt && (
                <p className="p-hint" data-slot="sent-record">
                  발송 {stampIn(full.sentAt, tz)}
                  {full.sentChannel ? ` · 방법 ${full.sentChannel}` : ""}
                  {full.sentRecordedBy?.name
                    ? ` · 기록자 ${full.sentRecordedBy.name}`
                    : ""}
                </p>
              )}
              {full?.expiredEffectiveAt && (
                <p className="p-hint" data-slot="expired-record">
                  유효기간 만료 {stampIn(full.expiredEffectiveAt, tz)}
                  {full.expiredRecordedAt
                    ? ` (기록 ${stampIn(full.expiredRecordedAt, tz)})`
                    : ""}
                </p>
              )}
              <ol className="c-qsteps" data-slot="status-history">
                {history.map((h) => (
                  <li key={h.id}>
                    <time dateTime={h.effectiveAt}>
                      {dayIn(h.effectiveAt, tz)}
                    </time>{" "}
                    {h.fromStatus
                      ? `${STATUS_LABEL[h.fromStatus]} → ${STATUS_LABEL[h.toStatus]}`
                      : `${STATUS_LABEL[h.toStatus]}(개정 작성)`}{" "}
                    · <span className="p-hint">{h.actor.name ?? DASH}</span>
                    {h.reason && (
                      <span className="c-qreason"> — {h.reason}</span>
                    )}
                  </li>
                ))}
              </ol>
            </>
          )}
        </div>
      )}
    </li>
  );
}
