import { ActionForm, ConfirmAction, SubmitButton } from '@/components/forms';
import { LocalTime } from '@/components/local-time';
import { fmtDate } from '@/lib/format';
import { HANDOVER_LABEL, hm, type Handover, type TimeEntryRow, type WorkTaskRow } from '@/lib/work';
import { addLinkAction, commentAction, editTimeAction, removeLinkAction, voidTimeAction } from './actions';
import { QuickLog, RunningTimer } from './quick-log';
import { Avatar, StageBadge, StageTrack, TimeMeter } from './parts';
import { WorkflowPanel } from './workflow-panel';

type Member = { id: string; name: string };

export interface Comment {
  id: number;
  author_id: string | null;
  kind: 'comment' | 'feedback';
  body: string;
  created_at: string;
}
export interface TaskLink {
  id: number;
  url: string;
  label: string;
  added_by: string | null;
  added_at: string;
}
export interface TimeChange {
  id: number;
  entry_id: string;
  changed_by: string | null;
  action: 'edited' | 'voided';
  old_values: Record<string, unknown>;
  new_values: Record<string, unknown>;
  reason: string;
  created_at: string;
}

/** Top of the task page: stage track, who has it, the one action that matters now. */
export function WorkflowCard({
  t,
  meId,
  isManager,
  members,
  nameOf,
  handovers,
}: {
  t: WorkTaskRow;
  meId: string;
  isManager: boolean;
  members: Member[];
  nameOf: (id: string | null) => string;
  handovers: Handover[];
}) {
  const reviewerApproved = !!t.reviewer_id && handovers.some((h) => h.action === 'approved' && h.from_member_id === t.reviewer_id);
  const reviewers = [...new Set(handovers.filter((h) => h.action === 'submitted' || h.action === 'forwarded').map((h) => h.to_member_id).filter(Boolean))] as string[];
  return (
    <section className="card p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Avatar name={t.owner_name} />
          <div>
            <div className="text-xs text-slate-500">{t.stage === 'Closed' ? 'Closed by' : t.stage === 'Completed' ? 'Completed by' : t.stage === 'In Review' ? 'With reviewer' : 'Current owner'}</div>
            <div className="font-semibold text-slate-900">{t.stage === 'Closed' ? nameOf(t.closed_by) : t.owner_name}</div>
          </div>
        </div>
        <StageBadge stage={t.stage} />
      </div>
      <div className="mt-5"><StageTrack stage={t.stage} /></div>
      <div className="mt-5">
        <WorkflowPanel
          taskId={t.id}
          stage={t.stage}
          meId={meId}
          isManager={isManager}
          ownerId={t.owner_id}
          ownerName={t.owner_name ?? 'someone'}
          assignedBy={t.assigned_by}
          createdBy={t.created_by}
          sentById={t.review_requested_by}
          sentByName={t.review_requested_by_name}
          reviewerId={t.reviewer_id}
          reviewerName={t.reviewer_name}
          reviewerApproved={reviewerApproved}
          members={members}
          archived={!!t.archived_at}
        />
      </div>
      <dl className="mt-5 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-line pt-4 text-sm sm:grid-cols-4">
        <div><dt className="label">Original creator</dt><dd>{t.created_by_name}</dd></div>
        <div><dt className="label">Assigned by</dt><dd>{t.assigned_by_name}</dd></div>
        <div>
          <dt className="label">Required reviewer</dt>
          <dd>{t.reviewer_name ? <>{t.reviewer_name}{reviewerApproved && <span className="ml-1 text-green-700">✓</span>}</> : '—'}</dd>
        </div>
        <div><dt className="label">Reviewed by</dt><dd>{reviewers.length ? reviewers.map(nameOf).join(', ') : '—'}</dd></div>
        {(t.team_name || t.project_name) && (
          <div className="col-span-2"><dt className="label">Department · Project</dt><dd>{[t.team_name, t.project_name].filter(Boolean).join(' · ')}</dd></div>
        )}
      </dl>
    </section>
  );
}

