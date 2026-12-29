import Link from 'next/link';
import { requireHr } from '@/lib/session';
import { createClient } from '@/lib/supabase/server';
import { addDays, dayParts, friendlyError } from '@/lib/format';
import type { LeaveRequest } from '@/lib/hr';
import { EmptyState, Notice, PageHeader, Panel } from '@/components/ui';
import { Face } from '../parts';
import { LeaveCard } from './cards';

export const metadata = { title: 'Leave' };

const STATUSES = [
  { key: 'Pending', label: 'Waiting' },
  { key: 'Approved', label: 'Approved' },
  { key: 'Rejected', label: 'Not approved' },
  { key: 'all', label: 'All' },
] as const;

export default async function LeavePage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const sp = await searchParams;
  const me = await requireHr('approver');
  const status = STATUSES.some((s) => s.key === sp.status) ? sp.status! : 'Pending';
  const today = new Date().toLocaleDateString('en-CA', { timeZone: me.timezone });
  const supabase = await createClient();
  const [list, approved] = await Promise.all([
    supabase.rpc('hr_leave_requests_list', { p_status: status === 'all' ? null : status }),
    supabase.rpc('hr_leave_requests_list', { p_status: 'Approved' }),
  ]);
  const err = list.error ?? approved.error;
  const rows = (Array.isArray(list.data) ? list.data : []) as LeaveRequest[];
  const away = (Array.isArray(approved.data) ? approved.data : []) as LeaveRequest[];

  const days = Array.from({ length: 30 }, (_, i) => addDays(today, i));
  const onLeave = (d: string) => away.filter((r) => r.start_date <= d && r.end_date >= d);
  const chip = (on: boolean) =>
    `rounded-full border px-3 py-1.5 text-sm font-medium transition ${on ? 'border-navy-800 bg-navy-800 text-white' : 'border-line bg-white text-slate-700 hover:border-navy-600/40'}`;

  return (
    <>
      <PageHeader title="Leave" subtitle="Approved leave is added to Team Calendar, attendance and pay automatically." />
      {err && <Notice tone="error">{friendlyError(err.message)}</Notice>}

      <Panel title="Who is away" hint="Next 30 days" bodyClassName="overflow-x-auto px-3 py-3">
        <div className="flex min-w-max gap-1">
          {days.map((d) => {
            const p = dayParts(d);
            const who = onLeave(d);
            const weekend = p.weekday === 'Sun';
            return (
              <div
                key={d}
                className={`flex w-10 flex-col items-center gap-1 rounded-lg py-1.5 ${d === today ? 'bg-navy-50 ring-1 ring-navy-100' : weekend ? 'bg-subtle' : ''}`}
                title={who.length ? `${p.title}: ${who.map((w) => w.name).join(', ')}` : p.title}
              >
                <span className="text-[10px] uppercase text-ink-3">{p.weekday.slice(0, 2)}</span>
                <span className="text-sm font-semibold tabular-nums text-slate-900">{p.day}</span>
                <div className="flex min-h-[1.75rem] flex-col items-center -space-y-2">
                  {who.slice(0, 3).map((w) => (
                    <Face key={w.id} name={w.name} size="sm" />
                  ))}
                  {who.length > 3 && <span className="pt-2.5 text-[10px] text-ink-3">+{who.length - 3}</span>}
                </div>
              </div>
            );
          })}
        </div>
      </Panel>

      <div className="mb-4 mt-6 flex flex-wrap gap-2" aria-label="Status">
        {STATUSES.map((s) => (
          <Link key={s.key} href={s.key === 'Pending' ? '/hr/leave' : `/hr/leave?status=${s.key}`} className={chip(status === s.key)} aria-current={status === s.key ? 'true' : undefined}>
            {s.label}
          </Link>
        ))}
      </div>

      {rows.length === 0 ? (
        <EmptyState icon={status === 'Pending' ? 'check' : 'inbox'} title={status === 'Pending' ? 'Nothing waiting' : 'No leave requests here'} />
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {rows.map((r) => (
            <LeaveCard key={r.id} r={r} />
          ))}
        </div>
      )}
    </>
  );
}
