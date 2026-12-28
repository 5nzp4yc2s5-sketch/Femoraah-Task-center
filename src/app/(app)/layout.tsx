import { cookies } from 'next/headers';
import { getFinanceAccess, requireMe } from '@/lib/session';
import { getBrand, sidebarBrand } from '@/lib/brand';
import { AppShell } from '@/components/shell/app-shell';
import { SIDEBAR_COOKIE } from '@/components/sidebar';
import { AutoRefresh } from '@/components/auto-refresh';
import { ToastHost } from '@/components/toast';
import { ROLE_LABELS } from '@/lib/types';
import { signOutAction } from '../auth-actions';
import { createClient } from '@/lib/supabase/server';

/** Make today's reminders (due, overdue, waiting for review), then count what is unread. */
async function unreadCount(): Promise<number> {
  const supabase = await createClient();
  await supabase.rpc('work_reminders_refresh');
  const { count } = await supabase.from('notifications').select('id', { count: 'exact', head: true }).is('read_at', null);
  return count ?? 0;
}

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const [me, brand, jar] = await Promise.all([requireMe(), getBrand(), cookies()]);
  const [canFinance, unread] = await Promise.all([getFinanceAccess(me.role), unreadCount().catch(() => 0)]);
  return (
    <>
      <AppShell
        access={{ isManager: me.isManager, isAdmin: me.isAdmin, canSettings: me.areas.attendance || me.areas.settings, canFinance }}
        brand={sidebarBrand(brand)}
        name={me.name}
        role={ROLE_LABELS[me.role]}
        unread={unread}
        signOut={signOutAction}
        initialCollapsed={jar.get(SIDEBAR_COOKIE)?.value === 'collapsed'}
      >
        {children}
      </AppShell>
      <ToastHost />
      <AutoRefresh />
    </>
  );
}
