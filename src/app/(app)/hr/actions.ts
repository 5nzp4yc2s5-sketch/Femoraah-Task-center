'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { requireHr } from '@/lib/session';
import { friendlyError, isIsoDate } from '@/lib/format';
import { parseRupees } from '@/lib/hr';
import type { ActionState } from '@/lib/types';

/*
 * Every action checks the person's HR role here and the database checks it again in the hr_* function.
 * Salary figures never go to the audit log; only that a change was made and by whom.
 */

const UUID = z.uuid();
const optText = (max: number) => z.string().trim().max(max, `Keep it under ${max} characters`).default('');
const optDate = z.preprocess((v) => (v === '' || v == null ? null : v), z.string().refine(isIsoDate, 'Enter a valid date').nullable());
const month = z.string().regex(/^\d{4}-\d{2}-01$/, 'Choose a month');

function field(fd: FormData, k: string): string {
  const v = fd.get(k);
  return typeof v === 'string' ? v : '';
}

/** Rupees typed by a person as paise; empty is zero. */
function money(fd: FormData, k: string, label: string): number | string {
  const raw = field(fd, k).trim();
  if (raw === '') return 0;
  const p = parseRupees(raw);
  if (p === null) return `Enter the ${label} in rupees, like 15,000`;
  if (p < 0) return `The ${label} cannot be negative`;
  return p;
}

async function rpc(fn: string, args: Record<string, unknown>): Promise<{ data: unknown; error?: string }> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc(fn, args);
  return error ? { data: null, error: friendlyError(error.message) } : { data };
}

function done(...paths: string[]) {
  for (const p of ['/hr', '/my-hr', ...paths]) revalidatePath(p, 'layout');
}

// ---------------------------------------------------------------------------
// Employees and salaries
// ---------------------------------------------------------------------------
export async function saveEmployeeAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await requireHr('hrAdmin');
  const parsed = z
    .object({
      member_id: UUID,
      employee_code: optText(30),
      department: optText(80),
      designation: optText(120),
      date_of_joining: optDate,
      date_of_leaving: optDate,
      work_location: optText(120),
      reports_to: z.preprocess((v) => (v === '' || v == null ? null : v), z.uuid().nullable()),
    })
    .safeParse(Object.fromEntries(fd));
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const p = parsed.data;
  if (p.date_of_joining && p.date_of_leaving && p.date_of_leaving < p.date_of_joining) return { error: 'The leaving date is before the joining date' };
  const r = await rpc('hr_employee_save', { p_member: p.member_id, p: { ...p, reports_to: p.reports_to ?? '' } });
  if (r.error) return { error: r.error.includes('employee_code') ? 'Another employee already has this employee ID' : r.error };
  done();
  return { ok: 'Saved.' };
}

export async function saveSalaryAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await requireHr('payroll');
  const member = UUID.safeParse(field(fd, 'member_id'));
  if (!member.success) return { error: 'Choose a person' };
  const from = field(fd, 'effective_from');
  if (!isIsoDate(from)) return { error: 'Choose the date this salary starts from' };
  const amounts: Record<string, number> = {};
  const labels: Record<string, string> = {
    ctc_annual: 'yearly CTC', basic: 'basic salary', hra: 'HRA', special: 'special allowance', other_allow: 'other allowances',
    variable: 'variable pay', pt: 'professional tax', tds: 'TDS', other_ded: 'other deduction',
  };
  for (const [k, label] of Object.entries(labels)) {
    const v = money(fd, k, label);
    if (typeof v === 'string') return { error: v };
    amounts[k] = v;
  }
  if (amounts.basic + amounts.hra + amounts.special + amounts.other_allow <= 0) return { error: 'Enter the monthly salary: at least the basic salary' };
  const r = await rpc('hr_salary_save', {
    p_member: member.data,
    p: {
      effective_from: from,
      ctc_annual_paise: amounts.ctc_annual,
      basic_paise: amounts.basic,
      hra_paise: amounts.hra,
      special_paise: amounts.special,
      other_allow_paise: amounts.other_allow,
      variable_paise: amounts.variable,
      pf_applies: fd.get('pf_applies') === 'on',
      esi_applies: fd.get('esi_applies') === 'on',
      pt_paise: amounts.pt,
      tds_paise: amounts.tds,
      other_ded_paise: amounts.other_ded,
      other_ded_label: field(fd, 'other_ded_label').trim().slice(0, 80),
      note: field(fd, 'note').trim().slice(0, 500),
    },
  });
  if (r.error) return { error: r.error };
  done();
  return { ok: 'Salary saved. Pay from that date uses it.' };
}

