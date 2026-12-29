'use client';

import { useState, useTransition } from 'react';
import { toast } from '@/components/toast';
import { decideHalfDaysAction } from '../actions';
import { Face } from '../parts';

export interface HalfDayCard {
  id: string;
  name: string;
  date: string;
  ruleText: string;
  detail: string;
  signIn: string;
  signOut: string;
  worked: string;
  reply: string;
  question: string;
  waiting: boolean;
}

type Decision = 'Approved' | 'Rejected' | 'Clarification';

function useDecide() {
  const [pending, start] = useTransition();
  const [error, setError] = useState('');
  const decide = (ids: string[], decision: Decision, note = '', after?: () => void) => {
    const fd = new FormData();
    for (const id of ids) fd.append('ids', id);
    fd.set('decision', decision);
    fd.set('note', note);
    setError('');
    start(async () => {
      const r = await decideHalfDaysAction(undefined, fd);
      if (r?.error) setError(r.error);
      else if (r?.ok) {
        toast(r.ok);
        after?.();
      }
    });
  };
  return { pending, error, decide };
}

function Card({ c, selected, onSelect }: { c: HalfDayCard; selected: boolean; onSelect: (on: boolean) => void }) {
  const { pending, error, decide } = useDecide();
  const [asking, setAsking] = useState(false);
  const [q, setQ] = useState('');
  return (
    <article className={`card flex flex-col gap-3 p-4 transition ${selected ? 'ring-2 ring-navy-800' : ''}`}>
      <div className="flex items-start gap-3">
        <label className="mt-3 flex items-center" title="Select">
          <input type="checkbox" checked={selected} onChange={(e) => onSelect(e.target.checked)} className="h-4 w-4" aria-label={`Select ${c.name}, ${c.date}`} />
        </label>
        <Face name={c.name} size="lg" />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[15px] font-semibold text-slate-900">{c.name}</div>
          <div className="text-sm text-slate-700">{c.date}</div>
          <div className="mt-1 text-sm font-medium text-amber-800">{c.detail || c.ruleText}</div>
        </div>
      </div>
      <div className="grid grid-cols-3 gap-2 text-center">
        {[
          { v: c.signIn, l: 'Signed in' },
          { v: c.signOut, l: 'Signed out' },
          { v: c.worked, l: 'Worked' },
        ].map((x) => (
          <div key={x.l} className="rounded-lg bg-subtle py-2 ring-1 ring-line">
            <div className="text-base font-semibold tabular-nums text-slate-900">{x.v}</div>
            <div className="text-[11px] text-ink-3">{x.l}</div>
          </div>
        ))}
      </div>
      {c.waiting && c.question && (
        <p className="rounded-lg bg-violet-50 px-3 py-2 text-sm text-violet-800 ring-1 ring-violet-200">
          You asked: “{c.question}” · <span className="font-medium">Waiting for their answer</span>
        </p>
      )}
      {c.reply && <p className="rounded-lg bg-sky-50 px-3 py-2 text-sm text-sky-900 ring-1 ring-sky-200">They said: “{c.reply}”</p>}
      {asking && (
        <textarea rows={2} maxLength={500} className="input" placeholder="Your question for them" aria-label="Question" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
      )}
      {error && (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {asking ? (
          <>
            <button type="button" className="btn-primary btn-sm" disabled={pending || !q.trim()} onClick={() => decide([c.id], 'Clarification', q, () => setAsking(false))}>
              {pending ? 'Sending…' : 'Send question'}
            </button>
            <button type="button" className="btn-ghost btn-sm" onClick={() => setAsking(false)}>
              Cancel
            </button>
          </>
        ) : (
          <>
            <button type="button" className="btn-primary btn-sm" disabled={pending} onClick={() => decide([c.id], 'Approved')}>
              Approve as full day
            </button>
            <button type="button" className="btn-secondary btn-sm" disabled={pending} onClick={() => decide([c.id], 'Rejected')}>
              Keep as half day
            </button>
            <button type="button" className="btn-ghost btn-sm" disabled={pending} onClick={() => setAsking(true)}>
              Ask a question
            </button>
          </>
        )}
      </div>
    </article>
  );
}

/** Half days waiting for a decision: one card each, or several selected and decided together. */
export function HalfDayBoard({ cards }: { cards: HalfDayCard[] }) {
  const [sel, setSel] = useState<string[]>([]);
  const { pending, error, decide } = useDecide();
  const live = sel.filter((id) => cards.some((c) => c.id === id));
  const all = live.length === cards.length && cards.length > 0;
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <label className="inline-flex items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" checked={all} onChange={(e) => setSel(e.target.checked ? cards.map((c) => c.id) : [])} className="h-4 w-4" />
          Select all
        </label>
        {live.length > 0 && (
          <div className="ml-auto flex flex-wrap items-center gap-2 rounded-xl bg-navy-50 px-3 py-2 ring-1 ring-navy-100">
            <span className="text-sm font-medium text-slate-900">{live.length} selected</span>
            <button type="button" className="btn-primary btn-sm" disabled={pending} onClick={() => decide(live, 'Approved', '', () => setSel([]))}>
              Approve all as full days
            </button>
            <button type="button" className="btn-secondary btn-sm" disabled={pending} onClick={() => decide(live, 'Rejected', '', () => setSel([]))}>
              Keep all as half days
            </button>
          </div>
        )}
      </div>
      {error && (
        <p role="alert" className="mb-3 text-sm text-red-700">
          {error}
        </p>
      )}
      <div className="grid gap-3 md:grid-cols-2">
        {cards.map((c) => (
          <Card key={c.id} c={c} selected={live.includes(c.id)} onSelect={(on) => setSel((s) => (on ? [...s, c.id] : s.filter((x) => x !== c.id)))} />
        ))}
      </div>
    </div>
  );
}
