import Link from 'next/link';
import { requireManager } from '@/lib/session';
import { createClient } from '@/lib/supabase/server';
import { addDays, dayParts, fmtDate, friendlyError, isIsoDate } from '@/lib/format';
import { PRIORITIES, PRIORITY_LABEL } from '@/lib/types';
import { HANDOVER_LABEL, STAGES, hm, localDateOf, todayIn, weekStart, type Handover, type TimeEntryRow, type WorkTaskRow } from '@/lib/work';
import { EmptyState, Notice, PageHeader } from '@/components/ui';
import { PriorityBadge } from '@/components/badges';
import { LocalTime } from '@/components/local-time';
import { StageBadge } from '../parts';
import { FilterForm } from '@/components/filters';

export const metadata = { title: 'Team Work' };

type SP = { member?: string; team?: string; project?: string; from?: string; to?: string; stage?: string; priority?: string };

function qs(base: SP, over: Partial<SP>) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries({ ...base, ...over })) if (v) p.set(k, v);
  const s = p.toString();
  return `/work/team${s ? `?${s}` : ''}`;
}

export default async function TeamWork({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const me = await requireManager();
  const supabase = await createClient();
  const today = todayIn(me.timezone);
  const from = isIsoDate(sp.from) ? sp.from : weekStart(today);
  const to = isIsoDate(sp.to) && sp.to >= from ? sp.to : today;
  const days = Math.min(62, Math.round((Date.parse(to) - Date.parse(from)) / 864e5) + 1);

  const [membersRes, teamsRes, projectsRes, mtRes, tasksRes, entriesRes, hoRes] = await Promise.all([
    supabase.from('members').select('id, name').eq('is_active', true).order('name'),
    supabase.from('teams').select('id, name').eq('is_active', true).order('name'),
    supabase.from('work_projects').select('id, name').order('name'),
    supabase.from('member_teams').select('member_id, team_id, effective_from').lte('effective_from', today).order('effective_from', { ascending: false }),
    supabase.from('work_task_board').select('*').is('archived_at', null).limit(3000),
    supabase.from('time_entry_board').select('*').gte('work_date', from).lte('work_date', to).is('voided_at', null).eq('is_running', false).limit(10000),
    supabase.from('task_handovers').select('*').gte('created_at', new Date(Date.parse(from) - 864e5).toISOString()).order('created_at').limit(5000),
  ]);
  const error = tasksRes.error ?? entriesRes.error ?? hoRes.error;
  const members = (membersRes.data ?? []) as { id: string; name: string }[];
  const teams = (teamsRes.data ?? []) as { id: string; name: string }[];
  const projects = (projectsRes.data ?? []) as { id: string; name: string }[];
  const teamOf = new Map<string, string | null>();
  for (const r of mtRes.data ?? []) if (!teamOf.has(r.member_id)) teamOf.set(r.member_id, r.team_id);

  const inPeople = (id: string | null) => !!id && (!sp.member || sp.member === id) && (!sp.team || teamOf.get(id) === sp.team);
  const people = members.filter((m) => inPeople(m.id));

  const inRange = (iso: string | null) => !!iso && (() => { const d = localDateOf(iso, me.timezone); return d >= from && d <= to; })();
  const allTasks = ((tasksRes.data ?? []) as WorkTaskRow[]).filter(
    (t) => (!sp.project || t.project_id === sp.project) && (!sp.priority || t.priority === sp.priority) && (!sp.stage || t.stage === sp.stage),
  );
  const tasks = allTasks.filter((t) => inPeople(t.owner_id));
  const entries = ((entriesRes.data ?? []) as TimeEntryRow[]).filter((e) => inPeople(e.member_id) && (!sp.project || e.project_id === sp.project));
  const handovers = ((hoRes.data ?? []) as Handover[]).filter((h) => inRange(h.created_at));

  const open = tasks.filter((t) => t.status !== 'Done');
  const created = tasks.filter((t) => inRange(t.created_at));
  const completed = allTasks.filter((t) => t.status === 'Done' && inRange(t.completed_at) && (inPeople(t.owner_id) || inPeople(t.closed_by)));
  const overdue = open.filter((t) => t.due_date && t.due_date < today);
  const inReview = open.filter((t) => t.stage === 'In Review');
  const inProgress = open.filter((t) => t.stage === 'In Progress');
  const totalMin = entries.reduce((s, e) => s + e.minutes, 0);
  const taskMin = entries.filter((e) => e.task_id).reduce((s, e) => s + e.minutes, 0);
  const completedWithTime = completed.filter((t) => t.logged_minutes > 0);
  const avgPerTask = completedWithTime.length ? Math.round(completedWithTime.reduce((s, t) => s + t.logged_minutes, 0) / completedWithTime.length) : null;

  const rows = people.map((m) => {
    const mine = entries.filter((e) => e.member_id === m.id);
    const mins = mine.reduce((s, e) => s + e.minutes, 0);
    const daysLogged = new Set(mine.map((e) => e.work_date)).size;
    return {
      ...m,
      mins,
      logMins: mine.filter((e) => !e.task_id).reduce((s, e) => s + e.minutes, 0),
      daysLogged,
      open: open.filter((t) => t.owner_id === m.id && t.stage !== 'In Review').length,
      reviewing: inReview.filter((t) => t.owner_id === m.id).length,
      overdue: overdue.filter((t) => t.owner_id === m.id).length,
      done: completed.filter((t) => (t.closed_by ?? t.owner_id) === m.id || handovers.some((h) => h.task_id === t.id && h.action === 'completed' && h.actor_id === m.id)).length,
      reviewsDone: handovers.filter((h) => h.from_member_id === m.id && (h.action === 'approved' || h.action === 'changes_requested')).length,
    };
  });
  const maxMin = Math.max(60, ...rows.map((r) => r.mins));
  const maxOpen = Math.max(1, ...rows.map((r) => r.open + r.reviewing));

  // Waiting longest: open tasks by how long they have sat with their current holder.
  const waiting = [...open]
    .filter((t) => t.stage === 'In Review' || (t.due_date && t.due_date < today))
    .sort((a, b) => (a.stage_changed_at ?? a.last_update_at).localeCompare(b.stage_changed_at ?? b.last_update_at))
    .slice(0, 12);

  const focus = sp.member ? members.find((m) => m.id === sp.member) : null;

  return (
    <>
      <PageHeader
        title="Team Work"
        subtitle="What the team is working on, how time is spent, and who has the next step. Time, delivery and workload are shown separately on purpose: hours alone do not measure output."
        actions={<Link href="/work/new" className="btn-primary">Assign task</Link>}
      />
      {error && <Notice tone="error">{friendlyError(error.message)}</Notice>}

      <FilterForm className="card mb-4 grid grid-cols-2 gap-2 p-2.5 sm:grid-cols-4 lg:grid-cols-7">
        <label className="block"><span className="label">Employee</span>
          <select name="member" defaultValue={sp.member ?? ''} className="input"><option value="">Everyone</option>{members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select>
        </label>
        <label className="block"><span className="label">Department</span>
          <select name="team" defaultValue={sp.team ?? ''} className="input"><option value="">All</option>{teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
        </label>
        <label className="block"><span className="label">Project</span>
          <select name="project" defaultValue={sp.project ?? ''} className="input"><option value="">All</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
        </label>
        <label className="block"><span className="label">From</span><input type="date" name="from" defaultValue={from} max={today} className="input" /></label>
        <label className="block"><span className="label">To</span><input type="date" name="to" defaultValue={to} max={today} className="input" /></label>
        <label className="block"><span className="label">Status</span>
          <select name="stage" defaultValue={sp.stage ?? ''} className="input"><option value="">Any</option>{STAGES.map((s) => <option key={s}>{s}</option>)}</select>
        </label>
        <label className="block"><span className="label">Priority</span>
          <select name="priority" defaultValue={sp.priority ?? ''} className="input"><option value="">Any</option>{PRIORITIES.map((p) => <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>)}</select>
        </label>
        <div className="col-span-2 flex items-end gap-2 sm:col-span-4 lg:col-span-7">
          <button className="btn-primary">Apply</button>
          <Link href="/work/team" className="btn-ghost">Reset</Link>
          <span className="ml-auto flex gap-1 text-xs">
            <Link className="btn-ghost px-2 py-1 text-xs" href={qs(sp, { from: today, to: today })}>Today</Link>
            <Link className="btn-ghost px-2 py-1 text-xs" href={qs(sp, { from: weekStart(today), to: today })}>This week</Link>
            <Link className="btn-ghost px-2 py-1 text-xs" href={qs(sp, { from: weekStart(addDays(weekStart(today), -1)), to: addDays(weekStart(today), -1) })}>Last week</Link>
            <Link className="btn-ghost px-2 py-1 text-xs" href={qs(sp, { from: addDays(today, -29), to: today })}>30 days</Link>
          </span>
        </div>
      </FilterForm>
      <p className="-mt-3 mb-4 text-xs text-slate-500">{fmtDate(from)} to {fmtDate(to)} · {days} day{days === 1 ? '' : 's'}</p>

      <div className="grid gap-4 lg:grid-cols-3">
        <Metric title="Time" items={[
          ['Team hours logged', hm(totalMin)],
          ['On tasks', hm(taskMin)],
          ['Work logs', hm(totalMin - taskMin)],
          ['Average per completed task', avgPerTask === null ? '—' : hm(avgPerTask)],
        ]} />
        <Metric title="Delivery" items={[
          ['Tasks created', created.length],
          ['Tasks completed', completed.length],
          ['Reviews done', handovers.filter((h) => (h.action === 'approved' || h.action === 'changes_requested') && inPeople(h.from_member_id)).length],
          ['Sent back for changes', handovers.filter((h) => h.action === 'changes_requested' && inPeople(h.to_member_id)).length],
        ]} />
        <Metric title="Workload now" items={[
          ['In progress', inProgress.length],
          ['Awaiting review', inReview.length, inReview.length ? 'text-violet-700' : ''],
          ['Overdue', overdue.length, overdue.length ? 'text-red-700' : ''],
          ['Open in total', open.length],
        ]} />
      </div>

      <h2 className="mb-3 mt-8 text-[15px] font-semibold text-slate-900">By employee</h2>
      {rows.length === 0 ? (
        <EmptyState title="Nobody matches these filters" />
      ) : (
        <div className="card overflow-x-auto">
          <table className="sheet">
            <thead>
              <tr><th>Employee</th><th className="w-[28%]">Hours logged</th><th>Days logged</th><th className="w-[22%]">Open work</th><th>Overdue</th><th>Completed</th><th>Reviews done</th><th /></tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.id}>
                  <td className="font-medium text-slate-900">{r.name}</td>
                  <td>
                    <div className="flex items-center gap-2">
                      <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100">
                        <div className="bar-grow-x h-full rounded-full bg-navy-700" style={{ width: `${(r.mins / maxMin) * 100}%`, animationDelay: `${i * 40}ms` }} />
                      </div>
                      <span className="w-16 text-right tabular-nums">{hm(r.mins)}</span>
                    </div>
                  </td>
                  <td className="tabular-nums">{r.daysLogged}</td>
                  <td>
                    <div className="flex items-center gap-2">
                      <div className="flex h-2 flex-1 overflow-hidden rounded-full bg-slate-100">
                        <div className="bar-grow-x h-full bg-blue-500" style={{ width: `${(r.open / maxOpen) * 100}%` }} title={`${r.open} open`} />
                        <div className="bar-grow-x h-full bg-violet-500" style={{ width: `${(r.reviewing / maxOpen) * 100}%` }} title={`${r.reviewing} to review`} />
                      </div>
                      <span className="w-20 text-right text-xs tabular-nums text-slate-600">{r.open} open{r.reviewing ? ` · ${r.reviewing} review` : ''}</span>
                    </div>
                  </td>
                  <td className={`tabular-nums ${r.overdue ? 'font-semibold text-red-700' : ''}`}>{r.overdue}</td>
                  <td className="tabular-nums">{r.done}</td>
                  <td className="tabular-nums">{r.reviewsDone}</td>
                  <td><Link href={qs(sp, { member: r.id })} className="link text-xs">Activity</Link></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {focus ? (
        <Activity name={focus.name} memberId={focus.id} from={from} to={to} entries={entries.filter((e) => e.member_id === focus.id)} handovers={handovers.filter((h) => h.actor_id === focus.id)} tasks={allTasks} tz={me.timezone} />
      ) : (
        <p className="mt-3 text-sm text-slate-500">Choose an employee (or press Activity) to see what they worked on, day by day.</p>
      )}

      <h2 className="mb-3 mt-8 text-[15px] font-semibold text-slate-900">Waiting longest</h2>
      {waiting.length === 0 ? (
        <EmptyState title="Nothing stuck" body="No task is waiting for review or past its due date." />
      ) : (
        <div className="card overflow-x-auto">
          <table className="sheet">
            <thead><tr><th>Task</th><th>With</th><th>Stage</th><th>Priority</th><th>Due</th><th>Since</th></tr></thead>
            <tbody>
              {waiting.map((t) => (
                <tr key={t.id} className={t.due_date && t.due_date < today ? 'edge-red' : 'edge-violet'}>
                  <td><Link href={`/tasks/${t.id}`} className="font-medium text-slate-900 hover:underline">{t.title}</Link><div className="text-xs text-slate-500">{t.task_code}</div></td>
                  <td>{t.owner_name}</td>
                  <td><StageBadge stage={t.stage} /></td>
                  <td><PriorityBadge priority={t.priority} /></td>
                  <td className={t.due_date && t.due_date < today ? 'font-semibold text-red-700' : ''}>{fmtDate(t.due_date)}</td>
                  <td className="text-slate-600"><LocalTime iso={t.stage_changed_at ?? t.last_update_at} mode="relative" /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function Metric({ title, items }: { title: string; items: [string, string | number, string?][] }) {
  return (
    <section className="card fade-up p-4">
      <h2 className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-500">{title}</h2>
      <dl className="grid grid-cols-2 gap-3">
        {items.map(([k, v, tone]) => (
          <div key={k}>
            <dt className="text-[12.5px] text-slate-500">{k}</dt>
            <dd className={`text-xl font-semibold tabular-nums tracking-tight ${tone || 'text-slate-900'}`}>{v}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function Activity({
  name, from, to, entries, handovers, tasks, tz,
}: { name: string; memberId: string; from: string; to: string; entries: TimeEntryRow[]; handovers: Handover[]; tasks: WorkTaskRow[]; tz: string }) {
  const title = (id: string) => tasks.find((t) => t.id === id)?.title ?? 'a task';
  const dates: string[] = [];
  for (let d = to; d >= from && dates.length < 62; d = addDays(d, -1)) dates.push(d);
  const withWork = dates.filter((d) => entries.some((e) => e.work_date === d) || handovers.some((h) => localDateOf(h.created_at, tz) === d));
  return (
    <section className="mt-6">
      <h2 className="mb-3 text-[15px] font-semibold text-slate-900">{name}’s activity</h2>
      {withWork.length === 0 && <EmptyState title={`No logged work for ${name} in this period`} />}
      <div className="space-y-3">
        {withWork.map((d) => {
          const day = entries.filter((e) => e.work_date === d);
          const acts = handovers.filter((h) => localDateOf(h.created_at, tz) === d && h.action !== 'created');
          const total = day.reduce((s, e) => s + e.minutes, 0);
          return (
            <div key={d} className="card fade-up p-4">
              <div className="mb-2 flex items-baseline justify-between">
                <span className="font-semibold text-slate-900">{dayParts(d).title}</span>
                <span className="text-sm font-semibold tabular-nums text-slate-700">{hm(total)}</span>
              </div>
              {day.length > 0 && (
                <ul className="divide-y divide-line text-sm">
                  {day.map((e) => (
                    <li key={e.id} className="flex justify-between gap-3 py-1.5">
                      <span className="min-w-0">
                        {e.task_id ? <Link href={`/tasks/${e.task_id}`} className="font-medium text-slate-900 hover:underline">{e.title}</Link> : <span className="font-medium text-slate-900">{e.title}</span>}
                        {e.description && <span className="text-slate-600"> · {e.description}</span>}
                        {!e.task_id && <span className="ml-1 rounded bg-slate-100 px-1 text-[11px] text-slate-500">work log</span>}
                        {e.project_name && <span className="ml-1 text-xs text-slate-500">{e.project_name}</span>}
                      </span>
                      <span className="shrink-0 tabular-nums text-slate-700">{hm(e.minutes)}</span>
                    </li>
                  ))}
                </ul>
              )}
              {acts.length > 0 && (
                <ul className="mt-2 space-y-1 border-t border-line pt-2 text-xs text-slate-600">
                  {acts.map((h) => (
                    <li key={h.id}>
                      <LocalTime iso={h.created_at} /> · {HANDOVER_LABEL[h.action] ?? h.action}: <Link href={`/tasks/${h.task_id}`} className="text-navy-700 hover:underline">{title(h.task_id)}</Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
