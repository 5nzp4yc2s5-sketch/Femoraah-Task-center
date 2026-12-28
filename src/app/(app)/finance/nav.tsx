'use client';

import { usePathname } from 'next/navigation';
import { Tabs } from '@/components/ui';

const TABS = [
  { href: '/finance', label: 'Overview' },
  { href: '/finance/forecast', label: 'Forecast' },
  { href: '/finance/payables', label: 'Payments due' },
  { href: '/finance/receivables', label: 'Money coming in' },
  { href: '/finance/loans', label: 'Loans & EMIs' },
  { href: '/finance/transactions', label: 'Transactions' },
  { href: '/finance/accounts', label: 'Banks' },
  { href: '/finance/gmail', label: 'Bank emails' },
];

export function FinanceNav() {
  const path = usePathname();
  const current = TABS.filter((t) => path === t.href || path.startsWith(`${t.href}/`)).sort((a, b) => b.href.length - a.href.length)[0]?.href;
  return <Tabs label="Finance sections" current={current} items={TABS} />;
}
