/**
 * Task 표시 칩 (V4-FE-b). 색만으로 구분하지 않는다 — 지연은 경고 아이콘 + `지남` 글자, 오늘은 `오늘` 글자.
 * 판단은 서버 값(`isOverdue`·`dueBucket`)만 쓴다 — 화면에서 날짜를 다시 비교하지 않는다. 종결(완료·취소) Task에는 둘 다 없다(서버가 isOverdue=false·dueBucket=null).
 */
import { STATUS_LABEL, type Task } from './tasks';

const STATUS_CLASS: Record<Task['status'], string> = { OPEN: 'p-chip line', DONE: 'p-chip gray', CANCELLED: 'p-chip gray' };

export function StatusChip({ status }: { status: Task['status'] }) {
  return (
    <span className={STATUS_CLASS[status]} data-chip="status" data-status={status}>
      {STATUS_LABEL[status]}
    </span>
  );
}

export function DueChip({ t }: { t: Pick<Task, 'status' | 'isOverdue' | 'dueBucket'> }) {
  if (t.status !== 'OPEN') return null;
  if (t.isOverdue || t.dueBucket === 'OVERDUE') {
    return (
      <span className="p-chip request" data-chip="overdue">
        <span aria-hidden="true">⚠</span> 지남
      </span>
    );
  }
  if (t.dueBucket === 'TODAY') {
    return (
      <span className="p-chip line" data-chip="today">
        오늘
      </span>
    );
  }
  return null;
}
