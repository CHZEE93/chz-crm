/**
 * 기한 입력 한 벌 (V4-FE-b) — Task 등록 폼과 `기한 변경` 창이 함께 쓴다.
 *
 *   `날짜만 | 날짜와 시각` 전환(세그먼트) + 그 모드의 입력 칸 하나. **둘 중 하나만** 보낸다(계약: dueDate 또는 dueAt 정확히 하나, 그 외 422).
 *   날짜만 = 기업 시간대의 그날 끝까지 유효(서버 규칙, 문구로 안내). 시각은 기업 시간대의 값으로 입력하고 ISO(UTC)로 바꿔 보낸다.
 *   입력 칸은 모드가 바뀌면 다른 쪽으로 교체된다(안 보이는 칸은 필수 검사에도 들지 않는다).
 */
import { useWatch } from 'react-hook-form';
import { DateField, SegmentField, useFormScope, type Option } from '../forms';
import { zonedLocalToIso, type Task } from './tasks';

export interface DueValues {
  dueMode: 'date' | 'datetime';
  /** `YYYY-MM-DD` */
  dueDate: string;
  /** `YYYY-MM-DDTHH:mm`(기업 시간대) */
  dueAt: string;
}

const MODES: readonly Option[] = [
  { value: 'date', label: '날짜만' },
  { value: 'datetime', label: '날짜와 시각' },
];

export function emptyDue(): DueValues {
  return { dueMode: 'date', dueDate: '', dueAt: '' };
}

/** 기존 Task의 기한으로 채운 초기값(`기한 변경`) */
export function dueValuesOf(t: Pick<Task, 'dueDate' | 'dueDateOnly'>, dueAtLocal: string): DueValues {
  return t.dueDateOnly && t.dueDate ? { dueMode: 'date', dueDate: t.dueDate, dueAt: '' } : { dueMode: 'datetime', dueDate: '', dueAt: dueAtLocal };
}

/** 모드에 맞는 쪽 하나만 */
export function dueBody(v: DueValues, timezone?: string): { dueDate: string } | { dueAt: string } {
  return v.dueMode === 'date' ? { dueDate: v.dueDate } : { dueAt: zonedLocalToIso(v.dueAt, timezone) };
}

export function DueFields({ label = '기한', autoFocus }: { label?: string; autoFocus?: boolean }) {
  const { methods } = useFormScope();
  const mode = useWatch({ control: methods.control, name: 'dueMode' }) as DueValues['dueMode'];
  return (
    <>
      <SegmentField name="dueMode" label={`${label} 형식`} options={MODES} />
      {mode === 'date' ? (
        <DateField name="dueDate" label={label} required autoFocus={autoFocus} hint="선택한 날의 끝까지 유효합니다(기업 시간대)." />
      ) : (
        <DateField name="dueAt" label={`${label} (날짜와 시각)`} kind="datetime" required autoFocus={autoFocus} hint="기업 시간대 기준 시각입니다." />
      )}
    </>
  );
}
