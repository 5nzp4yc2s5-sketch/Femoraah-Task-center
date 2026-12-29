import { getHrAccess, requireMe } from '@/lib/session';
import { createClient } from '@/lib/supabase/server';
import { csvCell, rupeesPlain, type Payroll } from '@/lib/hr';

export const dynamic = 'force-dynamic';

function plain(status: number, message: string): Response {
  return new Response(message, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
}

const HEADER = [
  'Employee ID', 'Name', 'Department', 'Designation', 'Month', 'Status', 'Days in month', 'Divisor', 'Paid days', 'Present', 'Absent',
  'Half days', 'Half days pending', 'Paid leave', 'Unpaid leave', 'Late marks', 'Basic', 'HRA', 'Special allowance', 'Other allowances',
  'Incentives', 'Gross', 'Absence deduction', 'Unpaid leave deduction', 'Half-day deduction', 'Late deduction', 'PF', 'ESI',
  'Professional tax', 'TDS', 'Other deductions', 'Total deductions', 'Net pay',
];

/** The month's payroll as a CSV that opens in Excel. Payroll only; figures come straight from the database. */
export async function GET(request: Request) {
  await requireMe();
  const hr = await getHrAccess();
  if (!hr.payroll && !hr.hrAdmin) return plain(403, 'Only payroll can download the payroll.');
  const month = new URL(request.url).searchParams.get('month') ?? '';
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return plain(400, 'Choose a month.');

  const supabase = await createClient();
  const { data, error } = await supabase.rpc('hr_payroll', { p_month: `${month}-01` });
  if (error || !data) return plain(500, 'Could not load the payroll. Please try again.');
  const p = data as Payroll;
  const status = p.status === 'Finalised' ? `Finalised v${p.run?.version ?? 1}` : 'Draft';

  const rows = p.lines
    .filter((l) => l.status === 'ok')
    .map((l) => {
      const c = l.counts;
      const e = l.earnings;
      const d = l.deductions;
      return [
        l.employee_code ?? '', l.name, l.department, l.designation, month, status, l.days_in_month, l.divisor, l.paid_days,
        c?.present, c?.absent, c?.half_days, c?.half_pending, c?.paid_leave, c?.unpaid_leave, c?.late,
        rupeesPlain(e?.basic), rupeesPlain(e?.hra), rupeesPlain(e?.special), rupeesPlain(e?.other), rupeesPlain(e?.incentives), rupeesPlain(e?.gross),
        rupeesPlain(d?.absence), rupeesPlain(d?.unpaid_leave), rupeesPlain(d?.half_day), rupeesPlain(d?.late), rupeesPlain(d?.pf), rupeesPlain(d?.esi),
        rupeesPlain(d?.pt), rupeesPlain(d?.tds), rupeesPlain(d?.other), rupeesPlain(d?.total), rupeesPlain(l.net),
      ]
        .map(csvCell)
        .join(',');
    });
  const body = '\uFEFF' + [HEADER.map(csvCell).join(','), ...rows].join('\r\n') + '\r\n';
  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="payroll-${month}.csv"`,
      'Cache-Control': 'private, no-store',
    },
  });
}
