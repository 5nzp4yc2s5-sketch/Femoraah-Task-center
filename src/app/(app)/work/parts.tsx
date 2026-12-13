import Link from 'next/link';
import { PriorityBadge } from '@/components/badges';
import { fmtDate } from '@/lib/format';
import { STAGE_STYLE, TRACK, hm, type Stage, type WorkTaskRow } from '@/lib/work';

export function StageBadge({ stage }: { stage: Stage }) {
  const s = STAGE_STYLE[stage] ?? STAGE_STYLE.Created;
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${s.badge}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${s.dot} ${stage === 'In Review' ? 'animate-pulse' : ''}`} aria-hidden />
      {stage}
    </span>
  );
}

/** Five-step track. The filled line grows to the current step when the page loads. */
export function StageTrack({ stage, compact = false }: { stage: Stage; compact?: boolean }) {
  const at = Math.max(0, TRACK.findIndex((t) => t.stages.includes(stage)));
  const changes = stage === 'Changes Requested';
  const pct = (at / (TRACK.length - 1)) * 100;
  return (
    <div className={compact ? '' : 'pt-1'} role="img" aria-label={`Stage: ${stage}`}>
      <div className="relative mx-2">
        <div className="absolute left-0 right-0 top-[7px] h-[3px] rounded-full bg-slate-100" />
        <div className="track-fill absolute left-0 top-[7px] h-[3px] rounded-full bg-navy-700" style={{ width: `${pct}%` }} />
        <ol className="relative flex justify-between">
          {TRACK.map((t, i) => {
            const doneStep = i < at || (i === at && (stage === 'Completed' || stage === 'Closed'));
            const current = i === at;
            return (
              <li key={t.key} className="flex flex-col items-center" style={{ width: 0 }}>
                <span
                  className={`flex h-[17px] w-[17px] items-center justify-center rounded-full border-2 transition-colors duration-500 ${
                    doneStep
                      ? 'border-navy-700 bg-navy-700 text-white'
                      : current
                        ? changes
                          ? 'border-amber-500 bg-white'
                          : 'border-navy-700 bg-white'
                        : 'border-slate-200 bg-white'
                  }`}
                >
                  {doneStep ? (
                    <svg viewBox="0 0 24 24" className="h-2.5 w-2.5" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                      <path d="M5 12.5l4.5 4.5L19 7.5" />
                    </svg>
                  ) : current ? (
                    <span className={`h-[7px] w-[7px] rounded-full ${changes ? 'bg-amber-500' : 'bg-navy-700'} step-pulse`} />
                  ) : null}
                </span>
                {!compact && (
                  <span className={`mt-1.5 whitespace-nowrap text-[11px] ${current ? 'font-semibold text-slate-900' : 'text-slate-500'}`}>
                    {current && changes ? 'Changes' : t.label}
                  </span>
                )}
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}

/** Logged vs expected time as one bar: navy up to the estimate, red past it. */
export function TimeMeter({ logged, expected }: { logged: number; expected: number | null }) {
  if (!expected) {
    return <div className="text-sm text-slate-700"><span className="font-semibold tabular-nums">{hm(logged)}</span> logged</div>;
  }
  const over = logged > expected;
  const pctIn = Math.min(100, (logged / Math.max(logged, expected)) * 100);
  const mark = over ? (expected / logged) * 100 : null;
  return (
    <div>
      <div className="flex items-baseline justify-between text-sm">
        <span>
          <span className="font-semibold tabular-nums text-slate-900">{hm(logged)}</span>
          <span className="text-slate-500"> of {hm(expected)} expected</span>
        </span>
        <span className={`text-xs font-medium ${over ? 'text-red-700' : 'text-slate-500'}`}>
          {over ? `${hm(logged - expected)} over` : `${hm(expected - logged)} left`}
        </span>
      </div>
      <div className="relative mt-1.5 h-2 overflow-hidden rounded-full bg-slate-100">
        <div className={`bar-grow-x h-full rounded-full ${over ? 'bg-red-500' : 'bg-navy-700'}`} style={{ width: `${pctIn}%` }} />
        {mark !== null && <div className="absolute top-0 h-full w-[2px] bg-white" style={{ left: `${mark}%` }} title="Expected" />}
      </div>
    </div>
  );
}

export function Avatar({ name, size = 'md' }: { name: string | null; size?: 'sm' | 'md' }) {
  const s = size === 'sm' ? 'h-6 w-6 text-[11px]' : 'h-8 w-8 text-sm';
  return (
    <span className={`inline-flex shrink-0 items-center justify-center rounded-full bg-navy-100 font-semibold text-navy-800 ring-2 ring-white ${s}`} title={name ?? ''}>
      {(name ?? '?').slice(0, 1)}
    </span>
  );
}

/** A compact task card for the My Work lists. */
export function WorkCard({ t, meId, hint }: { t: WorkTaskRow; meId: string; hint?: React.ReactNode }) {
  const late = t.days_left !== null && t.days_left < 0 && t.status !== 'Done';
  return (
    <Link href={`/tasks/${t.id}`} className="card fade-up group block min-w-0 p-4 transition-all hover:-translate-y-px hover:border-line-strong hover:shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[11px] tabular-nums text-slate-400">{t.task_code}{t.project_name ? ` · ${t.project_name}` : ''}</div>
          <div className="truncate font-medium text-slate-900 group-hover:text-navy-800">{t.title}</div>
        </div>
        <StageBadge stage={t.stage} />
      </div>
      <div className="mt-3 max-w-xs"><StageTrack stage={t.stage} compact /></div>
      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
        <PriorityBadge priority={t.priority} />
        {t.due_date && <span className={late ? 'font-semibold text-red-700' : ''}>Due {fmtDate(t.due_date)}</span>}
        <span className="tabular-nums">{hm(t.logged_minutes)}{t.expected_minutes ? ` / ${hm(t.expected_minutes)}` : ''}</span>
        {t.owner_id !== meId && <span>With <span className="font-medium text-slate-700">{t.owner_name}</span></span>}
        {hint}
      </div>
    </Link>
  );
}
