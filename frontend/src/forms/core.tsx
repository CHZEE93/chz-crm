/**
 * 폼 기반 (FE-03e) — 폼 라이브러리 react-hook-form 7.92.0 위에 CRM 규칙을 얹는다(선정 이유: frontend/docs/fe-03e-forms-modals.md §2).
 *
 *   useAppForm      값·변경 여부(dirty)·필수 검사·제출(멱등 키 규칙)·서버 오류 연결을 한곳에서
 *   FormScope       필드 컴포넌트(fields.tsx)가 읽는 문맥(폼 방법·등록부·전송 중)
 *   toFormPath      서버 필드 경로(`lines[0].quantity`) → 폼 필드 이름(`lines.0.quantity`)
 *
 * 규칙
 *   - 필수가 비면(공백만 포함) 주 버튼 비활성 + 사유 한 줄(`missingReason`). 제출 시 한 번 더 막는다.
 *   - 제출은 FE-03b `Submission`으로: 같은 입력 + 응답 유실(`canResend`)이면 같은 키로 `resend()`, 입력이 바뀌었으면 새 `prepare` = 새 키.
 *   - 제출 중에는 두 번째 제출이 나가지 않는다(동기 가드). 버튼 비활성·스피너는 `busy`.
 *   - 422 `errors[]`는 필드 경로로 해당 필드 아래에, 첫 오류 필드로 초점(문서 순서). 필드에 대응하지 않는 오류와 409·412·네트워크 등은 폼 상단 배너(`problem`).
 *   - 서버 문구가 표준인 필드 코드는 `describeFieldError`가 서버 문구 그대로 낸다(FE-03b).
 */
import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { FormProvider, get, useForm, useWatch, type FieldValues, type Path, type UseFormReturn } from 'react-hook-form';
import { parseFieldPath } from '../api/calculate';
import type { ApiResponse } from '../api/client';
import { describeError, message, type ErrorAction, type ErrorDisplay, type FieldMessage } from '../api/errorCatalog';
import { isApiError } from '../api/problem';

/** 보내기 한 번 — FE-03b `Submission`(POST)과 PATCH용 대역(`catalog/products.ts`)이 같은 모양으로 맞는다 */
export interface Submission<T> {
  send(): Promise<ApiResponse<T>>;
  resend(): Promise<ApiResponse<T>>;
  readonly canResend: boolean;
}

// ---------------------------------------------------------------- 경로

/** `lines[0].quantity` → `lines.0.quantity`. 빈 경로(본문 전체)·해석 불가 → null */
export function toFormPath(serverPath: string): string | null {
  const segs = parseFieldPath(serverPath);
  return segs.length ? segs.join('.') : null;
}

// ---------------------------------------------------------------- 필수 검사

/** 입력이 비었는지 — 공백만 있는 문자열·null·빈 배열·꺼진 체크박스(필수일 때) */
export function isBlank(v: unknown): boolean {
  if (v === null || v === undefined || v === false) return true;
  if (typeof v === 'string') return v.trim() === '';
  if (Array.isArray(v)) return v.length === 0;
  return false;
}

/** 필수 칸이 빈 이유 한 줄 — 주 버튼 옆 `.p-hint`(design-system-mapping §3.5 스킬 확장) */
export function missingReason(labels: readonly string[]): string | null {
  if (!labels.length) return null;
  const shown = labels.slice(0, 3).join(', ');
  return labels.length > 3 ? `필수 항목(${shown} 외 ${labels.length - 3}개)을 입력해주세요.` : `필수 항목(${shown})을 입력해주세요.`;
}

