import Link from 'next/link';
import { Suspense } from 'react';
import { requireMe } from '@/lib/session';
import { createClient } from '@/lib/supabase/server';
import { activeMembers, sortTasks } from '@/lib/data';
import { FLAGS, PRIORITIES, PRIORITY_LABEL, STATUSES, type TaskRow } from '@/lib/types';
import { isIsoDate } from '@/lib/format';
import { Notice, PageHeader } from '@/components/ui';
import { TaskTable } from '@/components/task-table';
import { FilterForm, RememberFilters } from '@/components/filters';

export const metadata = { title: 'Task Board' };

type SP = { q?: string; owner?: string; delegated?: string; priority?: string; status?: string; flag?: string; due?: string; from?: string; to?: string; scope?: string; sort?: string; done?: string; archived?: string; stale?: string; flagged?: string; completed?: string };

const UUID = /^[0-9a-f-]{36}$/;

export default async function TaskBoard({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const me = await requireMe();
  const supabase = await createClient();
  const members = await activeMembers();

  let q = supabase.from('task_board').select('*');
  q = sp.archived === '1' ? q.not('archived_at', 'is', null) : q.is('archived_at', null);
  const scope = sp.scope ?? 'all';
  if (scope === 'mine') q = q.eq('owner_id', me.memberId);
  if (scope === 'assigned') q = q.eq('assigned_by', me.memberId).neq('owner_id', me.memberId);
  if (sp.owner && UUID.test(sp.owner)) q = q.eq('owner_id', sp.owner);
  if (sp.delegated && UUID.test(sp.delegated)) q = q.eq('assigned_by', sp.delegated);
  if (sp.priority && (PRIORITIES as readonly string[]).includes(sp.priority)) q = q.eq('priority', sp.priority);
  if (sp.status && (STATUSES as readonly string[]).includes(sp.status)) q = q.eq('status', sp.status);
  else if (sp.done !== '1' && !sp.flag) q = q.neq('status', 'Done');
  if (sp.flag && (FLAGS as readonly string[]).includes(sp.flag)) q = q.eq('flag', sp.flag);
  if (sp.due === 'overdue') q = q.lt('days_left', 0);
  if (sp.due === 'today') q = q.eq('days_left', 0);
  if (sp.due === 'week') q = q.gte('days_left', 0).lte('days_left', 7);
  if (sp.due === 'none') q = q.is('due_date', null);
  const term = (sp.q ?? '').replace(/[%,()*\\"']/g, ' ').trim().slice(0, 80);
  if (isIsoDate(sp.from)) q = q.gte('due_date', sp.from);
  if (isIsoDate(sp.to)) q = q.lte('due_date', sp.to);
  if (sp.stale === '1') q = q.eq('is_stale', true);
  if (sp.flagged === '1') q = q.eq('is_flagged', true);
  // "Done in the last 7 days", matching the manager dashboard figure.
  if (sp.completed === '7') q = q.eq('status', 'Done').gte('completed_at', new Date(Date.now() - 7 * 86_400_000).toISOString());
  const idMatch = term.match(/^(?:tsk[-\s]?)?0*(\d{1,6})$/i);
  if (idMatch) q = q.or(`task_no.eq.${Number(idMatch[1])},title.ilike.%${term}%`);
  else if (term) q = q.or(`title.ilike.%${term}%,details.ilike.%${term}%,progress_note.ilike.%${term}%,blocker_reason.ilike.%${term}%`);

  const { data, error } = await q.limit(1000);
  const rows = sortTasks((data ?? []) as TaskRow[], sp.sort);

  const hasFilters = Boolean(
    sp.q || sp.owner || sp.delegated || sp.priority || sp.status || sp.flag || sp.due || sp.from || sp.to || sp.done || sp.archived || sp.stale || sp.flagged || sp.completed || (sp.scope && sp.scope !== 'all'),
  );
  const qs = (over: Partial<SP>) => {
    const merged: Record<string, string | undefined> = { ...sp, ...over };
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(merged)) if (v) p.set(k, v);
    const s = p.toString();
    return `/tasks${s ? `?${s}` : '?scope=all'}`;
  };
  const scopes: [string, string][] = [
    ['all', me.isManager ? 'Everyone' : 'All I can see'],
    ['mine', 'Mine'],
    ['assigned', 'Delegated by me'],
  ];
  const quick: { label: string; on: boolean; href: string; dot: string }[] = [
    { label: 'Overdue', on: sp.due === 'overdue', href: qs({ due: sp.due === 'overdue' ? undefined : 'overdue' }), dot: 'bg-red-500' },
    { label: 'Due today', on: sp.due === 'today', href: qs({ due: sp.due === 'today' ? undefined : 'today' }), dot: 'bg-amber-500' },
    { label: 'Next 7 days', on: sp.due === 'week', href: qs({ due: sp.due === 'week' ? undefined : 'week' }), dot: 'bg-yellow-400' },
    { label: 'Blocked', on: sp.status === 'Blocked', href: qs({ status: sp.status === 'Blocked' ? undefined : 'Blocked' }), dot: 'bg-orange-500' },
    { label: 'No update 3+ days', on: sp.stale === '1', href: qs({ stale: sp.stale === '1' ? undefined : '1' }), dot: 'bg-amber-400' },
    { label: '★ Flagged', on: sp.flagged === '1', href: qs({ flagged: sp.flagged === '1' ? undefined : '1' }), dot: '' },
  ];
  const moreOpen = Boolean(sp.delegated || sp.priority || sp.flag || sp.from || sp.to || sp.done || sp.archived);

  return (
    <>
      <Suspense>
        <RememberFilters />
      </Suspense>
      <PageHeader
        title="Task Board"
        meta={<span className="rounded-md bg-subtle px-1.5 text-xs font-medium leading-5 text-slate-600 ring-1 ring-line tabular-nums">{rows.length}</span>}
        subtitle={me.isManager ? 'All work across the team.' : 'Tasks assigned to you, tasks you delegated, and tasks shared with you.'}
        actions={<Link href="/tasks/new" className="btn-primary">New task</Link>}
      />

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <nav className="segmented" aria-label="Whose tasks">
          {scopes.map(([key, label]) => (
            <Link key={key} href={`/tasks?scope=${key}`} aria-current={scope === key ? 'page' : undefined} className={`seg ${scope === key ? 'seg-on' : ''}`}>
              {label}
            </Link>
          ))}
        </nav>
        <div className="flex flex-wrap gap-1.5" aria-label="Quick filters">
          {quick.map((c) => (
            <Link
              key={c.label}
              href={c.href}
              aria-pressed={c.on}
              className={`inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-[12.5px] font-medium transition-colors ${
                c.on ? 'border-navy-800 bg-navy-800 text-white' : 'border-line bg-surface text-slate-600 hover:border-line-strong hover:text-slate-900'
              }`}
            >
              {c.dot && <span className={`h-1.5 w-1.5 rounded-full ${c.on ? 'bg-white' : c.dot}`} aria-hidden />}
              {c.label}
            </Link>
          ))}
        </div>
      </div>

      <FilterForm className="card mb-4 p-2.5">
        <input type="hidden" name="scope" value={scope} />
        {sp.stale && <input type="hidden" name="stale" value="1" />}
        {sp.completed && <input type="hidden" name="completed" value={sp.completed} />}
        {sp.flagged && <input type="hidden" name="flagged" value="1" />}
        <div className="flex flex-wrap items-center gap-2">
          <input name="q" defaultValue={sp.q} placeholder="Search title or ID (TSK-012)…  Enter" className="input h-8 min-w-48 flex-1 py-0" aria-label="Search" />
          <select name="owner" defaultValue={sp.owner ?? ''} className="input h-8 w-auto py-0" aria-label="Assigned to">
            <option value="">All assignees</option>
            {members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
          <select name="status" defaultValue={sp.status ?? ''} className="input h-8 w-auto py-0" aria-label="Status">
            <option value="">Open statuses</option>
            {STATUSES.map((s) => <option key={s}>{s}</option>)}
          </select>
          <select name="due" defaultValue={sp.due ?? ''} className="input h-8 w-auto py-0" aria-label="Due date">
            <option value="">Any due date</option>
            <option value="overdue">Past due</option>
            <option value="today">Due today</option>
            <option value="week">Due in next 7 days</option>
            <option value="none">No due date</option>
          </select>
          <select name="sort" defaultValue={sp.sort ?? 'flag'} className="input h-8 w-auto py-0" aria-label="Sort">
            <option value="flag">Sort: urgency</option>
            <option value="due">Sort: due date</option>
            <option value="priority">Sort: priority</option>
            <option value="updated">Sort: last update</option>
            <option value="owner">Sort: assigned to</option>
            <option value="delegated">Sort: delegated by</option>
            <option value="created">Sort: newest</option>
            <option value="id">Sort: Task ID</option>
          </select>
          {hasFilters && <Link href="/tasks?reset=1" className="btn-ghost btn-sm">Clear</Link>}
          <button className="btn-secondary btn-sm sr-only focus:not-sr-only" type="submit">Apply</button>
        </div>
        <details open={moreOpen} className="group mt-2">
          <summary className="inline-flex cursor-pointer list-none items-center gap-1 rounded px-1 text-[12.5px] font-medium text-slate-500 hover:text-slate-900 [&::-webkit-details-marker]:hidden">
            <span className="transition group-open:rotate-90" aria-hidden>›</span> More filters
          </summary>
          <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-line pt-2.5">
            <select name="delegated" defaultValue={sp.delegated ?? ''} className="input h-8 w-auto py-0" aria-label="Delegated by">
              <option value="">All delegators</option>
              {members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
            <select name="priority" defaultValue={sp.priority ?? ''} className="input h-8 w-auto py-0" aria-label="Priority">
              <option value="">Any priority</option>
              {PRIORITIES.map((p) => <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>)}
            </select>
            <select name="flag" defaultValue={sp.flag ?? ''} className="input h-8 w-auto py-0" aria-label="Flag">
              <option value="">Any flag</option>
              {FLAGS.map((f) => <option key={f}>{f}</option>)}
            </select>
            <span className="flex items-center gap-1.5 text-xs text-ink-3">
              Due
              <input type="date" name="from" defaultValue={isIsoDate(sp.from) ? sp.from : ''} className="input h-8 w-36 py-0" aria-label="Due from" />
              to
              <input type="date" name="to" defaultValue={isIsoDate(sp.to) ? sp.to : ''} className="input h-8 w-36 py-0" aria-label="Due to" />
            </span>
            <label className="flex items-center gap-1.5 text-[13px] text-slate-700">
              <input type="checkbox" name="done" value="1" defaultChecked={sp.done === '1'} /> Include Done
            </label>
            <label className="flex items-center gap-1.5 text-[13px] text-slate-700">
              <input type="checkbox" name="archived" value="1" defaultChecked={sp.archived === '1'} /> Archived only
            </label>
          </div>
        </details>
      </FilterForm>

      {error && <Notice tone="error">Could not load tasks: {error.message}</Notice>}
      <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-3" aria-label="Colour key">
        <span className="tabular-nums">{rows.length} task{rows.length === 1 ? '' : 's'}</span>
        {[
          ['bg-red-500', 'Overdue'],
          ['bg-orange-500', 'Blocked'],
          ['bg-amber-500', 'Due in 3 days or no update 3+ days'],
          ['bg-yellow-400', 'Due in 7 days'],
          ['bg-green-600', 'Done'],
        ].map(([c, l]) => (
          <span key={l} className="inline-flex items-center gap-1">
            <span className={`h-2 w-[3px] rounded-full ${c}`} aria-hidden />
            {l}
          </span>
        ))}
        <span className="hidden md:inline">· Tick tasks to change several at once</span>
      </div>
      <TaskTable
        rows={rows}
        bulk
        me={{ memberId: me.memberId, isManager: me.isManager }}
        empty={
          hasFilters
            ? { title: 'No tasks match these filters', action: <Link href="/tasks?reset=1" className="btn-secondary">Clear filters</Link> }
            : { title: 'No open tasks', body: 'Create a task and assign it to a teammate, or approve something from the Pending Backlog.', action: <Link href="/tasks/new" className="btn-primary">New task</Link> }
        }
      />
    </>
  );
}
