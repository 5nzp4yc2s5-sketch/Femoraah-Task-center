import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { db, login, memberId, provision, resetData } from './helpers';

// Task & Time Management: work logs, timers, review handovers, notifications, routine conversion.
const TEAM = ['Kartik', 'Shruti', 'Sanket', 'Dev', 'Zinia'];
const ids: Record<string, string> = {};

async function sql<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
  return (await db.query(text, params)).rows as T[];
}

function createArgs(over: Record<string, unknown> = {}) {
  return {
    p_title: 'Prepare Myntra sales report',
    p_details: 'Product-wise sales, returns and revenue for November.',
    p_owners: [ids.Sanket],
    p_priority: 'High',
    p_start: null,
    p_due: null,
    p_expected_minutes: 180,
    p_reviewer: null,
    p_team: null,
    p_project: null,
    p_links: [{ url: 'https://docs.google.com/spreadsheets/d/abc/edit', label: 'Sales sheet' }],
    p_source_routine: null,
    ...over,
  };
}

beforeAll(async () => {
  await resetData();
  for (const n of TEAM) await provision(n);
  for (const n of TEAM) ids[n] = await memberId(n);
}, 60_000);

beforeEach(async () => {
  await resetData();
});

afterAll(async () => {
  await resetData();
  await db.end();
});

