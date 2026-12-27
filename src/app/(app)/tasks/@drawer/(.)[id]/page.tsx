import { notFound } from 'next/navigation';
import { requireMe } from '@/lib/session';
import { createClient } from '@/lib/supabase/server';
import { daysLeftLabel, fmtDate } from '@/lib/format';
import type { TaskRow } from '@/lib/types';
import { ActionForm, SubmitButton } from '@/components/forms';
import { FlagBadge, PriorityBadge, ProgressBar, StatusBadge } from '@/components/badges';
import { LocalTime } from '@/components/local-time';
import { FlagToggle, StatusSelect } from '@/components/status-select';
import { HardRedirect, RouteDrawer } from '@/components/drawer';
import { DetailList, Notice } from '@/components/ui';
import { updateProgressAction } from '../../actions';
import { ProgressFields } from '../../task-fields';

/** Quick view of a task over the Task Board: the facts, quick status and progress. */
export default async function TaskPeek({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ created?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  // A task that was just created goes to its full page.
  if (sp.created) return <HardRedirect to={`/tasks/${id}?created=1`} />;
  const me = await requireMe();
  const supabase = await createClient();
  const [{ data: task }, { data: collabs }, { data: wt }] = await Promise.all([
    supabase.from('task_board').select('*').eq('id', id).maybeSingle<TaskRow>(),
    supabase.from('task_collaborators').select('member_id').eq('task_id', id),
    supabase.from('work_task_board').select('in_workflow, stage').eq('id', id).maybeSingle<{ in_workflow: boolean; stage: string }>(),
  ]);
  if (!task) notFound();
  const collabIds = (collabs ?? []).map((c) => c.member_id as string);
  const canEdit = me.isManager || me.memberId === task.created_by || me.memberId === task.assigned_by;
  const canProgress = canEdit || me.memberId === task.owner_id || collabIds.includes(me.memberId);
  const live = canProgress && !task.archived_at;

  return (
    <RouteDrawer title={task.task_code} fullHref={`/tasks/${task.id}`}>
      <h2 className="text-[19px] font-semibold leading-7 text-slate-900">{task.title}</h2>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <FlagBadge flag={task.flag} />
        {wt?.in_workflow ? <span className="text-xs text-ink-3">In workflow · {wt.stage}</span> : live ? <StatusSelect id={task.id} status={task.status} blocker={task.blocker_reason} /> : <StatusBadge status={task.status} />}
        <PriorityBadge priority={task.priority} />
        {live ? <FlagToggle id={task.id} on={task.is_flagged} /> : task.is_flagged && <span className="text-amber-500">★</span>}
      </div>

      {task.archived_at && (
        <div className="mt-4">
          <Notice tone="warn">This task is archived.</Notice>
        </div>
      )}
      {task.status === 'Blocked' && (
        <div className="mt-4 rounded-lg border border-orange-200 bg-orange-50 px-3.5 py-2.5" role="note">
          <div className="text-xs font-semibold text-orange-800">Blocked{task.blocked_at && <> since <LocalTime iso={task.blocked_at} mode="date" /></>}</div>
          <p className="mt-0.5 whitespace-pre-wrap text-[13.5px] font-medium text-orange-900">{task.blocker_reason || 'No reason recorded'}</p>
        </div>
      )}

      <div className="mt-5">
        <DetailList
          items={[
            { label: 'Assigned to', value: task.owner_name },
            { label: 'Delegated by', value: task.assigned_by_name ?? '—' },
            { label: 'Due', value: <>{fmtDate(task.due_date)} <span className="text-ink-3">({daysLeftLabel(task.days_left)})</span></> },
            { label: 'Start', value: fmtDate(task.start_date) },
            { label: 'Progress', value: <ProgressBar value={task.percent_complete} /> },
            { label: 'Last update', value: <LocalTime iso={task.last_update_at} /> },
          ]}
        />
      </div>

      <div className="mt-5 space-y-3 border-t border-line pt-4">
        <div>
          <div className="text-xs font-medium text-ink-3">Description</div>
          <p className="mt-0.5 whitespace-pre-wrap text-[13.5px] text-slate-700">{task.details || '—'}</p>
        </div>
        <div>
          <div className="text-xs font-medium text-ink-3">Progress note</div>
          <p className="mt-0.5 whitespace-pre-wrap text-[13.5px] text-slate-700">{task.progress_note || '—'}</p>
        </div>
      </div>

      {live && !wt?.in_workflow && (
        <section className="mt-5 rounded-lg border border-line bg-subtle/60 p-4">
          <h3 className="mb-3 text-[13.5px] font-semibold text-slate-900">Update progress</h3>
          <ActionForm action={updateProgressAction} className="space-y-4">
            <input type="hidden" name="id" value={task.id} />
            <ProgressFields task={task} />
            <div className="flex justify-end">
              <SubmitButton>Save progress</SubmitButton>
            </div>
          </ActionForm>
        </section>
      )}
      {!canProgress && <p className="mt-5 text-sm text-ink-3">You can view this task but not change it.</p>}
      <p className="mt-6 text-[13px] text-ink-3">
        History, people, time and editing are on the{' '}
        <a href={`/tasks/${task.id}`} className="link">
          full page
        </a>
        .
      </p>
    </RouteDrawer>
  );
}
