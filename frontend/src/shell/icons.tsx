/**
 * 셸 아이콘 — 선 아이콘(stroke). 색은 CSS(.p-nav a svg / .c-nav-btn svg / .c-iconbtn svg)가 정한다.
 * 장식용이므로 aria-hidden. 이름은 링크·버튼의 글자와 aria-label이 전달한다.
 */
const PATHS = {
  home: ['M4 11l8-6 8 6v9H4z'],
  dashboard: ['M4 20V10', 'M10 20V4', 'M16 20v-7', 'M22 20H2'],
  lead: ['M12 11.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z', 'M5 20c1-4 4-5 7-5s6 1 7 5'],
  opportunity: ['M3 7h18v13H3z', 'M9 7V4h6v3'],
  customer: ['M5 3h14v18H5z', 'M9 7h2M13 7h2M9 11h2M13 11h2M10 21v-4h4v4'],
  account: ['M6 3h12v18H6z', 'M9 7h6M9 11h6'],
  contact: ['M12 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6z', 'M6 19c1-3 3-4 6-4s5 1 6 4', 'M3 4h18v16H3z'],
  activity: ['M4 12h4l2-6 4 12 2-6h4'],
  task: ['M4 4h16v16H4z', 'M8 12l3 3 5-6'],
  log: ['M6 4h12v16H6z', 'M9 8h6M9 12h6M9 16h4'],
  quote: ['M7 3h7l4 4v14H7z', 'M14 3v4h4M10 12h5M10 16h5'],
  approval: ['M12 3l7 3v6c0 4-3 7-7 9-4-2-7-5-7-9V6z', 'M9 12l2 2 4-4'],
  product: ['M3 7l9-4 9 4-9 4z', 'M3 7v10l9 4 9-4V7', 'M12 11v10'],
  admin: ['M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z', 'M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2'],
  users: ['M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6z', 'M3 19c1-3 3-4 6-4s5 1 6 4', 'M16 5a3 3 0 0 1 0 6M18 15c2 1 3 2 3 4'],
  role: ['M12 3l7 3v6c0 4-3 7-7 9-4-2-7-5-7-9V6z'],
  company: ['M3 21h18', 'M5 21V8l7-5 7 5v13', 'M10 21v-5h4v5'],
  code: ['M4 6h16M4 12h16M4 18h10'],
  pipeline: ['M3 6h6v4H3zM10 10h6v4h-6zM17 14h4v4h-4z'],
  sync: ['M4 12a8 8 0 0 1 14-5l2 2', 'M20 4v5h-5', 'M20 12a8 8 0 0 1-14 5l-2-2', 'M4 20v-5h5'],
  mapping: ['M4 6h6v4H4zM14 14h6v4h-6z', 'M10 8h4v8'],
  audit: ['M6 3h12v18H6z', 'M9 8h6M9 12h6', 'M9 16l1.5 1.5L14 14'],
  collapse: ['M15 6l-6 6 6 6', 'M4 4v16'],
  settings: ['M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z', 'M19 12a7 7 0 0 0-.1-1.2l2-1.6-2-3.4-2.4 1a7 7 0 0 0-2-1.2L14 3h-4l-.5 2.6a7 7 0 0 0-2 1.2l-2.4-1-2 3.4 2 1.6a7 7 0 0 0 0 2.4l-2 1.6 2 3.4 2.4-1a7 7 0 0 0 2 1.2L10 21h4l.5-2.6a7 7 0 0 0 2-1.2l2.4 1 2-3.4-2-1.6c.1-.4.1-.8.1-1.2z'],
  logout: ['M10 4H5v16h5', 'M15 8l4 4-4 4', 'M19 12H9'],
  bell: ['M6 16V11a6 6 0 0 1 12 0v5l2 2H4z', 'M10 20h4'],
  chevron: ['M6 9l6 6 6-6'],
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, className }: { name: IconName; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className={className}>
      {PATHS[name].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}
