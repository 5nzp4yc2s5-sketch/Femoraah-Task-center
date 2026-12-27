import Link from 'next/link';
import { requireAdmin } from '@/lib/session';
import { createClient } from '@/lib/supabase/server';
import { inrShort, plusDays, todayIn } from '@/lib/finance';
import type { TaskRow } from '@/lib/types';
import { CHECKS, LAUNCHES, SNAPSHOT_AT, WAITING, type Check, type Hue } from './data';

export const metadata = { title: 'Control Center' };

const TZ = 'Asia/Kolkata';

const HUE: Record<Hue, string> = {
  gold: 'from-amber-300 via-yellow-500 to-orange-600 shadow-amber-500/30',
  violet: 'from-violet-400 via-purple-500 to-indigo-700 shadow-violet-500/30',
  teal: 'from-teal-300 via-cyan-500 to-sky-700 shadow-cyan-500/30',
  rose: 'from-rose-300 via-pink-500 to-red-600 shadow-rose-500/30',
  sky: 'from-sky-300 via-blue-500 to-indigo-700 shadow-sky-500/30',
  amber: 'from-orange-300 via-amber-500 to-rose-600 shadow-orange-500/30',
  emerald: 'from-emerald-300 via-green-500 to-teal-700 shadow-emerald-500/30',
  fuchsia: 'from-fuchsia-300 via-pink-500 to-purple-700 shadow-fuchsia-500/30',
};

function Glyph({ d, className = 'h-6 w-6' }: { d: string; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={d} />
    </svg>
  );
}

function dayLabel(iso: string): { date: string; time: string } {
  const at = new Date(iso);
  return {
    date: new Intl.DateTimeFormat('en-IN', { timeZone: TZ, day: 'numeric', month: 'short' }).format(at),
    time: new Intl.DateTimeFormat('en-IN', { timeZone: TZ, hour: 'numeric', minute: '2-digit', hour12: true }).format(at).toUpperCase(),
  };
}

function shortDate(d: string): string {
  return new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', day: 'numeric', month: 'short' }).format(new Date(`${d}T00:00:00Z`));
}

function Orb({ value, label, tone, href }: { value: React.ReactNode; label: string; tone: 'red' | 'amber' | 'green' | 'blue'; href: string }) {
  const ring = { red: 'ring-red-400/60 text-red-300', amber: 'ring-amber-300/60 text-amber-200', green: 'ring-emerald-300/50 text-emerald-200', blue: 'ring-sky-300/50 text-sky-200' }[tone];
  return (
    <Link href={href} className="group flex flex-col items-center gap-2">
      <span className={`flex h-20 w-20 items-center justify-center rounded-full bg-white/5 text-2xl font-semibold tabular-nums ring-2 backdrop-blur transition group-hover:scale-105 group-hover:bg-white/10 ${ring}`}>
        {value}
      </span>
      <span className="text-xs font-medium text-slate-300">{label}</span>
    </Link>
  );
}

function CheckRow({ c, today }: { c: Check; today: string }) {
  const last = c.lastRun ? dayLabel(c.lastRun) : null;
  const ranToday = c.lastRun ? todayIn(TZ, new Date(c.lastRun)) === today : false;
  const off = c.cadence === 'off';
  return (
    <li className={`flex items-center gap-3 rounded-xl px-3 py-2.5 ${off ? 'opacity-50' : 'bg-white/[0.03] ring-1 ring-white/5'}`}>
      <span
        className={`h-2.5 w-2.5 shrink-0 rounded-full ${off ? 'bg-slate-500' : ranToday ? 'bg-emerald-400 shadow-[0_0_10px] shadow-emerald-400' : 'bg-amber-300 shadow-[0_0_10px] shadow-amber-300'}`}
        aria-hidden
      />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-white">{c.name}</span>
        <span className="block truncate text-xs text-slate-400">{c.what}</span>
      </span>
      <span className="hidden w-40 shrink-0 text-right text-xs text-slate-300 sm:block">{c.when}</span>
      <span className="w-24 shrink-0 text-right text-xs tabular-nums">
        {off ? (
          <span className="text-slate-400">{c.offNote ?? 'Off'}</span>
        ) : last ? (
          <span className={ranToday ? 'text-emerald-300' : 'text-amber-200'}>
            {ranToday ? last.time : last.date}
          </span>
        ) : (
          <span className="text-slate-500">Not run</span>
        )}
      </span>
    </li>
  );
}

