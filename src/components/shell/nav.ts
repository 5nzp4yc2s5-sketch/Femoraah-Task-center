/** One list of the app's sections, used by the sidebar, the breadcrumbs and the command palette. */

export type NavGroup = 'Workspace' | 'Team' | 'Business' | 'Administration';
export const NAV_GROUPS: NavGroup[] = ['Workspace', 'Team', 'Business', 'Administration'];

export interface NavItem {
  href: string;
  label: string;
  icon: string;
  group: NavGroup;
  /** Who sees it. Mirrors the page's own server-side check, which is what actually protects it. */
  need?: 'manager' | 'admin' | 'settings' | 'finance' | 'hr';
  /** Words the palette also matches. */
  keywords?: string;
}

export const ICONS = {
  home: 'M3 11l9-8 9 8M5 9.5V20h5v-6h4v6h5V9.5',
  work: 'M9 11l3 3 8-8M20 12v6a2 2 0 01-2 2H6a2 2 0 01-2-2V6a2 2 0 012-2h9',
  board: 'M4 5h4v14H4zM10 5h4v9h-4zM16 5h4v6h-4z',
  inbox: 'M20 13V7a2 2 0 00-2-2H6a2 2 0 00-2 2v6m16 0v4a2 2 0 01-2 2H6a2 2 0 01-2-2v-4m16 0h-5l-1 2h-4l-1-2H4',
  repeat: 'M4 4v5h5M20 20v-5h-5M5.6 15a7 7 0 0012.3 2M18.4 9A7 7 0 006.1 7',
  chart: 'M4 19V9m6 10V5m6 14v-7m4 7H2',
  pulse: 'M3 12h4l3-8 4 16 3-8h4',
  people: 'M17 20h5v-2a3 3 0 00-5.4-1.8M17 20H7m10 0v-2c0-.7-.1-1.3-.4-1.8M7 20H2v-2a3 3 0 015.4-1.8M7 20v-2c0-.7.1-1.3.4-1.8m0 0a5 5 0 019.2 0M15 7a3 3 0 11-6 0 3 3 0 016 0z',
  calendar: 'M8 3v4M16 3v4M4 9h16M5 5h14a1 1 0 011 1v13a1 1 0 01-1 1H5a1 1 0 01-1-1V6a1 1 0 011-1z',
  clock: 'M12 7v5l3 2M21 12a9 9 0 11-18 0 9 9 0 0118 0z',
  wallet: 'M3 7h18v10H3zM7 7v10M17 7v10M12 10.5a1.5 1.5 0 100 3 1.5 1.5 0 000-3z',
  control: 'M12 3a9 9 0 100 18 9 9 0 000-18zM12 8a4 4 0 100 8 4 4 0 000-8zM12 3v2M12 19v2M3 12h2M19 12h2',
  shield: 'M12 3l7 3v5c0 4.5-3 8.3-7 10-4-1.7-7-5.5-7-10V6l7-3zM9 12l2 2 4-4',
  settings:
    'M10.3 4.3a1.7 1.7 0 013.4 0 1.7 1.7 0 002.6 1.1 1.7 1.7 0 012.4 2.4 1.7 1.7 0 001 2.5 1.7 1.7 0 010 3.4 1.7 1.7 0 00-1 2.6 1.7 1.7 0 01-2.4 2.4 1.7 1.7 0 00-2.6 1 1.7 1.7 0 01-3.4 0 1.7 1.7 0 00-2.5-1 1.7 1.7 0 01-2.4-2.4 1.7 1.7 0 00-1.1-2.6 1.7 1.7 0 010-3.4 1.7 1.7 0 001.1-2.5 1.7 1.7 0 012.4-2.4 1.7 1.7 0 002.5-1.1zM15 12a3 3 0 11-6 0 3 3 0 016 0z',
  alert: 'M12 9v4m0 4h.01M10.3 3.9L1.8 18a2 2 0 001.7 3h17a2 2 0 001.7-3L13.7 3.9a2 2 0 00-3.4 0z',
  key: 'M15 7a2 2 0 012 2m4 0a6 6 0 01-7.7 5.7L11 17H9v2H7v2H4a1 1 0 01-1-1v-2.6a1 1 0 01.3-.7l6-6A6 6 0 1121 9z',
  sheet: 'M4 5a1 1 0 011-1h14a1 1 0 011 1v14a1 1 0 01-1 1H5a1 1 0 01-1-1V5zM4 10h16M4 15h16M10 4v16',
  help: 'M8.2 9a4 4 0 017.6 1c0 2-3 2.5-3 4.5M12 18h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z',
  bell: 'M15 17h5l-1.4-1.4A2 2 0 0118 14.2V11a6 6 0 00-4-5.7V5a2 2 0 10-4 0v.3A6 6 0 006 11v3.2a2 2 0 01-.6 1.4L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9',
  search: 'M11 18a7 7 0 100-14 7 7 0 000 14zM20 20l-4-4',
  plus: 'M12 5v14M5 12h14',
  user: 'M20 21a8 8 0 10-16 0M12 11a4 4 0 100-8 4 4 0 000 8z',
} as const;

