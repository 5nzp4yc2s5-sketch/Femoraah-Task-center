import { getHrAccess, requireMe } from '@/lib/session';
import { createClient } from '@/lib/supabase/server';
import { csvCell, rupeesPlain } from '@/lib/hr';
import { reportRange, type ReportMonth } from '../data';

export const dynamic = 'force-dynamic';

function plain(status: number, message: string): Response {
  return new Response(message, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
}

const HEADER = [
  'Month', 'Status', 'Name', 'Department', 'Paid days', 'Divisor', 'Present', 'Absent', 'Half days', 'Half days pending',
  'Paid leave', 'Unpaid leave', 'Late marks', 'Gross', 'Total deductions', 'Net pay',
];

/** The payroll report as CSV: one row per person per month. Payroll only. */
export async function GET(request: Request) {
  const me = await requireMe();
  const hr = await getHrAccess();
  if (!hr.payroll && !hr.hrAdmin) return plain(403, 'Only payroll can download payroll reports.');
  const sp = new URL(request.url).searchParams;
  const today = new Date().toLocaleDateString('en-CA', { timeZone: me.timezone });
  const { from, to } = reportRange(sp.get('from') ?? undefined, sp.get('to') ?? undefined, today);

  const supabase = await createClient();
  const { data, error } = await supabase.rpc('hr_payroll_report', { p_from: from, p_to: to });
  if (error) return plain(500, 'Could not load the report. Please try again.');

  const lines: string[] = [];
  for (const m of (data ?? []) as ReportMonth[]) {
    const status = m.finalised ? `Finalised v${m.version ?? 1}` : 'Estimate';
    const rows = [...(m.rows ?? [])].sort((a, b) => a.name.localeCompare(b.name));
    for (const r of rows) {
      const c = r.counts;
      lines.push(
        [
          m.month.slice(0, 7), status, r.name, r.department, r.paid_days, r.divisor, c?.present, c?.absent, c?.half_days, c?.half_pending,
          c?.paid_leave, c?.unpaid_leave, c?.late, rupeesPlain(r.gross), rupeesPlain(r.deductions), rupeesPlain(r.net),
        ]
          .map(csvCell)
          .join(','),
      );
    }
  }
  const body = '\uFEFF' + [HEADER.map(csvCell).join(','), ...lines].join('\r\n') + '\r\n';
  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="payroll-report-${from.slice(0, 7)}-to-${to.slice(0, 7)}.csv"`,
      'Cache-Control': 'private, no-store',
    },
  });
}
