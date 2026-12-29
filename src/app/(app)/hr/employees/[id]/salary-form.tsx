'use client';

import { useCallback, useRef, useState } from 'react';
import { ActionForm, SubmitButton } from '@/components/forms';
import { inr, parseRupees } from '@/lib/hr';
import { saveSalaryAction } from '../../actions';
import { Field, RupeeInput } from '../fields';

export interface SalaryDefaults {
  ctc_annual: string;
  basic: string;
  hra: string;
  special: string;
  other_allow: string;
  variable: string;
  pf_applies: boolean;
  esi_applies: boolean;
  pt: string;
  tds: string;
  other_ded: string;
  other_ded_label: string;
}

const PARTS = ['basic', 'hra', 'special', 'other_allow'] as const;

/** Change salary: a new structure from a date, with the monthly gross added up while typing. */
export function SalaryForm({ memberId, from, d }: { memberId: string; from: string; d: SalaryDefaults }) {
  const box = useRef<HTMLDivElement>(null);
  const sum = useCallback(() => {
    let t = 0;
    for (const k of PARTS) {
      const el = box.current?.querySelector<HTMLInputElement>(`input[name="${k}"]`);
      const p = parseRupees(el?.value ?? '');
      if (p && p > 0) t += p;
    }
    return t;
  }, []);
  const [gross, setGross] = useState(() => PARTS.reduce((s, k) => s + Math.max(0, parseRupees(d[k]) ?? 0), 0));
  const update = () => setGross(sum());

  return (
    <ActionForm action={saveSalaryAction} className="mt-4 space-y-4">
      <input type="hidden" name="member_id" value={memberId} />
      <div ref={box} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Starts from" htmlFor="s-from" hint="A new salary applies from this date. Earlier months keep the old one.">
            <input id="s-from" name="effective_from" type="date" className="input" required defaultValue={from} />
          </Field>
          <Field label="Yearly CTC" htmlFor="s-ctc">
            <RupeeInput id="s-ctc" name="ctc_annual" defaultValue={d.ctc_annual} placeholder="3,60,000" />
          </Field>
        </div>

        <div>
          <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-3">Every month</div>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Field label="Basic" htmlFor="s-basic">
              <RupeeInput id="s-basic" name="basic" defaultValue={d.basic} required placeholder="15,000" onInput={update} />
            </Field>
            <Field label="HRA" htmlFor="s-hra">
              <RupeeInput id="s-hra" name="hra" defaultValue={d.hra} onInput={update} />
            </Field>
            <Field label="Special allowance" htmlFor="s-special">
              <RupeeInput id="s-special" name="special" defaultValue={d.special} onInput={update} />
            </Field>
            <Field label="Other allowances" htmlFor="s-other">
              <RupeeInput id="s-other" name="other_allow" defaultValue={d.other_allow} onInput={update} />
            </Field>
          </div>
          <div className="mt-3 flex items-baseline justify-between rounded-lg bg-subtle px-3 py-2 ring-1 ring-line" aria-live="polite">
            <span className="text-sm text-ink-3">Monthly gross</span>
            <span className="text-xl font-semibold tabular-nums text-slate-900">{inr(gross)}</span>
          </div>
        </div>

        <Field label="Variable pay (a year)" htmlFor="s-var" hint="Shown on the profile only. Bonuses for a month are added in payroll.">
          <RupeeInput id="s-var" name="variable" defaultValue={d.variable} />
        </Field>

        <div>
          <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-3">Deductions</div>
          <div className="mb-3 flex flex-wrap gap-4">
            <label className="inline-flex items-center gap-2 text-sm text-slate-800">
              <input type="checkbox" name="pf_applies" defaultChecked={d.pf_applies} className="h-4 w-4" /> Provident Fund (PF)
            </label>
            <label className="inline-flex items-center gap-2 text-sm text-slate-800">
              <input type="checkbox" name="esi_applies" defaultChecked={d.esi_applies} className="h-4 w-4" /> ESI
            </label>
          </div>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Field label="Professional Tax" htmlFor="s-pt">
              <RupeeInput id="s-pt" name="pt" defaultValue={d.pt} placeholder="200" />
            </Field>
            <Field label="TDS" htmlFor="s-tds">
              <RupeeInput id="s-tds" name="tds" defaultValue={d.tds} />
            </Field>
            <Field label="Other deduction" htmlFor="s-od">
              <RupeeInput id="s-od" name="other_ded" defaultValue={d.other_ded} />
            </Field>
            <Field label="What it is for" htmlFor="s-odl">
              <input id="s-odl" name="other_ded_label" className="input" defaultValue={d.other_ded_label} maxLength={80} placeholder="Loan recovery" />
            </Field>
          </div>
        </div>

        <Field label="Note (optional)" htmlFor="s-note">
          <input id="s-note" name="note" className="input" maxLength={500} placeholder="Yearly raise" />
        </Field>
      </div>
      <SubmitButton>Save new salary</SubmitButton>
    </ActionForm>
  );
}
