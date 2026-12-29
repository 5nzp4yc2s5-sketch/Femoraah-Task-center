import { shiftMonth, type HrCounts, type HrDeductions } from '@/lib/hr';

/** One person's row in a month of the payroll report (hr_payroll_report). */
export interface ReportRow {
  member_id: string;
  name: string;
  department: string;
  gross: number;
  deductions: number;
  net: number;
  paid_days: number;
  divisor: number;
  counts: HrCounts | null;
  ded: HrDeductions | null;
}

export interface ReportMonth {
  month: string;
  finalised: boolean;
  version: number | null;
  rows: ReportRow[];
}

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

function monthsBetween(a: string, b: string): number {
  const [ya, ma] = a.split('-').map(Number);
  const [yb, mb] = b.split('-').map(Number);
  return (yb - ya) * 12 + (mb - ma);
}

/** From/to months (first days) for the report: the last 6 months by default, at most 12, never after this month. */
export function reportRange(from: string | undefined, to: string | undefined, today: string): { from: string; to: string } {
  const thisMonth = `${today.slice(0, 7)}-01`;
  let t = to && MONTH_RE.test(to) ? `${to}-01` : thisMonth;
  let f = from && MONTH_RE.test(from) ? `${from}-01` : shiftMonth(t > thisMonth ? thisMonth : t, -5);
  if (f > t) [f, t] = [t, f];
  if (t > thisMonth) t = thisMonth;
  if (f > t) f = t;
  if (monthsBetween(f, t) > 11) f = shiftMonth(t, -11);
  return { from: f, to: t };
}