/** 같은 입력인지 비교용 직렬화(키 순서 무관) */
export function stableStringify(v: unknown): string {
  return JSON.stringify(v, (_k, x: unknown) => {
    if (x && typeof x === 'object' && !Array.isArray(x)) {
      return Object.fromEntries(Object.entries(x as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
    }
    return x;
  });
}

// ---------------------------------------------------------------- 필드 등록부

export interface FieldInfo {
  label: string;
  /** 지금 필수인지(조건부 필수는 이 값이 바뀐다) */
  required: boolean;
  /** 제출 때 도는 형식 검사 — 오류 문구 또는 null */
  validate?: (value: unknown) => string | null;
}

// ---------------------------------------------------------------- 폼 문제(배너로 가는 것)

export interface FormProblem {
  /** 원본 오류(ApiError 등) */
  error: unknown;
  display: ErrorDisplay;
  /** 필드에 대응하지 않아 배너에 목록으로 나가는 필드 오류 */
  extra: FieldMessage[];
  /** 필드 아래에 표시한 오류 수(422 요약 `n개 항목을 확인해주세요.`의 n 은 전체 오류 수) */
  fieldCount: number;
  /** 같은 키로 다시 보낼 수 있는지(응답 유실·처리 중) */
  canResend: boolean;
  /** 412 — 입력은 그대로 두고 최신 내용을 불러올 수 있다 */
  versionConflict: boolean;
}

export interface AppFormOptions<V extends FieldValues, T> {
  defaultValues: V;
  /** 이 입력으로 보낼 `Submission`을 만든다(`api.prepareAction`/`prepareCreate`). 최신 버전(If-Match)을 읽도록 클로저가 매번 최신이어야 한다 */
  prepare: (values: V) => Submission<T>;
  /** 성공 — 모달을 닫고 토스트·재조회를 한다 */
  onSuccess: (res: ApiResponse<T>, values: V) => void | Promise<void>;
  /** 412 `최신 내용 불러오기` — 입력은 그대로 둔다. 불러온 뒤 `prepare`가 새 버전을 쓰게 한다 */
  onReload?: () => void | Promise<void>;
  /** 409 다음 조치 버튼(`openRelated`·`revise` 등 화면 이동 계열). `reload`·`retryLater`는 이 폼이 처리한다 */
  onNextAction?: (action: ErrorAction, error: unknown) => void;
  /** 서버 필드 경로 → 폼 필드 이름. null이면 필드 없음(배너). 기본: `toFormPath` */
  mapField?: (serverPath: string) => string | null;
  /** 이 화면에서만 쓸 다음 조치 버튼 이름(서버 `nextAction` → 문구). 공용 매핑표의 기본 문구는 그대로 둔다 */
  nextActionLabels?: Record<string, string>;
  /** 필드 칸 아래에 보일 409 응답 코드 → 폼 필드 이름(예: `EMAIL_ALREADY_REGISTERED` → `email`). 입력은 그대로 두고 배너는 없다 */
  fieldForCode?: Record<string, string>;
}

export interface AppForm<V extends FieldValues> {
  methods: UseFormReturn<V>;
  /** `<form onSubmit>` */
  onSubmit: (e?: { preventDefault?: () => void }) => void;
  busy: boolean;
  problem: FormProblem | null;
  /** 빈 필수 칸 라벨(문서 순서) */
  missing: string[];
  /** 주 버튼 옆 사유 한 줄. 빈 필수 칸이 없으면 null */
  reason: string | null;
  canSubmit: boolean;
  dirty: boolean;
  /** `<form id>`·배너 `id` — 오류를 그린 뒤 초점을 옮길 때 찾는다 */
  formId: string;
  bannerId: string;
  /** 배너 `다시 시도`(같은 키 재전송 또는, 입력이 바뀌었으면 새 요청) */
  retry: () => void;
  /** 배너 `최신 내용 불러오기`(412) */
  reload: () => Promise<void>;
  /** 409 다음 조치 */
  nextAction: (a: ErrorAction) => void;
  /** 화면이 지정한 다음 조치 버튼 이름(없으면 공용 기본 문구) */
  nextActionLabels?: Record<string, string>;
  dismissProblem: () => void;
  registry: FieldRegistry;
}

export interface FieldRegistry {
  register: (name: string, info: FieldInfo) => () => void;
  has: (name: string) => boolean;
}

export function useAppForm<V extends FieldValues, T = unknown>(options: AppFormOptions<V, T>): AppForm<V> {
  const methods = useForm<V>({ defaultValues: options.defaultValues as never, shouldFocusError: false });
  const optsRef = useRef(options);
  useLayoutEffect(() => {
    optsRef.current = options;
  });

  // 등록부: 필드가 자기 라벨·필수 여부를 올린다. 상태로 들고 있어 바뀌면 `missing`이 다시 계산된다(핸들러는 거울 ref로 읽는다)
  const [infos, setInfos] = useState<ReadonlyMap<string, FieldInfo>>(() => new Map());
  const infoRef = useRef(infos);
  useLayoutEffect(() => {
    infoRef.current = infos;
  });
  const registry = useMemo<FieldRegistry>(
    () => ({
      register(name, info) {
        setInfos((prev) => {
          const p = prev.get(name);
          if (p && p.required === info.required && p.label === info.label) return prev;
          return new Map(prev).set(name, info);
        });
        return () =>
          setInfos((prev) => {
            if (!prev.has(name)) return prev;
            const n = new Map(prev);
            n.delete(name);
            return n;
          });
      },
      has: (name) => infoRef.current.has(name),
    }),
    [],
  );

  const values = useWatch({ control: methods.control }) as V;
  const missing = useMemo(() => {
    const out: string[] = [];
    for (const [name, info] of infos) if (info.required && isBlank(get(values, name))) out.push(info.label);
    return out;
  }, [values, infos]);
  const dirty = methods.formState.isDirty;

  const uid = useId();
  const formId = `form-${uid}`;
  const bannerId = `banner-${uid}`;
  const [busy, setBusy] = useState(false);
  const inflight = useRef(false);
  const [problem, setProblem] = useState<FormProblem | null>(null);
  const last = useRef<{ sig: string; sub: Submission<T> } | null>(null);
  /** 오류를 그린 뒤 초점을 둘 곳: 'field' = 첫 오류 필드, 'banner' = 배너 */
  const [focusTarget, setFocusTarget] = useState<{ n: number; to: 'field' | 'banner' } | null>(null);

  const fail = useCallback(
    (e: unknown, sub: Submission<T> | null) => {
      const d = describeError(e);
      const codeField = d.code ? optsRef.current.fieldForCode?.[d.code] : undefined;
      if (codeField && infoRef.current.has(codeField)) {
        methods.setError(codeField as Path<V>, { type: 'server', message: d.message });
        setProblem(null);
        setFocusTarget((t) => ({ n: (t?.n ?? 0) + 1, to: 'field' }));
        return;
      }
      const mapField = optsRef.current.mapField ?? toFormPath;
      const extra: FieldMessage[] = [];
      let fieldCount = 0;
      for (const fm of d.fieldMessages) {
        const name = fm.display === 'field' && fm.field ? mapField(fm.field) : null;
        if (name && infoRef.current.has(name)) {
          methods.setError(name as Path<V>, { type: 'server', message: fm.message });
          fieldCount += 1;
        } else {
          extra.push(fm);
        }
      }
      const versionConflict = isApiError(e) && e.problem.kind === 'versionConflict';
      setProblem({ error: e, display: d, extra, fieldCount, canResend: !!sub?.canResend, versionConflict });
      setFocusTarget((t) => ({ n: (t?.n ?? 0) + 1, to: fieldCount > 0 ? 'field' : 'banner' }));
    },
    [methods],
  );

  const run = useCallback(
    async (vals: V) => {
      if (inflight.current) return; // 두 번째 제출은 나가지 않는다(더블 클릭·Enter 연타)
      inflight.current = true;
      setBusy(true);
      setProblem(null);
      methods.clearErrors();
      let sub: Submission<T> | null = null;
      let res: ApiResponse<T>;
      try {
        const sig = stableStringify(vals);
        const prev = last.current;
        if (prev && prev.sig === sig && prev.sub.canResend) {
          sub = prev.sub; // 같은 입력 + 응답 유실 → 같은 키·같은 본문
          res = await sub.resend();
        } else {
          sub = optsRef.current.prepare(vals); // 입력이 바뀌었거나 서버가 응답한 실패 → 새 키
          last.current = { sig, sub };
          res = await sub.send();
        }
      } catch (e) {
        fail(e, sub);
        inflight.current = false;
        setBusy(false);
        return;
      }
      last.current = null;
      try {
        await optsRef.current.onSuccess(res, vals);
        methods.reset(vals); // 저장됐으므로 이 값이 새 기준 — 화면에 남는 폼(InlineForm)의 `dirty`가 풀린다. 모달은 이미 내려갔다
      } finally {
        inflight.current = false;
        setBusy(false);
      }
    },
    [fail, methods],
  );

  const submitNow = useCallback(() => {
    // 필수가 비었으면 보내지 않는다(버튼이 막고 있지만 Enter 등 다른 경로도 막는다)
    const vals = methods.getValues() as V;
    const miss: string[] = [];
    let firstBad: string | null = null;
    methods.clearErrors();
    for (const [name, info] of infoRef.current) {
      const v = get(vals, name);
      if (info.required && isBlank(v)) miss.push(info.label);
      else if (info.validate) {
        const msg = info.validate(v);
        if (msg) {
          methods.setError(name as Path<V>, { type: 'client', message: msg });
          firstBad ??= name;
        }
      }
    }
    if (miss.length) return;
    if (firstBad) {
      setFocusTarget((t) => ({ n: (t?.n ?? 0) + 1, to: 'field' }));
      return;
    }
    void run(vals);
  }, [methods, run]);

  const onSubmit = useCallback(
    (e?: { preventDefault?: () => void }) => {
      e?.preventDefault?.();
      submitNow();
    },
    [submitNow],
  );

  // 오류를 그린 뒤 초점: 첫 오류 필드(문서 순서) 또는 배너
  useEffect(() => {
    if (!focusTarget) return;
    const root = document.getElementById(formId);
    if (focusTarget.to === 'field') {
      const bad = root?.querySelector<HTMLElement>('[aria-invalid="true"]:not(:disabled)'); // 비활성 칸은 초점을 받지 못한다
      // 묶음(세그먼트 라디오 그룹 등)이면 그 안의 첫 조작 요소로
      const el = bad?.matches('input, select, textarea, button, [tabindex]') ? bad : bad?.querySelector<HTMLElement>('input:not(:disabled), button:not(:disabled), select, textarea');
      if (el) {
        el.focus();
        return;
      }
    }
    document.getElementById(bannerId)?.focus();
  }, [focusTarget, formId, bannerId]);

  const retry = useCallback(() => submitNow(), [submitNow]);
  const reload = useCallback(async () => {
    await optsRef.current.onReload?.();
    last.current = null; // 최신 버전으로 새로 보낸다
    setProblem(null);
  }, []);
  const nextAction = useCallback(
    (a: ErrorAction) => {
      const err = problem?.error;
      if (a.effect === 'reload') void reload();
      else if (a.effect === 'retryLater' && problem?.canResend) retry();
      else optsRef.current.onNextAction?.(a, err);
    },
    [problem, reload, retry],
  );
  const dismissProblem = useCallback(() => setProblem(null), []);

  return {
    methods,
    onSubmit,
    busy,
    problem,
    missing,
    reason: missingReason(missing),
    canSubmit: missing.length === 0 && !busy,
    dirty,
    formId,
    bannerId,
    retry,
    reload,
    nextAction,
    nextActionLabels: options.nextActionLabels,
    dismissProblem,
    registry,
  };
}

// ---------------------------------------------------------------- 문맥

const Scope = createContext<AppForm<FieldValues> | null>(null);

export function FormScope<V extends FieldValues>({ form, children }: { form: AppForm<V>; children: ReactNode }) {
  return (
    <FormProvider {...form.methods}>
      <Scope.Provider value={form as unknown as AppForm<FieldValues>}>{children}</Scope.Provider>
    </FormProvider>
  );
}

export function useFormScope(): AppForm<FieldValues> {
  const s = useContext(Scope);
  if (!s) throw new Error('FormScope(ModalForm·FormElement) 밖에서 필드를 쓸 수 없습니다.');
  return s;
}

/** 배너 문구 보조: 422 요약은 오류 수 전체(`n개 항목을 확인해주세요.`) */
export function validationSummary(n: number): string {
  return message('error.validationSummary', { n });
}
