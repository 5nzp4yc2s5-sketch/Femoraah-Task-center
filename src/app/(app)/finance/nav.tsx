'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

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
  return (
    <nav aria-label="Cash Flow sections" className="mb-6 flex gap-1 overflow-x-auto rounded-xl border border-line bg-white p-1 shadow-[0_1px_2px_rgba(16,24,40,0.03)]">
      {TABS.map((t) => (
        <Link
          key={t.href}
          href={t.href}
          aria-current={t.href === current ? 'page' : undefined}
          className={`whitespace-nowrap rounded-lg px-3.5 py-2 text-[12.5px] font-medium transition-colors ${
            t.href === current ? 'bg-navy-800 text-white shadow-sm' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-950'
          }`}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
