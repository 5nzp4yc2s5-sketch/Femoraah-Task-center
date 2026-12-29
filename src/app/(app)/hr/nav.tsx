'use client';

import { usePathname } from 'next/navigation';
import { Tabs } from '@/components/ui';
import type { HrAccess } from '@/lib/session';

type Need = 'any' | 'hrAdmin' | 'payroll' | 'approver' | 'staff';

const TABS: { href: string; label: string; need: Need }[] = [
  { href: '/hr', label: 'Overview', need: 'any' },
  { href: '/hr/employees', label: 'Employees', need: 'staff' },
  { href: '/hr/attendance', label: 'Attendance', need: 'any' },
  { href: '/hr/leave', label: 'Leave', need: 'approver' },
  { href: '/hr/approvals', label: 'Approvals', need: 'approver' },
  { href: '/hr/payroll', label: 'Payroll', need: 'payroll' },
  { href: '/hr/slips', label: 'Salary slips', need: 'payroll' },
  { href: '/hr/reports', label: 'Reports', need: 'payroll' },
  { href: '/hr/settings', label: 'HR Settings', need: 'hrAdmin' },
];

function allowed(need: Need, hr: HrAccess): boolean {
  if (hr.hrAdmin || need === 'any') return true;
  if (need === 'staff') return hr.payroll;
  return hr[need];
}

export function HrNav({ hr }: { hr: HrAccess }) {
  const path = usePathname();
  const items = TABS.filter((t) => allowed(t.need, hr));
  const current = items.filter((t) => path === t.href || path.startsWith(`${t.href}/`)).sort((a, b) => b.href.length - a.href.length)[0]?.href;
  return <Tabs label="HR Centre sections" current={current} items={items} />;
}
