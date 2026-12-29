'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { requireManager, requireMe } from '@/lib/session';
import { friendlyError } from '@/lib/format';
import { PRIORITIES, type ActionState } from '@/lib/types';
import { hm, parseDuration } from '@/lib/work';

const uuid = z.uuid();
const optUuid = z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v), z.uuid().nullable());
const optDate = z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v), z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable());
const optTime = z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v), z.string().regex(/^\d{2}:\d{2}$/).nullable());
const optUrl = z.preprocess(
  (v) => (typeof v === 'string' && v.trim() ? v.trim() : null),
  z.string().max(2000).regex(/^https?:\/\/\S+$/, 'Links must start with http:// or https://').nullable(),
);

function done(paths: string[] = []) {
  revalidatePath('/', 'layout');
  for (const p of paths) revalidatePath(p);
}

// ---------------------------------------------------------------------------
// Time
// ---------------------------------------------------------------------------
const logSchema = z.object({
  task_id: optUuid,
  title: z.string().trim().max(200).default(''),
  description: z.string().trim().max(2000).default(''),
  work_date: optDate,
  duration: z.string().trim().max(20).default(''),
  started: optTime,
  ended: optTime,
  project_id: optUuid,
  link: optUrl,
});

/** Quick work log or time against a task. Time comes from the duration box or from start/end times. */
export async function logTimeAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireMe();
  const p = logSchema.safeParse(Object.fromEntries(formData));
  if (!p.success) return { error: p.error.issues[0].message };
  const d = p.data;
  if (!d.task_id && !d.title) return { error: 'Say what you worked on.' };
  let minutes = parseDuration(d.duration);
  if (d.duration && minutes === null) return { error: 'Write the time like 1h 45m, 1:45 or 105.' };
  if (minutes === null && !(d.started && d.ended)) return { error: 'Enter the time spent, or a start and end time.' };
  if (minutes === null) minutes = 0;
  const supabase = await createClient();
  const { error } = await supabase.rpc('time_log', {
    p_task: d.task_id, p_title: d.title, p_description: d.description, p_date: d.work_date, p_minutes: minutes,
    p_started: d.started, p_ended: d.ended, p_project: d.project_id, p_link: d.link,
  });
  if (error) return { error: friendlyError(error.message) };
  done(d.task_id ? [`/tasks/${d.task_id}`] : []);
  return { ok: minutes ? `Logged ${hm(minutes)}.` : 'Logged.' };
}

export async function timerStartAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireMe();
  const task = optUuid.safeParse(formData.get('task_id'));
  const title = String(formData.get('title') ?? '').trim().slice(0, 200);
  const project = optUuid.safeParse(formData.get('project_id'));
  if (!task.success) return { error: 'Unknown task.' };
  if (!task.data && !title) return { error: 'Say what you are working on, then start the timer.' };
  const supabase = await createClient();
  const { error } = await supabase.rpc('timer_start', { p_task: task.data, p_title: title, p_project: project.success ? project.data : null });
  if (error) return { error: friendlyError(error.message) };
  done(task.data ? [`/tasks/${task.data}`] : []);
  return { ok: 'Timer started.' };
}

export async function timerStopAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireMe();
  const note = String(formData.get('description') ?? '').trim().slice(0, 1000);
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('timer_stop', { p_description: note });
  if (error) return { error: friendlyError(error.message) };
  const { data: row } = await supabase.from('time_entries').select('minutes, task_id').eq('id', data).maybeSingle();
  done(row?.task_id ? [`/tasks/${row.task_id}`] : []);
  return { ok: row ? `Timer stopped: ${hm(row.minutes)} logged.` : 'Timer stopped.' };
}

const editSchema = z.object({
  id: uuid,
  work_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a date'),
  duration: z.string().trim().min(1, 'Enter the time spent').max(20),
  title: z.string().trim().max(200).default(''),
  description: z.string().trim().max(2000).default(''),
  reason: z.string().trim().max(500).default(''),
});

export async function editTimeAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireMe();
  const p = editSchema.safeParse(Object.fromEntries(formData));
  if (!p.success) return { error: p.error.issues[0].message };
  const minutes = parseDuration(p.data.duration);
  if (!minutes) return { error: 'Write the time like 1h 45m, 1:45 or 105.' };
  const supabase = await createClient();
  const { error } = await supabase.rpc('time_entry_edit', {
    p_entry: p.data.id, p_date: p.data.work_date, p_minutes: minutes, p_title: p.data.title, p_description: p.data.description, p_reason: p.data.reason,
  });
  if (error) return { error: friendlyError(error.message) };
  done();
  return { ok: 'Time entry updated. The earlier values are kept in its history.' };
}

