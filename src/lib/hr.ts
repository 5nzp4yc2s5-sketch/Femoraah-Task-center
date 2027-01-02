/*
 * HR & Payroll Centre: shapes returned by the hr_* database functions, labels and small helpers.
 * Money is in paise everywhere (use inr() from ./finance to show it). Pay itself is always worked out in the
 * database (private.hr_calc) so the same month always gives the same figures; nothing here recalculates pay.
 */
import { inr } from './finance';

export { inr, inrShort, parseRupees, rupeesField } from './finance';

export type HrRole = 'hr_admin' | 'approver' | 'payroll';
export const HR_ROLES: { key: HrRole; label: string; help: string }[] = [
  { key: 'hr_admin', label: 'HR Administrator', help: 'Everything in the HR Centre: employees, salaries, settings, approvals, payroll.' },
  { key: 'approver', label: 'Attendance Approver', help: 'Decides half days and leave requests. Does not see salaries.' },
  { key: 'payroll', label: 'Payroll Manager', help: 'Salaries, monthly payroll, finalising and salary slips.' },
];

export type DayKind = 'present' | 'half' | 'absent' | 'paid_leave' | 'unpaid_leave' | 'holiday' | 'weekly_off' | 'exempt' | 'upcoming' | 'no_schedule';

/** One day of a person's month as stored in a payroll line or the attendance month. */
export interface HrDay {
  d: string;
  k: DayKind;
  /** Why it is a half day (or an absence for too few hours). */
  r: 'early' | 'late' | 'short' | 'sandwich' | null;
  m: number | null;
  late: boolean;
  /** Signed in but no sign-out recorded. */
  nl: boolean;
  /** Half-day review status. */
  st: 'Pending' | 'Clarification' | 'Approved' | 'Rejected' | null;
  w?: number;
  lt?: string | null;
}

export const DAY_STYLE: Record<DayKind, { label: string; dot: string; short: string }> = {
  present: { label: 'Present', dot: 'bg-green-500', short: 'P' },
  half: { label: 'Half day', dot: 'bg-amber-500', short: '½' },
  absent: { label: 'Absent', dot: 'bg-red-500', short: 'A' },
  paid_leave: { label: 'Paid leave', dot: 'bg-sky-500', short: 'L' },
  unpaid_leave: { label: 'Unpaid leave', dot: 'bg-rose-400', short: 'U' },
  holiday: { label: 'Holiday', dot: 'bg-violet-400', short: 'H' },
  weekly_off: { label: 'Weekly off', dot: 'bg-slate-300', short: 'O' },
  exempt: { label: 'Exempt', dot: 'bg-teal-400', short: 'E' },
  upcoming: { label: 'Still to come', dot: 'bg-slate-200', short: '·' },
  no_schedule: { label: 'No schedule', dot: 'bg-slate-200', short: '–' },
};

/** A half day that was approved counts as a full day. */
export function dayKindShown(day: HrDay): DayKind {
  return day.k === 'half' && day.st === 'Approved' ? 'present' : day.k;
}

export const RULE_TEXT: Record<'early' | 'late' | 'short' | 'sandwich', string> = {
  early: 'Signed out early',
  late: 'Signed in late',
  short: 'Too few hours',
  sandwich: 'Sandwich rule: off day between leave days',
};

export interface HrCounts {
  present: number;
  absent: number;
  short_absent: number;
  half_days: number;
  half_pending: number;
  half_approved: number;
  unpaid_leave: number;
  paid_leave: number;
  holidays: number;
  weekly_off: number;
  upcoming: number;
  late: number;
  late_units: number;
  missing_logout: number;
  exempt: number;
}

export interface HrEarnings {
  basic: number;
  hra: number;
  special: number;
  other: number;
  incentives: number;
  gross: number;
}

export interface HrDeductions {
  absence: number;
  unpaid_leave: number;
  half_day: number;
  late: number;
  pf: number;
  esi: number;
  pt: number;
  tds: number;
  other: number;
  other_label: string;
  total: number;
}

export interface HrAdjustment {
  id: string;
  kind: 'incentive' | 'deduction';
  label: string;
  amount_paise: number;
}

export type HrFlagKey = 'half_pending' | 'missing_logout' | 'absent' | 'no_joining_date' | 'month_not_over';
export const FLAG_TEXT: Record<HrFlagKey, (n?: number) => string> = {
  half_pending: (n) => `${n} half day${n === 1 ? '' : 's'} waiting for a decision`,
  missing_logout: (n) => `${n} day${n === 1 ? '' : 's'} with no sign-out`,
  absent: (n) => `${n} day${n === 1 ? '' : 's'} absent`,
  no_joining_date: () => 'No joining date',
  month_not_over: (n) => `${n} day${n === 1 ? '' : 's'} still to come`,
};

