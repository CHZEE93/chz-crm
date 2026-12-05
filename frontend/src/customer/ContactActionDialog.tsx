/**
 * 담당자 비활성화·재활성 다이얼로그 (functional-requirements A5, V1-FE-b) — 사유* 한 줄 입력.
 *
 *   요청   `POST /contacts/{id}/actions/deactivate|reactivate` `{ reason }` + If-Match(지금 보는 상세의 version) + 새 멱등 키 → 최신 `ContactDetail`
 *   오류   422 `REASON_REQUIRED`(사유 칸 아래 서버 문구) · 412(창 안 배너 + `최신 내용 불러오기`) · 409 `ACCOUNT_ARCHIVED`·`INVALID_STATE_TRANSITION`·403 등은 창 안 배너
 *   성공   토스트 + 캐시 무효화(담당자·고객 — 대표 담당자가 풀릴 수 있다) → 호출부가 창을 내리고 `⋯`로 초점을 돌린다
 * 업무 전이라 `되돌리기`는 없다(재활성이 별도 행위 — 영업 관리자).
 */
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { describeError } from '../api/errorCatalog';
import { ConfirmDialog } from '../forms';
import type { FocusTarget } from '../ui/focus';
import { useToast } from '../ui/toast';
import { prepareContactReasonAction, useApi, type ContactDetail, type ContactVerb } from './api';
import { eulReul } from './text';

export const CONTACT_ACTION_TEXT: Record<ContactVerb, { title: (n: string) => string; body: string; confirm: string; pending: string; done: (n: string) => string }> = {
  deactivate: {
    title: (n) => `'${n}' 담당자를 비활성화합니다.`,
    body: '비활성 담당자는 수정할 수 없고, 대표 담당자였다면 지정이 풀립니다. 재활성은 영업 관리자가 할 수 있습니다.',
    confirm: '비활성화',
    pending: '비활성화 중…',
    done: (n) => `${n}${eulReul(n)} 비활성화했습니다.`,
  },
  reactivate: {
    title: (n) => `'${n}' 담당자를 재활성합니다.`,
    body: '다시 수정할 수 있게 됩니다. 풀린 대표 담당자 지정은 되살아나지 않습니다.',
    confirm: '재활성',
    pending: '재활성 중…',
    done: (n) => `${n}${eulReul(n)} 재활성했습니다.`,
  },
};

export const CONTACT_REASON = { label: '사유', maxLength: 500, hint: '변경 이력에 남습니다.' } as const;

interface Props {
  contact: ContactDetail;
  verb: ContactVerb;
  onClose: () => void;
  returnFocus?: FocusTarget | null;
  onDone?: (contact: ContactDetail) => void;
}

export function ContactActionDialog({ contact, verb, onClose, returnFocus, onDone }: Props) {
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const text = CONTACT_ACTION_TEXT[verb];

  const run = async ({ reason }: { reason?: string }) => {
    setBusy(true);
    setError(null);
    try {
      const res = await prepareContactReasonAction(api, contact, verb, { reason: reason ?? '' }).send();
      await Promise.all([qc.invalidateQueries({ queryKey: ['contacts'] }), qc.invalidateQueries({ queryKey: ['accounts'] })]);
      toast(text.done(contact.name));
      onDone?.(res.data);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  const conflict412 = !!error && describeError(error).kind === 'versionConflict';
  return (
    <ConfirmDialog
      title={text.title(contact.name)}
      icon={verb === 'deactivate'}
      body={text.body}
      reason={{ ...CONTACT_REASON, required: true, multiline: true }}
      confirmLabel={text.confirm}
      pendingLabel={text.pending}
      busy={busy}
      error={error}
      onReload={
        conflict412
          ? () => {
              setError(null);
              void qc.refetchQueries({ queryKey: ['contacts', 'detail', contact.id], exact: true });
            }
          : undefined
      }
      onConfirm={(v) => void run(v)}
      onCancel={onClose}
      returnFocus={returnFocus}
      actions={{ confirm: `${verb}-confirm`, cancel: `${verb}-cancel` }}
    />
  );
}