/** Time: expected vs actual, per person, every entry, and logging. */
export function TimeCard({
  t,
  meId,
  isManager,
  entries,
  today,
  running,
}: {
  t: WorkTaskRow;
  meId: string;
  isManager: boolean;
  entries: TimeEntryRow[];
  today: string;
  running: TimeEntryRow | null;
}) {
  const live = entries.filter((e) => !e.voided_at && !e.is_running);
  const byPerson = new Map<string, { name: string; minutes: number }>();
  for (const e of live) {
    const cur = byPerson.get(e.member_id) ?? { name: e.member_name, minutes: 0 };
    cur.minutes += e.minutes;
    byPerson.set(e.member_id, cur);
  }
  const people = [...byPerson.values()].sort((a, b) => b.minutes - a.minutes);
  const total = live.reduce((s, e) => s + e.minutes, 0);
  const max = Math.max(1, ...people.map((p) => p.minutes));
  const canLog = !t.archived_at && t.stage !== 'Closed';
  const runningHere = running && running.task_id === t.id;
  return (
    <section id="log-time" className="card scroll-mt-6 p-5">
      <h2 className="mb-3 font-semibold text-slate-900">Time</h2>
      <TimeMeter logged={total} expected={t.expected_minutes} />
      {people.length > 0 && (
        <ul className="mt-4 space-y-2">
          {people.map((p) => (
            <li key={p.name} className="flex items-center gap-3 text-sm">
              <span className="w-24 shrink-0 truncate text-slate-700">{p.name}</span>
              <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-100">
                <span className="bar-grow-x block h-full rounded-full bg-navy-600" style={{ width: `${(p.minutes / max) * 100}%` }} />
              </span>
              <span className="w-16 text-right tabular-nums text-slate-900">{hm(p.minutes)}</span>
            </li>
          ))}
        </ul>
      )}

      {canLog && (
        <div className="mt-5 border-t border-line pt-4">
          {runningHere ? (
            <RunningTimer title={t.title} startedAt={running!.started_at!} />
          ) : (
            <QuickLog today={today} taskId={t.id} timerRunning={!!running} />
          )}
          {running && !runningHere && <p className="mt-2 text-xs text-slate-500">Your timer is running on “{running.title}”. Stop it on My Work to time this task.</p>}
        </div>
      )}

      {entries.length > 0 && (
        <details className="mt-4" open={entries.length <= 6}>
          <summary className="cursor-pointer text-sm font-medium text-slate-700">Time entries ({entries.length})</summary>
          <ul className="mt-2 divide-y divide-line text-sm">
            {entries.map((e) => (
              <TimeEntryItem key={e.id} e={e} canChange={(e.member_id === meId && !e.is_locked) || isManager} today={today} showTitle={false} />
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

export function TimeEntryItem({ e, canChange, today, showTitle = true, footer }: { e: TimeEntryRow; canChange: boolean; today: string; showTitle?: boolean; footer?: React.ReactNode }) {
  const removed = !!e.voided_at;
  return (
    <li className={`py-2.5 ${removed ? 'opacity-60' : ''}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className={`text-slate-900 ${removed ? 'line-through' : ''}`}>
            {showTitle ? <span className="font-medium">{e.title}</span> : <span className="font-medium">{e.member_name}</span>}
            {e.description && <span className="text-slate-600"> · {e.description}</span>}
          </div>
          <div className="text-xs text-slate-500">
            {fmtDate(e.work_date)}
            {e.source === 'timer' && ' · timer'}
            {e.started_at && e.ended_at && e.source === 'manual' && <> · <LocalTime iso={e.started_at} />–</>}
            {e.edited_at && ' · edited'}
            {e.is_locked && !removed && ' · locked after approval'}
            {removed && ` · removed: ${e.void_reason}`}
            {e.link_url && <> · <a href={e.link_url} target="_blank" rel="noreferrer" className="link">link</a></>}
          </div>
          {footer}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <span className={`font-semibold tabular-nums ${removed ? 'line-through' : 'text-slate-900'}`}>{e.is_running ? 'running' : hm(e.minutes)}</span>
          {canChange && !removed && !e.is_running && (
            <>
              <details className="relative">
                <summary className="btn-ghost cursor-pointer list-none px-2 py-1 text-xs">Edit</summary>
                <div className="absolute right-0 z-20 mt-1 w-72 rounded-xl border border-line bg-surface p-3 shadow-lg">
                  <ActionForm action={editTimeAction} className="space-y-2">
                    <input type="hidden" name="id" value={e.id} />
                    <div className="flex gap-2">
                      <input type="date" name="work_date" defaultValue={e.work_date} max={today} className="input" aria-label="Entry date" />
                      <input name="duration" defaultValue={hm(e.minutes)} className="input w-24" aria-label="Entry time" />
                    </div>
                    <input name="title" defaultValue={e.own_title} className="input" placeholder={e.task_id ? 'Title (optional)' : 'Title'} aria-label="Entry title" />
                    <input name="description" defaultValue={e.description} className="input" placeholder="Description" aria-label="Entry description" />
                    <input name="reason" className="input" placeholder="Why the change? (kept in history)" aria-label="Reason for change" />
                    <div className="flex justify-end"><SubmitButton className="btn-primary px-3 py-1.5 text-xs">Save</SubmitButton></div>
                  </ActionForm>
                </div>
              </details>
              <ConfirmAction
                action={voidTimeAction}
                label="Remove"
                title="Remove this time entry?"
                body="It stops counting toward totals but stays in the history with your reason. Nothing is deleted."
                confirmLabel="Remove"
                className="btn-ghost px-2 py-1 text-xs text-red-700"
                hidden={{ id: e.id }}
                withNote
                noteRequired
              />
            </>
          )}
        </div>
      </div>
    </li>
  );
}

export function CommentsCard({ taskId, comments, nameOf, canComment }: { taskId: string; comments: Comment[]; nameOf: (id: string | null) => string; canComment: boolean }) {
  return (
    <section className="card p-5">
      <h2 className="mb-3 font-semibold text-slate-900">Comments and feedback</h2>
      {comments.length === 0 && <p className="text-sm text-slate-500">No comments yet.</p>}
      <ul className="space-y-3">
        {comments.map((c) => (
          <li key={c.id} className="fade-up flex gap-3">
            <Avatar name={nameOf(c.author_id)} size="sm" />
            <div className={`min-w-0 flex-1 rounded-xl px-3 py-2 text-sm ${c.kind === 'feedback' ? 'border border-amber-200 bg-amber-50' : 'bg-subtle'}`}>
              <div className="text-xs text-slate-500">
                <span className="font-medium text-slate-700">{nameOf(c.author_id)}</span>
                {c.kind === 'feedback' && <span className="ml-1 font-medium text-amber-800">· review feedback</span>} · <LocalTime iso={c.created_at} />
              </div>
              <p className="mt-0.5 whitespace-pre-wrap text-slate-800">{c.body}</p>
            </div>
          </li>
        ))}
      </ul>
      {canComment && (
        <ActionForm action={commentAction} className="mt-4 flex gap-2" resetOnSuccess>
          <input type="hidden" name="id" value={taskId} />
          <input name="body" className="input" placeholder="Add a comment…" maxLength={4000} aria-label="Comment" />
          <SubmitButton className="btn-secondary" pendingText="…">Post</SubmitButton>
        </ActionForm>
      )}
    </section>
  );
}

export function LinksCard({ taskId, links, canAdd, canRemove }: { taskId: string; links: TaskLink[]; canAdd: boolean; canRemove: (l: TaskLink) => boolean }) {
  return (
    <section className="card p-5">
      <h2 className="mb-2 font-semibold text-slate-900">Files and links</h2>
      {links.length === 0 && <p className="text-sm text-slate-500">No links yet. Paste a Drive, Sheets or any other link.</p>}
      <ul className="space-y-1.5">
        {links.map((l) => (
          <li key={l.id} className="flex items-center justify-between gap-2 text-sm">
            <a href={l.url} target="_blank" rel="noreferrer" className="link truncate">{l.label || l.url.replace(/^https?:\/\//, '').slice(0, 40)}</a>
            {canRemove(l) && (
              <ConfirmAction action={removeLinkAction} label="Remove" title="Remove this link?" body="The link stays in the task history." confirmLabel="Remove" className="btn-ghost px-2 py-1 text-xs text-red-700" hidden={{ link_id: String(l.id) }} />
            )}
          </li>
        ))}
      </ul>
      {canAdd && (
        <ActionForm action={addLinkAction} className="mt-3 space-y-2" resetOnSuccess>
          <input type="hidden" name="id" value={taskId} />
          <input name="url" className="input" placeholder="https://…" aria-label="Link" />
          <div className="flex gap-2">
            <input name="label" className="input" placeholder="Name (optional)" maxLength={120} aria-label="Link name" />
            <SubmitButton className="btn-secondary" pendingText="…">Add</SubmitButton>
          </div>
        </ActionForm>
      )}
    </section>
  );
}

export type TimelineItem = { at: string; kind: string; actor: string; summary: string; note?: string };

const DOT: Record<string, string> = {
  handover: 'bg-violet-500',
  approved: 'bg-green-600',
  changes: 'bg-amber-500',
  comment: 'bg-slate-400',
  time: 'bg-navy-600',
  timeedit: 'bg-orange-400',
  done: 'bg-green-600',
};

/** One history for the task: handovers, comments, time entries, edits and the classic task history. */
export function buildTimeline(
  activity: { at: string; kind: string; summary: string; actor_name: string | null }[],
  handovers: Handover[],
  comments: Comment[],
  entries: TimeEntryRow[],
  changes: TimeChange[],
  nameOf: (id: string | null) => string,
): TimelineItem[] {
  const handoverTimes = new Set(handovers.map((h) => h.created_at));
  const commentFromHandover = new Set(handovers.filter((h) => h.note).map((h) => `${h.created_at}|${h.note.trim()}`));
  const items: TimelineItem[] = [];
  for (const a of activity) {
    // The workflow already explains these rows (same transaction, same time).
    if (handoverTimes.has(a.at) && (a.kind === 'assignment' || a.kind === 'progress')) continue;
    items.push({ at: a.at, kind: a.kind === 'assignment' ? 'handover' : a.kind, actor: a.actor_name ?? 'System', summary: a.summary });
  }
  for (const h of handovers) {
    const label = HANDOVER_LABEL[h.action] ?? h.action;
    const target =
      h.action === 'created' || h.action === 'converted_from_routine'
        ? ` and assigned to ${nameOf(h.to_member_id)}`
        : h.to_member_id && h.from_member_id
          ? `: ${nameOf(h.from_member_id)} → ${nameOf(h.to_member_id)}`
          : '';
    items.push({
      at: h.created_at,
      kind: h.action === 'approved' || h.action === 'completed' || h.action === 'closed' ? 'approved' : h.action === 'changes_requested' ? 'changes' : 'handover',
      actor: nameOf(h.actor_id),
      summary: `${label}${target}`,
      note: h.note || undefined,
    });
  }
  for (const c of comments) {
    if (commentFromHandover.has(`${c.created_at}|${c.body.trim()}`)) continue;
    items.push({ at: c.created_at, kind: 'comment', actor: nameOf(c.author_id), summary: c.kind === 'feedback' ? 'Feedback' : 'Comment', note: c.body });
  }
  for (const e of entries) {
    if (e.is_running) continue;
    items.push({ at: e.created_at, kind: 'time', actor: e.member_name, summary: `Logged ${hm(e.minutes)} for ${fmtDate(e.work_date)}${e.source === 'timer' ? ' (timer)' : ''}`, note: e.description || undefined });
  }
  for (const c of changes) {
    const o = c.old_values as { minutes?: number };
    const n = c.new_values as { minutes?: number };
    items.push({
      at: c.created_at,
      kind: 'timeedit',
      actor: nameOf(c.changed_by),
      summary: c.action === 'voided' ? `Removed a ${hm(o.minutes ?? 0)} time entry` : `Changed a time entry ${hm(o.minutes ?? 0)} → ${hm(n.minutes ?? 0)}`,
      note: c.reason || undefined,
    });
  }
  return items.sort((a, b) => b.at.localeCompare(a.at));
}

export function Timeline({ items }: { items: TimelineItem[] }) {
  if (!items.length) return <p className="text-sm text-slate-500">No changes recorded yet.</p>;
  return (
    <ol className="relative space-y-3.5 before:absolute before:bottom-1 before:left-[3px] before:top-1 before:w-px before:bg-line">
      {items.map((h, i) => (
        <li key={i} className="relative flex gap-2.5 pl-0 text-sm">
          <span className={`relative mt-1.5 h-[7px] w-[7px] shrink-0 rounded-full ring-2 ring-white ${DOT[h.kind] ?? 'bg-slate-300'}`} aria-hidden />
          <div className="min-w-0">
            <div className="text-slate-800">{h.summary}</div>
            {h.note && <div className="mt-0.5 whitespace-pre-wrap rounded-md bg-subtle px-2 py-1 text-[13px] text-slate-700">“{h.note}”</div>}
            <div className="text-xs text-slate-500">{h.actor} · <LocalTime iso={h.at} /></div>
          </div>
        </li>
      ))}
    </ol>
  );
}

export { StageBadge };
