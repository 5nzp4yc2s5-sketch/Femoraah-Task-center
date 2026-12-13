import Link from 'next/link';
import { requireMe } from '@/lib/session';
import { createClient } from '@/lib/supabase/server';
import { activeMembers } from '@/lib/data';
import { ActionForm, SubmitButton } from '@/components/forms';
import { PageHeader } from '@/components/ui';
import { PRIORITIES, PRIORITY_LABEL } from '@/lib/types';
import { todayIn } from '@/lib/work';
import { createWorkTaskAction } from '../actions';

export const metadata = { title: 'Assign task' };

export default async function AssignTask() {
  const me = await requireMe();
  const supabase = await createClient();
  const [members, { data: teams }, { data: projects }] = await Promise.all([
    activeMembers(),
    supabase.from('teams').select('id, name').eq('is_active', true).order('name'),
    supabase.from('work_projects').select('id, name').eq('is_active', true).order('name'),
  ]);
  const today = todayIn(me.timezone);
  return (
    <div className="max-w-3xl">
      <Link href="/work" className="link text-sm">← My Work</Link>
      <PageHeader
        title={me.isManager ? 'Assign a task' : 'New task'}
        subtitle={
          me.isManager
            ? 'Pick one or more people. Each person gets their own copy of the task and a notification.'
            : 'Create a task for yourself. When your part is done, send it for review from the task page.'
        }
      />
      <ActionForm action={createWorkTaskAction} className="card space-y-5 p-5">
        <label className="block">
          <span className="label">Task name</span>
          <input name="title" className="input text-base" required maxLength={200} placeholder="e.g. Prepare Myntra sales report" autoFocus />
        </label>
        <label className="block">
          <span className="label">Description</span>
          <textarea name="details" rows={4} className="input" maxLength={5000} placeholder="What needs to be done, and what does done look like?" />
        </label>

        {me.isManager ? (
          <fieldset>
            <legend className="label">Assign to</legend>
            <div className="flex flex-wrap gap-2">
              {members.map((m) => (
                <label key={m.id} className="cursor-pointer">
                  <input type="checkbox" name="owners" value={m.id} className="peer sr-only" />
                  <span className="inline-flex items-center gap-2 rounded-full border border-line-strong bg-surface py-1 pl-1 pr-3 text-sm text-slate-700 transition-all peer-checked:border-navy-700 peer-checked:bg-navy-700 peer-checked:text-white peer-focus-visible:ring-2 peer-focus-visible:ring-navy-600">
                    <span className="flex h-6 w-6 items-center justify-center rounded-full bg-navy-100 text-[11px] font-semibold text-navy-800">{m.name.slice(0, 1)}</span>
                    {m.name}
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
        ) : (
          <input type="hidden" name="owners" value={me.memberId} />
        )}

        <div className="grid gap-4 sm:grid-cols-3">
          <label className="block">
            <span className="label">Priority</span>
            <select name="priority" className="input" defaultValue="Medium">
              {PRIORITIES.map((p) => <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>)}
            </select>
          </label>
          <label className="block">
            <span className="label">Start date</span>
            <input type="date" name="start_date" className="input" defaultValue={today} />
          </label>
          <label className="block">
            <span className="label">Due date</span>
            <input type="date" name="due_date" className="input" min={today} />
          </label>
          <label className="block">
            <span className="label">Expected time</span>
            <input name="expected" className="input" placeholder="e.g. 3h or 2h 30m" maxLength={20} />
          </label>
          <label className="block sm:col-span-2">
            <span className="label">Reviewer (optional)</span>
            <select name="reviewer_id" className="input" defaultValue="">
              <option value="">No required reviewer</option>
              {members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
            <span className="mt-1 block text-xs text-slate-500">If set, the task cannot be completed until this person approves it.</span>
          </label>
          <label className="block">
            <span className="label">Department</span>
            <select name="team_id" className="input" defaultValue="">
              <option value="">—</option>
              {(teams ?? []).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </label>
          <label className="block sm:col-span-2">
            <span className="label">Project</span>
            <select name="project_id" className="input" defaultValue="">
              <option value="">—</option>
              {(projects ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            {me.isManager && <Link href="/work/projects" className="mt-1 inline-block text-xs text-navy-700 hover:underline">Manage projects</Link>}
          </label>
        </div>

        <fieldset>
          <legend className="label">Supporting files or links (optional)</legend>
          <div className="space-y-2">
            {[0, 1].map((i) => (
              <div key={i} className="flex gap-2">
                <input name="link_url" className="input" placeholder="https://drive.google.com/…" maxLength={2000} aria-label={`Link ${i + 1}`} />
                <input name="link_label" className="input w-44" placeholder="Name" maxLength={120} aria-label={`Link ${i + 1} name`} />
              </div>
            ))}
          </div>
        </fieldset>

        <div className="flex justify-end gap-2 border-t border-line pt-4">
          <Link href="/work" className="btn-secondary">Cancel</Link>
          <SubmitButton pendingText="Creating…">{me.isManager ? 'Assign task' : 'Create task'}</SubmitButton>
        </div>
      </ActionForm>
    </div>
  );
}
