import Link from 'next/link';
import { requireMe } from '@/lib/session';
import { createClient } from '@/lib/supabase/server';
import { addDays, dayParts, fmtDate, friendlyError } from '@/lib/format';
import { hm, localDateOf, todayIn, weekStart, type TimeEntryRow, type WorkTaskRow } from '@/lib/work';
import { EmptyState, Notice, PageHeader } from '@/components/ui';
import { LocalTime } from '@/components/local-time';
import { QuickLog, RunningTimer } from './quick-log';
import { WorkCard } from './parts';
import { TimeEntryItem } from './task-sections';
import { CloseTick } from '@/components/close-tick';

export const metadata = { title: 'My Work' };

const TABS = [
  { key: 'tasks', label: 'My Tasks' },
  { key: 'logs', label: 'My Work Logs' },
  { key: 'review', label: 'Awaiting My Review' },
  { key: 'sent', label: 'Sent for Review' },
] as const;
type Tab = (typeof TABS)[number]['key'];

const due = (t: WorkTaskRow) => t.due_date ?? '9999-12-31';

export default async function MyWork({ searchParams }: { searchParams: Promise<{ tab?: string; created?: string }> }) {
  const sp = await searchParams;
  const tab: Tab = (TABS.find((t) => t.key === sp.tab)?.key ?? 'tasks') as Tab;
  const me = await requireMe();
  const supabase = await createClient();
  const today = todayIn(me.timezone);
  const monday = weekStart(today);
  const from = addDays(today, -13) < monday ? addDays(today, -13) : monday;

  const [mineRes, entriesRes, sentRes, doneRes, projectsRes] = await Promise.all([
    supabase.from('work_task_board').select('*').eq('owner_id', me.memberId).is('archived_at', null).or('status.neq.Done,stage.eq.Completed').limit(300),
    supabase.from('time_entry_board').select('*').eq('member_id', me.memberId).gte('work_date', from).order('work_date', { ascending: false }).order('created_at', { ascending: false }).limit(500),
    supabase.from('task_handovers').select('task_id, created_at').eq('from_member_id', me.memberId).eq('action', 'submitted').gte('created_at', new Date(Date.now() - 45 * 864e5).toISOString()).order('created_at', { ascending: false }).limit(200),
    supabase.from('task_handovers').select('task_id, created_at').eq('actor_id', me.memberId).eq('action', 'completed').gte('created_at', new Date(Date.now() - 8 * 864e5).toISOString()),
    supabase.from('work_projects').select('id, name').eq('is_active', true).order('name'),
  ]);
  const error = mineRes.error ?? entriesRes.error ?? sentRes.error;

  const mine = (mineRes.data ?? []) as WorkTaskRow[];
  const awaitingReview = mine.filter((t) => t.stage === 'In Review').sort((a, b) => (a.stage_changed_at ?? '').localeCompare(b.stage_changed_at ?? ''));
  const myTasks = mine.filter((t) => t.stage !== 'In Review');
  const inProgress = myTasks.filter((t) => t.stage === 'In Progress').sort((a, b) => due(a).localeCompare(due(b)));
  const toStart = myTasks.filter((t) => ['Created', 'Approved', 'Changes Requested'].includes(t.stage)).sort((a, b) => due(a).localeCompare(due(b)));
  const toClose = myTasks.filter((t) => t.stage === 'Completed');

  const sentIds = [...new Set((sentRes.data ?? []).map((h) => h.task_id as string))];
  const sentTasks = sentIds.length
    ? (((await supabase.from('work_task_board').select('*').in('id', sentIds)).data ?? []) as WorkTaskRow[])
    : [];
  const sentPending = sentTasks.filter((t) => t.stage === 'In Review' && t.review_requested_by === me.memberId);
  const sentOther = sentTasks.filter((t) => !sentPending.includes(t));

  const entries = (entriesRes.data ?? []) as TimeEntryRow[];
  const running = entries.find((e) => e.is_running) ?? null;
  const live = entries.filter((e) => !e.voided_at && !e.is_running);
  const todayMin = live.filter((e) => e.work_date === today).reduce((s, e) => s + e.minutes, 0);
  const weekMin = live.filter((e) => e.work_date >= monday).reduce((s, e) => s + e.minutes, 0);
  const completedWeek = new Set((doneRes.data ?? []).filter((h) => localDateOf(h.created_at, me.timezone) >= monday).map((h) => h.task_id)).size;

  const tabCount: Record<Tab, number> = { tasks: myTasks.length, logs: live.filter((e) => e.work_date === today).length, review: awaitingReview.length, sent: sentPending.length };
  const projects = (projectsRes.data ?? []).map((p) => ({ id: p.id as string, label: p.name as string }));
  const taskOptions = [...inProgress, ...toStart].map((t) => ({ id: t.id, label: `${t.task_code} ${t.title}` }));

  const stats = [
    { label: 'Hours today', value: hm(todayMin) },
    { label: 'Hours this week', value: hm(weekMin) },
    { label: 'Completed this week', value: completedWeek },
    { label: 'In progress', value: inProgress.length },
    { label: 'Pending reviews', value: awaitingReview.length, warn: awaitingReview.length > 0 },
  ];

  return (
    <>
      {sp.created && <Notice>Created {sp.created} tasks, one for each person.</Notice>}
      <PageHeader
        title="My Work"
        subtitle="Log what you worked on, track your tasks and hand them over for review."
        actions={
          <>
            <Link href="/work/new" className="btn-primary">{me.isManager ? 'Assign task' : 'New task'}</Link>
            {me.isManager && <Link href="/work/team" className="btn-secondary">Team work</Link>}
          </>
        }
      />
      {error && <Notice tone="error">Could not load everything: {friendlyError(error.message)}</Notice>}

      <div className="mb-5 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
        {stats.map((s) => (
          <div key={s.label} className="card fade-up px-4 py-3">
            <div className="text-[12.5px] font-medium text-slate-500">{s.label}</div>
            <div className={`mt-1 text-2xl font-semibold tabular-nums tracking-tight ${s.warn ? 'text-violet-700' : 'text-slate-900'}`}>{s.value}</div>
          </div>
        ))}
      </div>

      {running && (
        <div className="mb-4">
          <RunningTimer title={running.title} startedAt={running.started_at!} taskHref={running.task_id ? `/tasks/${running.task_id}` : null} />
        </div>
      )}

      <section className="card mb-6 p-4 sm:p-5">
        <h2 className="mb-3 text-[15px] font-semibold text-slate-900">Quick log</h2>
        <QuickLog today={today} projects={projects} tasks={taskOptions} timerRunning={!!running} />
      </section>

      <nav className="mb-4 flex gap-1 overflow-x-auto border-b border-line" aria-label="My Work sections">
        {TABS.map((t) => {
          const on = t.key === tab;
          return (
            <Link
              key={t.key}
              href={`/work?tab=${t.key}`}
              scroll={false}
              aria-current={on ? 'page' : undefined}
              className={`relative -mb-px flex items-center gap-1.5 whitespace-nowrap border-b-2 px-3 py-2.5 text-sm transition-colors ${
                on ? 'border-navy-800 font-semibold text-slate-900' : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              {t.label}
              {tabCount[t.key] > 0 && (
                <span className={`rounded-full px-1.5 text-[11px] font-semibold tabular-nums ${t.key === 'review' ? 'bg-violet-600 text-white' : 'bg-slate-100 text-slate-600'}`}>{tabCount[t.key]}</span>
              )}
            </Link>
          );
        })}
      </nav>

      <div key={tab} className="fade-up">
        {tab === 'tasks' && (
          <div className="space-y-6">
            {myTasks.length === 0 && <EmptyState title="Nothing on your plate" body="Tasks assigned to you, and tasks sent back to you after review, appear here." />}
            <Group title="In progress" rows={inProgress} meId={me.memberId} />
            <Group title="Ready to start" rows={toStart} meId={me.memberId} hint={(t) => (t.stage === 'Changes Requested' ? <span className="font-medium text-amber-700">Changes requested</span> : t.stage === 'Approved' ? <span className="font-medium text-teal-700">Approved, your turn</span> : null)} />
            <Group title="Completed, waiting to be closed" rows={toClose} meId={me.memberId} closable />
          </div>
        )}

        {tab === 'review' &&
          (awaitingReview.length ? (
            <div className="grid gap-3 md:grid-cols-2">
              {awaitingReview.map((t) => (
                <WorkCard key={t.id} t={t} meId={me.memberId} hint={<span>From <span className="font-medium text-slate-700">{t.review_requested_by_name}</span> · waiting since <LocalTime iso={t.stage_changed_at} mode="relative" /></span>} />
              ))}
            </div>
          ) : (
            <EmptyState title="No reviews waiting" body="When someone sends you a task to review, it appears here." />
          ))}

        {tab === 'sent' && (
          <div className="space-y-6">
            {sentTasks.length === 0 && <EmptyState title="Nothing sent for review" body="Open a task and press Submit for review to hand it to someone." />}
            {sentPending.length > 0 && (
              <section>
                <h3 className="mb-2 text-sm font-semibold text-slate-700">Waiting for feedback</h3>
                <div className="grid gap-3 md:grid-cols-2">
                  {sentPending.map((t) => (
                    <WorkCard key={t.id} t={t} meId={me.memberId} hint={<span>Reviewer: <span className="font-medium text-violet-700">{t.owner_name}</span> · since <LocalTime iso={t.stage_changed_at} mode="relative" /></span>} />
                  ))}
                </div>
              </section>
            )}
            {sentOther.length > 0 && (
              <section>
                <h3 className="mb-2 text-sm font-semibold text-slate-700">Reviewed</h3>
                <div className="grid gap-3 md:grid-cols-2">
                  {sentOther.map((t) => <WorkCard key={t.id} t={t} meId={me.memberId} />)}
                </div>
              </section>
            )}
          </div>
        )}

        {tab === 'logs' && <Logs entries={entries} live={live} today={today} monday={monday} meId={me.memberId} />}
      </div>
    </>
  );
}

function Group({ title, rows, meId, hint, closable }: { title: string; rows: WorkTaskRow[]; meId: string; hint?: (t: WorkTaskRow) => React.ReactNode; closable?: boolean }) {
  if (!rows.length) return null;
  return (
    <section>
      <h3 className="mb-2 text-sm font-semibold text-slate-700">{title} <span className="font-normal text-slate-400">{rows.length}</span></h3>
      <div className="grid gap-3 md:grid-cols-2">
        {rows.map((t) =>
          closable ? (
            <div key={t.id} className="flex min-w-0 flex-col gap-1.5">
              <WorkCard t={t} meId={meId} hint={hint?.(t)} />
              <div className="flex justify-end"><CloseTick id={t.id} title={t.title} /></div>
            </div>
          ) : (
            <WorkCard key={t.id} t={t} meId={meId} hint={hint?.(t)} />
          ),
        )}
      </div>
    </section>
  );
}

function Logs({ entries, live, today, monday, meId }: { entries: TimeEntryRow[]; live: TimeEntryRow[]; today: string; monday: string; meId: string }) {
  const days = Array.from({ length: 7 }, (_, i) => addDays(monday, i));
  const perDay = new Map<string, number>();
  for (const e of live) perDay.set(e.work_date, (perDay.get(e.work_date) ?? 0) + e.minutes);
  const max = Math.max(60, ...days.map((d) => perDay.get(d) ?? 0));
  const byDate = new Map<string, TimeEntryRow[]>();
  for (const e of entries) {
    if (e.is_running) continue;
    byDate.set(e.work_date, [...(byDate.get(e.work_date) ?? []), e]);
  }
  const week = days.reduce((s, d) => s + (perDay.get(d) ?? 0), 0);
  return (
    <div className="grid gap-5 lg:grid-cols-3">
      <section className="card p-5 lg:order-2">
        <div className="flex items-baseline justify-between">
          <h3 className="font-semibold text-slate-900">This week</h3>
          <span className="text-sm tabular-nums text-slate-600">{hm(week)}</span>
        </div>
        <div className="mt-4 flex h-36 items-end gap-2">
          {days.map((d, i) => {
            const m = perDay.get(d) ?? 0;
            const p = dayParts(d);
            return (
              <div key={d} className="flex flex-1 flex-col items-center gap-1" title={`${p.title}: ${hm(m)}`}>
                <span className="text-[10px] tabular-nums text-slate-500">{m ? hm(m) : ''}</span>
                <div className="flex h-24 w-full items-end">
                  <div className={`bar-grow w-full rounded-t-md ${d === today ? 'bg-navy-700' : 'bg-navy-100'}`} style={{ height: `${(m / max) * 100}%`, minHeight: m ? 3 : 0, animationDelay: `${i * 40}ms` }} />
                </div>
                <span className={`text-[11px] ${d === today ? 'font-semibold text-slate-900' : 'text-slate-500'}`}>{p.weekday}</span>
              </div>
            );
          })}
        </div>
      </section>
      <section className="lg:order-1 lg:col-span-2">
        {byDate.size === 0 && <EmptyState title="No time logged yet" body="Use Quick log above. It takes a few seconds." />}
        <div className="space-y-4">
          {[...byDate.entries()].map(([date, rows]) => {
            const total = rows.filter((r) => !r.voided_at).reduce((s, r) => s + r.minutes, 0);
            return (
              <div key={date} className="card px-4 py-2">
                <div className="flex items-baseline justify-between border-b border-line py-2">
                  <span className="text-sm font-semibold text-slate-900">{date === today ? 'Today' : dayParts(date).title}</span>
                  <span className="text-sm font-semibold tabular-nums text-slate-700">{hm(total)}</span>
                </div>
                <ul className="divide-y divide-line text-sm">
                  {rows.map((e) => (
                    <TimeEntryItem
                      key={e.id}
                      e={e}
                      canChange={e.member_id === meId && !e.is_locked}
                      today={today}
                      footer={e.task_id ? <Link href={`/tasks/${e.task_id}`} className="text-xs text-navy-700 hover:underline">{e.task_code} · open task</Link> : null}
                    />
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
        <p className="mt-3 text-xs text-slate-500">Showing the last two weeks. Entries before {fmtDate(addDays(today, -13))} are on the team view.</p>
      </section>
    </div>
  );
}
