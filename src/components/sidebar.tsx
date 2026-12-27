'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState } from 'react';

type Group = 'Work' | 'Finance' | 'People' | 'Workspace';
type Item = { href: string; label: string; icon: string; group: Group; managerOnly?: boolean; adminOnly?: boolean; settingsOnly?: boolean; financeOnly?: boolean; exact?: boolean };

const GROUPS: Group[] = ['Work', 'Finance', 'People', 'Workspace'];

const ITEMS: Item[] = [
  { href: '/', label: 'My Dashboard', group: 'Work', icon: 'M3 12l9-9 9 9M5 10v10h14V10' },
  { href: '/work', label: 'My Work', group: 'Work', icon: 'M12 7v5l3 2M21 12a9 9 0 11-18 0 9 9 0 0118 0z', exact: true },
  { href: '/tasks', label: 'Task Board', group: 'Work', icon: 'M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01' },
  { href: '/backlog', label: 'Pending Backlog', group: 'Work', icon: 'M20 13V7a2 2 0 00-2-2H6a2 2 0 00-2 2v6m16 0v4a2 2 0 01-2 2H6a2 2 0 01-2-2v-4m16 0h-5l-1 2h-4l-1-2H4' },
  { href: '/routines', label: 'Routine Tasks', group: 'Work', icon: 'M4 4v5h5M20 20v-5h-5M5.6 15a7 7 0 0012.3 2M18.4 9A7 7 0 006.1 7' },
  { href: '/work/team', label: 'Team Work', group: 'Work', icon: 'M3 3v18h18M7 14l4-4 4 4 5-5', managerOnly: true },
  { href: '/manager', label: 'Team Dashboard', group: 'Work', icon: 'M4 19V9m6 10V5m6 14v-7m4 7H2', managerOnly: true },
  { href: '/notifications', label: 'Notifications', group: 'Work', icon: 'M15 17h5l-1.4-1.4A2 2 0 0118 14.2V11a6 6 0 00-4-5.7V5a2 2 0 10-4 0v.3A6 6 0 006 11v3.2a2 2 0 01-.6 1.4L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9' },
  { href: '/control', label: 'Control Center', group: 'Work', icon: 'M12 3a9 9 0 100 18 9 9 0 000-18zM12 8a4 4 0 100 8 4 4 0 000-8zM12 3v2M12 19v2M3 12h2M19 12h2', adminOnly: true },
  { href: '/finance', label: 'Cash Flow', group: 'Finance', icon: 'M3 7h18v10H3zM7 7v10M17 7v10M12 10.5a1.5 1.5 0 100 3 1.5 1.5 0 000-3z', financeOnly: true },
  { href: '/team', label: 'Team', group: 'People', icon: 'M17 20h5v-2a3 3 0 00-5.4-1.8M17 20H7m10 0v-2c0-.7-.1-1.3-.4-1.8M7 20H2v-2a3 3 0 015.4-1.8M7 20v-2c0-.7.1-1.3.4-1.8m0 0a5 5 0 019.2 0M15 7a3 3 0 11-6 0 3 3 0 016 0z' },
  { href: '/calendar', label: 'Team Calendar', group: 'People', icon: 'M8 3v4M16 3v4M4 9h16M5 5h14a1 1 0 011 1v13a1 1 0 01-1 1H5a1 1 0 01-1-1V6a1 1 0 011-1z' },
  { href: '/attendance', label: 'Attendance', group: 'People', icon: 'M12 7v5l3 2M21 12a9 9 0 11-18 0 9 9 0 0118 0z' },
  { href: '/sheets', label: 'Google Sheets', group: 'Workspace', icon: 'M4 5a1 1 0 011-1h14a1 1 0 011 1v14a1 1 0 01-1 1H5a1 1 0 01-1-1V5zM4 10h16M4 15h16M10 4v16' },
  { href: '/credentials', label: 'Credentials', group: 'Workspace', icon: 'M15 7a2 2 0 012 2m4 0a6 6 0 01-7.7 5.7L11 17H9v2H7v2H4a1 1 0 01-1-1v-2.6a1 1 0 01.3-.7l6-6A6 6 0 1121 9z' },
  { href: '/data-review', label: 'Data Review', group: 'Workspace', icon: 'M12 9v4m0 4h.01M10.3 3.9L1.8 18a2 2 0 001.7 3h17a2 2 0 001.7-3L13.7 3.9a2 2 0 00-3.4 0z', managerOnly: true },
  { href: '/settings', label: 'Settings', group: 'Workspace', icon: 'M10.3 4.3a1.7 1.7 0 013.4 0 1.7 1.7 0 002.6 1.1 1.7 1.7 0 012.4 2.4 1.7 1.7 0 001 2.5 1.7 1.7 0 010 3.4 1.7 1.7 0 00-1 2.6 1.7 1.7 0 01-2.4 2.4 1.7 1.7 0 00-2.6 1 1.7 1.7 0 01-3.4 0 1.7 1.7 0 00-2.5-1 1.7 1.7 0 01-2.4-2.4 1.7 1.7 0 00-1.1-2.6 1.7 1.7 0 010-3.4 1.7 1.7 0 001.1-2.5 1.7 1.7 0 012.4-2.4 1.7 1.7 0 002.5-1.1zM15 12a3 3 0 11-6 0 3 3 0 016 0z', settingsOnly: true },
  { href: '/help', label: 'How It Works', group: 'Workspace', icon: 'M8.2 9a4 4 0 017.6 1c0 2-3 2.5-3 4.5M12 18h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z' },
];

