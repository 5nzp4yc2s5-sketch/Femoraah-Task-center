import type { AdminArea } from '@/lib/types';
import { Tabs } from '@/components/ui';

const TABS = [
  { href: '/settings', label: 'Attendance', area: 'attendance' },
  { href: '/settings/company', label: 'Company & branding', area: 'settings' },
  { href: '/settings/quotes', label: 'Quotes', area: 'settings' },
] as const;

export function SettingsTabs({ current, areas }: { current: (typeof TABS)[number]['href']; areas: Record<AdminArea, boolean> }) {
  return <Tabs label="Settings sections" current={current} items={TABS.filter((t) => areas[t.area]).map((t) => ({ href: t.href, label: t.label }))} />;
}
