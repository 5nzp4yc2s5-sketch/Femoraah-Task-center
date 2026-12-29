import Link from 'next/link';
import { requireHr } from '@/lib/session';
import { createClient } from '@/lib/supabase/server';
import { friendlyError } from '@/lib/format';
import { fmtDays, inr, inrShort, monthKey, monthLabel } from '@/lib/hr';
import { EmptyState, Notice, PageHeader, TableWrap } from '@/components/ui';
import { Face, Pill } from '../parts';
import { reportRange, type ReportMonth } from './data';

export const metadata = { title: 'Payroll reports' };

export default async function ReportsPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string }> }) {
  const me = await requireHr('payroll');
  const sp = await searchParams;
  const today = new Date().toLocaleDateString('en-CA', { timeZone: me.timezone });
  const { from, to } = reportRange(sp.from, sp.to, today);
  const thisMonth = monthKey(`${today.slice(0, 7)}-01`);

  const supabase = await createClient();
  const { data, error } = await supabase.rpc('hr_payroll_report', { p_from: from, p_to: to });
  const months = ((data ?? []) as ReportMonth[]).map((m) => {
    const rows = m.rows ?? [];
    return {
      ...m,
      month: m.month.slice(0, 10),
      rows,
      gross: rows.reduce((s, r) => s + (r.gross ?? 0), 0),
      deductions: rows.reduce((s, r) => s + (r.deductions ?? 0), 0),
      net: rows.reduce((s, r) => s + (r.net ?? 0), 0),
    };
  });
  const max = Math.max(1, ...months.map((m) => m.net));
  const totalNet = months.reduce((s, m) => s + m.net, 0);

  // Whole range, per person.
  const byPerson = new Map<string, { name: string; department: string; months: number; net: number; paid: number; absent: number; half: number }>();
  for (const m of months) {
    for (const r of m.rows) {
      const p = byPerson.get(r.member_id) ?? { name: r.name, department: r.department, months: 0, net: 0, paid: 0, absent: 0, half: 0 };
      p.months += 1;
      p.net += r.net ?? 0;
      p.paid += Number(r.paid_days ?? 0);
      p.absent += r.counts?.absent ?? 0;
      p.half += (r.counts?.half_days ?? 0) + (r.counts?.half_pending ?? 0);
      byPerson.set(r.member_id, p);
    }
  }
  const people = [...byPerson.entries()].sort((a, b) => b[1].net - a[1].net);

  return (
    <>
      <PageHeader
        title="Payroll reports"
        actions={
          <a href={`/hr/reports/export?from=${monthKey(from)}&to=${monthKey(to)}`} className="btn-secondary">
            Download (CSV)
          </a>
        }
      />

      <form method="get" className="card mb-5 flex flex-wrap items-end gap-3 p-3">
        <div>
          <label className="label" htmlFor="r-from">
            From
          </label>
          <input id="r-from" type="month" name="from" defaultValue={monthKey(from)} max={thisMonth} className="input w-auto" />
        </div>
        <div>
          <label className="label" htmlFor="r-to">
            To
          </label>
          <input id="r-to" type="month" name="to" defaultValue={monthKey(to)} max={thisMonth} className="input w-auto" />
        </div>
        <button type="submit" className="btn-primary">
          Show
        </button>
        <span className="text-[12px] text-ink-3">Up to 12 months</span>
      </form>

      {error ? (
        <Notice tone="error">{friendlyError(error.message)}</Notice>
      ) : months.length === 0 ? (
        <EmptyState title="Nothing to show for these months" icon="inbox" />
      ) : (
        <>
          {/* Net pay per month */}
          <section className="relative mb-5 overflow-hidden rounded-2xl bg-gradient-to-br from-navy-900 via-navy-800 to-indigo-700 p-5 text-white shadow-sm">
            <div className="text-[13px] text-white/70">
              Net pay, {monthLabel(from)} to {monthLabel(to)}
            </div>
            <div className="mt-1 text-[34px] font-semibold leading-none tracking-tight tabular-nums">{inr(totalNet)}</div>
            <div className="mt-6 flex h-56 items-end gap-2 sm:gap-4" role="list" aria-label="Net pay per month">
              {months.map((m) => {
                const h = Math.max(4, Math.round((m.net / max) * 100));
                return (
                  <div key={m.month} role="listitem" className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1.5" title={`${monthLabel(m.month)}: ${inr(m.net)}${m.finalised ? '' : ' (estimate)'}`}>
                    <span className="text-[11.5px] font-medium tabular-nums text-white/90">{inrShort(m.net)}</span>
                    <div
                      className={`w-full max-w-14 rounded-t-lg ${
                        m.finalised
                          ? 'bg-gradient-to-t from-sky-400 to-cyan-200'
                          : 'border border-dashed border-white/60 bg-[repeating-linear-gradient(135deg,rgb(255_255_255/0.25)_0_6px,rgb(255_255_255/0.08)_6px_12px)]'
                      }`}
                      style={{ height: `${h}%` }}
                    />
                    <span className="text-[11.5px] text-white/80">{monthLabel(m.month, true)}</span>
                    {!m.finalised && <span className="rounded-full bg-white/15 px-1.5 text-[10px] text-white/80">estimate</span>}
                  </div>
                );
              })}
            </div>
          </section>

          {/* Month by month */}
          <h2 className="mb-2 text-[13.5px] font-semibold text-slate-900">Month by month</h2>
          <TableWrap>
            <table className="w-full text-[13.5px]">
              <thead className="bg-subtle text-left text-[12px] text-ink-3">
                <tr>
                  <th className="px-4 py-2 font-medium">Month</th>
                  <th className="px-4 py-2 font-medium">Status</th>
                  <th className="px-4 py-2 text-right font-medium">People</th>
                  <th className="px-4 py-2 text-right font-medium">Gross</th>
                  <th className="px-4 py-2 text-right font-medium">Deductions</th>
                  <th className="px-4 py-2 text-right font-medium">Net pay</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {months.map((m) => (
                  <tr key={m.month}>
                    <td className="whitespace-nowrap px-4 py-2.5">
                      <Link href={`/hr/payroll?month=${monthKey(m.month)}`} className="link">
                        {monthLabel(m.month)}
                      </Link>
                    </td>
                    <td className="px-4 py-2.5">
                      {m.finalised ? <Pill tone="green">Finalised{m.version && m.version > 1 ? ` · v${m.version}` : ''}</Pill> : <Pill tone="amber">Estimate</Pill>}
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{m.rows.length}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{inr(m.gross)}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{inr(m.deductions)}</td>
                    <td className="px-4 py-2.5 text-right font-semibold tabular-nums">{inr(m.net)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>

          {/* Per person */}
          <h2 className="mb-2 mt-6 text-[13.5px] font-semibold text-slate-900">Per person, all {months.length} month{months.length === 1 ? '' : 's'}</h2>
          {people.length === 0 ? (
            <EmptyState title="No one was paid in these months" compact />
          ) : (
            <TableWrap>
              <table className="w-full text-[13.5px]">
                <thead className="bg-subtle text-left text-[12px] text-ink-3">
                  <tr>
                    <th className="px-4 py-2 font-medium">Person</th>
                    <th className="px-4 py-2 text-right font-medium">Months</th>
                    <th className="px-4 py-2 text-right font-medium">Paid days</th>
                    <th className="px-4 py-2 text-right font-medium">Absent days</th>
                    <th className="px-4 py-2 text-right font-medium">Half days</th>
                    <th className="px-4 py-2 text-right font-medium">Net pay</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {people.map(([id, p]) => (
                    <tr key={id}>
                      <td className="px-4 py-2">
                        <span className="flex items-center gap-2.5">
                          <Face name={p.name} size="sm" />
                          <span className="min-w-0">
                            <span className="block truncate font-medium text-slate-900">{p.name}</span>
                            {p.department && <span className="block truncate text-[12px] text-ink-3">{p.department}</span>}
                          </span>
                        </span>
                      </td>
                      <td className="px-4 py-2 text-right tabular-nums">{p.months}</td>
                      <td className="px-4 py-2 text-right tabular-nums">{fmtDays(p.paid)}</td>
                      <td className="px-4 py-2 text-right tabular-nums">{p.absent}</td>
                      <td className="px-4 py-2 text-right tabular-nums">{p.half}</td>
                      <td className="px-4 py-2 text-right font-semibold tabular-nums">{inr(p.net)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          )}
          <p className="mt-3 text-[12px] text-ink-3">Months not yet finalised are estimates and change with attendance.</p>
        </>
      )}
    </>
  );
}
