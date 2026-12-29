import { fmtDays, type LeaveRequest } from '@/lib/hr';
import { Face, Pill, STATUS_TONE } from '../parts';
import { LeaveDecision } from './decide';

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function parts(d: string) {
  const [y, m, day] = d.split('-').map(Number);
  return { y, m, day };
}

/** "5 Jan", "5–6 Jan", "30 Dec – 2 Jan". */
export function dateSpan(from: string, to: string): string {
  const a = parts(from);
  const b = parts(to);
  if (from === to) return `${a.day} ${MON[a.m - 1]}`;
  if (a.y === b.y && a.m === b.m) return `${a.day}–${b.day} ${MON[b.m - 1]}`;
  return `${a.day} ${MON[a.m - 1]} – ${b.day} ${MON[b.m - 1]}${a.y !== b.y ? ` ${String(b.y).slice(2)}` : ''}`;
}

export function LeaveCard({ r, canDecide = true }: { r: LeaveRequest; canDecide?: boolean }) {
  return (
    <article className="card flex flex-col gap-3 p-4">
      <div className="flex items-start gap-3">
        <Face name={r.name} size="lg" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="truncate text-[15px] font-semibold text-slate-900">{r.name}</span>
            <Pill tone={STATUS_TONE[r.status] ?? 'grey'}>{r.status === 'Rejected' ? 'Not approved' : r.status}</Pill>
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-sm text-slate-700">
            {r.leave_type}
            <Pill tone={r.paid ? 'green' : 'red'}>{r.paid ? 'Paid' : 'Unpaid'}</Pill>
          </div>
        </div>
        <div className="text-right">
          <div className="text-lg font-semibold leading-tight text-slate-900">{dateSpan(r.start_date, r.end_date)}</div>
          <div className="text-xs text-ink-3">
            {fmtDays(Number(r.days))} working day{Number(r.days) === 1 ? '' : 's'}
          </div>
        </div>
      </div>
      {r.reason && <p className="rounded-lg bg-subtle px-3 py-2 text-sm text-slate-700 ring-1 ring-line">“{r.reason}”</p>}
      {r.status !== 'Pending' && (r.decided_by_name || r.decision_note) && (
        <p className="text-xs text-ink-3">
          {r.decided_by_name ? `Decided by ${r.decided_by_name}` : ''}
          {r.decision_note ? `${r.decided_by_name ? ': ' : ''}${r.decision_note}` : ''}
        </p>
      )}
      {r.status === 'Pending' && canDecide && <LeaveDecision id={r.id} />}
    </article>
  );
}
