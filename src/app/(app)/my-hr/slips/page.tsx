import { requireMe } from '@/lib/session';
import { createClient } from '@/lib/supabase/server';
import { friendlyError } from '@/lib/format';
import { daysOf, inr, monthLabel, type MySlip } from '@/lib/hr';
import { BackLink, EmptyState, Notice, PageHeader } from '@/components/ui';

export const metadata = { title: 'My salary slips' };

export default async function MySlipsPage() {
  await requireMe();
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('hr_my_slips');
  const slips = (data ?? []) as MySlip[];
  return (
    <div className="max-w-3xl">
      <BackLink href="/my-hr">My Pay &amp; Leave</BackLink>
      <PageHeader title="My salary slips" subtitle="Every month that has been finalised and shared with you." />
      {error && <Notice tone="error">{friendlyError(error.message)}</Notice>}
      {slips.length === 0 && !error && <EmptyState title="No salary slips yet" body="They show here once payroll is finalised and shared." />}
      <ul className="grid gap-3 sm:grid-cols-2">
        {slips.map((s) => (
          <li key={s.id} className="card flex items-center justify-between gap-3 px-4 py-3.5">
            <div>
              <div className="text-sm font-medium text-slate-900">
                {monthLabel(s.month)}
                {s.version > 1 && <span className="ml-1.5 text-xs text-ink-3">corrected</span>}
              </div>
              <div className="mt-1 text-[22px] font-semibold leading-none tabular-nums text-slate-900">{inr(s.net_paise)}</div>
              <div className="mt-1 text-xs text-ink-3">
                Gross {inr(s.gross_paise)} · cut {inr(s.deductions_paise)} · {daysOf(s.paid_days, s.divisor ?? s.days_in_month)} days paid
              </div>
            </div>
            <div className="flex flex-col gap-1.5">
              <a href={`/salary-slip/${s.id}?inline=1`} target="_blank" rel="noopener" className="btn-secondary text-center">
                View
              </a>
              <a href={`/salary-slip/${s.id}`} className="btn-primary text-center">
                PDF
              </a>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
