import Link from 'next/link';
import { requireHr } from '@/lib/session';
import { createClient } from '@/lib/supabase/server';
import { friendlyError } from '@/lib/format';
import { FLAG_TEXT, daysOf, monthKey, monthLabel, monthParam, shiftMonth, type Payroll } from '@/lib/hr';
import { EmptyState, Notice, PageHeader } from '@/components/ui';
import { ConfirmAction } from '@/components/forms';
import { finaliseAction, publishSlipsAction, reopenAction } from '../actions';
import { DayStrip, Face, Money, MonthSwitcher, Pill, STATUS_TONE } from '../parts';

export const metadata = { title: 'Payroll' };

/** Default month: last month during the first 10 days (payroll time), otherwise this month. */
function defaultMonth(today: string): string {
  const first = `${today.slice(0, 7)}-01`;
  return Number(today.slice(8, 10)) <= 10 ? shiftMonth(first, -1) : first;
}

function lastDayLabel(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', timeZone: 'UTC' });
}

function when(iso: string | null | undefined, tz: string): string {
  if (!iso) return '';
  return new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: tz });
}

export default async function PayrollPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const me = await requireHr('payroll');
  const sp = await searchParams;
  const today = new Date().toLocaleDateString('en-CA', { timeZone: me.timezone });
  const thisMonth = `${today.slice(0, 7)}-01`;
  const month = monthParam(sp.month, defaultMonth(today));
  const mk = monthKey(month);
  const name = monthLabel(month);

  const supabase = await createClient();
  const { data, error } = await supabase.rpc('hr_payroll', { p_month: month });
  const switcher = <MonthSwitcher month={month} path="/hr/payroll" max={thisMonth} />;

  if (error || !data) {
    return (
      <>
        <PageHeader title="Payroll" actions={switcher} />
        <Notice tone="error">{friendlyError(error?.message)}</Notice>
      </>
    );
  }

  const p = data as Payroll;
  const paid = p.lines.filter((l) => l.status === 'ok');
  const noSalary = p.lines.filter((l) => l.status === 'no_salary');
  const total = paid.reduce((s, l) => s + (l.net ?? 0), 0);
  const halfWaiting = paid.reduce((s, l) => s + (l.counts?.half_pending ?? 0), 0);
  const noSignOut = paid.reduce((s, l) => s + (l.counts?.missing_logout ?? 0), 0);
  const finalised = p.status === 'Finalised';
  const version = p.run?.version ?? 1;

  return (
    <>
      <PageHeader
        title="Payroll"
        meta={<Pill tone={STATUS_TONE[p.status]}>{finalised ? `Finalised · version ${version}` : 'Draft'}</Pill>}
        actions={switcher}
      />

      {/* Big total */}
      <section className="relative mb-5 overflow-hidden rounded-2xl bg-gradient-to-br from-navy-900 via-navy-800 to-indigo-700 p-5 text-white shadow-sm sm:p-6">
        <div className="pointer-events-none absolute -right-10 -top-10 h-40 w-40 rounded-full bg-white/10 blur-2xl" aria-hidden />
        <div className="text-[13px] text-white/70">Net pay for {name}{finalised ? '' : ' (so far)'}</div>
        <div className="mt-1 text-[38px] font-semibold leading-none tracking-tight tabular-nums sm:text-[46px]">
          <Money paise={total} />
        </div>
        <div className="mt-4 flex flex-wrap gap-2 text-[13px]">
          <span className="rounded-full bg-white/15 px-3 py-1">{paid.length} {paid.length === 1 ? 'person' : 'people'}</span>
          {halfWaiting > 0 && (
            <Link href="/hr/approvals" className="rounded-full bg-amber-400/90 px-3 py-1 font-medium text-amber-950 hover:bg-amber-300">
              {halfWaiting} half day{halfWaiting === 1 ? '' : 's'} waiting
            </Link>
          )}
          {noSignOut > 0 && <span className="rounded-full bg-white/15 px-3 py-1">{noSignOut} day{noSignOut === 1 ? '' : 's'} with no sign-out</span>}
          {noSalary.length > 0 && <span className="rounded-full bg-white/15 px-3 py-1">{noSalary.length} without a salary</span>}
        </div>
      </section>

      {/* What to do next */}
      <div className="mb-5 flex flex-wrap items-center gap-2">
        {!finalised && p.month_over && (
          <ConfirmAction
            action={finaliseAction}
            label={`Finalise ${name}`}
            title={`Finalise ${name}?`}
            body={`This freezes pay for ${paid.length} ${paid.length === 1 ? 'person' : 'people'} and makes their salary slips. Every half day must be decided first.`}
            confirmLabel="Finalise"
            className="btn-primary"
            hidden={{ month }}
            withNote
            notePlaceholder="Note (optional)"
          />
        )}
        {finalised && (
          <>
            <Link href={`/hr/slips?month=${mk}`} className="btn-primary">
              Salary slips
            </Link>
            <ConfirmAction
              action={publishSlipsAction}
              label="Salary paid: release slips"
              title={`Have you paid the ${name} salaries?`}
              body="Confirm once the money has gone out. Each person can then see and download their own salary slip, and is told it is ready. Slips already released stay as they are."
              confirmLabel="Yes, paid. Release slips"
              className="btn-secondary"
              hidden={{ month }}
            />
            {me.hr.hrAdmin && (
              <ConfirmAction
                action={reopenAction}
                label="Reopen for correction"
                title={`Reopen ${name}?`}
                body={`Version ${version} and its slips are kept as history. Make the changes, then finalise again to make version ${version + 1}.`}
                confirmLabel="Reopen"
                className="btn-danger"
                hidden={{ month }}
                withNote
                noteRequired
                notePlaceholder="What needs correcting?"
              />
            )}
          </>
        )}
        <a href={`/hr/payroll/export?month=${mk}`} className="btn-ghost">
          Download Excel (CSV)
        </a>
      </div>

      {!finalised && p.versions.length > 0 && (
        <Notice tone="warn">Reopened for correction. Make the changes, then finalise again to make version {p.versions[0].version + 1}.</Notice>
      )}
      {!finalised && !p.month_over && <Notice>It can be finalised from {lastDayLabel(month)}, the last day of the month. Until then the figures keep changing with attendance.</Notice>}
      {!finalised && p.month_over && halfWaiting > 0 && (
        <Notice tone="warn">
          {halfWaiting} half day{halfWaiting === 1 ? '' : 's'} still wait for a decision.{' '}
          <Link href="/hr/approvals" className="link">
            Decide them
          </Link>{' '}
          before finalising.
        </Notice>
      )}
      {finalised && p.run && (
        <p className="mb-4 text-[13px] text-ink-3">
          Finalised {when(p.run.finalised_at, me.timezone)} by {p.run.finalised_by_name}
          {p.run.note ? ` · ${p.run.note}` : ''}
        </p>
      )}

      {/* People */}
      {paid.length === 0 ? (
        <EmptyState title="No pay to show for this month" body="People appear here once they have a salary entered and were employed in the month." icon="inbox" />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {paid.map((l) => (
            <Link
              key={l.member_id}
              href={`/hr/payroll/${l.member_id}?month=${mk}`}
              className="card group flex flex-col gap-3 p-4 transition hover:-translate-y-px hover:border-line-strong hover:shadow-md"
            >
              <div className="flex items-center gap-3">
                <Face name={l.name} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[14.5px] font-semibold text-slate-900">{l.name}</div>
                  <div className="truncate text-[12.5px] text-ink-3">{l.designation || l.department || '—'}</div>
                </div>
                <div className="text-right">
                  <div className="text-[19px] font-semibold leading-none tabular-nums text-slate-900">
                    <Money paise={l.net} />
                  </div>
                  <div className="mt-1 text-[12px] tabular-nums text-ink-3">{daysOf(l.paid_days, l.divisor)} days</div>
                </div>
              </div>
              {l.days && l.days.length > 0 && <DayStrip days={l.days} compact />}
              {l.flags && l.flags.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {l.flags
                    .filter((f) => f.key !== 'month_not_over' || !finalised)
                    .map((f) => (
                      <Pill key={f.key} tone="amber">
                        {FLAG_TEXT[f.key](f.count)}
                      </Pill>
                    ))}
                </div>
              )}
            </Link>
          ))}
        </div>
      )}

      {noSalary.length > 0 && (
        <section className="card mt-5 p-4">
          <div className="mb-3 text-[13.5px] font-medium text-slate-900">No salary entered yet</div>
          <div className="flex flex-wrap gap-3">
            {noSalary.map((l) => (
              <Link key={l.member_id} href={`/hr/employees/${l.member_id}`} className="flex items-center gap-2 rounded-full border border-line bg-surface py-1 pl-1 pr-3 text-[13px] text-slate-700 hover:border-line-strong">
                <Face name={l.name} size="sm" />
                {l.name}
              </Link>
            ))}
          </div>
        </section>
      )}

      {(p.versions.length > 1 || p.versions.some((v) => v.status === 'Superseded')) && (
        <section className="mt-6">
          <h2 className="mb-2 text-[13.5px] font-semibold text-slate-900">Versions</h2>
          <ol className="card divide-y divide-line">
            {p.versions.map((v) => (
              <li key={v.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-[13px]">
                <span className="font-medium text-slate-900">Version {v.version}</span>
                <Pill tone={STATUS_TONE[v.status]}>{v.status === 'Superseded' ? 'Corrected' : 'Current'}</Pill>
                <span className="text-ink-3">
                  Finalised {when(v.finalised_at, me.timezone)} by {v.finalised_by_name}
                </span>
                {v.status === 'Superseded' && (
                  <span className="w-full text-ink-3 sm:w-auto">
                    Reopened {when(v.superseded_at, me.timezone)}
                    {v.superseded_by_name ? ` by ${v.superseded_by_name}` : ''}
                    {v.correction_reason ? `: “${v.correction_reason}”` : ''}
                  </span>
                )}
              </li>
            ))}
          </ol>
        </section>
      )}
    </>
  );
}