describe('three-employee review scenario', () => {
  it('records ownership, feedback, history and 2.5 hours end to end', async () => {
    const kartik = await login('Kartik');
    const a = await login('Sanket');
    const b = await login('Dev');
    const c = await login('Zinia');

    // 1. Manager assigns the task to Employee A, with Dev as the required reviewer.
    const created = await kartik.rpc('work_task_create', createArgs({ p_reviewer: ids.Dev }));
    expect(created.error).toBeNull();
    const taskId = (created.data as string[])[0];
    const n1 = await a.from('notifications').select('kind, title').eq('task_id', taskId);
    expect(n1.data?.map((x) => x.kind)).toEqual(['assigned']);

    // 2. A starts and logs 2 hours.
    expect((await a.rpc('work_task_start', { p_task: taskId })).error).toBeNull();
    const log1 = await a.rpc('time_log', { p_task: taskId, p_title: '', p_description: 'First pass', p_date: null, p_minutes: 120 });
    expect(log1.error).toBeNull();

    // A cannot skip review by marking it Done directly.
    const skip = await a.from('tasks').update({ status: 'Done' }).eq('id', taskId).select('id');
    expect(skip.error?.message).toMatch(/Mark Completed/);
    // Nor complete it: the required reviewer has not approved.
    expect((await a.rpc('work_task_complete', { p_task: taskId })).error?.message).toMatch(/Dev must approve/);

    // 3. A submits to B.
    expect((await a.rpc('work_task_submit', { p_task: taskId, p_to: ids.Dev, p_note: 'Ready for a check' })).error).toBeNull();
    let t = (await kartik.from('work_task_board').select('*').eq('id', taskId).single()).data!;
    expect(t.stage).toBe('In Review');
    expect(t.owner_id).toBe(ids.Dev);
    expect(t.review_requested_by).toBe(ids.Sanket);
    // A still sees the task (Sent for review) and B was told.
    expect((await a.from('work_task_board').select('id').eq('id', taskId)).data).toHaveLength(1);
    const n2 = await b.from('notifications').select('kind').eq('task_id', taskId);
    expect(n2.data?.map((x) => x.kind)).toContain('review_requested');

    // While in review, A cannot pull it back by editing.
    const pull = await a.from('tasks').update({ owner_id: ids.Sanket }).eq('id', taskId).select('id');
    expect(pull.error).not.toBeNull();

    // 4. B requests changes with feedback; B logs 15 minutes of review time too.
    expect((await b.rpc('time_log', { p_task: taskId, p_title: '', p_description: 'Review', p_date: null, p_minutes: 15 })).error).toBeNull();
    expect((await b.rpc('work_task_request_changes', { p_task: taskId, p_feedback: 'Add return rates by size' })).error).toBeNull();
    t = (await kartik.from('work_task_board').select('*').eq('id', taskId).single()).data!;
    expect(t.stage).toBe('Changes Requested');
    expect(t.owner_id).toBe(ids.Sanket);
    const n3 = await a.from('notifications').select('kind, body').eq('task_id', taskId).eq('kind', 'changes_requested');
    expect(n3.data?.[0].body).toBe('Add return rates by size');

    // 5. A makes the changes and logs another 30 minutes (timer path is tested separately).
    expect((await a.rpc('work_task_start', { p_task: taskId })).error).toBeNull();
    expect((await a.rpc('time_log', { p_task: taskId, p_title: '', p_description: 'Added return rates', p_date: null, p_minutes: 30 })).error).toBeNull();

    // 6. A resubmits.
    expect((await a.rpc('work_task_submit', { p_task: taskId, p_to: ids.Dev, p_note: 'Return rates added' })).error).toBeNull();

    // 7. B approves and forwards to C.
    expect((await b.rpc('work_task_approve', { p_task: taskId, p_forward_to: ids.Zinia, p_note: 'Looks good. Zinia, please publish.' })).error).toBeNull();
    t = (await kartik.from('work_task_board').select('*').eq('id', taskId).single()).data!;
    expect(t.stage).toBe('Approved');
    expect(t.owner_id).toBe(ids.Zinia);
    expect((await c.from('notifications').select('kind').eq('task_id', taskId)).data?.map((x) => x.kind)).toContain('forwarded');
    expect((await a.from('notifications').select('kind').eq('task_id', taskId)).data?.map((x) => x.kind)).toContain('approved');

    // A's approved time is now locked for A.
    const locked = await a.rpc('time_entry_edit', { p_entry: log1.data, p_date: new Date().toISOString().slice(0, 10), p_minutes: 200, p_title: '', p_description: 'x', p_reason: '' });
    expect(locked.error?.message).toMatch(/locked/);

    // 8. C completes the final stage and closes the task.
    expect((await c.rpc('work_task_start', { p_task: taskId })).error).toBeNull();
    expect((await c.rpc('work_task_complete', { p_task: taskId, p_note: 'Published to the team' })).error).toBeNull();
    expect((await c.rpc('work_task_close', { p_task: taskId, p_note: '' })).error).toBeNull();

    t = (await kartik.from('work_task_board').select('*').eq('id', taskId).single()).data!;
    expect(t.stage).toBe('Closed');
    expect(t.status).toBe('Done');
    expect(t.closed_by).toBe(ids.Zinia);

    // A's 2.5 hours, plus B's 15 minutes of review time.
    const perPerson = await sql<{ name: string; minutes: number }>(
      `select m.name, sum(e.minutes)::int as minutes from public.time_entries e join public.members m on m.id = e.member_id
       where e.task_id = $1 and e.voided_at is null group by m.name order by m.name`, [taskId]);
    expect(perPerson).toEqual([{ name: 'Dev', minutes: 15 }, { name: 'Sanket', minutes: 150 }]);
    expect(t.logged_minutes).toBe(165);
    expect(t.logged_people).toBe(2);

    // Full handover history, in order.
    const h = await sql<{ action: string; from: string | null; to: string | null }>(
      `select h.action, f.name as from, tt.name as to from public.task_handovers h
       left join public.members f on f.id = h.from_member_id left join public.members tt on tt.id = h.to_member_id
       where h.task_id = $1 order by h.id`, [taskId]);
    expect(h).toEqual([
      { action: 'created', from: null, to: 'Sanket' },
      { action: 'started', from: null, to: null },
      { action: 'submitted', from: 'Sanket', to: 'Dev' },
      { action: 'changes_requested', from: 'Dev', to: 'Sanket' },
      { action: 'started', from: null, to: null },
      { action: 'submitted', from: 'Sanket', to: 'Dev' },
      { action: 'approved', from: 'Dev', to: 'Zinia' },
      { action: 'started', from: null, to: null },
      { action: 'completed', from: null, to: null },
      { action: 'closed', from: null, to: null },
    ]);
    const feedback = await sql<{ kind: string; body: string }>(`select kind, body from public.task_comments where task_id = $1 order by id`, [taskId]);
    expect(feedback.map((f) => f.kind)).toEqual(['comment', 'feedback', 'comment', 'feedback']);

    // Everyone who held it can still see it; a closed task refuses more time from employees.
    for (const s of [a, b, c]) expect((await s.from('work_task_board').select('id').eq('id', taskId)).data).toHaveLength(1);
    expect((await a.rpc('time_log', { p_task: taskId, p_title: '', p_description: '', p_date: null, p_minutes: 5 })).error?.message).toMatch(/closed/);
    const edit = await c.from('tasks').update({ title: 'Renamed' }).eq('id', taskId).select('id');
    expect(edit.error?.message ?? (edit.data?.length ? 'changed' : 'blocked')).not.toBe('changed');

    // An admin can reopen with a reason.
    expect((await kartik.rpc('work_task_reopen', { p_task: taskId, p_to: ids.Sanket, p_note: 'Need December too' })).error).toBeNull();
    t = (await kartik.from('work_task_board').select('stage, owner_id, status').eq('id', taskId).single()).data!;
    expect(t).toEqual({ stage: 'In Progress', owner_id: ids.Sanket, status: 'Active' });
  });
});

