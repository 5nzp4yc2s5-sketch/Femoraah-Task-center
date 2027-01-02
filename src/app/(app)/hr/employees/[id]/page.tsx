import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { requireHr } from '@/lib/session';
import { createClient } from '@/lib/supabase/server';
import { fmtDate, friendlyError } from '@/lib/format';
import { HR_ROLES, balanceView, carriedText, daysOf, fmtDays, inr, monthKey, monthLabel, rupeesField, shiftMonth, type Employee, type HrRole, type LeaveBalance, type LeaveRules, type SalaryStructure } from '@/lib/hr';
import { ActionForm, ConfirmAction, SubmitButton } from '@/components/forms';
import { BackLink, DetailList, EmptyState, Notice, Panel } from '@/components/ui';
import { saveEmployeeAction, saveLeaveRulesAction, voidSalaryAction } from '../../actions';
import { Face, Money, Pill } from '../../parts';
import { Field } from '../fields';
import { SalaryForm } from './salary-form';

/** The last day of the month that starts on firstDay (YYYY-MM-01), as YYYY-MM-DD. */
function lastDayOf(firstDay: string): string {
  const [y, m] = firstDay.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

export const metadata = { title: 'Employee' };

const UUID = /^[0-9a-f-]{36}$/i;
const WEEK = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

interface EmployeeDetail {
  member_id: string;
  name: string;
  email: string | null;
  is_active: boolean;
  access_role: string;
  role_title: string | null;
  reports_to: string | null;
  reports_to_name: string | null;
  employee_code: string | null;
  department: string;
  designation: string | null;
  date_of_joining: string | null;
  date_of_leaving: string | null;
  work_location: string;
  hr_roles: HrRole[];
  schedule: { start: string | null; end: string | null; days: number[] | null; grace: number | null; source: string | null } | null;
  salary: SalaryStructure[] | null;
  payroll_history: { month: string; version: number; gross_paise: number; deductions_paise: number; net_paise: number; paid_days: number; divisor: number }[] | null;
  leave_balance: LeaveBalance[];
}

const BAR = [
  { key: 'basic_paise', label: 'Basic', colour: 'bg-sky-500' },
  { key: 'hra_paise', label: 'HRA', colour: 'bg-violet-500' },
  { key: 'special_paise', label: 'Special', colour: 'bg-emerald-500' },
  { key: 'other_allow_paise', label: 'Other', colour: 'bg-amber-400' },
] as const;

const gross = (s: SalaryStructure) => s.basic_paise + s.hra_paise + s.special_paise + s.other_allow_paise;
const time = (t: string | null) => (t ? t.slice(0, 5) : '—');

function OnOff({ on, label }: { on: boolean; label: string }) {
  return <Pill tone={on ? 'green' : 'grey'}>{`${label} ${on ? 'on' : 'off'}`}</Pill>;
}

export default async function EmployeePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const me = await requireHr();
  if (!(me.hr.hrAdmin || me.hr.payroll)) redirect('/hr');
  const today = new Date().toLocaleDateString('en-CA', { timeZone: me.timezone });
  const supabase = await createClient();
  const [one, list, rulesRes] = await Promise.all([
    supabase.rpc('hr_employee_get', { p_member: id }),
    supabase.rpc('hr_employees_list'),
    supabase.rpc('hr_leave_rules', { p_member: id }),
  ]);
  const rules = (rulesRes.error ? null : rulesRes.data) as LeaveRules | null;
  if (one.error) {
    if (/not found/i.test(one.error.message)) notFound();
    return (
      <>
        <BackLink href="/hr/employees">Employees</BackLink>
        <Notice tone="error">{friendlyError(one.error.message)}</Notice>
      </>
    );
  }
  const e = one.data as EmployeeDetail;
  const people = ((Array.isArray(list.data) ? list.data : []) as Employee[]).filter((p) => p.is_active && p.member_id !== e.member_id);

  const structures = e.salary ?? [];
  const current = structures.find((s) => s.effective_from <= today) ?? structures[0] ?? null;
  const older = structures.filter((s) => s !== current);
  const nextMonth = shiftMonth(`${today.slice(0, 7)}-01`, 1);
  // The first month a salary slip can be made for: the earliest salary's month, or the joining month if later.
  const firstPay = structures.map((s) => s.effective_from).sort()[0] ?? null;
  const firstSlipMonth = firstPay
    ? `${[firstPay, e.date_of_joining ?? ''].sort().reverse()[0].slice(0, 7)}-01`
    : null;
  const firstSlipReady = firstSlipMonth ? lastDayOf(firstSlipMonth) : null;
  const roleLabel = (r: HrRole) => HR_ROLES.find((x) => x.key === r)?.label ?? r;
  const sched = e.schedule && e.schedule.start ? e.schedule : null;

  return (
    <div className="max-w-5xl">
      <BackLink href="/hr/employees">Employees</BackLink>

      <div className="card mb-5 flex flex-col items-center gap-4 p-5 text-center sm:flex-row sm:text-left">
        <Face name={e.name} size="xl" />
        <div className="min-w-0 flex-1">
          <h1 className="text-[22px] font-semibold tracking-tight text-slate-900">{e.name}</h1>
          <p className="text-[14px] text-ink-3">{[e.designation, e.department].filter(Boolean).join(' · ') || 'No designation yet'}</p>
          <div className="mt-2 flex flex-wrap justify-center gap-1.5 sm:justify-start">
            <Pill tone={e.is_active ? 'green' : 'grey'}>{e.is_active ? 'Active' : 'Inactive'}</Pill>
            {e.hr_roles.map((r) => (
              <Pill key={r} tone="violet">
                {roleLabel(r)}
              </Pill>
            ))}
          </div>
        </div>
        {current && (
          <div className="text-center sm:text-right">
            <div className="text-2xl font-semibold tabular-nums text-slate-900">
              <Money paise={gross(current)} />
            </div>
            <div className="text-xs text-ink-3">a month</div>
          </div>
        )}
      </div>

      <div className="space-y-5">
        {/* a) Profile */}
        <Panel title="Profile">
          <DetailList
            cols={3}
            items={[
              { label: 'Employee ID', value: e.employee_code || '—' },
              { label: 'Department', value: e.department || '—' },
              { label: 'Designation', value: e.designation || '—' },
              { label: 'Joined', value: fmtDate(e.date_of_joining) },
              { label: 'Left', value: fmtDate(e.date_of_leaving) },
              { label: 'Works at', value: e.work_location || '—' },
              {
                label: 'Reports to',
                value: e.reports_to ? (
                  <span className="inline-flex items-center gap-2">
                    <Face name={e.reports_to_name ?? '?'} size="sm" /> {e.reports_to_name}
                  </span>
                ) : (
                  'Nobody'
                ),
              },
              { label: 'Email', value: e.email || '—' },
            ]}
          />
          {me.hr.hrAdmin && (
            <details className="mt-5 border-t border-line pt-4">
              <summary className="cursor-pointer text-sm font-medium text-navy-800">Edit profile</summary>
              <ActionForm action={saveEmployeeAction} className="mt-4 space-y-3">
                <input type="hidden" name="member_id" value={e.member_id} />
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  <Field label="Employee ID" htmlFor="p-code">
                    <input id="p-code" name="employee_code" className="input" defaultValue={e.employee_code ?? ''} maxLength={30} placeholder="FEM-014" />
                  </Field>
                  <Field label="Department" htmlFor="p-dept">
                    <input id="p-dept" name="department" className="input" defaultValue={e.department} maxLength={80} placeholder="Sales" />
                  </Field>
                  <Field label="Designation" htmlFor="p-des">
                    <input id="p-des" name="designation" className="input" defaultValue={e.designation ?? ''} maxLength={120} placeholder="Sales Executive" />
                  </Field>
                  <Field label="Date of joining" htmlFor="p-doj">
                    <input id="p-doj" name="date_of_joining" type="date" className="input" defaultValue={e.date_of_joining ?? ''} />
                  </Field>
                  <Field label="Date of leaving" htmlFor="p-dol" hint="Leave empty while they work here.">
                    <input id="p-dol" name="date_of_leaving" type="date" className="input" defaultValue={e.date_of_leaving ?? ''} />
                  </Field>
                  <Field label="Works at" htmlFor="p-loc">
                    <input id="p-loc" name="work_location" className="input" defaultValue={e.work_location} maxLength={120} placeholder="Head office" />
                  </Field>
                  <Field label="Reports to" htmlFor="p-rep">
                    <select id="p-rep" name="reports_to" className="input" defaultValue={e.reports_to ?? ''}>
                      <option value="">Nobody</option>
                      {people.map((p) => (
                        <option key={p.member_id} value={p.member_id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </Field>
                </div>
                <SubmitButton>Save profile</SubmitButton>
              </ActionForm>
            </details>
          )}
        </Panel>

        {/* b) Working hours */}
        <Panel title="Working hours" action={<Link href="/attendance/schedules" className="link">Change hours</Link>}>
          {sched ? (
            <div className="flex flex-wrap items-center gap-x-8 gap-y-4">
              <div>
                <div className="text-2xl font-semibold tabular-nums text-slate-900">
                  {time(sched.start)} – {time(sched.end)}
                </div>
                <div className="text-xs text-ink-3">{sched.source ? `${sched.source} hours` : 'Hours'}</div>
              </div>
              <div className="flex gap-1">
                {WEEK.map((w, i) => {
                  const on = (sched.days ?? []).includes(i + 1);
                  return (
                    <span
                      key={w}
                      className={`inline-flex h-9 w-10 items-center justify-center rounded-lg text-xs font-medium ${on ? 'bg-navy-800 text-white' : 'bg-subtle text-slate-400 ring-1 ring-line'}`}
                      title={on ? `${w}: working day` : `${w}: off`}
                    >
                      {w}
                    </span>
                  );
                })}
              </div>
              <div>
                <div className="text-2xl font-semibold tabular-nums text-slate-900">{sched.grace ?? 0} min</div>
                <div className="text-xs text-ink-3">late sign-in allowed</div>
              </div>
            </div>
          ) : (
            <p className="text-sm text-ink-3">No working hours set. Hours are kept on the schedules page.</p>
          )}
        </Panel>

        {/* c) Salary */}
        {e.salary !== null && (
          <Panel title="Salary" hint={current ? `From ${fmtDate(current.effective_from)}` : undefined}>
            {current ? (
              <div>
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <div>
                    <div className="text-[34px] font-semibold leading-none tracking-tight tabular-nums text-slate-900">
                      <Money paise={gross(current)} />
                    </div>
                    <div className="mt-1 text-xs text-ink-3">monthly gross</div>
                  </div>
                  <div className="flex gap-6 text-right">
                    <div>
                      <div className="text-lg font-semibold tabular-nums">
                        <Money paise={current.ctc_annual_paise} />
                      </div>
                      <div className="text-xs text-ink-3">yearly CTC</div>
                    </div>
                    <div>
                      <div className="text-lg font-semibold tabular-nums">
                        <Money paise={current.variable_paise} />
                      </div>
                      <div className="text-xs text-ink-3">variable pay</div>
                    </div>
                  </div>
                </div>

                <div className="mt-4 flex h-4 overflow-hidden rounded-full bg-subtle ring-1 ring-line" aria-hidden>
                  {BAR.filter((b) => current[b.key] > 0).map((b) => (
                    <span key={b.key} className={b.colour} style={{ flexGrow: current[b.key], flexBasis: 0 }} />
                  ))}
                </div>
                <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {BAR.map((b) => (
                    <div key={b.key} className="flex items-center gap-2 text-sm">
                      <span className={`h-2.5 w-2.5 rounded-full ${b.colour}`} aria-hidden />
                      <span className="text-ink-3">{b.label}</span>
                      <Money paise={current[b.key]} className="ml-auto font-medium text-slate-900" />
                    </div>
                  ))}
                </div>

                <div className="mt-4 flex flex-wrap items-center gap-1.5">
                  <OnOff on={current.pf_applies} label="PF" />
                  <OnOff on={current.esi_applies} label="ESI" />
                  <Pill>{`PT ${inr(current.pt_paise)}`}</Pill>
                  <Pill>{`TDS ${inr(current.tds_paise)}`}</Pill>
                  {current.other_ded_paise > 0 && <Pill>{`${current.other_ded_label || 'Other'} ${inr(current.other_ded_paise)}`}</Pill>}
                </div>
                {current.effective_from > today && <p className="mt-3 text-xs text-amber-700">This salary starts on {fmtDate(current.effective_from)}.</p>}
              </div>
            ) : (
              <EmptyState compact icon="plus" title="No salary yet" body="Add one below. Payroll leaves this person out until it has a salary." />
            )}

            {(me.hr.payroll || me.hr.hrAdmin) && (
              <details className="mt-5 border-t border-line pt-4" open={!current}>
                <summary className="cursor-pointer text-sm font-medium text-navy-800">{current ? 'Change salary' : 'Add salary'}</summary>
                <SalaryForm
                  memberId={e.member_id}
                  from={nextMonth}
                  d={{
                    ctc_annual: rupeesField(current?.ctc_annual_paise),
                    basic: rupeesField(current?.basic_paise),
                    hra: rupeesField(current?.hra_paise),
                    special: rupeesField(current?.special_paise),
                    other_allow: rupeesField(current?.other_allow_paise),
                    variable: rupeesField(current?.variable_paise),
                    pf_applies: current?.pf_applies ?? false,
                    esi_applies: current?.esi_applies ?? false,
                    pt: rupeesField(current?.pt_paise),
                    tds: rupeesField(current?.tds_paise),
                    other_ded: rupeesField(current?.other_ded_paise),
                    other_ded_label: current?.other_ded_label ?? '',
                  }}
                />
              </details>
            )}

            {structures.length > 1 && (
              <div className="mt-5 border-t border-line pt-4">
                <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-3">Other salaries</div>
                <ul className="divide-y divide-line">
                  {older.map((s) => (
                    <li key={s.id} className="flex flex-wrap items-center gap-3 py-2.5">
                      <span className="w-24 text-sm text-ink-3">{fmtDate(s.effective_from)}</span>
                      <Money paise={gross(s)} className="font-medium text-slate-900" />
                      <span className="text-xs text-ink-3">{s.effective_from > today ? 'starts later' : 'a month'}</span>
                      {s.note && <span className="truncate text-xs text-ink-3">· {s.note}</span>}
                      {me.hr.hrAdmin && (
                        <span className="ml-auto">
                          <ConfirmAction
                            action={voidSalaryAction}
                            label="Remove"
                            className="btn-ghost btn-xs text-red-700"
                            title="Remove this salary?"
                            body={`The salary from ${fmtDate(s.effective_from)} stops counting. Finalised months stay as they were.`}
                            confirmLabel="Remove"
                            hidden={{ id: s.id }}
                            withNote
                          />
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </Panel>
        )}

        {/* d) Leave balance */}
        <Panel title={`Leave this year`}>
          {e.leave_balance.length === 0 ? (
            <p className="text-sm text-ink-3">No leave types to show.</p>
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
              {e.leave_balance.map((b) => (
                <div key={b.leave_type} className="rounded-xl bg-subtle p-3.5 ring-1 ring-line">
                  <div className="flex items-start justify-between gap-2">
                    <div className="text-[13px] font-medium text-slate-800">{b.leave_type}</div>
                    <Pill tone={b.paid ? 'green' : 'red'}>{b.paid ? 'Paid' : 'Unpaid'}</Pill>
                  </div>
                  <div className="mt-2 text-xl font-semibold tabular-nums text-slate-900">
                    {balanceView(b).main}
                  </div>
                  {balanceView(b).note && <div className="mt-1 text-xs font-medium text-amber-800">{balanceView(b).note}</div>}
                  <div className="mt-1 text-xs text-ink-3">
                    {fmtDays(b.used)} used{b.pending > 0 ? ` · ${fmtDays(b.pending)} waiting` : ''}
                  </div>
                  {carriedText(b) && <div className="mt-0.5 text-xs text-ink-3">{carriedText(b)}</div>}
                </div>
              ))}
            </div>
          )}
        </Panel>

        {/* d2) Leave rules for this person */}
        {rules && (
          <Panel
            title="Work and leave rules"
            hint={`Empty boxes follow the leave type's own setting in HR Settings. Carry forward counts from ${rules.leave_year_start}.`}
          >
            {me.hr.hrAdmin ? (
              <ActionForm action={saveLeaveRulesAction} className="space-y-4">
                <input type="hidden" name="member_id" value={e.member_id} />
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="rounded-xl bg-subtle p-3.5 ring-1 ring-line">
                    <span className="block text-sm font-semibold text-slate-900">Probation ends</span>
                    <span className="mb-2 block text-xs text-ink-3">Until this day they can take only unpaid leave. Empty means no probation.</span>
                    <input type="date" name="probation_end" defaultValue={rules.probation_end ?? ''} className="input w-auto" />
                  </label>
                  <label className="rounded-xl bg-subtle p-3.5 ring-1 ring-line">
                    <span className="block text-sm font-semibold text-slate-900">Paid leave starts</span>
                    <span className="mb-2 block text-xs text-ink-3">No paid leave before this day. Empty means it starts now.</span>
                    <input type="date" name="paid_leave_from" defaultValue={rules.paid_leave_from ?? ''} className="input w-auto" />
                  </label>
                  <label className="rounded-xl bg-subtle p-3.5 ring-1 ring-line">
                    <span className="block text-sm font-semibold text-slate-900">Paid leave a month</span>
                    <span className="mb-2 block text-xs text-ink-3">Empty means no monthly limit.</span>
                    <input
                      type="number"
                      name="monthly_leave_limit"
                      step={0.5}
                      min={0}
                      max={31}
                      defaultValue={rules.monthly_leave_limit ?? ''}
                      placeholder="no limit"
                      className="input w-24 text-center tabular-nums"
                    />
                    <span className="mt-2 flex items-center gap-2 text-xs text-ink-2">
                      <input type="checkbox" name="monthly_leave_cumulative" defaultChecked={!!rules.monthly_leave_cumulative} className="h-4 w-4" />
                      Unused days add up to later months (otherwise they lapse at month end)
                    </span>
                  </label>
                  <div className="rounded-xl bg-subtle p-3.5 ring-1 ring-line sm:col-span-2">
                    <span className="block text-sm font-semibold text-slate-900">Full day in hours from sign-in</span>
                    <span className="mb-2 block text-xs text-ink-3">
                      A full day ends this many hours after they sign in, so a late start means a later finish. Less than that, minus the grace, is a Half Day. Empty means the usual schedule rules.
                    </span>
                    <span className="flex flex-wrap items-center gap-2 text-sm text-ink-2">
                      <input type="number" name="full_day_hours" step={0.25} min={1} max={16} placeholder="off"
                        defaultValue={rules.full_day_minutes != null ? rules.full_day_minutes / 60 : ''} className="input w-20 text-center tabular-nums" aria-label="Hours" />
                      hours, grace
                      <input type="number" name="full_day_grace" step={1} min={0} max={120}
                        defaultValue={rules.full_day_grace_minutes ?? 0} className="input w-20 text-center tabular-nums" aria-label="Grace minutes" />
                      minutes
                    </span>
                  </div>
                </div>
                <label className="flex items-start gap-2.5 rounded-xl bg-subtle p-3.5 ring-1 ring-line">
                  <input type="checkbox" name="sandwich_rule" defaultChecked={rules.sandwich_rule} className="mt-0.5 h-4 w-4" />
                  <span>
                    <span className="block text-sm font-semibold text-slate-900">Sandwich rule</span>
                    <span className="block text-xs text-ink-3">
                      A weekly off or holiday between two leave days counts as leave too, for example Saturday leave and Monday leave make Sunday leave as well.
                    </span>
                  </span>
                </label>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-left text-xs text-ink-3">
                        <th className="py-1.5 pr-3 font-medium">Leave type</th>
                        <th className="py-1.5 pr-3 font-medium">Days a year</th>
                        <th className="py-1.5 pr-3 font-medium">Unused days</th>
                        <th className="py-1.5 font-medium">Opening balance {rules.leave_year_start}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {rules.types
                        .filter((t) => t.can_apply || t.yearly_days != null || t.carry_forward != null || Number(t.opening_days) > 0)
                        .map((t) => (
                          <tr key={t.leave_type}>
                            <td className="py-2 pr-3 font-medium text-slate-800">
                              <input type="hidden" name="leave_type" value={t.leave_type} />
                              {t.leave_type}
                            </td>
                            <td className="py-2 pr-3">
                              <input
                                name={`yearly_${t.leave_type}`}
                                type="number"
                                step={0.5}
                                min={0}
                                max={366}
                                defaultValue={t.yearly_days ?? ''}
                                placeholder={t.default_yearly == null ? 'no limit' : String(Number(t.default_yearly))}
                                className="input w-24 text-center tabular-nums"
                                aria-label={`${t.leave_type}: days a year`}
                              />
                            </td>
                            <td className="py-2 pr-3">
                              <select
                                name={`carry_${t.leave_type}`}
                                defaultValue={t.carry_forward == null ? '' : t.carry_forward ? 'yes' : 'no'}
                                className="input w-auto"
                                aria-label={`${t.leave_type}: unused days`}
                              >
                                <option value="">{t.default_carry ? 'Carry forward (as the type)' : 'Lapse (as the type)'}</option>
                                <option value="yes">Carry forward</option>
                                <option value="no">Lapse at year end</option>
                              </select>
                            </td>
                            <td className="py-2">
                              <input
                                name={`opening_${t.leave_type}`}
                                type="number"
                                step={0.5}
                                min={0}
                                max={366}
                                defaultValue={Number(t.opening_days) > 0 ? Number(t.opening_days) : ''}
                                placeholder="0"
                                className="input w-20 text-center tabular-nums"
                                aria-label={`${t.leave_type}: opening balance`}
                              />
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
                <SubmitButton className="btn-primary btn-sm">Save rules</SubmitButton>
              </ActionForm>
            ) : (
              <div className="flex flex-wrap gap-2">
                {rules.probation_end && <Pill tone="amber">{`On probation until ${fmtDate(rules.probation_end)}`}</Pill>}
                {rules.paid_leave_from && <Pill tone="amber">{`Paid leave from ${fmtDate(rules.paid_leave_from)}`}</Pill>}
                {rules.full_day_minutes != null && (
                  <Pill tone="grey">{`Full day: ${rules.full_day_minutes / 60} hours from sign-in, ${rules.full_day_grace_minutes ?? 0} min grace`}</Pill>
                )}
                {rules.monthly_leave_limit != null && (
                  <Pill tone="grey">
                    {rules.monthly_leave_cumulative
                      ? `${fmtDays(Number(rules.monthly_leave_limit))} paid leave a month, unused days add up`
                      : `At most ${fmtDays(Number(rules.monthly_leave_limit))} paid leave a month`}
                  </Pill>
                )}
                <OnOff on={rules.sandwich_rule} label="Sandwich rule" />
                {rules.types
                  .filter((t) => (t.carry_forward ?? t.default_carry) && (t.yearly_days ?? t.default_yearly) != null)
                  .map((t) => (
                    <Pill key={t.leave_type} tone="green">{`${t.leave_type} carries forward`}</Pill>
                  ))}
              </div>
            )}
          </Panel>
        )}

        {/* e) Payroll history */}
        {e.payroll_history !== null && (
          <Panel title="Payroll history and salary slips">
            {e.payroll_history.length === 0 ? (
              <div className="grid gap-3">
                <p className="text-sm text-ink-3">
                  No salary slips yet. A slip is made when you finalise a month in Payroll, and {e.name} can download it once you press{' '}
                  <span className="font-medium text-slate-700">Salary paid: release slips</span>.
                </p>
                {firstSlipMonth && firstSlipReady ? (
                  <p className="text-sm text-slate-700">
                    Salary here starts {fmtDate(firstPay!)}, so the first slip is for <span className="font-medium">{monthLabel(firstSlipMonth)}</span>. You can
                    finalise it from {fmtDate(firstSlipReady)}.
                  </p>
                ) : (
                  <p className="text-sm text-slate-700">Add a salary above first. Payroll fills it in each month.</p>
                )}
                <div className="flex flex-wrap gap-2">
                  <Link href={`/hr/payroll${firstSlipMonth ? `?month=${monthKey(firstSlipMonth)}` : ''}`} className="btn-secondary btn-xs">
                    Open payroll
                  </Link>
                  <Link href={`/hr/slips?month=all&member=${e.member_id}`} className="btn-ghost btn-xs">
                    All slips for {e.name}
                  </Link>
                </div>
              </div>
            ) : (
              <ul className="divide-y divide-line">
                {e.payroll_history.map((h) => (
                  <li key={`${h.month}-${h.version}`}>
                    <Link
                      href={`/hr/payroll/${e.member_id}?month=${monthKey(h.month)}`}
                      className="flex items-center gap-3 rounded-md px-1 py-2.5 hover:bg-subtle"
                    >
                      <span className="w-36 text-sm font-medium text-slate-900">{monthLabel(h.month)}</span>
                      <span className="text-sm text-ink-3">{daysOf(Number(h.paid_days), Number(h.divisor))} days paid</span>
                      <Money paise={h.net_paise} className="ml-auto font-semibold text-slate-900" />
                      <span className="text-slate-300" aria-hidden>
                        ›
                      </span>
                    </Link>
                  </li>
                ))}
                <li className="pt-2.5">
                  <Link href={`/hr/slips?month=all&member=${e.member_id}`} className="btn-secondary btn-xs">
                    Salary slips for {e.name}
                  </Link>
                </li>
              </ul>
            )}
          </Panel>
        )}
      </div>
    </div>
  );
}