export async function voidSalaryAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await requireHr('hrAdmin');
  const id = UUID.safeParse(field(fd, 'id'));
  if (!id.success) return { error: 'Not found' };
  const r = await rpc('hr_salary_void', { p_id: id.data, p_note: field(fd, 'note') });
  if (r.error) return { error: r.error };
  done();
  return { ok: 'Removed. It stays in the history.' };
}

// ---------------------------------------------------------------------------
// Settings, roles, leave policies
// ---------------------------------------------------------------------------
const optHours = (label: string) =>
  z.preprocess(
    (v) => (v === '' || v == null ? null : Number(v)),
    z.number({ error: `Enter the ${label} as a number, like 8 or 4.5` }).min(0.5, `Enter the ${label}, like 8`).max(24).nullable(),
  );

const optMinutes = (label: string) =>
  z.preprocess(
    (v) => (v === '' || v == null ? null : Number(v)),
    z.number({ error: `Enter the ${label} in minutes` }).int(`Enter whole minutes for the ${label}`).min(1).max(1440).nullable(),
  );

export async function saveSettingsAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await requireHr('hrAdmin');
  const parsed = z
    .object({
      salary_divisor: z.enum(['calendar', 'working', 'fixed']),
      fixed_divisor: z.coerce.number().int().min(20, 'Use 20 to 31 days').max(31, 'Use 20 to 31 days'),
      late_marks_per_half_day: z.preprocess((v) => (v === '' || v == null ? null : Number(v)), z.number().int().min(1).max(31).nullable()),
      half_day_early_minutes: optMinutes('sign-out grace'),
      half_day_late_minutes: optMinutes('late sign-in limit'),
      full_day_min_hours: optHours('hours for a full day'),
      half_day_min_hours: optHours('hours for a half day'),
      half_days_count_from: z.string().refine(isIsoDate, 'Choose the date half days count from'),
      cutoff_day: z.coerce.number().int().min(1).max(28),
      payout_day: z.coerce.number().int().min(1).max(28),
      attendance_approver: z.preprocess((v) => (v == null ? '' : v), z.union([z.literal(''), z.uuid()])),
      company_address: optText(300),
    })
    .safeParse(Object.fromEntries(fd));
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const { full_day_min_hours, half_day_min_hours, ...p } = parsed.data;
  if (full_day_min_hours != null && half_day_min_hours != null && half_day_min_hours >= full_day_min_hours) {
    return { error: 'The hours for a half day must be fewer than for a full day' };
  }
  const r = await rpc('hr_settings_save', {
    p: {
      ...p,
      full_day_min_minutes: full_day_min_hours == null ? '' : Math.round(full_day_min_hours * 60),
      half_day_min_minutes: half_day_min_hours == null ? '' : Math.round(half_day_min_hours * 60),
      late_marks_per_half_day: p.late_marks_per_half_day ?? '',
      half_day_early_minutes: p.half_day_early_minutes ?? '',
      half_day_late_minutes: p.half_day_late_minutes ?? '',
      auto_publish_slips: fd.get('auto_publish_slips') === 'on',
      email_slips: fd.get('email_slips') === 'on',
      slip_hide: fd.getAll('slip_hide').map(String),
    },
  });
  if (r.error) return { error: r.error };
  done('/attendance');
  return { ok: 'Saved. Pay and half days use these rules from now on (finalised months stay as they were).' };
}

export async function setRolesAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const me = await requireHr();
  if (!me.isAdmin) return { error: 'Only the Super Admin can give HR roles' };
  const member = UUID.safeParse(field(fd, 'member_id'));
  if (!member.success) return { error: 'Choose a person' };
  const roles = fd.getAll('roles').map(String).filter((x) => ['hr_admin', 'approver', 'payroll'].includes(x));
  const r = await rpc('hr_set_roles', { p_member: member.data, p_roles: roles });
  if (r.error) return { error: r.error };
  done();
  return { ok: 'Roles saved.' };
}

