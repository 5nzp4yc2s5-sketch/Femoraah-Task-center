import Link from 'next/link';
import { requireHr } from '@/lib/session';
import { createClient } from '@/lib/supabase/server';
import { fmtClock, fmtDate, friendlyError } from '@/lib/format';
import { inr, monthKey, monthLabel, type HrOverview } from '@/lib/hr';
import { Notice, PageHeader, Panel } from '@/components/ui';
import { BigCount, Face, Pill } from './parts';

export const metadata = { title: 'HR Centre' };

function personState(p: HrOverview['people_today'][number]): { label: string; tone: 'green' | 'amber' | 'red' | 'grey' | 'blue' } {
  if (p.day_type === 'On Leave') return { label: 'On leave', tone: 'blue' };
  if (p.day_type === 'Holiday') return { label: 'Holiday', tone: 'grey' };
  if (p.day_type === 'Weekly Off') return { label: 'Day off', tone: 'grey' };
  if (!p.first_login) return { label: 'Not in yet', tone: 'red' };
  if (p.login_status === 'Late') return { label: `Late · in ${fmtClock(p.first_login, p.tz)}`, tone: 'amber' };
  return { label: `In ${fmtClock(p.first_login, p.tz)}`, tone: 'green' };
}

export default async function HrOverviewPage() {
  const me = await requireHr();
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('hr_overview');
  const o = data as HrOverview | null;

  if (error || !o) {
    return (
      <>
        <PageHeader title="HR Centre" />
        <Notice tone="error">{friendlyError(error?.message)}</Notice>
      </>
    );
  }

  const waiting = o.half_pending + o.leave_pending + o.corrections_pending;
  const order = { red: 0, amber: 1, green: 2, blue: 3, grey: 4 } as const;
  const people = o.people_today.map((p) => ({ ...p, s: personState(p) })).sort((a, b) => order[a.s.tone] - order[b.s.tone] || a.name.localeCompare(b.name));

  return (
    <>
      <PageHeader title="HR Centre" subtitle={`Today, ${fmtDate(o.today)}`} />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <BigCount value={`${o.present} of ${o.employees}`} label="In today" tone="green" href="/hr/attendance" />
        <BigCount value={o.not_in} label="Not in yet" tone={o.not_in ? 'red' : 'default'} href="/hr/attendance" />
        <BigCount value={o.on_leave} label="On leave" href="/hr/leave?status=Approved" />
        <BigCount value={o.late} label="Late today" tone={o.late ? 'amber' : 'default'} href="/hr/attendance" />
      </div>

      <div className="mt-5 grid gap-5 lg:grid-cols-[1.4fr_1fr]">
        <Panel title="Who is in" hint={`${o.working_now} working right now`}>
          {people.length === 0 ? (
            <p className="text-sm text-ink-3">No one has a schedule for today.</p>
          ) : (
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {people.map((p) => (
                <li key={p.member_id} className="flex items-center gap-2.5 rounded-xl border border-line bg-surface px-3 py-2.5">
                  <span className="relative">
                    <Face name={p.name} />
                    {p.open && <span className="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full bg-green-500 ring-2 ring-white" title="Working now" />}
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium text-slate-900">{p.name}</span>
                    <Pill tone={p.s.tone}>{p.s.label}</Pill>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <div className="space-y-5">
          <Panel title="Waiting for a decision" hint={waiting ? undefined : 'Nothing waiting'}>
            <div className="grid grid-cols-3 gap-2.5">
              <BigCount value={o.half_pending} label="Half days" tone={o.half_pending ? 'amber' : 'default'} href="/hr/approvals" />
              <BigCount value={o.leave_pending} label="Leave" tone={o.leave_pending ? 'amber' : 'default'} href="/hr/approvals" />
              <BigCount value={o.corrections_pending} label="Time fixes" tone={o.corrections_pending ? 'amber' : 'default'} href="/attendance/exceptions" />
            </div>
          </Panel>

          {me.hr.payroll && (
            <Panel title="Payroll">
              <div className="space-y-3">
                <Link href={`/hr/payroll?month=${monthKey(o.month)}`} className="block rounded-xl bg-gradient-to-br from-navy-800 to-navy-600 px-4 py-3.5 text-white transition hover:opacity-95">
                  <div className="text-[12.5px] text-white/70">Estimated pay for {monthLabel(o.month)}</div>
                  <div className="mt-1 text-[28px] font-semibold leading-none tabular-nums">{inr(o.estimated_payroll_paise ?? 0)}</div>
                  <div className="mt-1.5 text-xs text-white/70">{o.payroll_people ?? 0} people · changes until the month is finalised</div>
                </Link>
                <div className="grid grid-cols-2 gap-2.5 text-sm">
                  <div className="rounded-xl border border-line px-3 py-2.5">
                    <div className="text-xs text-ink-3">Next salary day</div>
                    <div className="mt-0.5 font-semibold text-slate-900">{fmtDate(o.payout_date)}</div>
                    <div className="text-xs text-ink-3">for {monthLabel(o.payout_for)}</div>
                  </div>
                  <Link href={`/hr/payroll?month=${monthKey(o.last_month)}`} className="rounded-xl border border-line px-3 py-2.5 hover:border-line-strong">
                    <div className="text-xs text-ink-3">{monthLabel(o.last_month)}</div>
                    {o.last_month_finalised ? (
                      <>
                        <div className="mt-0.5 font-semibold tabular-nums text-slate-900">{inr(o.last_month_net_paise ?? 0)}</div>
                        <Pill tone="green">Finalised</Pill>
                      </>
                    ) : (
                      <>
                        <div className="mt-0.5 font-semibold text-amber-700">Not finalised</div>
                        <div className="text-xs text-ink-3">finalise by {fmtDate(o.cutoff_date)}</div>
                      </>
                    )}
                  </Link>
                </div>
                {!!o.no_salary && (
                  <Link href="/hr/employees" className="block">
                    <Notice tone="warn">
                      {o.no_salary} {o.no_salary === 1 ? 'person has' : 'people have'} no salary entered yet.
                    </Notice>
                  </Link>
                )}
              </div>
            </Panel>
          )}
        </div>
      </div>
    </>
  );
}
