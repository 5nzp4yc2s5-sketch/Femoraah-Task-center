import type { Check } from './data';

/** India has no daylight saving, so IST is always UTC+5:30. */
const IST_MS = 330 * 60_000;

function ist(d: Date) {
  const x = new Date(d.getTime() + IST_MS);
  return { date: x.toISOString().slice(0, 10), minutes: x.getUTCHours() * 60 + x.getUTCMinutes(), weekday: x.getUTCDay(), monthDay: x.getUTCDate() };
}

/** UTC instant for an IST calendar date (YYYY-MM-DD) and minutes after midnight. */
function at(date: string, minutes: number): Date {
  return new Date(Date.parse(`${date}T00:00:00Z`) + minutes * 60_000 - IST_MS);
}

function addDays(date: string, n: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

function times(c: Check): number[] {
  return [...(c.times ?? [c.at])].sort((a, b) => a - b);
}

/** Does the check run on this IST date at all? */
function runsOn(c: Check, date: string): boolean {
  const d = new Date(`${date}T00:00:00Z`);
  if (c.cadence === 'off') return false;
  if (c.cadence === 'monthly') return (c.monthDays ?? [1]).includes(d.getUTCDate());
  if (c.days) return c.days.includes(d.getUTCDay());
  return c.cadence === 'daily';
}

/** The next scheduled run after `now`, or null when it is switched off. */
export function nextRun(c: Check, now = new Date()): Date | null {
  if (c.cadence === 'off') return null;
  const n = ist(now);
  for (let i = 0; i < 40; i++) {
    const date = addDays(n.date, i);
    if (!runsOn(c, date)) continue;
    const t = times(c).find((m) => i > 0 || m > n.minutes);
    if (t !== undefined) return at(date, t);
  }
  return null;
}

export type RunState = 'ran' | 'missed' | 'later' | 'scheduled' | 'unknown' | 'off';

/**
 * Where a check stands today, judged only from what was recorded. Last runs are copied in by hand
 * at `snapshotAt`, so a run after that moment cannot be known: those show as "unknown".
 */
export function runState(c: Check, snapshotAt: Date, now = new Date()): RunState {
  if (c.cadence === 'off') return 'off';
  const n = ist(now);
  const snap = ist(snapshotAt);
  const ranToday = c.lastRun ? ist(new Date(c.lastRun)).date === n.date : false;
  if (ranToday) return 'ran';
  if (!runsOn(c, n.date)) return 'scheduled';
  const first = times(c)[0];
  if (first > n.minutes) return 'later';
  if (snap.date === n.date && first <= snap.minutes) return 'missed';
  return 'unknown';
}
