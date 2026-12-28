import Link from 'next/link';
import type { ReactNode } from 'react';
import { requireAdmin } from '@/lib/session';
import { createClient } from '@/lib/supabase/server';
import { inrShort, plusDays, todayIn } from '@/lib/finance';
import { calendarEvents, type CalEvent, type CalendarResult } from '@/lib/google-calendar';
import type { TaskRow } from '@/lib/types';
import { Icon } from '@/components/sidebar';
import { loadBalances } from '../finance/data';
import { CHECKS, LAUNCHES, SNAPSHOT_AT, WAITING, type Check, type Hue } from './data';
import { nextRun, runState, type RunState } from './schedule';

export const metadata = { title: 'Control Center' };
export const maxDuration = 30;

const TZ = 'Asia/Kolkata';

/** Shortcut tiles: one quiet tint per module, so the grid scans by colour without gradients. */
const TINT: Record<Hue, string> = {
  gold: 'bg-amber-50 text-amber-700 ring-amber-100',
  violet: 'bg-violet-50 text-violet-700 ring-violet-100',
  teal: 'bg-teal-50 text-teal-700 ring-teal-100',
  rose: 'bg-rose-50 text-rose-700 ring-rose-100',
  sky: 'bg-sky-50 text-sky-700 ring-sky-100',
  amber: 'bg-orange-50 text-orange-700 ring-orange-100',
  emerald: 'bg-emerald-50 text-emerald-700 ring-emerald-100',
  fuchsia: 'bg-fuchsia-50 text-fuchsia-700 ring-fuchsia-100',
};

