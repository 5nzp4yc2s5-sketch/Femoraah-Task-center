import { requireMe } from '@/lib/session';
import { createClient } from '@/lib/supabase/server';
import { friendlyError } from '@/lib/format';
import type { NotificationRow } from '@/lib/work';
import { EmptyState, Notice, PageHeader } from '@/components/ui';
import { LocalTime } from '@/components/local-time';
import { markReadAction, openNotificationAction } from '../work/actions';

export const metadata = { title: 'Notifications' };

const ICON: Record<string, { tone: string; d: string }> = {
  assigned: { tone: 'bg-navy-100 text-navy-800', d: 'M12 5v14M5 12h14' },
  review_requested: { tone: 'bg-violet-100 text-violet-700', d: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12zm10 3a3 3 0 100-6 3 3 0 000 6z' },
  forwarded: { tone: 'bg-violet-100 text-violet-700', d: 'M5 12h14m-6-6l6 6-6 6' },
  changes_requested: { tone: 'bg-amber-100 text-amber-800', d: 'M4 4v5h5M20 20v-5h-5M5.6 15a7 7 0 0012.3 2M18.4 9A7 7 0 006.1 7' },
  approved: { tone: 'bg-green-100 text-green-700', d: 'M5 12.5l4.5 4.5L19 7.5' },
  completed: { tone: 'bg-green-100 text-green-700', d: 'M5 12.5l4.5 4.5L19 7.5' },
  closed: { tone: 'bg-slate-100 text-slate-600', d: 'M5 12.5l4.5 4.5L19 7.5' },
  reopened: { tone: 'bg-blue-100 text-blue-700', d: 'M4 4v5h5M5.6 15a7 7 0 1012.3-6' },
  feedback: { tone: 'bg-slate-100 text-slate-700', d: 'M21 12a8 8 0 01-11.6 7.1L4 20l1-4.4A8 8 0 1121 12z' },
  due_soon: { tone: 'bg-amber-100 text-amber-800', d: 'M12 7v5l3 2M21 12a9 9 0 11-18 0 9 9 0 0118 0z' },
  overdue: { tone: 'bg-red-100 text-red-700', d: 'M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z' },
  review_waiting: { tone: 'bg-violet-100 text-violet-700', d: 'M12 7v5l3 2M21 12a9 9 0 11-18 0 9 9 0 0118 0z' },
  hr: { tone: 'bg-teal-100 text-teal-800', d: 'M17 20h5v-2a3 3 0 00-5.4-1.8M9 20H2v-2a3 3 0 015.4-1.8M15 7a3 3 0 11-6 0 3 3 0 016 0z' },
};

export default async function Notifications({ searchParams }: { searchParams: Promise<{ all?: string }> }) {
  const sp = await searchParams;
  await requireMe();
  const supabase = await createClient();
  let q = supabase.from('notifications').select('id, kind, task_id, link, title, body, created_at, read_at').order('created_at', { ascending: false }).limit(150);
  if (!sp.all) q = q.gte('created_at', new Date(Date.now() - 30 * 864e5).toISOString());
  const { data, error } = await q;
  const rows = (data ?? []) as NotificationRow[];
  const unread = rows.filter((r) => !r.read_at).length;
  return (
    <div className="max-w-3xl">
      <PageHeader
        title="Notifications"
        subtitle="Assignments, reviews, feedback, deadlines and HR updates. Tap one to open it."
        actions={
          unread > 0 ? (
            <form action={markReadAction}>
              <button className="btn-secondary">Mark all as read</button>
            </form>
          ) : undefined
        }
      />
      {error && <Notice tone="error">{friendlyError(error.message)}</Notice>}
      {rows.length === 0 && !error && <EmptyState title="You are all caught up" body="When someone assigns you work or sends you something to review, it shows up here." />}
      <ul className="space-y-2">
        {rows.map((n, i) => {
          const ic = ICON[n.kind] ?? ICON.feedback;
          return (
            <li key={n.id} className="fade-up" style={{ animationDelay: `${Math.min(i, 10) * 25}ms` }}>
              <form action={openNotificationAction}>
                <input type="hidden" name="id" value={n.id} />
                {n.task_id && <input type="hidden" name="task_id" value={n.task_id} />}
                {n.link && <input type="hidden" name="link" value={n.link} />}
                <button
                  className={`card flex w-full items-start gap-3 px-4 py-3 text-left transition-all hover:-translate-y-px hover:border-line-strong hover:shadow-sm ${n.read_at ? 'opacity-70' : ''}`}
                >
                  <span className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${ic.tone}`} aria-hidden>
                    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d={ic.d} /></svg>
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className={`block text-sm ${n.read_at ? 'text-slate-700' : 'font-semibold text-slate-900'}`}>{n.title}</span>
                    {n.body && <span className="mt-0.5 block truncate text-sm text-slate-600">{n.body}</span>}
                    <span className="mt-0.5 block text-xs text-slate-500"><LocalTime iso={n.created_at} mode="relative" /></span>
                  </span>
                  {!n.read_at && <span className="mt-2 h-2 w-2 shrink-0 rounded-full bg-red-500" aria-label="Unread" />}
                </button>
              </form>
            </li>
          );
        })}
      </ul>
      {!sp.all && rows.length > 0 && <p className="mt-4 text-sm text-slate-500">Showing the last 30 days. <a href="/notifications?all=1" className="link">Show older</a></p>}
    </div>
  );
}