export async function saveLeavePolicyAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await requireHr('hrAdmin');
  const type = field(fd, 'leave_type');
  const yearlyRaw = field(fd, 'yearly_days').trim();
  const yearly = yearlyRaw === '' ? null : Number(yearlyRaw);
  if (yearly !== null && (!Number.isFinite(yearly) || yearly < 0 || yearly > 366 || Math.round(yearly * 2) !== yearly * 2)) {
    return { error: 'Enter the days a year in whole or half days, or leave it empty for no limit' };
  }
  const r = await rpc('hr_leave_policy_save', {
    p_type: type,
    p_paid: fd.get('paid') === 'on',
    p_yearly: yearly,
    p_can_apply: fd.get('can_apply') === 'on',
  });
  if (r.error) return { error: r.error };
  const capRaw = field(fd, 'carry_max').trim();
  const cap = capRaw === '' ? null : Number(capRaw);
  if (cap !== null && (!Number.isFinite(cap) || cap < 0 || cap > 366 || Math.round(cap * 2) !== cap * 2)) {
    return { error: 'Enter the most days that can carry over in whole or half days, or leave it empty for no cap' };
  }
  const c = await rpc('hr_leave_carry_save', { p_type: type, p_carry: fd.get('carry_forward') === 'on', p_max: cap });
  if (c.error) return { error: c.error };
  done();
  return { ok: `${type} saved.` };
}

/** Half-day steps between 0 and 366; '' stays ''. Returns null when the value is not valid. */
function halfDays(raw: string): string | null {
  const t = raw.trim();
  if (t === '') return '';
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 && n <= 366 && Math.round(n * 2) === n * 2 ? String(n) : null;
}

/** One person's leave rules: the sandwich rule, and per leave type their allowance, carry forward and opening balance. */
export async function saveLeaveRulesAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await requireHr('hrAdmin');
  const member = UUID.safeParse(field(fd, 'member_id'));
  if (!member.success) return { error: 'Choose a person' };
  const types: { leave_type: string; yearly_days: string; carry_forward: string; opening_days: string }[] = [];
  for (const t of fd.getAll('leave_type').map(String)) {
    const yearly = halfDays(field(fd, `yearly_${t}`));
    const opening = halfDays(field(fd, `opening_${t}`));
    if (yearly === null) return { error: `${t}: enter the days a year in whole or half days, or leave it empty` };
    if (opening === null) return { error: `${t}: enter the opening balance in whole or half days` };
    const carry = field(fd, `carry_${t}`);
    types.push({
      leave_type: t,
      yearly_days: yearly,
      carry_forward: carry === 'yes' ? 'true' : carry === 'no' ? 'false' : '',
      opening_days: opening,
    });
  }
  const probation = field(fd, 'probation_end').trim();
  if (probation !== '' && !isIsoDate(probation)) return { error: 'Enter a valid probation end date' };
  const leaveFrom = field(fd, 'paid_leave_from').trim();
  if (leaveFrom !== '' && !isIsoDate(leaveFrom)) return { error: 'Enter a valid date for when paid leave starts' };
  const limitRaw = field(fd, 'monthly_leave_limit').trim();
  const limit = limitRaw === '' ? '' : Number(limitRaw);
  if (limit !== '' && (!Number.isFinite(limit) || limit < 0 || limit > 31 || Math.round(limit * 2) !== limit * 2)) {
    return { error: 'Enter the monthly leave limit in whole or half days, or leave it empty for no limit' };
  }
  const hoursRaw = field(fd, 'full_day_hours').trim();
  const hours = hoursRaw === '' ? null : Number(hoursRaw);
  if (hours !== null && (!Number.isFinite(hours) || hours < 1 || hours > 16 || Math.round(hours * 4) !== hours * 4)) {
    return { error: 'Enter the full-day hours between 1 and 16 (quarter hours allowed), or leave it empty' };
  }
  const graceRaw = field(fd, 'full_day_grace').trim();
  const grace = graceRaw === '' ? 0 : Number(graceRaw);
  if (!Number.isInteger(grace) || grace < 0 || grace > 120) return { error: 'Enter the grace in whole minutes, 0 to 120' };
  const r = await rpc('hr_leave_rules_save', {
    p_member: member.data,
    p: {
      sandwich_rule: fd.get('sandwich_rule') === 'on',
      probation_end: probation,
      paid_leave_from: leaveFrom,
      monthly_leave_limit: String(limit),
      monthly_leave_cumulative: fd.get('monthly_leave_cumulative') === 'on',
      full_day_minutes: hours === null ? '' : String(Math.round(hours * 60)),
      full_day_grace_minutes: String(grace),
      types,
    },
  });
  if (r.error) return { error: r.error };
  done();
  return { ok: 'Rules saved.' };
}

