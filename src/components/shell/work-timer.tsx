'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';

/** Today's attendance for the signed-in person, read on the server when the page was built. */
export interface WorkClock {
  /** Minutes worked today when the page was built (breaks excluded). */
  workedMinutes: number;
  /** Signed in and not on a break: the clock is counting. */
  running: boolean;
  onBreak: boolean;
  /** "18:30": scheduled sign-out time, in the person's office time zone. Null on a day off. */
  logoutAt: string | null;
}

function hms(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

/** A live "worked today" clock in the top bar. It pauses during a break and stops after signing out. */
export function WorkTimer({ clock }: { clock: WorkClock }) {
  const [base] = useState(() => Date.now());
  const [now, setNow] = useState(base);
  useEffect(() => {
    if (!clock.running) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [clock.running]);
  const seconds = clock.workedMinutes * 60 + (clock.running ? (now - base) / 1000 : 0);
  const dot = clock.running ? 'bg-emerald-500 animate-pulse' : clock.onBreak ? 'bg-amber-400' : 'bg-slate-400';
  const label = clock.running ? 'Working' : clock.onBreak ? 'On a break' : 'Signed out';
  return (
    <Link
      href="/attendance"
      className="flex h-8 items-center gap-2 rounded-md border border-line bg-subtle px-2.5 text-[13px] text-slate-700 hover:border-line-strong"
      title={`${label}. Time worked today${clock.logoutAt ? `; sign out at ${clock.logoutAt}` : ''}.`}
      aria-label={`${label}, ${hms(seconds)} worked today${clock.logoutAt ? `, sign out at ${clock.logoutAt}` : ''}`}
    >
      <span className={`h-2 w-2 rounded-full ${dot}`} />
      <span className="font-semibold tabular-nums text-slate-900">{hms(seconds)}</span>
      {clock.logoutAt && <span className="hidden text-xs text-slate-500 sm:inline">· out {clock.logoutAt}</span>}
    </Link>
  );
}
