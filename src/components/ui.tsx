import Link from 'next/link';
import type { ReactNode } from 'react';

/*
 * Shared building blocks. Every page composes these so the app reads as one product:
 * PageHeader on top, Toolbar for filters, Panel / TableWrap for content, EmptyState / ErrorState
 * when there is nothing to show, Skeleton while loading.
 */

export type Crumb = { label: string; href?: string };

export function Breadcrumbs({ items }: { items: Crumb[] }) {
  if (!items.length) return null;
  return (
    <nav aria-label="Breadcrumb" className="mb-2 flex min-w-0 items-center gap-1.5 text-[13px] text-slate-500">
      {items.map((c, i) => (
        <span key={`${c.label}-${i}`} className="flex min-w-0 items-center gap-1.5">
          {i > 0 && (
            <svg viewBox="0 0 16 16" className="h-3.5 w-3.5 shrink-0 text-slate-300" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
              <path d="M6 4l4 4-4 4" />
            </svg>
          )}
          {c.href ? (
            <Link href={c.href} className="truncate hover:text-slate-900">
              {c.label}
            </Link>
          ) : (
            <span className="truncate text-slate-700" aria-current="page">
              {c.label}
            </span>
          )}
        </span>
      ))}
    </nav>
  );
}

export function PageHeader({
  title,
  subtitle,
  actions,
  children,
  crumbs,
  meta,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
  /** Parent pages, shown above the title (detail and form pages). */
  crumbs?: Crumb[];
  /** Badges or facts shown beside the title. */
  meta?: ReactNode;
}) {
  return (
    <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        {crumbs && <Breadcrumbs items={crumbs} />}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <h1 className="min-w-0 text-[21px] font-semibold leading-7 tracking-[-0.01em] text-slate-900">{title}</h1>
          {meta}
        </div>
        {subtitle && <p className="mt-1 max-w-2xl text-[13.5px] leading-5 text-ink-3">{subtitle}</p>}
        {children}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 sm:shrink-0">{actions}</div>}
    </div>
  );
}

const tones = {
  default: 'text-slate-900',
  red: 'text-red-700',
  amber: 'text-amber-700',
  orange: 'text-orange-700',
  grey: 'text-slate-700',
  green: 'text-green-700',
} as const;

const dots = {
  default: 'bg-slate-300',
  red: 'bg-red-500',
  amber: 'bg-amber-500',
  orange: 'bg-orange-500',
  grey: 'bg-slate-400',
  green: 'bg-green-600',
} as const;

export function StatCard({ label, value, tone = 'default', href, hint }: { label: string; value: number | string; tone?: keyof typeof tones; href?: string; hint?: string }) {
  const inner = (
    <div className={`card group h-full px-4 py-3 ${href ? 'transition-colors hover:border-line-strong' : ''}`}>
      <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-ink-3">
        <span className={`h-1.5 w-1.5 rounded-full ${dots[tone]}`} aria-hidden />
        {label}
        {href && (
          <svg viewBox="0 0 16 16" className="ml-auto h-3.5 w-3.5 text-slate-300 transition-colors group-hover:text-slate-500" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
            <path d="M6 4l4 4-4 4" />
          </svg>
        )}
      </div>
      <div className={`mt-1.5 text-[26px] font-semibold leading-none tracking-tight tabular-nums ${tones[tone]}`}>{value}</div>
      {hint && <div className="mt-1.5 text-xs text-ink-3">{hint}</div>}
    </div>
  );
  return href ? (
    <Link href={href} className="block rounded-[var(--radius-card)]">
      {inner}
    </Link>
  ) : (
    inner
  );
}

/** A row of StatCards that stays tidy from phone to desktop. */
export function StatGrid({ children, cols = 4 }: { children: ReactNode; cols?: 3 | 4 | 5 | 6 }) {
  const c = { 3: 'lg:grid-cols-3', 4: 'lg:grid-cols-4', 5: 'lg:grid-cols-5', 6: 'lg:grid-cols-6' }[cols];
  return <div className={`grid grid-cols-2 gap-3 sm:grid-cols-3 ${c}`}>{children}</div>;
}

