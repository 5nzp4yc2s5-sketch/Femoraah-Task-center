import Link from 'next/link';
import { requireMe } from '@/lib/session';
import { createClient } from '@/lib/supabase/server';
import { fmtClock, fmtDate, friendlyError } from '@/lib/format';
import { balanceView, carriedText, daysOf, fmtDays, inr, monthLabel, RULE_TEXT, shiftMonth, type HalfDayReview, type LeaveBalance, type LeaveRequest, type MySlip } from '@/lib/hr';
import { EmptyState, Notice, PageHeader, Panel } from '@/components/ui';
import { ActionForm, ConfirmAction, SubmitButton } from '@/components/forms';
import { Face, Pill, STATUS_TONE } from '../hr/parts';
import { applyLeaveAction, cancelLeaveAction, replyHalfDayAction } from './actions';

export const metadata = { title: 'My Pay & Leave' };

function range(a: string, b: string): string {
  return a === b ? fmtDate(a) : `${fmtDate(a)} – ${fmtDate(b)}`;
}

export default async function MyHrPage() {
  const me = await requireMe();
  const supabase = await createClient();
  const today = new Date().toLocaleDateString('en-CA', { timeZone: me.timezone });
  const from = shiftMonth(`${today.slice(0, 7)}-01`, -1);
  const [bal, req, half, slips, pol] = await Promise.all([
    supabase.rpc('hr_leave_balances'),
    supabase.rpc('hr_leave_requests_list', { p_member: me.memberId }),
    supabase.rpc('hr_half_days', { p_from: from, p_to: today, p_status: null, p_member: me.memberId }),
    supabase.rpc('hr_my_slips'),
    supabase.rpc('hr_leave_policies'),
  ]);
  const err = bal.error ?? req.error ?? half.error ?? slips.error ?? pol.error;
  const balances = (bal.data ?? []) as LeaveBalance[];
  const probationEnd = balances.find((b) => b.probation_end)?.probation_end ?? null;
  const requests = (req.data ?? []) as LeaveRequest[];
  const halves = (half.data ?? []) as HalfDayReview[];
  const mySlips = (slips.data ?? []) as MySlip[];
  const types = ((pol.data ?? []) as { leave_type: string; paid: boolean; can_apply: boolean }[]).filter((p) => p.can_apply);
  const openHalves = halves.filter((h) => h.status === 'Pending' || h.status === 'Clarification');
  const latest = mySlips[0];

  return (
    <>
      <PageHeader title="My Pay & Leave" subtitle="Your salary slips, leave and half days. Only you (and HR) can see this." />
      {err && <Notice tone="error">{friendlyError(err.message)}</Notice>}
      {probationEnd && (
        <div className="mb-5 flex items-center gap-2 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900 ring-1 ring-amber-200">
          <span className="rounded-full bg-amber-200 px-2 py-0.5 text-xs font-semibold">On probation</span>
          <span>{`Until ${fmtDate(probationEnd)}. Paid leave starts after probation; you can still take unpaid leave.`}</span>
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-[1.2fr_1fr]">
        <div className="space-y-5">
          {/* Latest slip */}
          <Panel title="Latest salary slip" action={mySlips.length > 1 ? <Link href="/my-hr/slips" className="link">All slips</Link> : undefined}>
            {latest ? (
              <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl bg-gradient-to-br from-navy-800 to-navy-600 px-5 py-4 text-white">
                <div>
                  <div className="text-[12.5px] text-white/70">{monthLabel(latest.month)}{latest.version > 1 ? ' · corrected' : ''}</div>
                  <div className="mt-1 text-[30px] font-semibold leading-none tabular-nums">{inr(latest.net_paise)}</div>
                  <div className="mt-1.5 text-xs text-white/70">Paid days {daysOf(latest.paid_days, latest.divisor ?? latest.days_in_month)}</div>
                </div>
                <a href={`/salary-slip/${latest.id}`} className="rounded-lg bg-white px-3.5 py-2 text-sm font-medium text-navy-800 hover:bg-white/90">
                  Download PDF
                </a>
              </div>
            ) : (
              <EmptyState compact title="No salary slips yet" body="Your slip shows here once the month's payroll is finalised and shared." />
            )}
          </Panel>

          {/* Half days */}
          <Panel title="My half days" hint="Signing out earlier than the sign-out grace, or the other HR rules, makes a half day. Your approver decides.">
            {halves.length === 0 ? (
              <p className="text-sm text-ink-3">No half days in the last two months.</p>
            ) : (
              <ul className="space-y-3">
                {halves.map((h) => (
                  <li key={h.id} className="rounded-xl border border-line px-3.5 py-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-sm font-medium text-slate-900">{fmtDate(h.work_date)}</div>
                      <Pill tone={STATUS_TONE[h.status]}>
                        {h.status === 'Approved' ? 'Counted as full day' : h.status === 'Rejected' ? 'Half day' : h.status === 'Clarification' ? 'Question for you' : 'Waiting'}
                      </Pill>
                    </div>
                    <div className="mt-0.5 text-xs text-ink-3">
                      {RULE_TEXT[h.rule]}
                      {h.rule !== 'short' && h.minutes != null ? ` by ${h.minutes} min` : ''}
                      {h.first_login ? ` · in ${fmtClock(h.first_login, me.timezone)}` : ''}
                      {h.last_logout ? ` · out ${fmtClock(h.last_logout, me.timezone)}` : ''}
                    </div>
                    {h.question && <p className="mt-2 rounded-lg bg-violet-50 px-3 py-2 text-sm text-violet-900">“{h.question}”</p>}
                    {h.employee_reply && <p className="mt-2 text-sm text-slate-700">You said: {h.employee_reply}</p>}
                    {h.note && h.status !== 'Pending' && h.status !== 'Clarification' && <p className="mt-1 text-xs text-ink-3">Note: {h.note}</p>}
                    {(h.status === 'Pending' || h.status === 'Clarification') && (
                      <details className="mt-2" open={h.status === 'Clarification'}>
                        <summary className="cursor-pointer text-sm text-navy-700">{h.status === 'Clarification' ? 'Answer' : 'Explain to your approver'}</summary>
                        <ActionForm action={replyHalfDayAction} resetOnSuccess className="mt-2 flex flex-col gap-2 sm:flex-row">
                          <input type="hidden" name="id" value={h.id} />
                          <input name="text" className="input" required maxLength={1000} placeholder="For example: doctor's appointment, left with the manager's OK" />
                          <SubmitButton pendingText="Sending…">Send</SubmitButton>
                        </ActionForm>
                      </details>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {openHalves.length > 0 && <p className="mt-3 text-xs text-ink-3">{openHalves.length} waiting for a decision. Pay waits for it too.</p>}
          </Panel>
        </div>

        <div className="space-y-5">
          {/* Balances */}
          <Panel title={`Leave left in ${today.slice(0, 4)}`}>
            <div className="grid grid-cols-2 gap-2.5">
              {balances.map((b) => (
                <div key={b.leave_type} className="rounded-xl border border-line px-3 py-2.5">
                  <div className="text-xs text-ink-3">{b.leave_type}</div>
                  <div className="mt-0.5 text-xl font-semibold tabular-nums text-slate-900">
                    {b.month_limit != null || b.probation_end || b.leave_from
                      ? balanceView(b).main
                      : b.allowed == null ? fmtDays(b.used) : `${fmtDays(b.left ?? 0)} of ${fmtDays(b.allowed)}`}
                  </div>
                  {balanceView(b).note && (b.month_limit != null || b.probation_end || b.leave_from) && (
                    <div className="text-[11.5px] font-medium text-amber-800">{balanceView(b).note}</div>
                  )}
                  <div className="text-[11.5px] text-ink-3">
                    {b.month_limit != null || b.probation_end || b.leave_from ? 'paid leave' : b.allowed == null ? 'days used' : 'left'}
                    {b.pending ? ` · ${fmtDays(b.pending)} waiting` : ''}
                    {!b.paid ? ' · unpaid' : ''}
                  </div>
                  {carriedText(b) && <div className="text-[11.5px] text-ink-3">{carriedText(b)}</div>}
                </div>
              ))}
            </div>
          </Panel>

          {/* Apply */}
          <Panel title="Apply for leave">
            <ActionForm action={applyLeaveAction} resetOnSuccess className="space-y-3">
              <label className="block">
                <span className="label">Type</span>
                <select name="leave_type" className="input" required defaultValue="">
                  <option value="" disabled>Choose…</option>
                  {types.map((t) => (
                    <option key={t.leave_type} value={t.leave_type}>
                      {t.leave_type}
                      {t.paid ? '' : ' (unpaid)'}
                    </option>
                  ))}
                </select>
              </label>
              <div className="grid grid-cols-2 gap-2.5">
                <label className="block">
                  <span className="label">First day</span>
                  <input type="date" name="start_date" className="input" required min={today} />
                </label>
                <label className="block">
                  <span className="label">Last day</span>
                  <input type="date" name="end_date" className="input" min={today} />
                </label>
              </div>
              <label className="block">
                <span className="label">Reason (optional)</span>
                <input name="reason" className="input" maxLength={500} />
              </label>
              <SubmitButton pendingText="Sending…">Send for approval</SubmitButton>
            </ActionForm>
          </Panel>

          {/* Requests */}
          <Panel title="My leave requests">
            {requests.length === 0 ? (
              <p className="text-sm text-ink-3">No requests yet.</p>
            ) : (
              <ul className="space-y-2">
                {requests.slice(0, 12).map((r) => (
                  <li key={r.id} className="flex items-center gap-3 rounded-xl border border-line px-3 py-2.5">
                    <Face name={me.name} size="sm" />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium text-slate-900">
                        {r.leave_type} · {fmtDays(r.days)} day{r.days === 1 ? '' : 's'}
                      </div>
                      <div className="text-xs text-ink-3">{range(r.start_date, r.end_date)}{r.decision_note ? ` · ${r.decision_note}` : ''}</div>
                    </div>
                    <Pill tone={STATUS_TONE[r.status]}>{r.status === 'Rejected' ? 'Not approved' : r.status === 'Pending' ? 'Waiting' : r.status}</Pill>
                    {r.status === 'Pending' && (
                      <ConfirmAction action={cancelLeaveAction} label="Cancel" title="Cancel this request?" body="It is taken back before anyone decides." confirmLabel="Cancel request" className="btn-secondary" hidden={{ id: r.id }} />
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
      </div>
    </>
  );
}