export const NAV: NavItem[] = [
  { href: '/', label: 'My Dashboard', group: 'Workspace', icon: ICONS.home, keywords: 'home overview today' },
  { href: '/work', label: 'My Work', group: 'Workspace', icon: ICONS.work, keywords: 'my tasks time log' },
  { href: '/tasks', label: 'Task Board', group: 'Workspace', icon: ICONS.board, keywords: 'all tasks list' },
  { href: '/backlog', label: 'Pending Backlog', group: 'Workspace', icon: ICONS.inbox, keywords: 'requests approve' },
  { href: '/routines', label: 'Routine Tasks', group: 'Workspace', icon: ICONS.repeat, keywords: 'recurring daily weekly' },
  { href: '/my-hr', label: 'My Pay & Leave', group: 'Workspace', icon: ICONS.user, keywords: 'salary slip payslip leave apply half day' },

  { href: '/manager', label: 'Team Dashboard', group: 'Team', icon: ICONS.chart, need: 'manager', keywords: 'manager overview' },
  { href: '/work/team', label: 'Team Work', group: 'Team', icon: ICONS.pulse, need: 'manager', keywords: 'review approvals time' },
  { href: '/team', label: 'Team Management', group: 'Team', icon: ICONS.people, keywords: 'members people capacity' },
  { href: '/calendar', label: 'Team Calendar', group: 'Team', icon: ICONS.calendar, keywords: 'leave holidays' },
  { href: '/attendance', label: 'Attendance', group: 'Team', icon: ICONS.clock, keywords: 'login logout sign in' },
  { href: '/hr', label: 'HR Centre', group: 'Team', icon: ICONS.people, need: 'hr', keywords: 'payroll salary employees leave approvals half day slips' },

  { href: '/finance', label: 'Finance', group: 'Business', icon: ICONS.wallet, need: 'finance', keywords: 'cash flow payments bank loans' },

  { href: '/control', label: 'Control Center', group: 'Administration', icon: ICONS.control, need: 'admin', keywords: 'command daily checks' },
  { href: '/access', label: 'Access', group: 'Administration', icon: ICONS.shield, need: 'admin', keywords: 'permissions roles who can' },
  { href: '/settings', label: 'Settings', group: 'Administration', icon: ICONS.settings, need: 'settings', keywords: 'company branding schedules' },
  { href: '/data-review', label: 'Data Review', group: 'Administration', icon: ICONS.alert, need: 'manager', keywords: 'issues imported' },
  { href: '/credentials', label: 'Credentials', group: 'Administration', icon: ICONS.key, keywords: 'passwords logins' },
  { href: '/sheets', label: 'Google Sheets', group: 'Administration', icon: ICONS.sheet, keywords: 'spreadsheets' },
  { href: '/help', label: 'Help & Docs', group: 'Administration', icon: ICONS.help, keywords: 'how it works guide' },
];

export interface Access {
  isManager: boolean;
  isAdmin: boolean;
  canSettings: boolean;
  canFinance: boolean;
  /** Any HR role: HR Administrator, Attendance Approver or Payroll Manager (the Super Admin has all). */
  canHr?: boolean;
}

export function visibleNav(a: Access): NavItem[] {
  return NAV.filter(
    (i) =>
      !i.need ||
      (i.need === 'manager' && a.isManager) ||
      (i.need === 'admin' && a.isAdmin) ||
      (i.need === 'settings' && a.canSettings) ||
      (i.need === 'finance' && a.canFinance) ||
      (i.need === 'hr' && !!a.canHr),
  );
}

/** The nav item a path belongs to (longest match), e.g. /work/team/x → Team Work. */
export function navFor(path: string): NavItem | undefined {
  return NAV.filter((i) => (i.href === '/' ? path === '/' : path === i.href || path.startsWith(`${i.href}/`)))
    .filter((i) => !(i.href === '/work' && path.startsWith('/work/team')))
    .sort((a, b) => b.href.length - a.href.length)[0];
}

/** Page names for path segments below a section, for breadcrumbs. */
const SEGMENTS: Record<string, string> = {
  new: 'New',
  projects: 'Projects',
  leave: 'Leave',
  exceptions: 'Exceptions',
  exemptions: 'Exemptions',
  schedules: 'Schedules',
  company: 'Company & branding',
  quotes: 'Quotes',
  forecast: 'Forecast',
  payables: 'Payments due',
  receivables: 'Money coming in',
  loans: 'Loans & EMIs',
  transactions: 'Transactions',
  accounts: 'Banks',
  gmail: 'Bank emails',
  employees: 'Employees',
  approvals: 'Approvals',
  payroll: 'Payroll',
  slips: 'Salary slips',
  reports: 'Reports',
  attendance: 'Attendance',
  settings: 'Settings',
};

export const EXTRA_PAGES: Record<string, string> = { '/notifications': 'Notifications', '/account': 'My account' };

export function crumbsFor(path: string): { label: string; href?: string }[] {
  if (EXTRA_PAGES[path]) return [{ label: EXTRA_PAGES[path] }];
  const item = navFor(path);
  if (!item) return [];
  const out: { label: string; href?: string }[] = [{ label: item.group }, { label: item.label, href: item.href }];
  const rest = path.slice(item.href === '/' ? 1 : item.href.length).split('/').filter(Boolean);
  let href = item.href === '/' ? '' : item.href;
  for (const seg of rest) {
    href += `/${seg}`;
    out.push({ label: SEGMENTS[seg] ?? (/^[0-9a-f-]{20,}$/i.test(seg) ? 'Details' : seg), href });
  }
  delete out[out.length - 1].href;
  return out;
}
