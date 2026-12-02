/**
 * 화면 테마 3선택지 — 재사용 컴포넌트와 훅 (design-system-mapping §10.3).
 * 쓰는 곳: 아바타 메뉴, 개인 환경설정(/settings). 로그인 화면(FE-04)도 이 컴포넌트를 그대로 쓴다.
 *   <ThemeSetting />  라벨 + 세그먼트 + 저장 실패 안내까지 묶은 것(권장). 선택은 useThemePreference로 앱 전체가 공유한다.
 *   <ThemeChoice />   세그먼트만(값·변경을 직접 받음).
 * 라디오 그룹(role=radiogroup/radio), 화살표 키로 바꾼다.
 */
import { useId, useRef, useSyncExternalStore, type KeyboardEvent } from 'react';
import { getPreference, setPreference, subscribePreference, type ThemePreference } from './theme';

const THEME_CHOICES: readonly (readonly [ThemePreference, string])[] = [
  ['system', '시스템 설정 따름'],
  ['light', '라이트'],
  ['dark', '다크'],
];

/** 현재 선택과 바꾸는 함수. 모든 사용처가 같은 값을 본다(저장·적용은 theme.ts의 setPreference 한 경로). */
export function useThemePreference(): [ThemePreference, (p: ThemePreference) => void] {
  const pref = useSyncExternalStore(subscribePreference, getPreference, () => 'system' as const);
  return [pref, setPreference];
}

/** 3선택지 라디오 그룹. 화살표 키로 바꾼다(§10.3 접근성). */
export function ThemeChoice({ value, onChange, labelId }: { value: ThemePreference; onChange: (p: ThemePreference) => void; labelId: string }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const delta = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!delta) return;
    e.preventDefault();
    const i = THEME_CHOICES.findIndex(([v]) => v === value);
    const next = (i + delta + THEME_CHOICES.length) % THEME_CHOICES.length;
    onChange(THEME_CHOICES[next]![0]);
    refs.current[next]?.focus();
  };
  return (
    <div className="p-seg" role="radiogroup" aria-labelledby={labelId} onKeyDown={onKeyDown} data-testid="theme-choice">
      {THEME_CHOICES.map(([v, label], i) => (
        <button
          key={v}
          ref={(el) => {
            refs.current[i] = el;
          }}
          type="button"
          role="radio"
          aria-checked={value === v}
          tabIndex={value === v ? 0 : -1}
          onClick={() => onChange(v)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

/** 라벨 + 세그먼트(앱 전체 선택에 연결). `heading`을 주면 라벨 모양을 바꾼다. */
export function ThemeSetting({ labelClassName = 'c-menu-h', label = '화면 테마' }: { labelClassName?: string; label?: string }) {
  const [pref, setPref] = useThemePreference();
  const labelId = useId();
  return (
    <>
      <div className={labelClassName} id={labelId}>
        {label}
      </div>
      <div className="c-theme">
        <ThemeChoice value={pref} onChange={setPref} labelId={labelId} />
      </div>
    </>
  );
}