/** One person's pay for a month (worked out now, or frozen in a finalised run). */
export interface PayLine {
  member_id: string;
  name: string;
  status: 'ok' | 'no_salary';
  employee_code: string | null;
  department: string;
  designation: string;
  date_of_joining?: string | null;
  date_of_leaving?: string | null;
  work_location?: string;
  month?: string;
  period_from?: string;
  period_to?: string;
  days_in_month?: number;
  divisor_basis?: 'calendar' | 'working' | 'fixed';
  divisor?: number;
  eligible_days?: number;
  paid_days?: number;
  unpaid_days?: number;
  counts?: HrCounts;
  structure?: { id: string; effective_from: string; ctc_annual_paise: number; gross_fixed_paise: number; variable_paise: number; pf_applies: boolean; esi_applies: boolean };
  day_rate_paise?: number;
  earnings?: HrEarnings;
  deductions?: HrDeductions;
  adjustments?: HrAdjustment[];
  net?: number;
  flags?: { key: HrFlagKey; count?: number }[];
  days?: HrDay[];
}

export interface PayrollVersion {
  id: string;
  version: number;
  status: 'Finalised' | 'Superseded';
  finalised_at: string;
  finalised_by_name: string;
  superseded_at: string | null;
  superseded_by_name: string | null;
  correction_reason: string;
}

export interface Payroll {
  month: string;
  status: 'Draft' | 'Finalised';
  run: { id: string; version: number; finalised_at: string; finalised_by_name: string; note: string } | null;
  versions: PayrollVersion[];
  month_over: boolean;
  lines: PayLine[];
}

export interface HrSettings {
  salary_divisor: 'calendar' | 'working' | 'fixed';
  fixed_divisor: number;
  late_marks_per_half_day: number | null;
  half_day_early_minutes: number | null;
  half_day_late_minutes: number | null;
  full_day_min_minutes: number | null;
  half_day_min_minutes: number | null;
  half_days_count_from: string;
  cutoff_day: number;
  payout_day: number;
  attendance_approver: string | null;
  approver_name: string | null;
  auto_publish_slips: boolean;
  email_slips: boolean;
  slip_hide: string[];
  company_address: string;
  updated_at: string;
}

export const DIVISOR_LABELS: Record<HrSettings['salary_divisor'], string> = {
  calendar: 'Days in the month (Sundays paid)',
  working: 'Working days in the month',
  fixed: 'A fixed number of days',
};

/** Lines a salary slip can hide (HR Settings). */
export const SLIP_FIELDS: { key: string; label: string }[] = [
  { key: 'hra', label: 'HRA' },
  { key: 'special', label: 'Special allowance' },
  { key: 'other', label: 'Other allowances' },
  { key: 'incentives', label: 'Incentives and bonuses' },
  { key: 'pf', label: 'Provident Fund' },
  { key: 'esi', label: 'ESI' },
  { key: 'pt', label: 'Professional Tax' },
  { key: 'tds', label: 'TDS' },
  { key: 'employee_code', label: 'Employee ID' },
  { key: 'department', label: 'Department' },
  { key: 'date_of_joining', label: 'Date of joining' },
];

export interface Employee {
  /** Set while the person is on probation. */
  probation_end?: string | null;
  member_id: string;
  name: string;
  email: string | null;
  is_active: boolean;
  access_role: 'admin' | 'manager' | 'member';
  employee_code: string | null;
  department: string;
  designation: string;
  date_of_joining: string | null;
  date_of_leaving: string | null;
  work_location: string;
  reports_to: string | null;
  reports_to_name: string | null;
  /** Only for people who can see salaries. */
  monthly_gross_paise: number | null;
  has_salary: boolean;
}

export interface SalaryStructure {
  id: string;
  member_id: string;
  effective_from: string;
  ctc_annual_paise: number;
  basic_paise: number;
  hra_paise: number;
  special_paise: number;
  other_allow_paise: number;
  variable_paise: number;
  pf_applies: boolean;
  esi_applies: boolean;
  pt_paise: number;
  tds_paise: number;
  other_ded_paise: number;
  other_ded_label: string;
  note: string;
  created_at: string;
  created_by_name: string;
}

