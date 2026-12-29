import Link from 'next/link';
import type { ReactNode } from 'react';
import { requireHr } from '@/lib/session';
import { createClient } from '@/lib/supabase/server';
import { friendlyError } from '@/lib/format';
import { HR_ROLES, SLIP_FIELDS, type HrRole, type HrSettings, type LeaveBalance } from '@/lib/hr';
import { ActionForm, SubmitButton } from '@/components/forms';
import { Notice, PageHeader, Panel } from '@/components/ui';
import { saveLeavePolicyAction, saveSettingsAction, setRolesAction } from '../actions';
import { Face, Pill } from '../parts';
import { DivisorChoice } from './divisor-choice';

export const metadata = { title: 'HR Settings' };

const LEAVE_TYPES = ['Annual Leave', 'Sick Leave', 'Casual Leave', 'Holiday Swap', 'Other', 'Unpaid Leave'] as const;

type RoleRow = { member_id: string; name: string; access_role: string; roles: HrRole[] };

/** One rule as a sentence with a small number box in it. */
function RuleLine({ id, children }: { id: string; children: ReactNode }) {
  return (
    <label htmlFor={id} className="flex flex-wrap items-center gap-2 rounded-lg bg-subtle px-3 py-2.5 text-sm text-slate-800 ring-1 ring-line">
      {children}
    </label>
  );
}

function NumBox(props: { id: string; name: string; defaultValue: string | number; step?: number; min?: number; max?: number; placeholder?: string }) {
  return (
    <input
      id={props.id}
      name={props.name}
      type="number"
      inputMode="decimal"
      className="input w-20 text-center tabular-nums"
      defaultValue={props.defaultValue}
      step={props.step ?? 1}
      min={props.min}
      max={props.max}
      placeholder={props.placeholder ?? 'off'}
    />
  );
}

const hrs = (m: number | null) => (m == null ? '' : String(Math.round((m / 60) * 100) / 100));
const val = (n: number | null) => (n == null ? '' : n);

