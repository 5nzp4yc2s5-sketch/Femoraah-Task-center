import Link from 'next/link';
import type { ReactNode } from 'react';
import { DAY_STYLE, dayKindShown, inr, monthKey, monthLabel, RULE_TEXT, shiftMonth, type DayKind, type HrDay } from '@/lib/hr';
import { dayParts } from '@/lib/format';

/*
 * Shared HR Centre pieces. The HR pages are picture-led: a face (initials disc) for every person,
 * coloured day dots instead of tables of numbers, and plain counts ("27 of 31") instead of percentages.
 */

const FACE_COLOURS = [
  'from-rose-400 to-orange-300',
  'from-sky-500 to-cyan-300',
  'from-violet-500 to-fuchsia-300',
  'from-emerald-500 to-lime-300',
  'from-amber-500 to-yellow-300',
  'from-indigo-500 to-sky-300',
  'from-teal-500 to-emerald-300',
  'from-pink-500 to-rose-300',
];

function hash(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h;
}

/** A round face for a person: their initials on a colour that is always the same for them. */
export function Face({ name, size = 'md' }: { name: string; size?: 'sm' | 'md' | 'lg' | 'xl' }) {
  const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('');
  const dim = { sm: 'h-7 w-7 text-[11px]', md: 'h-10 w-10 text-sm', lg: 'h-14 w-14 text-lg', xl: 'h-20 w-20 text-2xl' }[size];
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center rounded-full bg-gradient-to-br font-semibold text-white shadow-sm ring-2 ring-white ${FACE_COLOURS[hash(name) % FACE_COLOURS.length]} ${dim}`}
      aria-hidden
    >
      {initials}
    </span>
  );
}

/** Rupees from paise. */
export function Money({ paise, className = '' }: { paise: number | null | undefined; className?: string }) {
  return <span className={`tabular-nums ${className}`}>{inr(paise ?? 0)}</span>;
}

export function Dot({ kind, className = '' }: { kind: DayKind; className?: string }) {
  return <span className={`inline-block h-2.5 w-2.5 rounded-full ${DAY_STYLE[kind].dot} ${className}`} aria-hidden />;
}

function dayTitle(d: HrDay): string {
  const k = dayKindShown(d);
  const parts = [`${dayParts(d.d).title}: ${DAY_STYLE[k].label}`];
  if (d.k === 'half') {
    parts.push(d.r ? RULE_TEXT[d.r] + (d.m != null ? ` (${d.r === 'short' ? `${Math.floor(d.m / 60)} h ${d.m % 60} min worked` : `${d.m} min`})` : '') : '');
    parts.push(d.st === 'Approved' ? 'approved as a full day' : d.st === 'Rejected' ? 'half day confirmed' : 'waiting for a decision');
  }
  if (d.k === 'absent' && d.r === 'short' && d.m != null) parts.push(`only ${Math.floor(d.m / 60)} h ${d.m % 60} min worked`);
  if (d.late) parts.push('late sign-in');
  if (d.nl) parts.push('no sign-out');
  if (d.lt) parts.push(d.lt);
  if (d.r === 'sandwich') parts.push('counted under the sandwich rule');
  return parts.filter(Boolean).join(' · ');
}

/** One dot per day of the month. Late days get a small amber ring; no sign-out a dashed ring. */
export function DayStrip({ days, compact = false }: { days: HrDay[]; compact?: boolean }) {
  return (
    <div className={`flex flex-wrap ${compact ? 'gap-[3px]' : 'gap-1'}`} role="list" aria-label="Days of the month">
      {days.map((d) => {
        const k = dayKindShown(d);
        const pending = d.k === 'half' && (d.st === 'Pending' || d.st === 'Clarification' || d.st == null);
        return (
          <span
            key={d.d}
            role="listitem"
            title={dayTitle(d)}
            aria-label={dayTitle(d)}
            className={`inline-block rounded-full ${compact ? 'h-2.5 w-2.5' : 'h-3.5 w-3.5'} ${DAY_STYLE[k].dot} ${
              d.late ? 'ring-2 ring-amber-300 ring-offset-1' : d.nl ? 'outline-dashed outline-1 outline-offset-1 outline-slate-400' : ''
            } ${pending ? 'animate-pulse' : ''}`}
          />
        );
      })}
    </div>
  );
}

export function DayLegend({ kinds = ['present', 'half', 'absent', 'paid_leave', 'unpaid_leave', 'holiday', 'weekly_off', 'upcoming'] }: { kinds?: DayKind[] }) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-ink-3">
      {kinds.map((k) => (
        <span key={k} className="inline-flex items-center gap-1.5">
          <Dot kind={k} /> {DAY_STYLE[k].label}
        </span>
      ))}
      <span className="inline-flex items-center gap-1.5">
        <span className="inline-block h-2.5 w-2.5 rounded-full bg-green-500 ring-2 ring-amber-300 ring-offset-1" aria-hidden /> Late
      </span>
    </div>
  );
}

/** ‹ December 2026 › with links that keep other query values. */
export function MonthSwitcher({ month, path, extra = {}, max }: { month: string; path: string; extra?: Record<string, string>; max?: string }) {
  const href = (m: string) => `${path}?${new URLSearchParams({ ...extra, month: monthKey(m) }).toString()}`;
  const next = shiftMonth(month, 1);
  const canNext = !max || next <= max;
  return (
    <div className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface p-1 text-sm">
      <Link href={href(shiftMonth(month, -1))} className="rounded-md px-2 py-1 text-slate-500 hover:bg-subtle hover:text-slate-900" aria-label="Previous month">
        ‹
      </Link>
      <span className="min-w-[9.5rem] text-center font-medium text-slate-900">{monthLabel(month)}</span>
      {canNext ? (
        <Link href={href(next)} className="rounded-md px-2 py-1 text-slate-500 hover:bg-subtle hover:text-slate-900" aria-label="Next month">
          ›
        </Link>
      ) : (
        <span className="px-2 py-1 text-slate-300" aria-hidden>
          ›
        </span>
      )}
    </div>
  );
}

const PILL = {
  green: 'bg-green-50 text-green-700 ring-green-600/20',
  amber: 'bg-amber-50 text-amber-800 ring-amber-600/20',
  red: 'bg-red-50 text-red-700 ring-red-600/20',
  blue: 'bg-sky-50 text-sky-700 ring-sky-600/20',
  grey: 'bg-slate-100 text-slate-600 ring-slate-500/20',
  violet: 'bg-violet-50 text-violet-700 ring-violet-600/20',
} as const;

export function Pill({ tone = 'grey', children }: { tone?: keyof typeof PILL; children: ReactNode }) {
  return <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11.5px] font-medium ring-1 ring-inset ${PILL[tone]}`}>{children}</span>;
}

