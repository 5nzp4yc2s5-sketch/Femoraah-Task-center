'use client';

import { useState } from 'react';
import { DIVISOR_LABELS, type HrSettings } from '@/lib/hr';

type Divisor = HrSettings['salary_divisor'];

const EXAMPLES: Record<Divisor, string> = {
  calendar: '₹31,000 ÷ 31 = ₹1,000 a day in December',
  working: '₹26,000 ÷ 26 working days = ₹1,000 a day',
  fixed: '₹30,000 ÷ 30 = ₹1,000 a day, every month',
};

/** How a day's pay is worked out: radio cards, with the fixed number of days shown only for "fixed". */
export function DivisorChoice({ value, fixed }: { value: Divisor; fixed: number }) {
  const [pick, setPick] = useState<Divisor>(value);
  return (
    <div>
      <div className="label">A day&apos;s pay is the monthly salary divided by</div>
      <div className="grid gap-2 sm:grid-cols-3" role="radiogroup">
        {(Object.keys(DIVISOR_LABELS) as Divisor[]).map((k) => (
          <label
            key={k}
            className={`card flex cursor-pointer flex-col gap-1 p-3.5 transition ${pick === k ? 'border-navy-800 ring-2 ring-navy-800' : 'hover:border-line-strong'}`}
          >
            <span className="flex items-center gap-2 text-sm font-medium text-slate-900">
              <input type="radio" name="salary_divisor" value={k} checked={pick === k} onChange={() => setPick(k)} className="h-4 w-4" />
              {DIVISOR_LABELS[k]}
            </span>
            <span className="pl-6 text-xs text-ink-3">{EXAMPLES[k]}</span>
          </label>
        ))}
      </div>
      <div className={pick === 'fixed' ? 'mt-3 max-w-xs' : 'hidden'}>
        <label className="label" htmlFor="set-fixed">
          Number of days
        </label>
        <input id="set-fixed" name="fixed_divisor" type="number" min={20} max={31} step={1} className="input" defaultValue={fixed} />
      </div>
    </div>
  );
}
