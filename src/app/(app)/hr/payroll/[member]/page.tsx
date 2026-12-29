import Link from 'next/link';
import type { ReactNode } from 'react';
import { requireHr } from '@/lib/session';
import { createClient } from '@/lib/supabase/server';
import { friendlyError } from '@/lib/format';
import { FLAG_TEXT, daysOf, fmtDays, inr, monthKey, monthLabel, monthParam, rupeesInWords, shiftMonth, type PayLine, type Payroll } from '@/lib/hr';
import { BackLink, EmptyState, Notice } from '@/components/ui';
import { ActionForm, ConfirmAction, SubmitButton } from '@/components/forms';
import { addAdjustmentAction, voidAdjustmentAction } from '../../actions';
import { DayLegend, DayStrip, Face, Money, Pill, STATUS_TONE } from '../../parts';

export const metadata = { title: 'Pay breakdown' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function defaultMonth(today: string): string {
  const first = `${today.slice(0, 7)}-01`;
  return Number(today.slice(8, 10)) <= 10 ? shiftMonth(first, -1) : first;
}

function Lines({ title, rows, totalLabel, total, tone }: { title: string; rows: { label: string; amount: number }[]; totalLabel: string; total: number; tone: 'green' | 'red' }) {
  const shown = rows.filter((r) => r.amount !== 0);
  return (
    <section className="card overflow-hidden">
      <header className={`flex items-center gap-2 border-b border-line px-4 py-2.5 text-[13.5px] font-semibold ${tone === 'green' ? 'text-green-800' : 'text-red-800'}`}>
        <span className={`h-2 w-2 rounded-full ${tone === 'green' ? 'bg-green-500' : 'bg-red-500'}`} aria-hidden />
        {title}
      </header>
      <dl className="divide-y divide-line text-[13.5px]">
        {shown.length === 0 && <div className="px-4 py-2.5 text-ink-3">None</div>}
        {shown.map((r) => (
          <div key={r.label} className="flex items-center justify-between gap-3 px-4 py-2.5">
            <dt className="text-slate-700">{r.label}</dt>
            <dd className="tabular-nums text-slate-900">{inr(r.amount)}</dd>
          </div>
        ))}
        <div className="flex items-center justify-between gap-3 bg-subtle px-4 py-2.5 font-semibold">
          <dt className="text-slate-900">{totalLabel}</dt>
          <dd className="tabular-nums text-slate-900">{inr(total)}</dd>
        </div>
      </dl>
    </section>
  );
}

function Count({ value, label, tone }: { value: ReactNode; label: string; tone?: 'amber' | 'red' | 'green' }) {
  const c = tone === 'amber' ? 'text-amber-700' : tone === 'red' ? 'text-red-700' : tone === 'green' ? 'text-green-700' : 'text-slate-900';
  return (
    <div className="rounded-xl border border-line bg-surface px-3 py-2.5">
      <div className={`text-[20px] font-semibold leading-none tabular-nums ${c}`}>{value}</div>
      <div className="mt-1 text-[11.5px] text-ink-3">{label}</div>
    </div>
  );
}

export default async function PayLinePage({ params, searchParams }: { params: Promise<{ member: string }>; searchParams: Promise<{ month?: string }> }) {
  const me = await requireHr('payroll');
  const [{ member }, sp] = await Promise.all([params, searchParams]);
  const today = new Date().toLocaleDateString('en-CA', { timeZone: me.timezone });
  const month = monthParam(sp.month, defaultMonth(today));
  const mk = monthKey(month);
  const back = <BackLink href={`/hr/payroll?month=${mk}`}>Payroll for {monthLabel(month)}</BackLink>;

  if (!UUID.test(member)) {
    return (
      <>
        {back}
        <EmptyState title="Person not found" icon="search" />
      </>
    );
  }

  const supabase = await createClient();
  const { data, error } = await supabase.rpc('hr_payroll', { p_month: month });
  if (error || !data) {
    return (
      <>
        {back}
        <Notice tone="error">{friendlyError(error?.message)}</Notice>
      </>
    );
  }
  const p = data as Payroll;
  const line = p.lines.find((l) => l.member_id === member) as PayLine | undefined;
  const draft = p.status === 'Draft';

  if (!line) {
    return (
      <>
        {back}
        <EmptyState title={`No pay for ${monthLabel(month)}`} body="This person was not employed in this month, or has no salary entered." icon="inbox" />
      </>
    );
  }

  if (line.status === 'no_salary') {
    return (
      <>
        {back}
        <div className="mb-5 flex items-center gap-4">
          <Face name={line.name} size="xl" />
          <div>
            <h1 className="text-[22px] font-semibold text-slate-900">{line.name}</h1>
            <p className="text-[13px] text-ink-3">{line.designation || line.department}</p>
          </div>
        </div>
        <Notice tone="warn">
          No salary entered yet.{' '}
          <Link href={`/hr/employees/${line.member_id}`} className="link">
            Add their salary
          </Link>{' '}
          to see their pay.
        </Notice>
      </>
    );
  }

  const e = line.earnings!;
  const d = line.deductions!;
  const c = line.counts!;
  const earnings = [
    { label: 'Basic', amount: e.basic },
    { label: 'HRA', amount: e.hra },
    { label: 'Special allowance', amount: e.special },
    { label: 'Other allowances', amount: e.other },
    { label: 'Incentives', amount: e.incentives },
  ];
  const deductions = [
    { label: 'Absent days', amount: d.absence },
    { label: 'Unpaid leave', amount: d.unpaid_leave },
    { label: 'Half days', amount: d.half_day },
    { label: 'Late marks', amount: d.late },
    { label: 'PF', amount: d.pf },
    { label: 'ESI', amount: d.esi },
    { label: 'Professional tax', amount: d.pt },
    { label: 'TDS', amount: d.tds },
    { label: d.other_label?.trim() || 'Other', amount: d.other },
  ];
  const adjustments = line.adjustments ?? [];

  return (
    <>
      {back}

      {/* Who and how much */}
      <section className="relative mb-5 overflow-hidden rounded-2xl border border-line bg-gradient-to-br from-white via-white to-indigo-50 p-5 sm:p-6">
        <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
          <div className="flex min-w-0 flex-1 items-center gap-4">
            <Face name={line.name} size="xl" />
            <div className="min-w-0">
              <h1 className="truncate text-[22px] font-semibold text-slate-900">{line.name}</h1>
              <p className="truncate text-[13px] text-ink-3">{[line.designation, line.department, line.employee_code].filter(Boolean).join(' · ') || '—'}</p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                <Pill tone={STATUS_TONE[p.status]}>{p.status === 'Finalised' ? `Finalised · version ${p.run?.version ?? 1}` : 'Draft'}</Pill>
                <Pill tone="blue">{daysOf(line.paid_days, line.divisor)} days paid</Pill>
              </div>
            </div>
          </div>
          <div className="sm:text-right">
            <div className="text-[12.5px] text-ink-3">Net pay · {monthLabel(month)}</div>
            <div className="text-[38px] font-semibold leading-tight tracking-tight tabular-nums text-slate-900">
              <Money paise={line.net} />
            </div>
            <div className="max-w-sm text-[12px] text-ink-3 sm:ml-auto">{rupeesInWords(line.net ?? 0)}</div>
          </div>
        </div>
        {line.flags && line.flags.length > 0 && (
          <div className="mt-4 flex flex-wrap gap-1.5">
            {line.flags
              .filter((f) => f.key !== 'month_not_over' || draft)
              .map((f) => (
                <Pill key={f.key} tone="amber">
                  {FLAG_TEXT[f.key](f.count)}
                </Pill>
              ))}
          </div>
        )}
      </section>

      {/* The month, day by day */}
      <section className="card mb-5 p-4">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-[13.5px] font-semibold text-slate-900">The month, day by day</h2>
          <span className="text-[12px] text-ink-3">Tap or hover a dot for the day</span>
        </div>
        {line.days && line.days.length > 0 ? <DayStrip days={line.days} /> : <p className="text-[13px] text-ink-3">No days recorded.</p>}
        <div className="mt-3">
          <DayLegend />
        </div>
        <div className="mt-4 grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-6">
          <Count value={fmtDays(c.present)} label="Present" tone="green" />
          <Count value={fmtDays(c.absent)} label="Absent" tone={c.absent ? 'red' : undefined} />
          <Count value={c.half_days} label="Half days (kept)" />
          <Count value={c.half_pending} label="Half days waiting" tone={c.half_pending ? 'amber' : undefined} />
          <Count value={c.half_approved} label="Half days approved" />
          <Count value={fmtDays(c.paid_leave)} label="Paid leave" />
          <Count value={fmtDays(c.unpaid_leave)} label="Unpaid leave" />
          <Count value={c.holidays} label="Holidays" />
          <Count value={c.weekly_off} label="Weekly offs" />
          <Count value={c.late} label="Late" tone={c.late ? 'amber' : undefined} />
          {c.upcoming > 0 && <Count value={c.upcoming} label="Still to come" />}
          {c.missing_logout > 0 && <Count value={c.missing_logout} label="No sign-out" tone="amber" />}
        </div>
      </section>

      {/* Money */}
      <div className="grid gap-4 md:grid-cols-2">
        <Lines title="Earnings" rows={earnings} totalLabel="Gross" total={e.gross} tone="green" />
        <Lines title="Deductions" rows={deductions} totalLabel="Total" total={d.total} tone="red" />
      </div>

      {/* Incentives and deductions for this month */}
      <section className="card mt-5 p-4">
        <h2 className="text-[13.5px] font-semibold text-slate-900">Extra this month</h2>
        <p className="mb-3 mt-0.5 text-[12.5px] text-ink-3">One-off incentives or deductions, only for {monthLabel(month)}.</p>
        {adjustments.length === 0 ? (
          <p className="mb-3 text-[13px] text-ink-3">None yet.</p>
        ) : (
          <ul className="mb-4 divide-y divide-line rounded-lg border border-line">
            {adjustments.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center gap-3 px-3 py-2 text-[13.5px]">
                <Pill tone={a.kind === 'incentive' ? 'green' : 'red'}>{a.kind === 'incentive' ? 'Incentive' : 'Deduction'}</Pill>
                <span className="min-w-0 flex-1 truncate text-slate-800">{a.label}</span>
                <span className={`tabular-nums font-medium ${a.kind === 'incentive' ? 'text-green-700' : 'text-red-700'}`}>
                  {a.kind === 'incentive' ? '+' : '−'}
                  {inr(a.amount_paise)}
                </span>
                {draft && (
                  <ConfirmAction
                    action={voidAdjustmentAction}
                    label="Remove"
                    title="Remove this?"
                    body={`${a.label} (${inr(a.amount_paise)}) will no longer count in ${monthLabel(month)}.`}
                    confirmLabel="Remove"
                    className="btn-ghost btn-xs"
                    hidden={{ id: a.id }}
                  />
                )}
              </li>
            ))}
          </ul>
        )}
        {draft ? (
          <ActionForm action={addAdjustmentAction} resetOnSuccess className="grid gap-3 sm:grid-cols-[10rem_1fr_10rem_auto] sm:items-end">
            <input type="hidden" name="month" value={month} />
            <input type="hidden" name="member_id" value={line.member_id} />
            <div>
              <label className="label" htmlFor="adj-kind">
                Type
              </label>
              <select id="adj-kind" name="kind" className="input" defaultValue="incentive">
                <option value="incentive">Incentive (adds)</option>
                <option value="deduction">Deduction (takes off)</option>
              </select>
            </div>
            <div>
              <label className="label" htmlFor="adj-label">
                What is it for
              </label>
              <input id="adj-label" name="label" className="input" maxLength={80} placeholder="e.g. Sales bonus, Advance recovery" required />
            </div>
            <div>
              <label className="label" htmlFor="adj-amount">
                Amount (₹)
              </label>
              <input id="adj-amount" name="amount" className="input" inputMode="decimal" placeholder="e.g. 2,000" required />
            </div>
            <SubmitButton pendingText="Adding…">Add</SubmitButton>
          </ActionForm>
        ) : (
          <p className="text-[12.5px] text-ink-3">This month is finalised. To change anything, an HR Administrator reopens it for correction.</p>
        )}
      </section>
    </>
  );
}
