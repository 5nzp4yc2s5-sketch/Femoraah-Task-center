import { cookies } from 'next/headers';
import { getFinanceAccess, getHrAccess, requireMe } from '@/lib/session';
import { getBrand, sidebarBrand } from '@/lib/brand';
import { AppShell } from '@/components/shell/app-shell';
import { SIDEBAR_COOKIE } from '@/components/sidebar';
import { AutoRefresh } from '@/components/auto-refresh';
import { ToastHost } from '@/components/toast';
import { ROLE_LABELS } from '@/lib/types';
import { signOutAction } from '../auth-actions';
import { createClient } from '@/lib/supabase/server';
import { fmtClock } from '@/lib/format';
import type { AttendanceRow } from '@/lib/types';
import type { WorkClock } from '@/components/shell/work-timer';
import { HALF_DAY_EARLY_MINUTES } from './attendance/lib';

/** Today's own attendance for the top-bar timer. Null when not signed in today or no schedule row. */
async function workClock(memberId: string): Promise<{ clock: WorkClock | null; halfDayBefore: string | null }> {
  const none = { clock: null, halfDayBefore: null };
  const supabase = await createClient();
  const { data: summary } = await supabase.rpc('my_summary');
  const today: string | null = typeof summary?.today === 'string' ? summary.today : null;
  if (!today) return none;
  const [{ data }, { data: rules }, { data: dayRule }] = await Promise.all([
    supabase.rpc('attendance_days_report', { p_from: today, p_to: today, p_member: memberId, p_team: null }),
    supabase.rpc('hr_settings_get'),
    supabase.rpc('hr_my_day_rule'),
  ]);
  // Half-day limit from HR settings (off when HR turned the early sign-out rule off).
  const early = (rules as { half_day_early_minutes?: number | null } | null)?.half_day_early_minutes;
  const halfMinutes = rules ? (early ?? null) : HALF_DAY_EARLY_MINUTES;
  const r = ((data ?? []) as AttendanceRow[]).find((x) => x.member_id === memberId);
  if (!r || !r.first_login) return none;
  const working = r.day_type === 'Working Day' && !!r.scheduled_end;
  // Full day measured in hours from sign-in: the day ends that many hours after the first sign-in.
  const full = (dayRule as { full_day_minutes?: number | null; grace_minutes?: number | null } | null) ?? null;
  if (working && full?.full_day_minutes) {
    const end = Date.parse(r.first_login) + full.full_day_minutes * 60_000;
    return {
      clock: {
        workedMinutes: r.worked_minutes,
        running: r.open_session && !r.on_break,
        onBreak: r.on_break,
        logoutAt: fmtClock(new Date(end).toISOString(), r.tz),
      },
      halfDayBefore: new Date(end - (full.grace_minutes ?? 0) * 60_000).toISOString(),
    };
  }
  return {
    clock: {
      workedMinutes: r.worked_minutes,
      running: r.open_session && !r.on_break,
      onBreak: r.on_break,
      logoutAt: working ? fmtClock(r.scheduled_end, r.tz) : null,
    },
    halfDayBefore: working && halfMinutes ? new Date(Date.parse(r.scheduled_end!) - halfMinutes * 60_000).toISOString() : null,
  };
}

/** Make today's reminders (due, overdue, waiting for review; late or missing sign-in; HR approvals), then count what is unread. */
async function unreadCount(): Promise<number> {
  const supabase = await createClient();
  await Promise.all([supabase.rpc('work_reminders_refresh'), supabase.rpc('hr_reminders_refresh')]);
  const { count } = await supabase.from('notifications').select('id', { count: 'exact', head: true }).is('read_at', null);
  return count ?? 0;
}

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const [me, brand, jar] = await Promise.all([requireMe(), getBrand(), cookies()]);
  const [canFinance, hr, unread, timer] = await Promise.all([
    getFinanceAccess(me.role),
    getHrAccess(),
    unreadCount().catch(() => 0),
    workClock(me.memberId).catch(() => ({ clock: null, halfDayBefore: null })),
  ]);
  return (
    <>
      <AppShell
        access={{ isManager: me.isManager, isAdmin: me.isAdmin, canSettings: me.areas.attendance || me.areas.settings, canFinance, canHr: hr.any }}
        brand={sidebarBrand(brand)}
        name={me.name}
        role={ROLE_LABELS[me.role]}
        unread={unread}
        signOut={signOutAction}
        initialCollapsed={jar.get(SIDEBAR_COOKIE)?.value === 'collapsed'}
        workClock={timer.clock}
        halfDayBefore={timer.halfDayBefore}
      >
        {children}
      </AppShell>
      <ToastHost />
      <AutoRefresh />
    </>
  );
}