export const STATUS_TONE: Record<string, keyof typeof PILL> = {
  Pending: 'amber',
  Clarification: 'violet',
  Approved: 'green',
  Rejected: 'red',
  Cancelled: 'grey',
  Draft: 'amber',
  Finalised: 'green',
  Superseded: 'grey',
  Generated: 'grey',
  Published: 'blue',
  Viewed: 'green',
};

/** A big number with a small label under it, for picture-led summaries. */
export function BigCount({ value, label, tone = 'default', href }: { value: ReactNode; label: string; tone?: 'default' | 'green' | 'amber' | 'red'; href?: string }) {
  const c = { default: 'text-slate-900', green: 'text-green-700', amber: 'text-amber-700', red: 'text-red-700' }[tone];
  const body = (
    <div className={`card h-full px-4 py-3.5 ${href ? 'transition hover:-translate-y-px hover:border-line-strong hover:shadow-sm' : ''}`}>
      <div className={`text-[28px] font-semibold leading-none tracking-tight tabular-nums ${c}`}>{value}</div>
      <div className="mt-1.5 text-[12.5px] text-ink-3">{label}</div>
    </div>
  );
  return href ? (
    <Link href={href} className="block rounded-[var(--radius-card)]">
      {body}
    </Link>
  ) : (
    body
  );
}