// ---------------------------------------------------------------------------
// Approvals
// ---------------------------------------------------------------------------
export async function decideHalfDaysAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await requireHr('approver');
  const ids = fd.getAll('ids').map(String).filter((x) => UUID.safeParse(x).success);
  if (ids.length === 0) return { error: 'Select at least one half day' };
  const decision = field(fd, 'decision');
  if (!['Approved', 'Rejected', 'Clarification'].includes(decision)) return { error: 'Choose approve, reject or ask a question' };
  const note = field(fd, 'note').trim();
  if (decision === 'Clarification' && !note) return { error: 'Type the question for the employee' };
  const r = await rpc('hr_half_day_decide', { p_ids: ids, p_decision: decision, p_note: note });
  if (r.error) return { error: r.error };
  done('/attendance');
  const n = Number(r.data ?? 0);
  return {
    ok:
      decision === 'Approved'
        ? `${n} counted as full day${n === 1 ? '' : 's'}.`
        : decision === 'Rejected'
          ? `${n} kept as half day${n === 1 ? '' : 's'}.`
          : 'Question sent. It waits for their answer.',
  };
}

export async function decideLeaveAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await requireHr('approver');
  const id = UUID.safeParse(field(fd, 'id'));
  if (!id.success) return { error: 'Not found' };
  const approve = field(fd, 'approve') === '1';
  const r = await rpc('hr_leave_decide', { p_id: id.data, p_approve: approve, p_note: field(fd, 'note').trim() });
  if (r.error) return { error: r.error };
  done('/attendance', '/calendar');
  return { ok: approve ? 'Approved. It shows in attendance and pay.' : 'Not approved. They have been told.' };
}

// ---------------------------------------------------------------------------
// Payroll
// ---------------------------------------------------------------------------
export async function addAdjustmentAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await requireHr('payroll');
  const m = month.safeParse(field(fd, 'month'));
  const member = UUID.safeParse(field(fd, 'member_id'));
  if (!m.success || !member.success) return { error: 'Choose a person and month' };
  const kind = field(fd, 'kind');
  if (kind !== 'incentive' && kind !== 'deduction') return { error: 'Choose incentive or deduction' };
  const label = field(fd, 'label').trim();
  if (!label) return { error: kind === 'incentive' ? 'Say what it is for, like "Diwali bonus"' : 'Say what it is for, like "Advance recovery"' };
  const amount = money(fd, 'amount', 'amount');
  if (typeof amount === 'string') return { error: amount };
  if (amount <= 0) return { error: 'Enter the amount' };
  const r = await rpc('hr_adjustment_save', { p_month: m.data, p_member: member.data, p_kind: kind, p_label: label.slice(0, 80), p_amount: amount });
  if (r.error) return { error: r.error };
  done();
  return { ok: 'Added.' };
}

export async function voidAdjustmentAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await requireHr('payroll');
  const id = UUID.safeParse(field(fd, 'id'));
  if (!id.success) return { error: 'Not found' };
  const r = await rpc('hr_adjustment_void', { p_id: id.data });
  if (r.error) return { error: r.error };
  done();
  return { ok: 'Removed.' };
}

export async function finaliseAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await requireHr('payroll');
  const m = month.safeParse(field(fd, 'month'));
  if (!m.success) return { error: 'Choose a month' };
  const r = await rpc('hr_payroll_finalise', { p_month: m.data, p_note: field(fd, 'note').trim() });
  if (r.error) return { error: r.error };
  done();
  const d = r.data as { people: number; version: number };
  return { ok: `Finalised for ${d.people} people (version ${d.version}). Salary slips are ready to check and publish.` };
}

export async function reopenAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await requireHr('hrAdmin');
  const m = month.safeParse(field(fd, 'month'));
  if (!m.success) return { error: 'Choose a month' };
  const reason = field(fd, 'note').trim();
  if (!reason) return { error: 'Give the reason for the correction' };
  const r = await rpc('hr_payroll_reopen', { p_month: m.data, p_reason: reason });
  if (r.error) return { error: r.error };
  done();
  return { ok: 'Reopened. The old version and its slips are kept as history.' };
}

export async function publishSlipsAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await requireHr('payroll');
  const m = month.safeParse(field(fd, 'month'));
  if (!m.success) return { error: 'Choose a month' };
  const members = fd.getAll('member_id').map(String).filter((x) => UUID.safeParse(x).success);
  const r = await rpc('hr_slips_publish', { p_month: m.data, p_members: members.length ? members : null });
  if (r.error) return { error: r.error };
  done();
  const n = Number(r.data ?? 0);
  return { ok: n ? `${n} slip${n === 1 ? '' : 's'} released. Each person can now download it and has been told.` : 'Nothing new to release.' };
}
