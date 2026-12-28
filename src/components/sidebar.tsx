'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect } from 'react';
import { NAV_GROUPS, navFor, visibleNav, type Access } from './shell/nav';

export function Icon({ d, className = 'h-[18px] w-[18px]' }: { d: string; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={`shrink-0 ${className}`} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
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

export const SIDEBAR_COOKIE = 'opspulse_sidebar';

function BrandMark({ b, collapsed }: { b: SidebarBrand; collapsed: boolean }) {
  return (
    <Link href="/" className="flex min-w-0 items-center gap-2.5 rounded-lg" title={collapsed ? b.short : undefined}>
      {b.logoUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={b.logoUrl} alt="" className="h-8 w-8 shrink-0 rounded-lg bg-white object-contain p-0.5 ring-1 ring-line" />
      ) : (
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-sidebar text-[12px] font-bold tracking-wide text-white">{b.mark}</span>
      )}
      <span className={`min-w-0 leading-tight ${collapsed ? 'lg:hidden' : ''}`}>
        <span className="block truncate text-[13.5px] font-semibold text-slate-900">{b.short}</span>
        <span className="block truncate text-xs text-ink-3">{b.tagline}</span>
      </span>
    </Link>
  );
}

/**
 * Left navigation. Desktop: fixed, collapsible to icons (remembered in a cookie). Phones and
 * tablets: a drawer opened from the top bar.
 */
export function Sidebar({
  access,
  open,
  setOpen,
  collapsed,
  setCollapsed,
  brand: b,
}: {
  access: Access;
  open: boolean;
  setOpen: (v: boolean) => void;
  collapsed: boolean;
  setCollapsed: (v: boolean) => void;
  brand: SidebarBrand;
}) {
  const path = usePathname();
  const current = navFor(path)?.href;
  const visible = visibleNav(access);

  // Close the phone drawer on navigation and with Escape.
  useEffect(() => setOpen(false), [path, setOpen]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, setOpen]);

  const c = collapsed; // desktop-only collapse; the phone drawer is always full width
  return (
    <>
      {open && <div className="fixed inset-0 z-40 bg-slate-900/30 lg:hidden" onClick={() => setOpen(false)} aria-hidden />}
      <aside
        className={`fixed inset-y-0 left-0 z-50 flex w-64 flex-col border-r border-line bg-surface transition-[transform,width] duration-200 lg:z-30 lg:w-[var(--sb-w)] lg:translate-x-0 ${
          open ? 'translate-x-0 shadow-xl' : '-translate-x-full'
        }`}
        aria-label="Sidebar"
      >
        <div className={`flex h-14 shrink-0 items-center justify-between gap-2 border-b border-line px-4 ${c ? 'lg:justify-center lg:px-0' : ''}`}>
          <BrandMark b={b} collapsed={c} />
          <button type="button" className="btn-icon lg:hidden" aria-label="Close menu" onClick={() => setOpen(false)}>
            <Icon d="M6 6l12 12M18 6L6 18" />
          </button>
        </div>

        <nav className={`flex-1 overflow-y-auto px-3 pb-4 pt-2 ${c ? 'lg:px-2' : ''}`} aria-label="Main">
          {NAV_GROUPS.map((g) => {
            const items = visible.filter((i) => i.group === g);
            if (!items.length) return null;
            return (
              <div key={g} className="mt-4 first:mt-1">
                <div className={`eyebrow mb-1 px-2.5 ${c ? 'lg:sr-only' : ''}`}>{g}</div>
                {c && <div className="mx-2 mb-2 hidden border-t border-line first:hidden lg:block" aria-hidden />}
                <ul className="space-y-px">
                  {items.map((i) => {
                    const on = current === i.href;
                    return (
                      <li key={i.href}>
                        <Link
                          href={i.href}
                          aria-current={on ? 'page' : undefined}
                          title={c ? i.label : undefined}
                          className={`group relative flex h-8 items-center gap-2.5 rounded-md px-2.5 text-[13.5px] transition-colors ${c ? 'lg:justify-center lg:px-0' : ''} ${
                            on ? 'bg-navy-50 font-medium text-navy-900' : 'text-slate-600 hover:bg-subtle hover:text-slate-900'
                          }`}
                        >
                          {on && <span className="absolute inset-y-1.5 -left-3 w-[3px] rounded-r bg-sidebar lg:-left-3" aria-hidden />}
                          <span className={on ? 'text-navy-800' : 'text-slate-400 group-hover:text-slate-600'}>
                            <Icon d={i.icon} />
                          </span>
                          <span className={`truncate ${c ? 'lg:hidden' : ''}`}>{i.label}</span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
        </nav>

        <div className="hidden shrink-0 border-t border-line p-2 lg:block">
          <button
            type="button"
            onClick={() => setCollapsed(!c)}
            className={`flex h-8 w-full items-center gap-2.5 rounded-md px-2.5 text-[13px] text-slate-500 hover:bg-subtle hover:text-slate-900 ${c ? 'justify-center px-0' : ''}`}
            aria-label={c ? 'Expand sidebar' : 'Collapse sidebar'}
            title={c ? 'Expand sidebar' : undefined}
          >
            <Icon d={c ? 'M9 6l6 6-6 6' : 'M15 6l-6 6 6 6'} className="h-4 w-4" />
            <span className={c ? 'hidden' : ''}>Collapse</span>
          </button>
        </div>
      </aside>
    </>
  );
}
