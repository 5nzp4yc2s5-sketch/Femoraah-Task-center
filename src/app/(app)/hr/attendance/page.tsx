import Link from 'next/link';
import { requireHr } from '@/lib/session';
import { createClient } from '@/lib/supabase/server';
import { friendlyError } from '@/lib/format';
import { monthParam, type HrDay } from '@/lib/hr';
import { EmptyState, Notice, PageHeader } from '@/components/ui';
import { DayLegend, DayStrip, Face, MonthSwitcher } from '../parts';

export const metadata = { title: 'Attendance' };

interface MonthRow {
  member_id: string;
  name: string;
  days: HrDay[];
  present: number;
  absent: number;
  half: number;
  leave: number;
  late: number;
  missing: number;
}

function Count({ n, label, tone }: { n: number; label: string; tone: string }) {
  return (
    <span className={`inline-flex items-baseline gap-1 ${n === 0 ? 'text-slate-400' : ''}`}>
      <span className={`font-semibold tabular-nums ${n === 0 ? '' : tone}`}>{n}</span>
      <span className="text-xs">{label}</span>
    </span>
  );
}

export default async function HrAttendancePage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const sp = await searchParams;
  const me = await requireHr();
  const today = new Date().toLocaleDateString('en-CA', { timeZone: me.timezone });
  const thisMonth = `${today.slice(0, 7)}-01`;
  const month = monthParam(sp.month, today);
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('hr_attendance_month', { p_month: month });
  const rows = (Array.isArray(data) ? data : []) as MonthRow[];

  return (
    <>
      <PageHeader
        title="Attendance"
        actions={
          <>
            <MonthSwitcher month={month} path="/hr/attendance" max={thisMonth} />
            <Link href="/attendance" className="btn-secondary whitespace-nowrap">
              Times and corrections
            </Link>
          </>
        }
      />
      {error && <Notice tone="error">{friendlyError(error.message)}</Notice>}

      <div className="mb-4">
        <DayLegend />
      </div>

      {rows.length === 0 ? (
        <EmptyState icon="inbox" title="No attendance for this month" body={month > thisMonth ? 'This month has not started yet.' : undefined} />
      ) : (
        <ul className="space-y-2">
          {rows.map((r) => (
            <li key={r.member_id} className="card flex flex-col gap-3 p-3.5 lg:flex-row lg:items-center">
              <div className="flex min-w-0 items-center gap-3 lg:w-56 lg:shrink-0">
                <Face name={r.name} />
                <span className="truncate text-[14.5px] font-medium text-slate-900">{r.name}</span>
              </div>
              <div className="min-w-0 flex-1">
                <DayStrip days={r.days} />
              </div>
              <div className="flex flex-wrap gap-x-3 gap-y-1 text-sm text-slate-700 lg:w-80 lg:shrink-0 lg:justify-end">
                <Count n={r.present} label="Present" tone="text-green-700" />
                <Count n={r.absent} label="Absent" tone="text-red-700" />
                <Count n={r.half} label="Half" tone="text-amber-700" />
                <Count n={r.leave} label="Leave" tone="text-sky-700" />
                <Count n={r.late} label="Late" tone="text-amber-700" />
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