export interface LeaveBalance {
  leave_type: string;
  paid: boolean;
  can_apply: boolean;
  /** This year's total: the yearly allowance plus days carried in and any opening balance. */
  allowed: number | null;
  yearly?: number | null;
  carried?: number;
  opening?: number;
  carry_forward?: boolean;
  used: number;
  pending: number;
  left: number | null;
  /** Set when the person has a monthly limit on paid leave: the limit, what is taken or asked for this month, what is left. */
  month_limit?: number | null;
  /** True when unused monthly days add up to later months. */
  month_cumulative?: boolean | null;
  /** Extra days for the year (opening or carried in) that can be used in any month on top of the limit. */
  month_extra_left?: number | null;
  month_used?: number | null;
  month_left?: number | null;
  /** Set when paid leave starts on a later day (for example a monthly allowance that starts in January). */
  leave_from?: string | null;
  /** Set while the person is on probation (paid leave not allowed until after this day). */
  probation_end?: string | null;
}

export interface LeaveRuleType {
  leave_type: string;
  paid: boolean;
  can_apply: boolean;
  default_yearly: number | null;
  default_carry: boolean;
  carry_max: number | null;
  yearly_days: number | null;
  carry_forward: boolean | null;
  opening_days: number;
}

export interface LeaveRules {
  sandwich_rule: boolean;
  probation_end?: string | null;
  paid_leave_from?: string | null;
  monthly_leave_limit?: number | null;
  monthly_leave_cumulative?: boolean;
  /** A full day is this many minutes from first sign-in to last sign-out (null: the usual schedule rules). */
  full_day_minutes?: number | null;
  full_day_grace_minutes?: number | null;
  leave_year_start: number;
  types: LeaveRuleType[];
}

/** "incl. 2 carried from last year", or '' when nothing was carried in or opened with. */
/** How a leave card reads: "1 of 2 left this month" for people on a monthly limit, else "20 of 24 left" for the year. */
export function balanceView(b: LeaveBalance): { main: string; note: string | null } {
  if (b.probation_end) {
    const next = new Date(Date.parse(`${b.probation_end}T00:00:00Z`) + 86_400_000);
    const from = next.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
    return { main: 'On probation', note: `Paid leave from ${from}; unpaid leave until then` };
  }
  if (b.leave_from) {
    const from = new Date(`${b.leave_from}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
    const each = b.month_limit != null
      ? `${fmtDays(Number(b.month_limit))} a month from ${from}${b.month_cumulative ? ', unused days add up' : ''}`
      : `Paid leave from ${from}`;
    return { main: 'None yet', note: each };
  }
  if (b.month_limit != null && b.allowed != null && Number(b.allowed) > 0) {
    if (b.month_cumulative) {
      return {
        main: `${fmtDays(Number(b.month_left ?? 0))} left so far`,
        note: `${fmtDays(Number(b.month_limit))} added each month, unused days add up`,
      };
    }
    const extra = Number(b.month_extra_left ?? 0);
    return {
      main: `${fmtDays(Number(b.month_left ?? 0))} of ${fmtDays(Number(b.month_limit))} left this month`,
      note: extra > 0
        ? `Plus ${fmtDays(extra)} extra day${extra === 1 ? '' : 's'} to use in any month`
        : `${fmtDays(Number(b.month_limit))} a month, unused days don't carry over`,
    };
  }
  if (b.allowed == null || b.left == null) return { main: 'No limit', note: null };
  return { main: `${fmtDays(b.left)} of ${fmtDays(b.allowed)} left`, note: null };
}

export function carriedText(b: Pick<LeaveBalance, 'carried' | 'opening'>): string {
  const parts: string[] = [];
  const d = (n: number) => `${fmtDays(n)} day${n === 1 ? '' : 's'}`;
  if (b.carried && Number(b.carried) > 0) parts.push(`${d(Number(b.carried))} carried from last year`);
  if (b.opening && Number(b.opening) > 0) parts.push(`${d(Number(b.opening))} opening balance`);
  return parts.length ? `incl. ${parts.join(' and ')}` : '';
}

export interface LeaveRequest {
  id: string;
  member_id: string;
  name: string;
  leave_type: string;
  paid: boolean;
  start_date: string;
  end_date: string;
  days: number;
  reason: string;
  status: 'Pending' | 'Approved' | 'Rejected' | 'Cancelled';
  decision_note: string;
  decided_by_name: string | null;
  decided_at: string | null;
  created_at: string;
}

export interface HalfDayReview {
  id: string;
  member_id: string;
  name: string;
  work_date: string;
  rule: 'early' | 'late' | 'short';
  minutes: number | null;
  status: 'Pending' | 'Clarification' | 'Approved' | 'Rejected';
  question: string;
  employee_reply: string;
  note: string;
  decided_by_name: string | null;
  decided_at: string | null;
  first_login: string | null;
  last_logout: string | null;
  worked_minutes: number | null;
}

export interface SlipListItem {
  id: string;
  member_id: string;
  name: string;
  month: string;
  version: number;
  current: boolean;
  status: 'Generated' | 'Published' | 'Viewed';
  generated_at: string;
  published_at: string | null;
  viewed_at: string | null;
  net_paise: number;
  gross_paise: number;
  deductions_paise: number;
  employee_code: string | null;
}