describe('workflow rules', () => {
  it('only the holder (or an admin) acts, and review needs someone else', async () => {
    const kartik = await login('Kartik');
    const a = await login('Sanket');
    const b = await login('Dev');
    const id = ((await kartik.rpc('work_task_create', createArgs())).data as string[])[0];
    expect((await b.rpc('work_task_start', { p_task: id })).error).not.toBeNull(); // Dev cannot see it
    expect((await a.rpc('work_task_submit', { p_task: id, p_to: ids.Sanket })).error?.message).toMatch(/someone else/);
    expect((await a.rpc('work_task_submit', { p_task: id, p_to: ids.Dev })).error).toBeNull();
    expect((await a.rpc('work_task_approve', { p_task: id })).error?.message).toMatch(/Only Dev/);
    expect((await b.rpc('work_task_request_changes', { p_task: id, p_feedback: ' ' })).error?.message).toMatch(/what needs to change/);
    // Forward a review without deciding.
    expect((await b.rpc('work_task_forward', { p_task: id, p_to: ids.Zinia, p_note: 'You know this data' })).error).toBeNull();
    const t = (await kartik.from('work_task_board').select('stage, owner_id, review_requested_by').eq('id', id).single()).data!;
    expect(t).toEqual({ stage: 'In Review', owner_id: ids.Zinia, review_requested_by: ids.Sanket });
    // Approve without forwarding returns it to whoever sent it.
    const z = await login('Zinia');
    expect((await z.rpc('work_task_approve', { p_task: id })).error).toBeNull();
    expect((await kartik.from('tasks').select('owner_id, stage').eq('id', id).single()).data).toEqual({ owner_id: ids.Sanket, stage: 'Approved' });
    // Close needs Completed first.
    expect((await a.rpc('work_task_close', { p_task: id })).error?.message).toMatch(/completed before closing/);
    expect((await a.rpc('work_task_complete', { p_task: id })).error).toBeNull();
  });

  it('assigning to several people makes one task each, and existing tasks keep working', async () => {
    const kartik = await login('Kartik');
    const emp = await login('Zinia');
    expect((await emp.rpc('work_task_create', createArgs({ p_owners: [ids.Sanket] }))).error?.message).toMatch(/Only admins/);
    expect((await emp.rpc('work_task_create', createArgs({ p_owners: [ids.Zinia] }))).error).toBeNull();
    const r = await kartik.rpc('work_task_create', createArgs({ p_owners: [ids.Sanket, ids.Dev, ids.Sanket] }));
    expect(r.error).toBeNull();
    expect(r.data).toHaveLength(2);
    // A task made the old way has no stage and still finishes with the status dropdown.
    const old = await kartik.from('tasks').insert({ title: 'Old style', owner_id: ids.Dev, priority: 'Low', status: 'To Do' }).select('id').single();
    expect(old.error).toBeNull();
    const done = await kartik.from('tasks').update({ status: 'Done' }).eq('id', old.data!.id).select('status');
    expect(done.data?.[0].status).toBe('Done');
    const v = (await kartik.from('work_task_board').select('stage, in_workflow').eq('id', old.data!.id).single()).data!;
    expect(v).toEqual({ stage: 'Completed', in_workflow: false });
    // The old way still notifies the new owner.
    const dev = await login('Dev');
    expect((await dev.from('notifications').select('kind').eq('task_id', old.data!.id)).data?.map((x) => x.kind)).toEqual(['assigned']);
  });
});

