import Link from 'next/link';
import { requireHr } from '@/lib/session';
import { createClient } from '@/lib/supabase/server';
import { dayParts, fmtClock, fmtMinutes, friendlyError } from '@/lib/format';
import { RULE_TEXT, shiftMonth, type HalfDayReview, type LeaveRequest } from '@/lib/hr';
import { EmptyState, Notice, PageHeader, SectionTitle } from '@/components/ui';
import { Face, Pill, STATUS_TONE } from '../parts';
import { LeaveCard, dateSpan } from '../leave/cards';
import { HalfDayBoard, type HalfDayCard } from './half-day-board';

export const metadata = { title: 'Approvals' };

function niceDate(d: string): string {
  const p = dayParts(d);
  return `${p.weekday} ${dateSpan(d, d)}`;
}

function ruleDetail(r: HalfDayReview): string {
  if (r.minutes == null) return RULE_TEXT[r.rule];
  if (r.rule === 'early') return `Signed out ${r.minutes} min before the end`;
  if (r.rule === 'late') return `Signed in ${r.minutes} min late`;
  return `Worked only ${fmtMinutes(r.minutes)}`;
}

const DECIDED: Record<string, string> = { Approved: 'Full day', Rejected: 'Half day kept' };

export default async function ApprovalsPage() {
  const me = await requireHr('approver');
  const today = new Date().toLocaleDateString('en-CA', { timeZone: me.timezone });
  const from = shiftMonth(`${today.slice(0, 7)}-01`, -1);
  const supabase = await createClient();
  const [open, leave, recent] = await Promise.all([
    supabase.rpc('hr_half_days', { p_from: from, p_to: today, p_status: 'Open' }),
    supabase.rpc('hr_leave_requests_list', { p_status: 'Pending' }),
    supabase.rpc('hr_half_days', { p_from: from, p_to: today, p_status: null }),
  ]);
  const err = open.error ?? leave.error ?? recent.error;
  const halfDays = (Array.isArray(open.data) ? open.data : []) as HalfDayReview[];
  const leaves = (Array.isArray(leave.data) ? leave.data : []) as LeaveRequest[];
  const decided = ((Array.isArray(recent.data) ? recent.data : []) as HalfDayReview[])
    .filter((r) => r.status === 'Approved' || r.status === 'Rejected')
    .sort((a, b) => (b.decided_at ?? '').localeCompare(a.decided_at ?? ''))
    .slice(0, 10);

  const cards: HalfDayCard[] = halfDays.map((r) => ({
    id: r.id,
    name: r.name,
    date: niceDate(r.work_date),
    ruleText: RULE_TEXT[r.rule],
    detail: ruleDetail(r),
    signIn: fmtClock(r.first_login, me.timezone),
    signOut: fmtClock(r.last_logout, me.timezone),
    worked: fmtMinutes(r.worked_minutes),
    reply: r.employee_reply,
    question: r.question,
    waiting: r.status === 'Clarification',
  }));
  const nothing = halfDays.length === 0 && leaves.length === 0;

  return (
    <>
      <PageHeader
        title="Approvals"
        meta={!nothing ? <Pill tone="amber">{`${halfDays.length + leaves.length} waiting`}</Pill> : undefined}
        actions={
          <Link href="/attendance/exceptions" className="btn-secondary whitespace-nowrap">
            Attendance corrections
          </Link>
        }
      />
      {err && <Notice tone="error">{friendlyError(err.message)}</Notice>}

      {nothing ? (
        <EmptyState title="Nothing waiting" body="All half days and leave requests are decided. New ones show up here." />
      ) : (
        <>
          {halfDays.length > 0 && (
            <>
              <SectionTitle hint="Approve to pay it as a full day, or keep it as a half day.">
                Half days <span className="font-normal text-ink-3">({halfDays.length})</span>
              </SectionTitle>
              <HalfDayBoard cards={cards} />
            </>
          )}
          {leaves.length > 0 && (
            <>
              <SectionTitle>
                Leave requests <span className="font-normal text-ink-3">({leaves.length})</span>
              </SectionTitle>
              <div className="grid gap-3 md:grid-cols-2">
                {leaves.map((r) => (
                  <LeaveCard key={r.id} r={r} />
                ))}
              </div>
            </>
          )}
        </>
      )}

      {decided.length > 0 && (
        <details className="mt-8">
          <summary className="cursor-pointer text-[15px] font-semibold text-slate-900">Decided recently</summary>
          <ul className="card mt-3 divide-y divide-line">
            {decided.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5">
                <Face name={r.name} size="sm" />
                <span className="text-sm font-medium text-slate-900">{r.name}</span>
                <span className="text-sm text-ink-3">{niceDate(r.work_date)}</span>
                <span className="text-xs text-ink-3">{ruleDetail(r)}</span>
                <span className="ml-auto flex items-center gap-2">
                  <Pill tone={STATUS_TONE[r.status] ?? 'grey'}>{DECIDED[r.status] ?? r.status}</Pill>
                  {r.decided_by_name && <span className="text-xs text-ink-3">by {r.decided_by_name}</span>}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}