export interface MySlip {
  id: string;
  month: string;
  version: number;
  status: 'Published' | 'Viewed';
  published_at: string;
  gross_paise: number;
  deductions_paise: number;
  net_paise: number;
  paid_days: number;
  days_in_month: number;
  /** The days pay is divided by (days in month, working days or a fixed number). */
  divisor: number;
}

export interface SlipData {
  id: string;
  month: string;
  version: number;
  status: string;
  current: boolean;
  finalised_at: string;
  line: PayLine;
  company: { name: string; address: string; logo_mime: string | null; logo_data: string | null };
  hide: string[];
}

export interface HrOverview {
  today: string;
  month: string;
  employees: number;
  present: number;
  not_in: number;
  on_leave: number;
  late: number;
  working_now: number;
  people_today: { member_id: string; name: string; day_type: string; login_status: string | null; first_login: string | null; open: boolean; tz: string }[];
  half_pending: number;
  leave_pending: number;
  corrections_pending: number;
  no_salary: number | null;
  estimated_payroll_paise: number | null;
  payroll_people: number | null;
  last_month: string;
  last_month_finalised: boolean;
  cutoff_date: string;
  payout_date: string;
  payout_for: string;
  last_month_net_paise: number | null;
}

// ---------------------------------------------------------------------------
// Months: pages use ?month=YYYY-MM; the database takes the first day of the month.
// ---------------------------------------------------------------------------
export function monthParam(v: string | undefined | null, fallback: string): string {
  return v && /^\d{4}-(0[1-9]|1[0-2])$/.test(v) ? `${v}-01` : `${fallback.slice(0, 7)}-01`;
}

export function monthKey(firstDay: string): string {
  return firstDay.slice(0, 7);
}

export function shiftMonth(firstDay: string, n: number): string {
  const [y, m] = firstDay.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 10);
}

export function monthLabel(firstDay: string, short = false): string {
  const [y, m] = firstDay.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-IN', { month: short ? 'short' : 'long', year: 'numeric', timeZone: 'UTC' });
}

/** "27 of 31" (halves shown as ½). */
export function daysOf(paid: number | undefined, of: number | undefined): string {
  return `${fmtDays(paid ?? 0)} of ${fmtDays(of ?? 0)}`;
}

export function fmtDays(n: number): string {
  const whole = Math.floor(n);
  const half = Math.abs(n - whole - 0.5) < 1e-9;
  if (half) return whole === 0 ? '½' : `${whole}½`;
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

// ---------------------------------------------------------------------------
// Amount in words, Indian numbering: "Rupees Twenty-Six Thousand Six Hundred Thirty-Five and Forty-Nine Paise Only".
// ---------------------------------------------------------------------------
const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen',
  'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function twoDigits(n: number): string {
  if (n < 20) return ONES[n];
  return TENS[Math.floor(n / 10)] + (n % 10 ? `-${ONES[n % 10]}` : '');
}

function threeDigits(n: number): string {
  const h = Math.floor(n / 100);
  const r = n % 100;
  return [h ? `${ONES[h]} Hundred` : '', r ? twoDigits(r) : ''].filter(Boolean).join(' ');
}

export function rupeesInWords(paise: number): string {
  const p = Math.max(0, Math.round(paise));
  let rupees = Math.floor(p / 100);
  const ps = p % 100;
  if (rupees === 0 && ps === 0) return 'Rupees Zero Only';
  const parts: string[] = [];
  const crore = Math.floor(rupees / 1e7);
  rupees %= 1e7;
  const lakh = Math.floor(rupees / 1e5);
  rupees %= 1e5;
  const thousand = Math.floor(rupees / 1e3);
  rupees %= 1e3;
  if (crore) parts.push(`${crore >= 100 ? threeDigits(crore) : twoDigits(crore)} Crore`);
  if (lakh) parts.push(`${twoDigits(lakh)} Lakh`);
  if (thousand) parts.push(`${twoDigits(thousand)} Thousand`);
  if (rupees) parts.push(threeDigits(rupees));
  const r = parts.join(' ');
  return `Rupees ${r || 'Zero'}${ps ? ` and ${twoDigits(ps)} Paise` : ''} Only`;
}

/** CSV cell: quoted when needed, and guarded against spreadsheet formulas. */
export function csvCell(v: unknown): string {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Rupees with two decimals, no symbol, for exports. */
export function rupeesPlain(paise: number | null | undefined): string {
  return ((paise ?? 0) / 100).toFixed(2);
}

/** Net pay shown prominently, e.g. ₹26,635. */
export function netText(paise: number | null | undefined): string {
  return inr(paise ?? 0);
}
