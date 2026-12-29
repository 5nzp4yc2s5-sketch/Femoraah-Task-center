'use client';

import { useRouter } from 'next/navigation';
import { useTransition } from 'react';

/** Year and person pickers for the salary slips list. They change the page straight away. */
export function SlipFilters({
  month,
  year,
  member,
  years,
  people,
}: {
  month: string;
  year: string;
  member: string;
  years: number[];
  people: { id: string; name: string }[];
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const go = (over: { month?: string; year?: string; member?: string }) => {
    const v = { month, year, member, ...over };
    const q = new URLSearchParams();
    if (v.month) q.set('month', v.month);
    if (v.month === 'all' && v.year) q.set('year', v.year);
    if (v.member) q.set('member', v.member);
    start(() => router.push(`/hr/slips?${q.toString()}`));
  };
  return (
    <div className={`flex flex-wrap items-center gap-2 ${pending ? 'opacity-60' : ''}`} aria-busy={pending}>
      {month === 'all' ? (
        <button type="button" className="btn-secondary btn-sm" onClick={() => go({ month: '', year: '' })}>
          One month
        </button>
      ) : (
        <button type="button" className="btn-secondary btn-sm" onClick={() => go({ month: 'all' })}>
          All months
        </button>
      )}
      {month === 'all' && (
        <select className="input h-8 w-auto py-1" aria-label="Year" value={year} onChange={(e) => go({ year: e.target.value })}>
          <option value="">Every year</option>
          {years.map((y) => (
            <option key={y} value={String(y)}>
              {y}
            </option>
          ))}
        </select>
      )}
      <select className="input h-8 w-auto max-w-[14rem] py-1" aria-label="Person" value={member} onChange={(e) => go({ member: e.target.value })}>
        <option value="">Everyone</option>
        {people.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
    </div>
  );
}