function Icon({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 24 24" className="h-4.5 w-4.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={d} />
    </svg>
  );
}

export interface SidebarBrand {
  name: string;
  short: string;
  tagline: string;
  mark: string;
  logoUrl: string | null;
}

export function Sidebar({
  name,
  role,
  isManager,
  isAdmin = false,
  canSettings,
  canFinance = false,
  unread = 0,
  signOut,
  brand: b,
}: {
  name: string;
  role: string;
  isManager: boolean;
  /** Super Admin: sees the Control Center. */
  isAdmin?: boolean;
  /** Can open Settings (attendance or company settings area). */
  canSettings: boolean;
  /** Can open Cash Flow (Super Admin or Finance access). */
  canFinance?: boolean;
  /** Unread notifications. */
  unread?: number;
  signOut: () => Promise<void>;
  brand: SidebarBrand;
}) {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const active = (href: string) =>
    href === '/' ? path === '/' : href === '/work' ? path === '/work' || path.startsWith('/work/new') : path.startsWith(href);

  const visible = ITEMS.filter((i) => (!i.managerOnly || isManager) && (!i.adminOnly || isAdmin) && (!i.settingsOnly || canSettings) && (!i.financeOnly || canFinance));
  const nav = (
    <nav className="flex flex-1 flex-col overflow-y-auto px-3 pb-5" aria-label="Main">
      {GROUPS.map((g) => {
        const items = visible.filter((i) => i.group === g);
        if (!items.length) return null;
        return (
          <div key={g} className="mt-6 first:mt-3">
            <div className="mb-2 px-3 text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-400">{g}</div>
            <ul className="space-y-1">
              {items.map((i) => {
                const on = active(i.href);
                return (
                  <li key={i.href}>
                    <Link
                      href={i.href}
                      onClick={() => setOpen(false)}
                      aria-current={on ? 'page' : undefined}
                      className={`group relative flex min-h-10 items-center gap-3 rounded-xl px-3 text-[13px] transition-all duration-150 ${
                        on ? 'bg-sidebar font-semibold text-white shadow-sm' : 'text-slate-600 hover:bg-subtle hover:text-slate-950'
                      }`}
                    >
                      <span className={on ? 'text-white' : 'text-slate-400 transition-colors group-hover:text-slate-700'}>
                        <Icon d={i.icon} />
                      </span>
                      {i.label}
                      {i.href === '/notifications' && unread > 0 && (
                        <span className="ml-auto rounded-full bg-red-500 px-1.5 text-[11px] font-semibold leading-[18px] text-white tabular-nums">{unread > 99 ? '99+' : unread}</span>
                      )}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </nav>
  );

  const footer = (
    <div className="border-t border-line bg-subtle/60 p-3">
      <Link href="/account" onClick={() => setOpen(false)} className="flex items-center gap-3 rounded-lg px-2 py-2 hover:bg-subtle">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-navy-100 text-sm font-bold text-navy-800 ring-1 ring-navy-100">{name.slice(0, 1)}</span>
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium text-slate-900">{name}</span>
          <span className="block truncate text-xs text-slate-500">{role}</span>
        </span>
      </Link>
      <form action={signOut}>
        <button type="submit" className="mt-0.5 w-full rounded-lg px-2 py-1.5 text-left text-sm text-slate-500 hover:bg-subtle hover:text-slate-900">
          Sign out
        </button>
      </form>
    </div>
  );

  const brand = (
    <div className="flex min-w-0 items-center gap-3 px-5 py-[18px]">
      {b.logoUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={b.logoUrl} alt="" className="h-9 w-9 shrink-0 rounded-xl bg-white object-contain p-1 ring-1 ring-line" />
      ) : (
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-sidebar text-[13px] font-bold text-white shadow-sm">{b.mark}</span>
      )}
      <span className="min-w-0 leading-tight">
        <span className="block truncate text-sm font-semibold text-slate-900">{b.short}</span>
        <span className="block truncate text-xs text-slate-500">{b.tagline}</span>
      </span>
    </div>
  );

  return (
    <>
      <header className="sticky top-0 z-30 flex items-center justify-between border-b border-line bg-surface/95 pr-2 backdrop-blur lg:hidden">
        {brand}
        <button type="button" className="rounded-lg p-2 text-slate-700 hover:bg-subtle" aria-label="Open menu" aria-expanded={open} onClick={() => setOpen(true)}>
          <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden>
            <path d="M4 7h16M4 12h16M4 17h16" />
          </svg>
        </button>
      </header>
      {open && <div className="fixed inset-0 z-40 bg-slate-900/30 lg:hidden" onClick={() => setOpen(false)} aria-hidden />}
      <aside
        className={`fixed inset-y-0 left-0 z-50 flex w-60 flex-col border-r border-line bg-surface shadow-[8px_0_30px_rgba(15,23,42,0.035)] transition-transform duration-200 lg:translate-x-0 ${open ? 'translate-x-0 shadow-xl' : '-translate-x-full'}`}
      >
        <div className="flex items-center justify-between">
          {brand}
          <button type="button" className="mr-2 rounded-lg p-2 text-slate-500 hover:bg-subtle hover:text-slate-900 lg:hidden" aria-label="Close menu" onClick={() => setOpen(false)}>
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden>
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
        {nav}
        {footer}
      </aside>
    </>
  );
}
