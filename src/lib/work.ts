import type { TaskRow } from './types';

/** Task & Time workflow stages, in order. */
export const STAGES = ['Created', 'In Progress', 'In Review', 'Changes Requested', 'Approved', 'Completed', 'Closed'] as const;
export type Stage = (typeof STAGES)[number];

/** The five steps shown on a task's progress track. */
export const TRACK: { key: string; label: string; stages: Stage[] }[] = [
  { key: 'created', label: 'Created', stages: ['Created'] },
  { key: 'work', label: 'In progress', stages: ['In Progress', 'Changes Requested'] },
  { key: 'review', label: 'Review', stages: ['In Review'] },
  { key: 'approved', label: 'Approved', stages: ['Approved'] },
  { key: 'done', label: 'Completed', stages: ['Completed', 'Closed'] },
];

export const STAGE_STYLE: Record<Stage, { badge: string; dot: string }> = {
  Created: { badge: 'bg-slate-100 text-slate-700', dot: 'bg-slate-400' },
  'In Progress': { badge: 'bg-blue-50 text-blue-700', dot: 'bg-blue-500' },
  'In Review': { badge: 'bg-violet-50 text-violet-700', dot: 'bg-violet-500' },
  'Changes Requested': { badge: 'bg-amber-50 text-amber-800', dot: 'bg-amber-500' },
  Approved: { badge: 'bg-teal-50 text-teal-700', dot: 'bg-teal-500' },
  Completed: { badge: 'bg-green-50 text-green-700', dot: 'bg-green-600' },
  Closed: { badge: 'bg-slate-100 text-slate-500', dot: 'bg-slate-400' },
};

export interface WorkTaskRow extends TaskRow {
  stage: Stage;
  in_workflow: boolean;
  expected_minutes: number | null;
  reviewer_id: string | null;
  reviewer_name: string | null;
  review_requested_by: string | null;
  review_requested_by_name: string | null;
  team_id: string | null;
  team_name: string | null;
  project_id: string | null;
  project_name: string | null;
  source_routine_id: string | null;
  accepted_at: string | null;
  stage_changed_at: string | null;
  closed_at: string | null;
  closed_by: string | null;
  logged_minutes: number;
  logged_people: number;
}

export interface TimeEntryRow {
  id: string;
  member_id: string;
  member_name: string;
  task_id: string | null;
  task_code: string | null;
  title: string;
  own_title: string;
  task_title: string | null;
  description: string;
  project_id: string | null;
  project_name: string | null;
  work_date: string;
  minutes: number;
  started_at: string | null;
  ended_at: string | null;
  source: 'manual' | 'timer';
  is_running: boolean;
  link_url: string | null;
  created_at: string;
  edited_at: string | null;
  voided_at: string | null;
  void_reason: string | null;
  is_locked: boolean;
  team_id: string | null;
}

export interface NotificationRow {
  id: string;
  kind: string;
  task_id: string | null;
  /** HR notifications: the page inside the app to open. */
  link?: string | null;
  title: string;
  body: string;
  created_at: string;
  read_at: string | null;
}

export interface Handover {
  id: number;
  task_id: string;
  action: string;
  actor_id: string | null;
  from_member_id: string | null;
  to_member_id: string | null;
  stage_before: string | null;
  stage_after: string | null;
  note: string;
  created_at: string;
}

export const HANDOVER_LABEL: Record<string, string> = {
  created: 'Created',
  converted_from_routine: 'Created from a routine',
  accepted: 'Accepted',
  started: 'Started work',
  submitted: 'Sent for review',
  changes_requested: 'Asked for changes',
  approved: 'Approved',
  forwarded: 'Passed the review on',
  completed: 'Marked completed',
  closed: 'Closed the task',
  reopened: 'Reopened',
};

/**
 * Read a typed duration: "1h 45m", "1h45", "1:45", "1.75h", "105m", "105" (minutes), "2h".
 * Returns whole minutes, or null when it cannot be read.
 */
export function parseDuration(input: string | null | undefined): number | null {
  const s = (input ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!s) return null;
  let m: RegExpMatchArray | null;
  if ((m = s.match(/^(\d{1,2}):([0-5]\d)$/))) return Number(m[1]) * 60 + Number(m[2]);
  if ((m = s.match(/^(\d+(?:\.\d+)?)\s*(h|hr|hrs|hour|hours)$/))) return Math.round(Number(m[1]) * 60);
  if ((m = s.match(/^(\d+)\s*(m|min|mins|minute|minutes)?$/))) return Number(m[1]);
  if ((m = s.match(/^(\d+)\s*(?:h|hr|hrs|hours?)\s*,?\s*(\d+)\s*(?:m|min|mins|minutes?)?$/))) return Number(m[1]) * 60 + Number(m[2]);
  return null;
}

/** Minutes as "2h 30m", "45m", "3h". */
export function hm(n: number | null | undefined): string {
  if (n === null || n === undefined) return '—';
  const h = Math.floor(n / 60);
  const m = n % 60;
  if (!h) return `${m}m`;
  return m ? `${h}h ${m}m` : `${h}h`;
}

/** Today's date (yyyy-mm-dd) in the workspace time zone. */
export function todayIn(timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

/** The calendar date (yyyy-mm-dd) of an instant in a time zone. */
export function localDateOf(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
}

/** Monday of the week containing this date. */
export function weekStart(d: string): string {
  const [y, m, day] = d.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, day));
  const dow = (dt.getUTCDay() + 6) % 7;
  dt.setUTCDate(dt.getUTCDate() - dow);
  return dt.toISOString().slice(0, 10);
}

export { PRIORITY_LABEL } from './types';