export default async function HrSettingsPage() {
  const me = await requireHr('hrAdmin');
  const supabase = await createClient();
  const [s, r, l] = await Promise.all([
    supabase.rpc('hr_settings_get'),
    supabase.rpc('hr_roles_list'),
    supabase.rpc('hr_leave_policies'),
  ]);
  const err = s.error ?? r.error ?? l.error;
  const settings = s.data as HrSettings | null;
  const people = (Array.isArray(r.data) ? r.data : []) as RoleRow[];
  const saved = (Array.isArray(l.data) ? l.data : []) as { leave_type: string; paid: boolean; yearly_days: number | null; can_apply: boolean; carry_forward?: boolean; carry_max?: number | null }[];
  const policies = LEAVE_TYPES.map((t) => {
    const b = saved.find((x) => x.leave_type === t);
    return b
      ? { type: t, paid: b.paid, allowed: b.yearly_days, can_apply: b.can_apply, carry: !!b.carry_forward, carryMax: b.carry_max ?? null }
      : { type: t, paid: t !== 'Unpaid Leave', allowed: null as number | null, can_apply: false, carry: false, carryMax: null as number | null };
  });

  return (
    <div className="max-w-4xl">
      <PageHeader title="HR Settings" subtitle="Rules for half days, pay and salary slips. Finalised months keep the rules they were made with." />
      {err && <Notice tone="error">{friendlyError(err.message)}</Notice>}

      {settings && (
        <ActionForm action={saveSettingsAction} className="space-y-5">
          {/* a) Attendance rules */}
          <Panel title="Attendance rules" hint="Leave a box empty to switch that rule off.">
            <div className="space-y-2">
              <RuleLine id="set-early">
                <strong className="font-semibold">Sign-out grace:</strong> leaving up to
                <NumBox id="set-early" name="half_day_early_minutes" defaultValue={val(settings.half_day_early_minutes)} min={1} max={1440} />
                minutes early is still a full day. Leaving earlier than that is a half day
              </RuleLine>
              <RuleLine id="set-late">
                Signing in
                <NumBox id="set-late" name="half_day_late_minutes" defaultValue={val(settings.half_day_late_minutes)} min={1} max={1440} />
                minutes late makes it a half day
              </RuleLine>
              <RuleLine id="set-full">
                A full day needs at least
                <NumBox id="set-full" name="full_day_min_hours" defaultValue={hrs(settings.full_day_min_minutes)} step={0.25} min={0.5} max={24} />
                hours
              </RuleLine>
              <RuleLine id="set-halfmin">
                Fewer than
                <NumBox id="set-halfmin" name="half_day_min_hours" defaultValue={hrs(settings.half_day_min_minutes)} step={0.25} min={0.5} max={24} />
                hours counts as absent
              </RuleLine>
              <RuleLine id="set-marks">
                Every
                <NumBox id="set-marks" name="late_marks_per_half_day" defaultValue={val(settings.late_marks_per_half_day)} min={1} max={31} placeholder="no cut" />
                late marks cut half a day&apos;s pay
              </RuleLine>
              <RuleLine id="set-from">
                Half days count from
                <input id="set-from" name="half_days_count_from" type="date" className="input w-auto" required defaultValue={settings.half_days_count_from} />
              </RuleLine>
            </div>
            <p className="mt-3 text-xs text-ink-3">
              The few minutes allowed before a sign-in counts as late are set for each schedule on{' '}
              <Link href="/attendance/schedules" className="link">
                Schedules
              </Link>
              .
            </p>
          </Panel>

          {/* b) Pay rules */}
          <Panel title="Pay rules">
            <DivisorChoice value={settings.salary_divisor} fixed={settings.fixed_divisor} />
            <div className="mt-4 space-y-2">
              <RuleLine id="set-cutoff">
                Payroll to be finalised by day
                <NumBox id="set-cutoff" name="cutoff_day" defaultValue={settings.cutoff_day} min={1} max={28} placeholder="5" />
                of the next month
              </RuleLine>
              <RuleLine id="set-payout">
                Salary paid on day
                <NumBox id="set-payout" name="payout_day" defaultValue={settings.payout_day} min={1} max={28} placeholder="7" />
                of the next month
              </RuleLine>
            </div>
          </Panel>

          {/* c) Approvals */}
          <Panel title="Approvals">
            <label className="label" htmlFor="set-approver">
              Who decides half days
            </label>
            <select id="set-approver" name="attendance_approver" className="input max-w-sm" defaultValue={settings.attendance_approver ?? ''}>
              <option value="">Anyone with the Approver role</option>
              {people.map((p) => (
                <option key={p.member_id} value={p.member_id}>
                  {p.name}
                </option>
              ))}
            </select>
            <p className="mt-1.5 text-xs text-ink-3">When someone is named, only they (and you) decide half days, everywhere in the app.</p>
          </Panel>

          {/* d) Salary slips */}
          <Panel title="Salary slips">
            <label className="label" htmlFor="set-address">
              Company address
            </label>
            <textarea id="set-address" name="company_address" rows={3} maxLength={300} className="input" defaultValue={settings.company_address} placeholder="Shown at the top of every slip" />
            <p className="mt-1 text-xs text-ink-3">Needed for salary slips.</p>
            <div className="mt-4 space-y-2">
              <label className="flex items-center gap-2 text-sm text-slate-800">
                <input type="checkbox" name="auto_publish_slips" defaultChecked={settings.auto_publish_slips} className="h-4 w-4" />
                Publish slips to employees as soon as payroll is finalised
              </label>
              <label className="flex items-center gap-2 text-sm text-slate-400">
                <input type="checkbox" name="email_slips" disabled className="h-4 w-4" />
                Email slips <span className="text-xs">· Email sending is not set up yet; slips are shared inside the app</span>
              </label>
            </div>
            <div className="mt-4">
              <div className="label">Hide on slips</div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {SLIP_FIELDS.map((f) => (
                  <label key={f.key} className="flex items-center gap-2 text-sm text-slate-800">
                    <input type="checkbox" name="slip_hide" value={f.key} defaultChecked={settings.slip_hide.includes(f.key)} className="h-4 w-4" />
                    {f.label}
                  </label>
                ))}
              </div>
            </div>
          </Panel>

          <div className="sticky bottom-3 z-10 flex justify-end">
            <SubmitButton className="btn-primary shadow-lg">Save rules</SubmitButton>
          </div>
        </ActionForm>
      )}

      {/* e) HR roles */}
      <Panel className="mt-5" title="HR roles" hint={me.isAdmin ? 'Only you, the Super Admin, can give these roles.' : 'Only the Super Admin can change these.'}>
        <div className="mb-4 grid gap-2 sm:grid-cols-3">
          {HR_ROLES.map((x) => (
            <div key={x.key} className="rounded-lg bg-subtle p-3 text-xs text-ink-3 ring-1 ring-line">
              <div className="mb-0.5 text-sm font-medium text-slate-900">{x.label}</div>
              {x.help}
            </div>
          ))}
        </div>
        <ul className="divide-y divide-line">
          {people.map((p) => (
            <li key={p.member_id} className="py-2.5">
              {me.isAdmin ? (
                <ActionForm action={setRolesAction} className="flex flex-wrap items-center gap-x-4 gap-y-2">
                  <input type="hidden" name="member_id" value={p.member_id} />
                  <span className="flex min-w-[11rem] items-center gap-2 text-sm font-medium text-slate-900">
                    <Face name={p.name} size="sm" /> {p.name}
                  </span>
                  {HR_ROLES.map((x) => (
                    <label key={x.key} className="inline-flex items-center gap-1.5 text-sm text-slate-700">
                      <input type="checkbox" name="roles" value={x.key} defaultChecked={p.roles.includes(x.key)} className="h-4 w-4" />
                      {x.label}
                    </label>
                  ))}
                  <SubmitButton className="btn-secondary btn-sm ml-auto">Save</SubmitButton>
                </ActionForm>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="flex min-w-[11rem] items-center gap-2 text-sm font-medium text-slate-900">
                    <Face name={p.name} size="sm" /> {p.name}
                  </span>
                  {p.roles.length === 0 ? (
                    <span className="text-xs text-ink-3">No HR role</span>
                  ) : (
                    p.roles.map((k) => (
                      <Pill key={k} tone="violet">
                        {HR_ROLES.find((x) => x.key === k)?.label ?? k}
                      </Pill>
                    ))
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      </Panel>

      {/* f) Leave policies */}
      <Panel className="mt-5" title="Leave types" hint="Days a year: leave it empty for no limit. Carry forward off means unused days lapse at the year end. Each employee's page can change these for that person.">
        <div className="grid gap-3 sm:grid-cols-2">
          {policies.map((p) => (
            <ActionForm key={p.type} action={saveLeavePolicyAction} className="rounded-xl bg-subtle p-3.5 ring-1 ring-line">
              <input type="hidden" name="leave_type" value={p.type} />
              <div className="mb-2 text-sm font-semibold text-slate-900">{p.type}</div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <label className="inline-flex items-center gap-1.5 text-sm text-slate-700">
                  <input type="checkbox" name="paid" defaultChecked={p.paid} className="h-4 w-4" /> Paid
                </label>
                <label className="inline-flex items-center gap-1.5 text-sm text-slate-700">
                  <input type="checkbox" name="can_apply" defaultChecked={p.can_apply} className="h-4 w-4" /> Employees can apply
                </label>
                <label className="inline-flex items-center gap-1.5 text-sm text-slate-700">
                  <input
                    name="yearly_days"
                    type="number"
                    step={0.5}
                    min={0}
                    max={366}
                    className="input w-20 text-center tabular-nums"
                    defaultValue={p.allowed ?? ''}
                    placeholder="no limit"
                    aria-label={`${p.type}: days a year`}
                  />
                  days a year
                </label>
                <label className="inline-flex items-center gap-1.5 text-sm text-slate-700">
                  <input type="checkbox" name="carry_forward" defaultChecked={p.carry} className="h-4 w-4" /> Unused days carry forward
                </label>
                <label className="inline-flex items-center gap-1.5 text-sm text-slate-700">
                  up to
                  <input
                    name="carry_max"
                    type="number"
                    step={0.5}
                    min={0}
                    max={366}
                    className="input w-20 text-center tabular-nums"
                    defaultValue={p.carryMax ?? ''}
                    placeholder="any"
                    aria-label={`${p.type}: most days carried forward`}
                  />
                  days
                </label>
                <SubmitButton className="btn-secondary btn-sm ml-auto">Save</SubmitButton>
              </div>
            </ActionForm>
          ))}
        </div>
      </Panel>
    </div>
  );
}