const emptyIcons = {
  check: 'M5 12.5l4.5 4.5L19 7.5',
  search: 'M11 18a7 7 0 100-14 7 7 0 000 14zM20 20l-4-4',
  inbox: 'M20 13V7a2 2 0 00-2-2H6a2 2 0 00-2 2v6m16 0v4a2 2 0 01-2 2H6a2 2 0 01-2-2v-4m16 0h-5l-1 2h-4l-1-2H4',
  plus: 'M12 5v14M5 12h14',
} as const;

export function EmptyState({ title, body, action, icon = 'check', compact = false }: { title: string; body?: string; action?: ReactNode; icon?: keyof typeof emptyIcons; compact?: boolean }) {
  return (
    <div className={`flex flex-col items-center justify-center rounded-[var(--radius-card)] border border-dashed border-line-strong bg-surface/70 px-6 text-center ${compact ? 'py-6' : 'py-10'}`}>
      <div className="mb-3 flex h-9 w-9 items-center justify-center rounded-lg bg-subtle text-slate-500 ring-1 ring-line" aria-hidden>
        <svg viewBox="0 0 24 24" className="h-4.5 w-4.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d={emptyIcons[icon]} />
        </svg>
      </div>
      <p className="text-[14px] font-medium text-slate-900">{title}</p>
      {body && <p className="mt-1 max-w-md text-[13px] text-ink-3">{body}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

/** For a section whose data could not load. The rest of the page still works. */
export function ErrorState({ title = 'This could not load', body, action }: { title?: string; body?: ReactNode; action?: ReactNode }) {
  return (
    <div role="alert" className="flex items-start gap-3 rounded-[var(--radius-card)] border border-red-200 bg-red-50/70 px-4 py-3">
      <svg viewBox="0 0 24 24" className="mt-0.5 h-4.5 w-4.5 shrink-0 text-red-600" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden>
        <path d="M12 9v4m0 4h.01M10.3 3.9L1.8 18a2 2 0 001.7 3h17a2 2 0 001.7-3L13.7 3.9a2 2 0 00-3.4 0z" />
      </svg>
      <div className="min-w-0 text-sm">
        <p className="font-medium text-red-900">{title}</p>
        {body && <div className="mt-0.5 text-red-800">{body}</div>}
        {action && <div className="mt-2">{action}</div>}
      </div>
    </div>
  );
}

export function SectionTitle({ children, action, hint }: { children: ReactNode; action?: ReactNode; hint?: ReactNode }) {
  return (
    <div className="mb-3 mt-8 flex items-end justify-between gap-3">
      <div className="min-w-0">
        <h2 className="text-[15px] font-semibold text-slate-900">{children}</h2>
        {hint && <p className="mt-0.5 text-[13px] text-ink-3">{hint}</p>}
      </div>
      {action && <div className="shrink-0 text-sm">{action}</div>}
    </div>
  );
}

/** A card with a titled header strip. */
export function Panel({
  title,
  action,
  children,
  className = '',
  bodyClassName = 'panel-body',
  id,
  hint,
}: {
  title?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
  id?: string;
  hint?: ReactNode;
}) {
  return (
    <section id={id} className={`panel ${className}`}>
      {(title || action) && (
        <header className="panel-head">
          <div className="min-w-0">
            {title && <h2 className="panel-title">{title}</h2>}
            {hint && <p className="mt-0.5 text-xs text-ink-3">{hint}</p>}
          </div>
          {action && <div className="flex shrink-0 items-center gap-2 text-sm">{action}</div>}
        </header>
      )}
      <div className={bodyClassName}>{children}</div>
    </section>
  );
}

/** Filters, search and view switches above a list. Wraps on small screens. */
export function Toolbar({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`mb-4 flex flex-wrap items-end gap-2.5 ${className}`}>{children}</div>;
}

export function Notice({ tone = 'info', children }: { tone?: 'info' | 'warn' | 'error' | 'success'; children: ReactNode }) {
  const s =
    tone === 'error'
      ? 'border-red-200 bg-red-50 text-red-800'
      : tone === 'warn'
        ? 'border-amber-200 bg-amber-50 text-amber-900'
        : tone === 'success'
          ? 'border-green-200 bg-green-50 text-green-800'
          : 'border-navy-100 bg-navy-50 text-slate-800';
  return <div className={`mb-4 rounded-lg border px-3.5 py-2.5 text-[13.5px] ${s}`}>{children}</div>;
}

export function TableWrap({ children }: { children: ReactNode }) {
  return <div className="card overflow-x-auto">{children}</div>;
}

/** Link tabs for sub-sections of a module. `current` is the active href. */
export function Tabs({ items, current, label }: { items: { href: string; label: string; count?: number }[]; current?: string; label: string }) {
  return (
    <nav aria-label={label} className="-mt-1 mb-5 flex gap-1 overflow-x-auto border-b border-line [scrollbar-width:none]">
      {items.map((t) => {
        const on = t.href === current;
        return (
          <Link
            key={t.href}
            href={t.href}
            aria-current={on ? 'page' : undefined}
            className={`-mb-px flex items-center gap-1.5 whitespace-nowrap border-b-2 px-3 py-2 text-[13.5px] font-medium transition-colors ${
              on ? 'border-navy-800 text-slate-900' : 'border-transparent text-slate-500 hover:border-line-strong hover:text-slate-900'
            }`}
          >
            {t.label}
            {t.count !== undefined && t.count > 0 && <span className="rounded-md bg-subtle px-1.5 text-[11px] tabular-nums text-slate-600 ring-1 ring-line">{t.count}</span>}
          </Link>
        );
      })}
    </nav>
  );
}

/** Label/value list for record details. */
export function DetailList({ items, cols = 2 }: { items: { label: string; value: ReactNode }[]; cols?: 1 | 2 | 3 }) {
  const c = { 1: '', 2: 'sm:grid-cols-2', 3: 'sm:grid-cols-3' }[cols];
  return (
    <dl className={`grid gap-x-6 gap-y-3.5 ${c}`}>
      {items.map((i) => (
        <div key={i.label} className="min-w-0">
          <dt className="text-xs font-medium text-ink-3">{i.label}</dt>
          <dd className="mt-0.5 text-[13.5px] text-slate-900">{i.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Skeleton({ className = '' }: { className?: string }) {
  return <div className={`skeleton ${className}`} aria-hidden />;
}

/** Page-level loading placeholder: header, a row of figures and a table. */
export function PageSkeleton({ stats = 4, rows = 8 }: { stats?: number; rows?: number }) {
  return (
    <div aria-busy="true" aria-label="Loading">
      <Skeleton className="h-7 w-56" />
      <Skeleton className="mt-2 h-4 w-full max-w-md" />
      {stats > 0 && (
        <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {Array.from({ length: stats }).map((_, i) => (
            <Skeleton key={i} className="h-[78px] rounded-[var(--radius-card)]" />
          ))}
        </div>
      )}
      <div className="card mt-6 overflow-hidden">
        <div className="h-9 border-b border-line bg-subtle" />
        {Array.from({ length: rows }).map((_, i) => (
          <div key={i} className="flex items-center gap-4 border-b border-line px-4 py-3 last:border-0">
            <Skeleton className="h-3.5 w-16" />
            <Skeleton className="h-3.5 flex-1" />
            <Skeleton className="hidden h-3.5 w-24 sm:block" />
            <Skeleton className="hidden h-3.5 w-20 md:block" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** "Back to …" above a detail or form page. */
export function BackLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="-ml-1.5 mb-2 inline-flex h-7 items-center gap-1 rounded-md px-1.5 text-[13px] font-medium text-slate-500 hover:bg-subtle hover:text-slate-900">
      <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden>
        <path d="M10 4L6 8l4 4" />
      </svg>
      {children}
    </Link>
  );
}
