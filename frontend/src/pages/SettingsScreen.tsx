/**
 * 개인 환경설정(/settings) — FE-05에서는 화면 테마만 둔다. 다른 개인 설정은 MVP 제외(U-7).
 * 선택은 이 브라우저에만 저장된다(계정 단위 동기화 없음, design-system-mapping §10.3).
 */
import { ThemeSetting } from '../theme/ThemeChoice';

export function SettingsScreen() {
  return (
    <section className="p-card c-settings" aria-labelledby="settings-theme">
      <h2 className="c-settings-h" id="settings-theme">
        화면 테마
      </h2>
      <p className="p-hint c-settings-note">
        이 브라우저에만 저장됩니다. 시스템 설정 따름을 고르면 기기의 라이트·다크 설정이 바뀔 때 함께 바뀝니다.
      </p>
      <ThemeSetting label="테마 선택" labelClassName="c-settings-label" />
    </section>
  );
}
