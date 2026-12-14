import Link from 'next/link';
import { requireManager } from '@/lib/session';
import { createClient } from '@/lib/supabase/server';
import { ActionForm, SubmitButton } from '@/components/forms';
import { EmptyState, PageHeader } from '@/components/ui';
import { saveProjectAction } from '../actions';

export const metadata = { title: 'Projects' };

export default async function Projects() {
  await requireManager();
  const supabase = await createClient();
  const [{ data: projects }, { data: teams }] = await Promise.all([
    supabase.from('work_projects').select('id, name, team_id, is_active').order('is_active', { ascending: false }).order('name'),
    supabase.from('teams').select('id, name').eq('is_active', true).order('name'),
  ]);
  const teamOptions = (teams ?? []) as { id: string; name: string }[];
  return (
    <div className="max-w-3xl">
      <Link href="/work" className="link text-sm">← My Work</Link>
      <PageHeader title="Projects" subtitle="Optional tags for tasks and work logs, so time can be filtered by project. Departments are the teams set up under Attendance." />
      <ActionForm action={saveProjectAction} className="card mb-5 flex flex-col gap-2 p-4 sm:flex-row" resetOnSuccess>
        <input name="name" className="input" placeholder="New project, e.g. Myntra" maxLength={80} required aria-label="Project name" />
        <select name="team_id" className="input sm:w-48" defaultValue="" aria-label="Department">
          <option value="">Any department</option>
          {teamOptions.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
        <SubmitButton>Add</SubmitButton>
      </ActionForm>
      {!projects?.length && <EmptyState title="No projects yet" body="Add the first one above." />}
      <ul className="space-y-2">
        {(projects ?? []).map((p) => (
          <li key={p.id} className="card p-3">
            <ActionForm action={saveProjectAction} className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <input type="hidden" name="id" value={p.id} />
              <input name="name" defaultValue={p.name} className="input" maxLength={80} aria-label="Project name" />
              <select name="team_id" className="input sm:w-48" defaultValue={p.team_id ?? ''} aria-label="Department">
                <option value="">Any department</option>
                {teamOptions.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
              <select name="is_active" className="input sm:w-32" defaultValue={p.is_active ? '1' : '0'} aria-label="Status">
                <option value="1">Active</option>
                <option value="0">Hidden</option>
              </select>
              <SubmitButton className="btn-secondary">Save</SubmitButton>
            </ActionForm>
          </li>
        ))}
      </ul>
    </div>
  );
}
