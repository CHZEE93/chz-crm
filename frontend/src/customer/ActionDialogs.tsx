/**
 * 고객사 보관·재활성화 확인 다이얼로그 (screen-spec §6 보관, V1-FE).
 *
 *   확인 창(입력 없음) → 행위 호출(If-Match = 지금 보는 상세의 version, 새 멱등 키) → 성공이면 토스트 + 캐시 무효화.
 *   409 `ACCOUNT_HAS_OPEN_WORK`  `보관할 수 없습니다.` 창으로 바뀌고 `related[]`의 거래를 링크로(권한 범위 안 — 서버가 범위 밖은 넣지 않는다)
 *   412                          창 안 배너 `다른 사용자가 먼저 수정했습니다.` + `최신 내용 불러오기`(입력이 없어 그대로 다시 누르면 새 버전으로)
 *   그 밖                        창 안 배너(원인 + 요청 참조)
 * 업무 전이라 `되돌리기`는 없다.
 */
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { describeError, MESSAGES_KO } from '../api/errorCatalog';
import { isApiErrorOf } from '../api/problem';
import type { RelatedRef } from '../api/generated';
import { ConfirmDialog, RequestRef } from '../forms';
import type { FocusTarget } from '../ui/focus';
import { useToast } from '../ui/toast';
import { prepareAccountAction, useApi, type AccountDetail } from './api';
import { eulReul } from './text';

/** `related[]` 한 건 → 열 수 있는 화면 경로. 모르는 종류는 링크 없이 글자만 */
export function relatedPath(r: RelatedRef): string | null {
  switch (r.type.toUpperCase()) {
    case 'OPPORTUNITY':
      return `/opportunities/${encodeURIComponent(r.id)}`;
    case 'QUOTATION':
    case 'QUOTE':
      return `/quotes/${encodeURIComponent(r.id)}`;
    default:
      return null;
  }
}

export const ARCHIVE_TEXT = {
  title: (name: string) => `'${name}' 고객을 보관합니다.`,
  body: '보관하면 수정·담당자 추가·기회 생성이 막힙니다. 조회는 계속할 수 있고, 재활성화는 운영 관리자만 할 수 있습니다.',
  confirm: '보관',
  pending: '보관 중…',
  done: (name: string) => `${name}${eulReul(name)} 보관했습니다.`,
  blockedTitle: '보관할 수 없습니다.',
  retry: '다시 시도',
  close: '닫기',
} as const;

export const REACTIVATE_TEXT = {
  title: (name: string) => `'${name}' 고객을 재활성화합니다.`,
  body: '다시 수정·담당자 추가·기회 생성을 할 수 있게 됩니다.',
  confirm: '재활성화',
  pending: '재활성화 중…',
  done: (name: string) => `${name}${eulReul(name)} 재활성화했습니다.`,
} as const;

interface Props {
  account: AccountDetail;
  verb: 'archive' | 'reactivate';
  onClose: () => void;
  returnFocus?: FocusTarget | null;
  /** 성공 — 호출부가 창을 내린다 */
  onDone?: (account: AccountDetail) => void;
}

export function AccountActionDialog({ account, verb, onClose, returnFocus, onDone }: Props) {
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [blocked, setBlocked] = useState<{ related: RelatedRef[]; traceId: string | null } | null>(null);
  const text = verb === 'archive' ? ARCHIVE_TEXT : REACTIVATE_TEXT;

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await prepareAccountAction(api, account, verb).send();
      await qc.invalidateQueries({ queryKey: ['accounts'] });
      toast(text.done(account.name));
      onDone?.(res.data);
    } catch (e) {
      if (isApiErrorOf(e, 'conflict') && e.problem.code === 'ACCOUNT_HAS_OPEN_WORK') {
        setBlocked({ related: e.problem.related, traceId: e.problem.traceId });
      } else {
        setError(e);
      }
    } finally {
      setBusy(false);
    }
  };

  if (blocked) {
    return (
      <ConfirmDialog
        title={ARCHIVE_TEXT.blockedTitle}
        icon
        body={
          <div data-slot="open-work" data-error-code="ACCOUNT_HAS_OPEN_WORK">
            <p>{MESSAGES_KO['error.accountHasOpenWork']}</p>
            {blocked.related.length > 0 && (
              <ul className="c-banner-list c-related-list">
                {blocked.related.map((r) => {
                  const to = relatedPath(r);
                  return (
                    <li key={`${r.type}-${r.id}`} data-related-type={r.type}>
                      {to ? (
                        <Link className="p-link" to={to} onClick={onClose}>
                          {r.label || r.id}
                        </Link>
                      ) : (
                        (r.label || r.id)
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            {blocked.traceId && <RequestRef traceId={blocked.traceId} />}
          </div>
        }
        confirmLabel={ARCHIVE_TEXT.retry}
        cancelLabel={ARCHIVE_TEXT.close}
        pendingLabel={ARCHIVE_TEXT.pending}
        busy={busy}
        onConfirm={() => void run()}
        onCancel={onClose}
        returnFocus={returnFocus}
        actions={{ confirm: 'archive-retry', cancel: 'archive-close' }}
      />
    );
  }

  const conflict412 = !!error && describeError(error).kind === 'versionConflict';
  return (
    <ConfirmDialog
      title={text.title(account.name)}
      icon={verb === 'archive'}
      body={text.body}
      confirmLabel={text.confirm}
      pendingLabel={text.pending}
      busy={busy}
      error={error}
      onReload={
        conflict412
          ? () => {
              setError(null);
              void qc.refetchQueries({ queryKey: ['accounts', 'detail', account.id], exact: true });
            }
          : undefined
      }
      onConfirm={() => void run()}
      onCancel={onClose}
      returnFocus={returnFocus}
      actions={{ confirm: `${verb}-confirm`, cancel: `${verb}-cancel` }}
    />
  );
}
