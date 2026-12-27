import { getFinanceAccess, requireMe } from '@/lib/session';
import { getBrand, sidebarBrand } from '@/lib/brand';
import { Sidebar } from '@/components/sidebar';
import { AutoRefresh } from '@/components/auto-refresh';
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
  const [me, brand] = await Promise.all([requireMe(), getBrand()]);
  const [canFinance, unread] = await Promise.all([getFinanceAccess(me.role), unreadCount().catch(() => 0)]);
  return (
    <div className="min-h-dvh">
      <Sidebar
        name={me.name}
        role={ROLE_LABELS[me.role]}
        isManager={me.isManager}
        isAdmin={me.isAdmin}
        canSettings={me.areas.attendance || me.areas.settings}
        canFinance={canFinance}
        unread={unread}
        signOut={signOutAction}
        brand={sidebarBrand(brand)}
      />
      <main className="lg:pl-60">
        <div className="mx-auto max-w-[1600px] px-4 py-5 sm:px-6 lg:px-10 lg:py-8 2xl:px-12">{children}</div>
      </main>
      <AutoRefresh />
    </div>
  );
}