export async function voidTimeAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireMe();
  const id = uuid.safeParse(formData.get('id'));
  const reason = String(formData.get('note') ?? '').trim();
  if (!id.success) return { error: 'Unknown entry.' };
  if (!reason) return { error: 'Say why this time is being removed.' };
  const supabase = await createClient();
  const { error } = await supabase.rpc('time_entry_void', { p_entry: id.data, p_reason: reason });
  if (error) return { error: friendlyError(error.message) };
  done();
  return { ok: 'Removed. It stays in the history with your reason.' };
}

// ---------------------------------------------------------------------------
// Tasks
// ---------------------------------------------------------------------------
const createSchema = z.object({
  title: z.string().trim().min(1, 'Give the task a name').max(200),
  details: z.string().max(5000).default(''),
  priority: z.enum(PRIORITIES),
  start_date: optDate,
  due_date: optDate,
  expected: z.string().trim().max(20).default(''),
  reviewer_id: optUuid,
  team_id: optUuid,
  project_id: optUuid,
});

export async function createWorkTaskAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const me = await requireMe();
  const p = createSchema.safeParse(Object.fromEntries(formData));
  if (!p.success) return { error: p.error.issues[0].message };
  const owners = formData.getAll('owners').map(String).filter((v) => uuid.safeParse(v).success);
  if (!owners.length) return { error: 'Choose at least one person.' };
  if (!me.isManager && owners.some((o) => o !== me.memberId)) {
    // Employees can create tasks for themselves; assigning to others is for managers (as in the brief).
    return { error: 'Only admins can assign tasks to other people. Create it for yourself, then send it for review.' };
  }
  const d = p.data;
  if (d.start_date && d.due_date && d.due_date < d.start_date) return { error: 'Due date cannot be before the start date.' };
  const expected = d.expected ? parseDuration(d.expected) : null;
  if (d.expected && !expected) return { error: 'Write the expected time like 3h, 2h 30m or 90.' };
  const urls = formData.getAll('link_url').map(String);
  const labels = formData.getAll('link_label').map(String);
  const links: { url: string; label: string }[] = [];
  for (let i = 0; i < urls.length; i++) {
    const u = urls[i].trim();
    if (!u) continue;
    if (!/^https?:\/\/\S+$/.test(u)) return { error: 'Links must start with http:// or https://' };
    links.push({ url: u, label: (labels[i] ?? '').trim().slice(0, 120) });
  }
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('work_task_create', {
    p_title: d.title, p_details: d.details, p_owners: owners, p_priority: d.priority, p_start: d.start_date, p_due: d.due_date,
    p_expected_minutes: expected, p_reviewer: d.reviewer_id, p_team: d.team_id, p_project: d.project_id, p_links: links, p_source_routine: null,
  });
  if (error) return { error: friendlyError(error.message) };
  done();
  const ids = (data ?? []) as string[];
  redirect(ids.length === 1 ? `/tasks/${ids[0]}?created=1` : `/work?tab=assigned&created=${ids.length}`);
}

const OPS = ['start', 'submit', 'request_changes', 'approve', 'forward', 'complete', 'close', 'reopen'] as const;

/** Every workflow button on the task page goes through here. */
export async function workflowAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireMe();
  const id = uuid.safeParse(formData.get('id'));
  const op = z.enum(OPS).safeParse(formData.get('op'));
  const to = optUuid.safeParse(formData.get('to'));
  const note = String(formData.get('note') ?? '').trim().slice(0, 2000);
  if (!id.success || !op.success || !to.success) return { error: 'Unknown action.' };
  const supabase = await createClient();
  const t = id.data;
  const call = {
    start: () => supabase.rpc('work_task_start', { p_task: t }),
    submit: () => supabase.rpc('work_task_submit', { p_task: t, p_to: to.data, p_note: note }),
    request_changes: () => supabase.rpc('work_task_request_changes', { p_task: t, p_feedback: note }),
    approve: () => supabase.rpc('work_task_approve', { p_task: t, p_forward_to: to.data, p_note: note }),
    forward: () => supabase.rpc('work_task_forward', { p_task: t, p_to: to.data, p_note: note }),
    complete: () => supabase.rpc('work_task_complete', { p_task: t, p_note: note }),
    close: () => supabase.rpc('work_task_close', { p_task: t, p_note: note }),
    reopen: () => supabase.rpc('work_task_reopen', { p_task: t, p_to: to.data, p_note: note }),
  }[op.data];
  if ((op.data === 'submit' || op.data === 'forward') && !to.data) return { error: 'Choose who should get it next.' };
  if (op.data === 'request_changes' && !note) return { error: 'Say what needs to change.' };
  const { error } = await call();
  if (error) return { error: friendlyError(error.message) };
  done([`/tasks/${t}`, '/work']);
  const ok: Record<(typeof OPS)[number], string> = {
    start: 'Started.',
    submit: 'Sent for review.',
    request_changes: 'Sent back with your feedback.',
    approve: to.data ? 'Approved and passed on.' : 'Approved.',
    forward: 'Passed on for review.',
    complete: 'Marked completed.',
    close: 'Task closed.',
    reopen: 'Task reopened.',
  };
  return { ok: ok[op.data] };
}

