'use server';

import { getSessionStatus } from '@/lib/session';
import { createClient } from '@/lib/supabase/server';

export interface SearchHit {
  kind: 'Task' | 'Backlog' | 'Routine';
  code: string;
  title: string;
  href: string;
  meta?: string;
}

/**
 * Global search for the command palette. Reads with the signed-in person's session, so row-level
 * security decides what they can find: nobody finds a record they could not already open.
 */
export async function searchAction(raw: string): Promise<SearchHit[]> {
  const status = await getSessionStatus();
  if (!status.verified) return [];
  const q = raw.trim().slice(0, 80);
  if (q.length < 2) return [];
  // Strip characters that mean something to PostgREST filters.
  const safe = q.replace(/[%,()*\\]/g, ' ').trim();
  if (!safe) return [];
  const like = `%${safe}%`;
  const num = /^\D*(\d{1,6})$/.exec(safe)?.[1];
  const supabase = await createClient();

  const [tasks, backlog, routines] = await Promise.all([
    supabase
      .from('task_board')
      .select('id, task_code, title, status, owner_name')
      .is('archived_at', null)
      .or(num ? `title.ilike.${like},task_no.eq.${num}` : `title.ilike.${like}`)
      .order('last_update_at', { ascending: false })
      .limit(8),
    supabase
      .from('backlog_board')
      .select('id, backlog_code, title, status')
      .or(num ? `title.ilike.${like},backlog_no.eq.${num}` : `title.ilike.${like}`)
      .limit(5),
    supabase
      .from('routine_board')
      .select('id, routine_code, title, owner_name')
      .or(num ? `title.ilike.${like},routine_no.eq.${num}` : `title.ilike.${like}`)
      .limit(5),
  ]);

  const hits: SearchHit[] = [];
  for (const t of (tasks.data ?? []) as { id: string; task_code: string; title: string; status: string; owner_name: string | null }[]) {
    hits.push({ kind: 'Task', code: t.task_code, title: t.title, href: `/tasks/${t.id}`, meta: [t.status, t.owner_name].filter(Boolean).join(' · ') });
  }
  for (const b of (backlog.data ?? []) as { id: string; backlog_code: string; title: string; status: string }[]) {
    hits.push({ kind: 'Backlog', code: b.backlog_code, title: b.title, href: `/backlog/${b.id}`, meta: b.status });
  }
  for (const r of (routines.data ?? []) as { id: string; routine_code: string; title: string; owner_name: string | null }[]) {
    hits.push({ kind: 'Routine', code: r.routine_code, title: r.title, href: `/routines/${r.id}`, meta: r.owner_name ?? undefined });
  }
  return hits;
}