export default async function ControlCenter() {
  const me = await requireAdmin();
  const supabase = await createClient();
  const today = todayIn(TZ);
  const week = plusDays(today, 7);

  const [{ data: taskData }, { data: payData }] = await Promise.all([
    supabase
      .from('task_board')
      .select('id, task_code, title, due_date, status, days_left')
      .eq('owner_id', me.memberId)
      .is('archived_at', null)
      .neq('status', 'Done')
      .not('due_date', 'is', null)
      .lte('due_date', today)
      .order('due_date')
      .limit(50),
    supabase
      .from('fin_payables')
      .select('id, title, payee, amount_paise, paid_paise, due_date, state')
      .in('state', ['open', 'scheduled'])
      .lte('due_date', week)
      .order('due_date')
      .limit(200),
  ]);

  const tasks = (taskData ?? []) as Pick<TaskRow, 'id' | 'task_code' | 'title' | 'due_date' | 'status' | 'days_left'>[];
  const overdueTasks = tasks.filter((t) => (t.due_date ?? today) < today);
  const dueTodayTasks = tasks.filter((t) => t.due_date === today);

  type Pay = { id: string; title: string; payee: string | null; amount_paise: number | string; paid_paise: number | string; due_date: string; state: string };
  const pays = ((payData ?? []) as Pay[]).map((p) => ({ ...p, left: Number(p.amount_paise) - Number(p.paid_paise) })).filter((p) => p.left > 0);
  const overduePays = pays.filter((p) => p.due_date < today);
  const weekPays = pays.filter((p) => p.due_date >= today);
  const weekTotal = weekPays.reduce((s, p) => s + p.left, 0);

  const daily = CHECKS.filter((c) => c.cadence === 'daily').sort((a, b) => a.at - b.at);
  const later = CHECKS.filter((c) => c.cadence === 'weekly' || c.cadence === 'monthly');
  const off = CHECKS.filter((c) => c.cadence === 'off');
  const ranToday = daily.filter((c) => c.lastRun && todayIn(TZ, new Date(c.lastRun)) === today).length;
  const snap = dayLabel(SNAPSHOT_AT);
  const waitingCount = WAITING.length + overdueTasks.length + dueTodayTasks.length + overduePays.length;

  return (
    <div className="-mx-4 -my-5 min-h-dvh bg-[radial-gradient(ellipse_at_top,_#1e2a5a_0%,_#0b1024_55%,_#05070f_100%)] px-4 py-6 text-slate-100 sm:-mx-6 sm:px-6 lg:-mx-8 lg:-my-8 lg:px-8 lg:py-10">
      <div className="mx-auto max-w-6xl">
        {/* Header */}
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <div className="text-xs font-semibold uppercase tracking-[0.3em] text-cyan-300/80">Control Center</div>
            <h1 className="mt-1 bg-gradient-to-r from-white via-cyan-100 to-violet-200 bg-clip-text text-3xl font-semibold tracking-tight text-transparent sm:text-4xl">
              {new Intl.DateTimeFormat('en-IN', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long' }).format(new Date())}
            </h1>
          </div>
          <div className="flex gap-5">
            <Orb value={waitingCount} label="Need you" tone={waitingCount ? 'amber' : 'green'} href="#needs-you" />
            <Orb value={`${ranToday}/${daily.length}`} label="Ran today" tone={ranToday === daily.length ? 'green' : 'blue'} href="#schedule" />
            <Orb value={weekPays.length + overduePays.length} label="Pay in 7 days" tone={overduePays.length ? 'red' : 'blue'} href="/finance/payables?month=this" />
          </div>
        </div>

        {/* Launch pad */}
        <section className="mt-8 grid grid-cols-2 gap-3 sm:grid-cols-4" aria-label="Daily pages">
          {LAUNCHES.map((l) => {
            const inner = (
              <>
                <span className={`flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br text-white shadow-lg ${HUE[l.hue]}`}>
                  <Glyph d={l.icon} className="h-7 w-7" />
                </span>
                <span className="mt-3 block text-sm font-semibold text-white">{l.label}</span>
                <span className="block text-xs text-slate-400">{l.hint}</span>
                {l.external && (
                  <span className="absolute right-3 top-3 text-slate-500 transition group-hover:text-cyan-300" aria-hidden>
                    <Glyph d="M7 17L17 7M9 7h8v8" className="h-4 w-4" />
                  </span>
                )}
              </>
            );
            const cls = 'group relative flex flex-col rounded-2xl bg-white/[0.04] p-4 ring-1 ring-white/10 backdrop-blur transition hover:-translate-y-0.5 hover:bg-white/[0.08] hover:ring-cyan-300/40';
            return l.external ? (
              <a key={l.label} href={l.href} target="_blank" rel="noopener noreferrer" className={cls}>
                {inner}
              </a>
            ) : (
              <Link key={l.label} href={l.href} className={cls}>
                {inner}
              </Link>
            );
          })}
        </section>

        <div className="mt-8 grid gap-6 lg:grid-cols-5">
          {/* Needs you */}
          <section id="needs-you" className="rounded-3xl bg-white/[0.03] p-5 ring-1 ring-white/10 lg:col-span-2">
            <h2 className="text-xs font-semibold uppercase tracking-[0.25em] text-amber-200/90">Needs you</h2>

            {(overduePays.length > 0 || weekPays.length > 0) && (
              <Link href="/finance/payables?month=this" className="mt-4 flex items-center gap-3 rounded-2xl bg-gradient-to-r from-rose-500/20 to-transparent p-3 ring-1 ring-rose-400/30 hover:ring-rose-300/60">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-rose-500/30 text-rose-100">
                  <Glyph d="M3 7h18v10H3zM12 10.5a1.5 1.5 0 100 3 1.5 1.5 0 000-3z" className="h-5 w-5" />
                </span>
                <span className="min-w-0 flex-1 text-sm">
                  <span className="block font-medium text-white">
                    {weekPays.length} to pay · {inrShort(weekTotal)}
                  </span>
                  <span className="block text-xs text-slate-300">
                    {overduePays.length ? `${overduePays.length} overdue` : 'Next 7 days'}
                  </span>
                </span>
              </Link>
            )}

            {(overdueTasks.length > 0 || dueTodayTasks.length > 0) && (
              <ul className="mt-3 space-y-1.5">
                {[...overdueTasks, ...dueTodayTasks].slice(0, 6).map((t) => (
                  <li key={t.id}>
                    <Link href={`/tasks/${t.id}`} className="flex items-center gap-3 rounded-xl px-3 py-2 hover:bg-white/5">
                      <span className={`h-2 w-2 shrink-0 rounded-full ${t.due_date === today ? 'bg-amber-300' : 'bg-red-400'}`} aria-hidden />
                      <span className="min-w-0 flex-1 truncate text-sm text-white">{t.title}</span>
                      <span className="shrink-0 text-xs text-slate-400">{t.due_date === today ? 'Today' : shortDate(t.due_date ?? today)}</span>
                    </Link>
                  </li>
                ))}
                {overdueTasks.length + dueTodayTasks.length > 6 && (
                  <li>
                    <Link href="/work" className="block px-3 py-1 text-xs text-cyan-300 hover:underline">
                      +{overdueTasks.length + dueTodayTasks.length - 6} more in My Work
                    </Link>
                  </li>
                )}
              </ul>
            )}

            <div className="mt-5 text-[11px] font-semibold uppercase tracking-[0.2em] text-slate-400">From Claude</div>
            <ul className="mt-2 space-y-1.5">
              {WAITING.map((w) => (
                <li key={w.title} className="flex items-center gap-3 rounded-xl px-3 py-2 ring-1 ring-white/5">
                  <span className="h-2 w-2 shrink-0 rounded-full bg-violet-300" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm text-white">{w.title}</span>
                    <span className="block truncate text-xs text-slate-400">{w.ask}</span>
                  </span>
                  {w.due && <span className="shrink-0 rounded-full bg-amber-400/15 px-2 py-0.5 text-xs text-amber-200">Due {shortDate(w.due)}</span>}
                </li>
              ))}
            </ul>
            <p className="mt-4 text-[11px] text-slate-500">
              Payments and your tasks are live. The Claude list is kept by hand, as of {snap.date}, {snap.time}.
            </p>
          </section>

          {/* Schedule */}
          <section id="schedule" className="rounded-3xl bg-white/[0.03] p-5 ring-1 ring-white/10 lg:col-span-3">
            <div className="flex items-baseline justify-between gap-3">
              <h2 className="text-xs font-semibold uppercase tracking-[0.25em] text-cyan-200/90">Every day</h2>
              <span className="text-[11px] text-slate-500">IST · last run</span>
            </div>
            <ul className="mt-4 space-y-1.5">
              {daily.map((c) => (
                <CheckRow key={c.name} c={c} today={today} />
              ))}
            </ul>

            <h2 className="mt-6 text-xs font-semibold uppercase tracking-[0.25em] text-violet-200/90">Weekly and monthly</h2>
            <ul className="mt-3 space-y-1.5">
              {later.map((c) => (
                <CheckRow key={c.name} c={c} today={today} />
              ))}
            </ul>

            <details className="mt-5">
              <summary className="cursor-pointer text-xs text-slate-400 hover:text-slate-200">Switched off ({off.length})</summary>
              <ul className="mt-3 space-y-1.5">
                {off.map((c) => (
                  <CheckRow key={c.name} c={c} today={today} />
                ))}
              </ul>
            </details>

            <p className="mt-4 text-[11px] text-slate-500">
              These checks run in Claude, which this app can&rsquo;t read, so times and last runs are kept by hand, as of {snap.date}, {snap.time}.
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