export async function commentAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireMe();
  const id = uuid.safeParse(formData.get('id'));
  const body = String(formData.get('body') ?? '').trim();
  if (!id.success) return { error: 'Unknown task.' };
  if (!body) return { error: 'Write a comment first.' };
  const supabase = await createClient();
  const { error } = await supabase.rpc('work_task_comment', { p_task: id.data, p_body: body.slice(0, 4000) });
  if (error) return { error: friendlyError(error.message) };
  done([`/tasks/${id.data}`]);
  return { ok: 'Comment added.' };
}

export async function addLinkAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireMe();
  const id = uuid.safeParse(formData.get('id'));
  const url = optUrl.safeParse(formData.get('url'));
  if (!id.success) return { error: 'Unknown task.' };
  if (!url.success || !url.data) return { error: 'Paste a link that starts with http:// or https://' };
  const supabase = await createClient();
  const { error } = await supabase.rpc('work_task_add_link', { p_task: id.data, p_url: url.data, p_label: String(formData.get('label') ?? '').trim() });
  if (error) return { error: friendlyError(error.message) };
  done([`/tasks/${id.data}`]);
  return { ok: 'Link added.' };
}

export async function removeLinkAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireMe();
  const link = z.coerce.number().int().positive().safeParse(formData.get('link_id'));
  if (!link.success) return { error: 'Unknown link.' };
  const supabase = await createClient();
  const { error } = await supabase.rpc('work_task_remove_link', { p_link: link.data });
  if (error) return { error: friendlyError(error.message) };
  done();
  return { ok: 'Link removed.' };
}

export async function routineToTaskAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireMe();
  const routine = uuid.safeParse(formData.get('routine_id'));
  if (!routine.success) return { error: 'Unknown routine.' };
  const priority = z.enum(PRIORITIES).safeParse(formData.get('priority'));
  const due = optDate.safeParse(formData.get('due_date'));
  const reviewer = optUuid.safeParse(formData.get('reviewer_id'));
  const expectedText = String(formData.get('expected') ?? '').trim();
  const expected = expectedText ? parseDuration(expectedText) : null;
  if (expectedText && !expected) return { error: 'Write the expected time like 3h, 2h 30m or 90.' };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('routine_to_task', {
    p_routine: routine.data,
    p_title: String(formData.get('title') ?? '').trim(),
    p_details: String(formData.get('details') ?? '').trim(),
    p_owner: null,
    p_priority: priority.success ? priority.data : 'Medium',
    p_due: due.success ? due.data : null,
    p_expected_minutes: expected,
    p_reviewer: reviewer.success ? reviewer.data : null,
  });
  if (error) return { error: friendlyError(error.message) };
  done();
  redirect(`/tasks/${data}?created=1`);
}

// ---------------------------------------------------------------------------
// Notifications and projects
// ---------------------------------------------------------------------------
export async function markReadAction(formData: FormData): Promise<void> {
  await requireMe();
  const ids = formData.getAll('id').map(String).filter((v) => uuid.safeParse(v).success);
  const supabase = await createClient();
  await supabase.rpc('notifications_mark_read', { p_ids: ids.length ? ids : null });
  done(['/notifications']);
}

/** Open a notification: mark it read, then go to its task. */
export async function openNotificationAction(formData: FormData): Promise<void> {
  await requireMe();
  const id = uuid.safeParse(formData.get('id'));
  const task = uuid.safeParse(formData.get('task_id'));
  if (id.success) {
    const supabase = await createClient();
    await supabase.rpc('notifications_mark_read', { p_ids: [id.data] });
  }
  revalidatePath('/', 'layout');
  // HR notifications carry a link inside the app (always a path starting with one slash).
  const link = String(formData.get('link') ?? '');
  if (!task.success && /^\/(?!\/)[\w\-/?=&.%]*$/.test(link)) redirect(link);
  redirect(task.success ? `/tasks/${task.data}` : '/notifications');
}

export async function saveProjectAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireManager();
  const id = optUuid.safeParse(formData.get('id'));
  const name = String(formData.get('name') ?? '').trim();
  const team = optUuid.safeParse(formData.get('team_id'));
  if (!name) return { error: 'Give the project a name.' };
  const supabase = await createClient();
  const { error } = await supabase.rpc('work_project_save', {
    p_id: id.success ? id.data : null, p_name: name.slice(0, 80), p_team: team.success ? team.data : null,
    p_active: formData.get('is_active') !== '0',
  });
  if (error) return { error: /work_projects_name_uq|duplicate/.test(error.message) ? 'A project with that name already exists.' : friendlyError(error.message) };
  done(['/work/projects']);
  return { ok: 'Project saved.' };
}