describe('time tracking', () => {
  it('work logs, one running timer, edits with an audit trail and removal with a reason', async () => {
    const a = await login('Sanket');
    const dev = await login('Dev');
    const kartik = await login('Kartik');
    const log = await a.rpc('time_log', { p_task: null, p_title: 'Prepare Myntra sales report', p_description: 'Analysed sales and returns', p_date: null, p_minutes: 105 });
    expect(log.error).toBeNull();
    expect((await a.rpc('time_log', { p_task: null, p_title: '', p_description: '', p_date: null, p_minutes: 10 })).error).not.toBeNull();
    // Start and end times fill in the minutes.
    const timed = await a.rpc('time_log', { p_task: null, p_title: 'Call with courier', p_description: '', p_date: null, p_minutes: 0, p_started: '10:00', p_ended: '10:45' });
    expect(timed.error).toBeNull();
    expect((await sql<{ minutes: number }>(`select minutes from public.time_entries where id = $1`, [timed.data]))[0].minutes).toBe(45);

    // Timer: one at a time.
    expect((await a.rpc('timer_start', { p_task: null, p_title: 'Inbox' })).error).toBeNull();
    expect((await a.rpc('timer_start', { p_task: null, p_title: 'Second' })).error?.message).toMatch(/already running/);
    await db.query(`update public.time_entries set started_at = now() - interval '25 minutes' where source = 'timer' and ended_at is null`);
    expect((await a.rpc('timer_stop', { p_description: '' })).error).toBeNull();
    const timer = await sql<{ minutes: number }>(`select minutes from public.time_entries where source = 'timer'`);
    expect(timer[0].minutes).toBe(25);

    // Privacy: Dev cannot see Sanket's work logs; an admin can.
    expect((await dev.from('time_entries').select('id')).data).toHaveLength(0);
    expect((await kartik.from('time_entry_board').select('id')).data).toHaveLength(3);
    // No direct writes at all.
    expect((await a.from('time_entries').update({ minutes: 999 }).eq('id', log.data).select('id')).data ?? []).toHaveLength(0);
    expect((await a.from('time_entries').insert({ member_id: ids.Sanket, work_date: '2026-12-01', minutes: 60, title: 'x' })).error).not.toBeNull();

    // Edit keeps before/after; removal needs a reason and keeps the row.
    expect((await a.rpc('time_entry_edit', { p_entry: log.data, p_date: new Date().toISOString().slice(0, 10), p_minutes: 110, p_title: 'Prepare Myntra sales report', p_description: 'Analysed', p_reason: 'Forgot 5 minutes' })).error).toBeNull();
    expect((await a.rpc('time_entry_void', { p_entry: timed.data, p_reason: '' })).error?.message).toMatch(/why/);
    expect((await a.rpc('time_entry_void', { p_entry: timed.data, p_reason: 'Logged twice' })).error).toBeNull();
    const changes = await sql<{ action: string; old_values: { minutes: number }; new_values: { minutes: number } }>(
      `select action, old_values, new_values from public.time_entry_changes order by id`);
    expect(changes.map((c) => c.action)).toEqual(['edited', 'voided']);
    expect(changes[0].old_values.minutes).toBe(105);
    expect(changes[0].new_values.minutes).toBe(110);
    expect((await sql(`select 1 from public.time_entries where id = $1 and voided_at is not null`, [timed.data]))).toHaveLength(1);
    // Future dates are refused.
    expect((await a.rpc('time_log', { p_task: null, p_title: 'x', p_description: '', p_date: '2099-01-01', p_minutes: 10 })).error?.message).toMatch(/future/);
  });
});

describe('routines and reminders', () => {
  it('converts a routine into a task without touching the routine', async () => {
    const before = await sql(`select * from public.routines order by id`);
    const routine = await sql<{ id: string; owner_id: string; title: string }>(`select id, owner_id, title from public.routines where is_active limit 1`);
    const ownerName = (await sql<{ name: string }>(`select name from public.members where id = $1`, [routine[0].owner_id]))[0].name;
    const s = await login(ownerName);
    const r = await s.rpc('routine_to_task', { p_routine: routine[0].id, p_details: 'Stock mismatch found, needs a full recount' });
    expect(r.error).toBeNull();
    const t = (await s.from('work_task_board').select('title, stage, source_routine_id, owner_id').eq('id', r.data).single()).data!;
    expect(t).toMatchObject({ title: routine[0].title, stage: 'Created', source_routine_id: routine[0].id, owner_id: routine[0].owner_id });
    expect(await sql(`select * from public.routines order by id`)).toEqual(before);
    const other = TEAM.find((x) => x !== ownerName && x !== 'Kartik')!;
    const o = await login(other);
    expect((await o.rpc('routine_to_task', { p_routine: routine[0].id })).error).not.toBeNull();
  });

  it('creates due, overdue and waiting-review reminders once a day', async () => {
    const kartik = await login('Kartik');
    const a = await login('Sanket');
    const today = (await sql<{ d: string }>(`select private.today()::text as d`))[0].d;
    const r = await kartik.rpc('work_task_create', createArgs({ p_due: today }));
    const r2 = await kartik.rpc('work_task_create', createArgs({ p_title: 'Late one' }));
    await db.query(`update public.tasks set due_date = private.today() - 2 where id = $1`, [(r2.data as string[])[0]]);
    expect((await a.rpc('work_reminders_refresh')).data).toBe(2);
    await a.rpc('work_reminders_refresh');
    const kinds = (await a.from('notifications').select('kind')).data!.map((x) => x.kind).sort();
    expect(kinds).toEqual(['assigned', 'assigned', 'due_soon', 'overdue']);
    expect((await a.rpc('notifications_mark_read', { p_ids: null })).data).toBe(4);
  });
});
