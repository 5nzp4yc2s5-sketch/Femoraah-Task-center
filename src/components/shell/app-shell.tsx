'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Breadcrumbs } from '../ui';
import { Icon, SIDEBAR_COOKIE, Sidebar, type SidebarBrand } from '../sidebar';
import { CommandPalette } from './command-palette';
import { ICONS, crumbsFor, type Access } from './nav';
import { WorkTimer, type WorkClock } from './work-timer';

function UserMenu({ name, role, signOut, halfDayBefore }: { name: string; role: string; signOut: () => Promise<void>; halfDayBefore?: string | null }) {
  const ref = useRef<HTMLDetailsElement>(null);
  const path = usePathname();
  useEffect(() => {
    if (ref.current) ref.current.open = false;
  }, [path]);
  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (ref.current?.open && !ref.current.contains(e.target as Node)) ref.current.open = false;
    };
    document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
  }, []);
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');
  return (
    <details ref={ref} className="relative">
      <summary className="flex cursor-pointer list-none items-center gap-2 rounded-md py-1 pl-1 pr-1.5 hover:bg-subtle [&::-webkit-details-marker]:hidden" aria-label="Your account">
        <span className="flex h-7 w-7 items-center justify-center rounded-full bg-navy-100 text-[11px] font-semibold text-navy-800">{initials}</span>
        <span className="hidden text-left leading-tight md:block">
          <span className="block max-w-32 truncate text-[13px] font-medium text-slate-900">{name}</span>
          <span className="block max-w-32 truncate text-[11px] text-ink-3">{role}</span>
        </span>
        <Icon d="M6 9l6 6 6-6" className="hidden h-3.5 w-3.5 text-slate-400 md:block" />
      </summary>
      <div className="absolute right-0 z-50 mt-1.5 w-52 rounded-lg border border-line bg-surface p-1 shadow-[var(--shadow-pop)]">
        <div className="border-b border-line px-2.5 pb-2 pt-1.5 md:hidden">
          <div className="truncate text-[13px] font-medium text-slate-900">{name}</div>
          <div className="truncate text-xs text-ink-3">{role}</div>
        </div>
        <Link href="/account" className="flex items-center gap-2.5 rounded-md px-2.5 py-2 text-[13.5px] text-slate-700 hover:bg-subtle">
          <Icon d={ICONS.user} className="h-4 w-4 text-slate-400" /> My account
        </Link>
        <form
          action={signOut}
          onSubmit={(e) => {
            if (halfDayBefore && Date.now() < Date.parse(halfDayBefore) &&
                !window.confirm('Signing out now is more than 30 minutes before your shift ends. If you don’t sign back in today, the day will be marked as a Half Day. Sign out anyway?')) {
              e.preventDefault();
            }
          }}
        >
          <button type="submit" className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-[13.5px] text-slate-700 hover:bg-subtle">
            <Icon d="M15 12H3m0 0l4-4m-4 4l4 4M13 5h5a1 1 0 011 1v12a1 1 0 01-1 1h-5" className="h-4 w-4 text-slate-400" /> Sign out
          </button>
        </form>
      </div>
    </details>
  );
}

/** The frame around every signed-in page: sidebar, top bar with breadcrumbs, search, notifications and account. */
export function AppShell({
  children,
  access,
  brand,
  name,
  role,
  unread,
  signOut,
  initialCollapsed,
  workClock,
  halfDayBefore,
}: {
  children: ReactNode;
  access: Access;
  brand: SidebarBrand;
  name: string;
  role: string;
  unread: number;
  signOut: () => Promise<void>;
  initialCollapsed: boolean;
  /** Today's worked time for the top-bar timer; null when there is no attendance today. */
  workClock?: WorkClock | null;
  /** ISO time: signing out before this (while working) risks a Half Day. */
  halfDayBefore?: string | null;
}) {
  const path = usePathname();
  const [open, setOpenState] = useState(false);
  const [collapsed, setCollapsedState] = useState(initialCollapsed);
  const [palette, setPalette] = useState(false);
  const setOpen = useCallback((v: boolean) => setOpenState(v), []);
  const setCollapsed = useCallback((v: boolean) => {
    setCollapsedState(v);
    document.cookie = `${SIDEBAR_COOKIE}=${v ? 'collapsed' : 'open'}; path=/; max-age=31536000; samesite=lax`;
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPalette(true);
      } else if (e.key === '/' && !(e.target as HTMLElement).closest('input, textarea, select, [contenteditable="true"]')) {
        e.preventDefault();
        setPalette(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const crumbs = crumbsFor(path);
  // The Control Center has its own full-bleed look, so it sits on a darker canvas.
  return (
    <div className="app-shell min-h-dvh" data-sidebar={collapsed ? 'collapsed' : 'open'}>
      <Sidebar access={access} open={open} setOpen={setOpen} collapsed={collapsed} setCollapsed={setCollapsed} brand={brand} />
      <div className="lg:pl-[var(--sb-w)] lg:transition-[padding] lg:duration-200">
        <header className="sticky top-0 z-20 flex h-14 items-center gap-2 border-b border-line bg-surface/90 px-3 backdrop-blur sm:px-5 lg:px-8">
          <button type="button" className="btn-icon lg:hidden" aria-label="Open menu" aria-expanded={open} onClick={() => setOpen(true)}>
            <Icon d="M4 7h16M4 12h16M4 17h16" />
          </button>
          <div className="min-w-0 flex-1 [&_nav]:mb-0">
            <Breadcrumbs items={crumbs} />
          </div>
          <button
            type="button"
            onClick={() => setPalette(true)}
            className="flex h-8 items-center gap-2 rounded-md border border-line bg-subtle pl-2.5 pr-1.5 text-[13px] text-slate-500 transition-colors hover:border-line-strong hover:text-slate-700 sm:w-64"
            aria-label="Search (Ctrl K)"
          >
            <Icon d={ICONS.search} className="h-4 w-4" />
            <span className="hidden flex-1 text-left sm:block">Search…</span>
            <span className="kbd hidden sm:inline-flex">⌘K</span>
          </button>
          {workClock && <WorkTimer key={`${workClock.workedMinutes}-${workClock.running}-${workClock.onBreak}`} clock={workClock} />}
          <Link href="/notifications" className="btn-icon relative" aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}>
            <Icon d={ICONS.bell} />
            {unread > 0 && (
              <span className="absolute -right-0.5 -top-0.5 min-w-4 rounded-full bg-red-500 px-1 text-center text-[10px] font-semibold leading-4 text-white ring-2 ring-surface tabular-nums">
                {unread > 99 ? '99+' : unread}
              </span>
            )}
          </Link>
          <UserMenu name={name} role={role} signOut={signOut} halfDayBefore={workClock?.running ? halfDayBefore : null} />
        </header>
        <main className="mx-auto max-w-[1440px] px-4 py-5 sm:px-6 lg:px-8 lg:py-7">{children}</main>
      </div>
      <CommandPalette open={palette} setOpen={setPalette} access={access} />
    </div>
  );
}
