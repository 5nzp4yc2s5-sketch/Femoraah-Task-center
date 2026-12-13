import Link from 'next/link';
import { createClient } from '@/lib/supabase/server';
import { activeMembers } from '@/lib/data';
import { ActionForm, SubmitButton } from '@/components/forms';
import { PRIORITIES, PRIORITY_LABEL } from '@/lib/types';
import type { WorkTaskRow } from '@/lib/work';
import { routineToTaskAction } from './actions';
import { StageBadge } from './parts';

/** On a routine: turn this cycle's work into a detailed task when a tick is not enough. The routine is not changed. */
export async function ConvertRoutine({ routineId, title }: { routineId: string; title: string }) {
  const supabase = await createClient();
  const [{ data }, members] = await Promise.all([
    supabase.from('work_task_board').select('id, task_code, title, stage, owner_name').eq('source_routine_id', routineId).order('created_at', { ascending: false }).limit(10),
    activeMembers(),
  ]);
  const tasks = (data ?? []) as Pick<WorkTaskRow, 'id' | 'task_code' | 'title' | 'stage' | 'owner_name'>[];
  return (
    <details className="card mb-2 mt-6 p-5">
      <summary className="cursor-pointer font-semibold text-slate-900">
        Needs more than a tick? Convert to a detailed task
        <span className="mt-0.5 block text-sm font-normal text-slate-500">For work that needs time tracking, collaboration or a review. The routine itself stays as it is.</span>
      </summary>
      <ActionForm action={routineToTaskAction} className="mt-4 space-y-3">
        <input type="hidden" name="routine_id" value={routineId} />
        <label className="block">
          <span className="label">Task name</span>
          <input name="title" className="input" defaultValue={title} maxLength={200} />
        </label>
        <label className="block">
          <span className="label">What needs to be done?</span>
          <textarea name="details" rows={3} className="input" maxLength={4000} placeholder="e.g. Stock count didn’t match; recount and reconcile with Unicommerce" />
        </label>
        <div className="grid gap-3 sm:grid-cols-4">
          <label className="block">
            <span className="label">Priority</span>
            <select name="priority" className="input" defaultValue="Medium">
              {PRIORITIES.map((p) => <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>)}
            </select>
          </label>
          <label className="block">
            <span className="label">Due date</span>
            <input type="date" name="due_date" className="input" />
          </label>
          <label className="block">
            <span className="label">Expected time</span>
            <input name="expected" className="input" placeholder="2h" maxLength={20} />
          </label>
          <label className="block">
            <span className="label">Reviewer</span>
            <select name="reviewer_id" className="input" defaultValue="">
              <option value="">None</option>
              {members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          </label>
        </div>
        <div className="flex justify-end"><SubmitButton pendingText="Creating…">Create detailed task</SubmitButton></div>
      </ActionForm>
      {tasks.length > 0 && (
        <div className="mt-4 border-t border-line pt-3">
          <div className="label">Tasks made from this routine</div>
          <ul className="space-y-1.5 text-sm">
            {tasks.map((t) => (
              <li key={t.id} className="flex items-center gap-2">
                <Link href={`/tasks/${t.id}`} className="link">{t.task_code} {t.title}</Link>
                <StageBadge stage={t.stage} />
                <span className="text-slate-500">{t.owner_name}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </details>
  );
}