const fmt = (opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-IN', { timeZone: TZ, ...opts });
const dayMonth = fmt({ day: 'numeric', month: 'short' });
const clock = (d: Date) => fmt({ hour: 'numeric', minute: '2-digit', hour12: true }).format(d).toUpperCase().replace(' ', ' ');
const weekdayShort = fmt({ weekday: 'short' });

function shortDate(d: string): string {
  return new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', day: 'numeric', month: 'short' }).format(new Date(`${d}T00:00:00Z`));
}

/** "Today 7:34 PM", "Tomorrow 6:52 AM", "Mon 9:45 AM", "1 Jan 9:34 AM". */
function relDay(d: Date, today: string): string {
  const date = todayIn(TZ, d);
  const label = date === today ? 'Today' : date === plusDays(today, 1) ? 'Tomorrow' : date < plusDays(today, 7) ? weekdayShort.format(d) : dayMonth.format(d);
  return `${label} ${clock(d)}`;
}

function greeting(now: Date): string {
  const h = Number(fmt({ hour: 'numeric', hour12: false }).format(now));
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

function Kpi({ label, value, sub, href, tone = 'neutral', external }: { label: string; value: ReactNode; sub?: ReactNode; href: string; tone?: 'neutral' | 'red' | 'amber' | 'green'; external?: boolean }) {
  const dot = { neutral: 'bg-white/40', red: 'bg-red-400', amber: 'bg-amber-300', green: 'bg-emerald-400' }[tone];
  const cls = 'group flex min-w-0 flex-col rounded-lg bg-white/[0.06] px-3.5 py-3 ring-1 ring-white/10 transition hover:bg-white/[0.1] hover:ring-white/25';
  const inner = (
    <>
      <span className="flex items-center gap-1.5 text-[12px] font-medium text-white/60">
        <span className={`h-1.5 w-1.5 rounded-full ${dot}`} aria-hidden />
        <span className="truncate">{label}</span>
        <Icon d="M9 6l6 6-6 6" className="ml-auto h-3.5 w-3.5 text-white/30 transition group-hover:text-white/70" />
      </span>
      <span className="mt-1.5 truncate text-[24px] font-semibold leading-none tracking-tight text-white tabular-nums">{value}</span>
      {sub && <span className="mt-1.5 truncate text-[12px] text-white/55">{sub}</span>}
    </>
  );
  return external ? (
    <a href={href} className={cls}>
      {inner}
    </a>
  ) : (
    <Link href={href} className={cls}>
      {inner}
    </Link>
  );
}

const RUN: Record<RunState, { label: string; cls: string; dot: string }> = {
  ran: { label: 'Ran today', cls: 'text-green-700 bg-green-50', dot: 'bg-green-600' },
  missed: { label: 'No run recorded', cls: 'text-amber-800 bg-amber-50', dot: 'bg-amber-500' },
  later: { label: 'Later today', cls: 'text-sky-700 bg-sky-50', dot: 'bg-sky-500' },
  scheduled: { label: 'Scheduled', cls: 'text-slate-600 bg-slate-100', dot: 'bg-slate-400' },
  unknown: { label: 'Not checked yet', cls: 'text-slate-600 bg-slate-100', dot: 'bg-slate-400' },
  off: { label: 'Off', cls: 'text-slate-500 bg-slate-100', dot: 'bg-slate-300' },
};

function CheckRow({ c, today, snap, now }: { c: Check; today: string; snap: Date; now: Date }) {
  const state = runState(c, snap, now);
  const s = RUN[state];
  const next = nextRun(c, now);
  const last = c.lastRun ? new Date(c.lastRun) : null;
  return (
    <tr className={state === 'off' ? 'text-slate-500' : ''}>
      <td>
        <div className="flex items-center gap-2">
          <span className="font-medium text-slate-900">{c.name}</span>
          {c.href && (
            <a href={c.href} target="_blank" rel="noopener noreferrer" className="text-slate-400 hover:text-navy-700" aria-label={`Open the result of ${c.name}`}>
              <Icon d="M7 17L17 7M9 7h8v8" className="h-3.5 w-3.5" />
            </a>
          )}
        </div>
        <div className="text-xs text-ink-3">{c.what}</div>
      </td>
      <td className="hidden whitespace-nowrap text-slate-600 md:table-cell">{c.when}</td>
      <td className="whitespace-nowrap">
        <span className={`inline-flex h-[22px] items-center gap-1.5 rounded-md px-1.5 text-xs font-medium ${s.cls}`}>
          <span className={`h-1.5 w-1.5 rounded-full ${s.dot}`} aria-hidden />
          {state === 'off' && c.offNote ? c.offNote : s.label}
        </span>
      </td>
      <td className="whitespace-nowrap tabular-nums text-slate-600">{last ? relDay(last, today) : <span className="text-slate-400">Never</span>}</td>
      <td className="hidden whitespace-nowrap tabular-nums text-slate-600 sm:table-cell">{next ? relDay(next, today) : <span className="text-slate-400">—</span>}</td>
      <td className="hidden text-xs text-slate-400 lg:table-cell">Not recorded</td>
    </tr>
  );
}

function eventTime(e: CalEvent): string {
  if (e.allDay) return 'All day';
  return clock(new Date(e.start));
}

function CalendarPanel({ cal, today }: { cal: CalendarResult; today: string }) {
  let body: ReactNode;
  if (cal.state === 'ok') {
    const todays = cal.events.filter((e) => (e.allDay ? e.start.slice(0, 10) : todayIn(TZ, new Date(e.start))) === today);
    const tomorrow = cal.events.filter((e) => (e.allDay ? e.start.slice(0, 10) : todayIn(TZ, new Date(e.start))) === plusDays(today, 1));
    const now = Date.now();
    const list = (items: CalEvent[]) => (
      <ul className="space-y-1">
        {items.map((e) => {
          const done = !e.allDay && Date.parse(e.end) < now;
          const live = !e.allDay && Date.parse(e.start) <= now && Date.parse(e.end) >= now;
          return (
            <li key={e.id}>
              <a
                href={e.htmlLink ?? undefined}
                target="_blank"
                rel="noopener noreferrer"
                className={`flex items-start gap-3 rounded-md px-2 py-1.5 hover:bg-subtle ${done ? 'opacity-55' : ''}`}
              >
                <span className="w-16 shrink-0 pt-px text-xs tabular-nums text-ink-3">{eventTime(e)}</span>
                <span className={`mt-1 h-3.5 w-[3px] shrink-0 rounded-full ${live ? 'bg-green-600' : e.response === 'declined' ? 'bg-slate-300' : 'bg-navy-600'}`} aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className={`block truncate text-[13.5px] ${e.response === 'declined' ? 'text-slate-400 line-through' : 'text-slate-900'}`}>{e.title}</span>
                  {(e.location || e.meetLink) && <span className="block truncate text-xs text-ink-3">{e.meetLink ? 'Google Meet' : e.location}</span>}
                </span>
                {live && <span className="shrink-0 rounded-md bg-green-50 px-1.5 text-[11px] font-medium leading-5 text-green-700">Now</span>}
              </a>
            </li>
          );
        })}
      </ul>
    );
    body = (
      <>
        {todays.length ? list(todays) : <p className="px-2 py-3 text-sm text-ink-3">Nothing else on your calendar today.</p>}
        {tomorrow.length > 0 && (
          <>
            <div className="eyebrow mt-3 px-2 pb-1">Tomorrow</div>
            {list(tomorrow.slice(0, 4))}
            {tomorrow.length > 4 && <p className="px-2 pt-1 text-xs text-ink-3">{tomorrow.length - 4} more tomorrow</p>}
          </>
        )}
        <p className="mt-3 px-2 text-[11px] text-slate-400">{cal.email} · read-only</p>
      </>
    );
  } else {
    const msg: Record<Exclude<CalendarResult['state'], 'ok'>, ReactNode> = {
      not_set_up: 'Google sign-in is not set up on the server yet.',
      no_mailbox: (
        <>
          Connect Google in <Link href="/finance/gmail" className="link">Finance → Bank emails</Link> to see your calendar here.
        </>
      ),
      needs_permission: (
        <>
          Google hasn&rsquo;t allowed calendar access yet. Open <Link href="/finance/gmail" className="link">Finance → Bank emails</Link> and press <strong>Reconnect Google</strong> with {('email' in cal && cal.email) || 'the same account'}, then tick calendar access.
        </>
      ),
      error: 'message' in cal ? cal.message : 'Google Calendar did not answer.',
    };
    body = <p className="px-2 py-2 text-[13.5px] text-slate-600">{msg[cal.state]}</p>;
  }
  return (
    <section id="calendar" className="panel">
      <header className="panel-head">
        <h2 className="panel-title">Today&rsquo;s calendar</h2>
        <a href="https://calendar.google.com" target="_blank" rel="noopener noreferrer" className="text-xs font-medium text-navy-700 hover:underline">
          Open Google Calendar
        </a>
      </header>
      <div className="p-2">{body}</div>
    </section>
  );
}

export default async function ControlCenter() {
  const me = await requireAdmin();
  const supabase = await createClient();
  const now = new Date();
  const today = todayIn(TZ, now);
  const week = plusDays(today, 7);
  const snap = new Date(SNAPSHOT_AT);
  // Today and tomorrow, IST.
  const calFrom = new Date(Date.parse(`${today}T00:00:00+05:30`));
  const calTo = new Date(calFrom.getTime() + 2 * 86_400_000);

  const [{ data: taskData, error: taskErr }, { data: payData, error: payErr }, cash, cal] = await Promise.all([
    supabase
      .from('task_board')
      .select('id, task_code, title, due_date, status, days_left, priority')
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
    loadBalances(supabase).catch(() => null),
    calendarEvents(me.memberId, calFrom, calTo).catch((): CalendarResult => ({ state: 'error', message: 'Google Calendar did not answer.' })),
  ]);

  const tasks = (taskData ?? []) as Pick<TaskRow, 'id' | 'task_code' | 'title' | 'due_date' | 'status' | 'days_left' | 'priority'>[];
  const overdueTasks = tasks.filter((t) => (t.due_date ?? today) < today);
  const dueTodayTasks = tasks.filter((t) => t.due_date === today);

  type Pay = { id: string; title: string; payee: string | null; amount_paise: number | string; paid_paise: number | string; due_date: string; state: string };
  const pays = ((payData ?? []) as Pay[]).map((p) => ({ ...p, left: Number(p.amount_paise) - Number(p.paid_paise) })).filter((p) => p.left > 0);
  const overduePays = pays.filter((p) => p.due_date < today);
  const weekPays = pays.filter((p) => p.due_date >= today);
  const weekTotal = weekPays.reduce((s, p) => s + p.left, 0);
  const overdueTotal = overduePays.reduce((s, p) => s + p.left, 0);

  const daily = CHECKS.filter((c) => c.cadence === 'daily').sort((a, b) => a.at - b.at);
  const later = CHECKS.filter((c) => c.cadence === 'weekly' || c.cadence === 'monthly');
  const off = CHECKS.filter((c) => c.cadence === 'off');
  const dueToday = daily.filter((c) => runState(c, snap, now) !== 'scheduled');
  const ranToday = dueToday.filter((c) => runState(c, snap, now) === 'ran').length;
  const missed = [...daily, ...later].filter((c) => runState(c, snap, now) === 'missed').length;
  const needCount = overdueTasks.length + dueTodayTasks.length + overduePays.length + weekPays.length + WAITING.length;
  const meetingsLeft = cal.state === 'ok' ? cal.events.filter((e) => !e.allDay && todayIn(TZ, new Date(e.start)) === today && Date.parse(e.end) > now.getTime()).length : null;

  const actionPays = [...overduePays, ...weekPays];
  const actionTasks = [...overdueTasks, ...dueTodayTasks];

  return (
    <div className="space-y-5">
      {/* Command bar: the day at a glance. Distinct from My Dashboard by its dark surface. */}
      <section className="overflow-hidden rounded-[var(--radius-card)] bg-navy-950 text-white shadow-[var(--shadow-card)]">
        <div className="flex flex-wrap items-end justify-between gap-3 px-5 pb-4 pt-5 sm:px-6">
          <div className="min-w-0">
            <div className="eyebrow text-white/45">Control Center</div>
            <h1 className="mt-1 text-[22px] font-semibold leading-7 tracking-[-0.01em]">
              {greeting(now)}, {me.name.split(' ')[0]}
            </h1>
            <p className="mt-0.5 text-[13.5px] text-white/60">
              {fmt({ weekday: 'long', day: 'numeric', month: 'long' }).format(now)} ·{' '}
              {needCount ? `${needCount} thing${needCount === 1 ? '' : 's'} need you` : 'Nothing needs you right now'}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link href="/tasks/new" className="btn-sm btn inline-flex bg-white text-navy-900 hover:bg-white/90">
              <Icon d="M12 5v14M5 12h14" className="h-4 w-4" /> New task
            </Link>
            <Link href="/finance/payables/new" className="btn-sm btn inline-flex bg-white/10 text-white ring-1 ring-white/15 hover:bg-white/15">
              Add a payment
            </Link>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2 px-3 pb-3 sm:grid-cols-3 sm:px-4 sm:pb-4 lg:grid-cols-6">
          <Kpi label="Need you" value={needCount} sub={WAITING.length ? `${WAITING.length} from Claude` : 'All clear'} href="#needs-you" tone={needCount ? 'amber' : 'green'} />
          <Kpi
            label="Overdue tasks"
            value={overdueTasks.length}
            sub={dueTodayTasks.length ? `${dueTodayTasks.length} due today` : 'None due today'}
            href="/tasks?scope=mine&due=overdue"
            tone={overdueTasks.length ? 'red' : 'green'}
          />
          <Kpi
            label="To pay in 7 days"
            value={inrShort(weekTotal)}
            sub={`${weekPays.length} payment${weekPays.length === 1 ? '' : 's'}`}
            href="/finance/payables?status=upcoming"
            tone={weekPays.length ? 'amber' : 'neutral'}
          />
          <Kpi
            label="Overdue payments"
            value={overduePays.length}
            sub={overduePays.length ? inrShort(overdueTotal) : 'None overdue'}
            href="/finance/payables?status=overdue"
            tone={overduePays.length ? 'red' : 'green'}
          />
          <Kpi label="Cash available" value={cash ? inrShort(cash.available) : '—'} sub={cash ? `${cash.accounts.length} bank${cash.accounts.length === 1 ? '' : 's'}` : 'Could not load'} href="/finance" />
          <Kpi
            label="Checks ran today"
            value={`${ranToday} of ${dueToday.length}`}
            sub={missed ? `${missed} with no run recorded` : meetingsLeft !== null ? `${meetingsLeft} meeting${meetingsLeft === 1 ? '' : 's'} left today` : 'Every day schedule'}
            href="#everyday"
            tone={missed ? 'amber' : ranToday === dueToday.length ? 'green' : 'neutral'}
          />
        </div>
      </section>

      <div className="grid gap-5 lg:grid-cols-3">
        {/* Needs you: every row opens its record. */}
        <section id="needs-you" className="panel scroll-mt-20 lg:col-span-2">
          <header className="panel-head">
            <div>
              <h2 className="panel-title">Needs you</h2>
              <p className="mt-0.5 text-xs text-ink-3">Payments and your tasks, live from the app</p>
            </div>
            <span className="rounded-md bg-subtle px-1.5 text-xs font-medium leading-5 text-slate-600 ring-1 ring-line tabular-nums">{actionPays.length + actionTasks.length}</span>
          </header>
          {payErr || taskErr ? (
            <p className="px-4 py-3 text-sm text-red-700">Part of this list could not load. Refresh to try again.</p>
          ) : actionPays.length + actionTasks.length === 0 ? (
            <div className="px-4 py-10 text-center">
              <p className="font-medium text-slate-900">You&rsquo;re clear</p>
              <p className="mt-1 text-sm text-ink-3">No payments due this week and no tasks due today or overdue.</p>
            </div>
          ) : (
            <div className="divide-y divide-line">
              {actionPays.length > 0 && (
                <div className="py-2">
                  <div className="eyebrow flex items-center justify-between px-4 pb-1 pt-1">
                    <span>Payments · next 7 days</span>
                    <Link href="/finance/payables?status=open" className="normal-case tracking-normal text-navy-700 hover:underline">
                      All payments
                    </Link>
                  </div>
                  <ul>
                    {actionPays.slice(0, 8).map((p) => {
                      const late = p.due_date < today;
                      return (
                        <li key={p.id}>
                          <Link href={`/finance/payables/${p.id}`} className="flex items-center gap-3 px-4 py-2 hover:bg-subtle">
                            <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md ${late ? 'bg-red-50 text-red-600' : 'bg-amber-50 text-amber-700'}`}>
                              <Icon d="M3 7h18v10H3zM12 10.5a1.5 1.5 0 100 3 1.5 1.5 0 000-3z" className="h-4 w-4" />
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-[13.5px] font-medium text-slate-900">{p.title}</span>
                              {p.payee && <span className="block truncate text-xs text-ink-3">{p.payee}</span>}
                            </span>
                            <span className="shrink-0 text-right">
                              <span className="block text-[13.5px] font-medium tabular-nums text-slate-900">{inrShort(p.left)}</span>
                              <span className={`block text-xs ${late ? 'font-medium text-red-700' : 'text-ink-3'}`}>
                                {late ? `Overdue · ${shortDate(p.due_date)}` : p.due_date === today ? 'Due today' : `Due ${shortDate(p.due_date)}`}
                              </span>
                            </span>
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                  {actionPays.length > 8 && (
                    <Link href="/finance/payables?status=open" className="block px-4 pb-1 pt-1.5 text-xs font-medium text-navy-700 hover:underline">
                      {actionPays.length - 8} more payments
                    </Link>
                  )}
                </div>
              )}
              {actionTasks.length > 0 && (
                <div className="py-2">
                  <div className="eyebrow flex items-center justify-between px-4 pb-1 pt-1">
                    <span>Your tasks · due today or overdue</span>
                    <Link href="/work" className="normal-case tracking-normal text-navy-700 hover:underline">
                      My Work
                    </Link>
                  </div>
                  <ul>
                    {actionTasks.slice(0, 8).map((t) => {
                      const late = (t.due_date ?? today) < today;
                      return (
                        <li key={t.id}>
                          <Link href={`/tasks/${t.id}`} className="flex items-center gap-3 px-4 py-2 hover:bg-subtle">
                            <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md ${late ? 'bg-red-50 text-red-600' : 'bg-amber-50 text-amber-700'}`}>
                              <Icon d="M9 11l3 3 8-8M20 12v6a2 2 0 01-2 2H6a2 2 0 01-2-2V6a2 2 0 012-2h9" className="h-4 w-4" />
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-[13.5px] font-medium text-slate-900">{t.title}</span>
                              <span className="block truncate text-xs text-ink-3">
                                {t.task_code} · {t.status}
                              </span>
                            </span>
                            <span className={`shrink-0 text-xs ${late ? 'font-medium text-red-700' : 'text-amber-700'}`}>{late ? `Overdue · ${shortDate(t.due_date ?? today)}` : 'Due today'}</span>
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                  {actionTasks.length > 8 && (
                    <Link href="/tasks?scope=mine&due=overdue" className="block px-4 pb-1 pt-1.5 text-xs font-medium text-navy-700 hover:underline">
                      {actionTasks.length - 8} more tasks
                    </Link>
                  )}
                </div>
              )}
            </div>
          )}
        </section>

        <div className="space-y-5">
          <CalendarPanel cal={cal} today={today} />

          {/* From Claude: AI-produced items, kept visibly apart from the app's own records. */}
          <section className="panel border-violet-200">
            <header className="panel-head border-violet-100 bg-violet-50/60">
              <div className="flex items-center gap-2">
                <span className="inline-flex h-5 items-center gap-1 rounded-md bg-violet-600 px-1.5 text-[11px] font-semibold text-white">
                  <Icon d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5L18 18M6 18l2.5-2.5M15.5 8.5L18 6" className="h-3 w-3" />
                  AI
                </span>
                <h2 className="panel-title">From Claude</h2>
              </div>
              <span className="text-[11px] text-violet-700/70">
                as of {dayMonth.format(snap)}, {clock(snap)}
              </span>
            </header>
            <ul className="divide-y divide-violet-100/70">
              {WAITING.map((w) => (
                <li key={w.title} className="flex items-start gap-3 px-4 py-2.5">
                  <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-violet-500" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[13.5px] font-medium text-slate-900">{w.title}</span>
                    <span className="block text-xs text-ink-3">{w.ask}</span>
                  </span>
                  {w.due && <span className="shrink-0 rounded-md bg-amber-50 px-1.5 text-[11px] font-medium leading-5 text-amber-800">Due {shortDate(w.due)}</span>}
                </li>
              ))}
            </ul>
            <p className="border-t border-violet-100 px-4 py-2.5 text-[11.5px] text-ink-3">These wait on you in Claude&rsquo;s Tasks list, which this app can&rsquo;t read, so they are copied in by hand. Open them in Claude.</p>
          </section>
        </div>
      </div>

      {/* Every day: recurring automations with status, last and next run. */}
      <section id="everyday" className="panel scroll-mt-20">
        <header className="panel-head">
          <div>
            <h2 className="panel-title">Every day</h2>
            <p className="mt-0.5 text-xs text-ink-3">Scheduled checks that run in Claude · times in IST</p>
          </div>
          <span className="text-xs text-ink-3 tabular-nums">
            {ranToday} of {dueToday.length} ran today
          </span>
        </header>
        <div className="overflow-x-auto">
          <table className="sheet">
            <thead>
              <tr>
                <th>Check</th>
                <th className="hidden md:table-cell">Runs</th>
                <th>Status</th>
                <th>Last run</th>
                <th className="hidden sm:table-cell">Next run</th>
                <th className="hidden lg:table-cell">Errors</th>
              </tr>
            </thead>
            <tbody>
              {daily.map((c) => (
                <CheckRow key={c.name} c={c} today={today} snap={snap} now={now} />
              ))}
              <tr>
                <td colSpan={6} className="!bg-subtle !py-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-400">
                  Weekly and monthly
                </td>
              </tr>
              {later.map((c) => (
                <CheckRow key={c.name} c={c} today={today} snap={snap} now={now} />
              ))}
            </tbody>
          </table>
        </div>
        <details className="border-t border-line">
          <summary className="cursor-pointer px-4 py-2.5 text-[13px] text-ink-3 hover:text-slate-900">Switched off ({off.length})</summary>
          <div className="overflow-x-auto">
            <table className="sheet">
              <tbody>
                {off.map((c) => (
                  <CheckRow key={c.name} c={c} today={today} snap={snap} now={now} />
                ))}
              </tbody>
            </table>
          </div>
        </details>
        <p className="border-t border-line px-4 py-2.5 text-[11.5px] text-ink-3">
          These run in Claude, which this app can&rsquo;t read. Last runs are copied in by hand ({dayMonth.format(snap)}, {clock(snap)}), so runs after that show as &ldquo;Not checked yet&rdquo;. Errors aren&rsquo;t recorded here.
        </p>
      </section>

      {/* Shortcuts last: priorities above, navigation below. */}
      <section aria-labelledby="modules-title">
        <h2 id="modules-title" className="mb-3 text-[15px] font-semibold text-slate-900">
          Your pages
        </h2>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-8">
          {LAUNCHES.map((l) => {
            const inner = (
              <>
                <span className={`flex h-9 w-9 items-center justify-center rounded-lg ring-1 ${TINT[l.hue]}`}>
                  <Icon d={l.icon} className="h-[18px] w-[18px]" />
                </span>
                <span className="mt-2.5 block truncate text-[13.5px] font-medium text-slate-900">{l.label}</span>
                <span className="block truncate text-xs text-ink-3">{l.hint}</span>
                {l.external && <Icon d="M7 17L17 7M9 7h8v8" className="absolute right-3 top-3 h-3.5 w-3.5 text-slate-300 transition group-hover:text-slate-500" />}
              </>
            );
            const cls = 'card group relative block p-3.5 transition hover:-translate-y-px hover:border-line-strong';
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
        </div>
      </section>
    </div>
  );
}
