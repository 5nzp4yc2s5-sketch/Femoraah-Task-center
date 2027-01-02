import Link from 'next/link';
import { requireHr } from '@/lib/session';
import { createClient } from '@/lib/supabase/server';
import { friendlyError } from '@/lib/format';
import { monthKey, monthLabel, monthParam, shiftMonth, type Employee, type SlipListItem } from '@/lib/hr';
import { EmptyState, Notice, PageHeader } from '@/components/ui';
import { ConfirmAction } from '@/components/forms';
import { publishSlipsAction } from '../actions';
import { Face, Money, MonthSwitcher, Pill, STATUS_TONE } from '../parts';
import { SlipFilters } from './filters';

export const metadata = { title: 'Salary slips' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function defaultMonth(today: string): string {
  const first = `${today.slice(0, 7)}-01`;
  return Number(today.slice(8, 10)) <= 10 ? shiftMonth(first, -1) : first;
}

function when(iso: string | null | undefined, tz: string): string {
  if (!iso) return '';
  return new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: tz });
}

function SlipCard({ s, tz, history = false }: { s: SlipListItem; tz: string; history?: boolean }) {
  const month = s.month.slice(0, 10);
  return (
    <div className={`card flex flex-col gap-3 p-4 ${history ? 'opacity-60' : ''}`}>
      <div className="flex items-center gap-3">
        <Face name={s.name} />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[14.5px] font-semibold text-slate-900">{s.name}</div>
          <div className="flex flex-wrap items-center gap-1.5 text-[12.5px] text-ink-3">
            {monthLabel(month)}
            {s.version > 1 && <Pill tone="violet">v{s.version} · corrected</Pill>}
            {history && <Pill tone="grey">Old version</Pill>}
          </div>
        </div>
        <div className="text-right text-[18px] font-semibold tabular-nums text-slate-900">
          <Money paise={s.net_paise} />
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Pill tone={STATUS_TONE[s.status]}>{s.status === 'Viewed' && s.viewed_at ? `Viewed ${when(s.viewed_at, tz)}` : s.status}</Pill>
        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          <a href={`/salary-slip/${s.id}?inline=1`} target="_blank" rel="noopener" className="btn-ghost btn-xs">
            Preview
          </a>
          <a href={`/salary-slip/${s.id}`} className="btn-secondary btn-xs">
            PDF
          </a>
          {!history && s.current && s.status === 'Generated' && (
            <ConfirmAction
              action={publishSlipsAction}
              label="Paid: release"
              title={`Have you paid ${s.name}?`}
              body={`Confirm once ${s.name}'s salary has gone out. ${s.name} can then see and download this slip, and is told it is ready.`}
              confirmLabel="Yes, paid. Release"
              className="btn-primary btn-xs"
              hidden={{ month, member_id: s.member_id }}
            />
          )}
        </div>
      </div>
    </div>
  );
}

export default async function SlipsPage({ searchParams }: { searchParams: Promise<{ month?: string; year?: string; member?: string }> }) {
  const me = await requireHr('payroll');
  const sp = await searchParams;
  const today = new Date().toLocaleDateString('en-CA', { timeZone: me.timezone });
  const thisMonth = `${today.slice(0, 7)}-01`;
  const all = sp.month === 'all';
  const month = all ? null : monthParam(sp.month, defaultMonth(today));
  const thisYear = Number(today.slice(0, 4));
  const year = all && sp.year && /^\d{4}$/.test(sp.year) ? Number(sp.year) : null;
  const member = sp.member && UUID.test(sp.member) ? sp.member : '';

  const supabase = await createClient();
  const [slipsRes, peopleRes] = await Promise.all([
    supabase.rpc('hr_slips', { p_month: month, p_member: member || null, p_year: year }),
    supabase.rpc('hr_employees_list'),
  ]);
  const people = ((peopleRes.data ?? []) as Employee[]).map((p) => ({ id: p.member_id, name: p.name }));
  const slips = (slipsRes.data ?? []) as SlipListItem[];
  const current = slips.filter((s) => s.current);
  const history = slips.filter((s) => !s.current);
  const toPublish = current.filter((s) => s.status === 'Generated').length;
  const viewed = current.filter((s) => s.status === 'Viewed').length;
  const published = current.filter((s) => s.status !== 'Generated').length;
  const years = Array.from({ length: 5 }, (_, i) => thisYear - i);

  return (
    <>
      <PageHeader
        title="Salary slips"
        actions={month ? <MonthSwitcher month={month} path="/hr/slips" max={thisMonth} extra={member ? { member } : {}} /> : <Pill tone="blue">All months</Pill>}
      />

      <Notice>
        Slips are made from the finalised payroll only. To correct one, an HR Administrator reopens the month in Payroll; the old version stays here as history.
      </Notice>

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <SlipFilters month={all ? 'all' : month ? monthKey(month) : ''} year={year ? String(year) : ''} member={member} years={years} people={people} />
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {month && current.length > 0 && (
            <a href={`/hr/slips/zip?month=${monthKey(month)}`} className="btn-secondary">
              Download all as ZIP
            </a>
          )}
          {month && toPublish > 0 && (
            <ConfirmAction
              action={publishSlipsAction}
              label={member ? 'Paid: release' : `Paid: release all (${toPublish})`}
              title={`Have you paid the ${monthLabel(month)} salaries?`}
              body={`Confirm once the money has gone out. ${toPublish} slip${toPublish === 1 ? ' is' : 's are'} not yet released. Each person can then see and download their own, and is told it is ready.`}
              confirmLabel="Yes, paid. Release"
              className="btn-primary"
              hidden={member ? { month, member_id: member } : { month }}
            />
          )}
        </div>
      </div>

      {slipsRes.error ? (
        <Notice tone="error">{friendlyError(slipsRes.error.message)}</Notice>
      ) : current.length === 0 && history.length === 0 ? (
        <EmptyState
          title="No salary slips here yet"
          body={month ? `Slips appear once ${monthLabel(month)} is finalised in Payroll.` : 'Slips appear once a month is finalised in Payroll.'}
          icon="inbox"
          action={
            month ? (
              <Link href={`/hr/payroll?month=${monthKey(month)}`} className="btn-secondary">
                Go to payroll
              </Link>
            ) : undefined
          }
        />
      ) : (
        <>
          {current.length > 0 && (
            <div className="mb-3 flex flex-wrap gap-2 text-[13px] text-ink-3">
              <span className="rounded-full bg-subtle px-3 py-1 ring-1 ring-line">{current.length} slips</span>
              <span className="rounded-full bg-subtle px-3 py-1 ring-1 ring-line">
                {published} of {current.length} released
              </span>
              <span className="rounded-full bg-subtle px-3 py-1 ring-1 ring-line">
                {viewed} of {current.length} opened
              </span>
            </div>
          )}
          {current.length > 0 ? (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {current.map((s) => (
                <SlipCard key={s.id} s={s} tz={me.timezone} />
              ))}
            </div>
          ) : (
            <p className="text-[13px] text-ink-3">No current slips. The month may be reopened for correction.</p>
          )}
          {history.length > 0 && (
            <section className="mt-8">
              <h2 className="mb-1 text-[13.5px] font-semibold text-slate-900">History</h2>
              <p className="mb-3 text-[12.5px] text-ink-3">Older versions replaced by a correction. Kept as they were.</p>
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {history.map((s) => (
                  <SlipCard key={s.id} s={s} tz={me.timezone} history />
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </>
  );
}
