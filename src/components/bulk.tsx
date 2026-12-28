'use client';

import { useRouter } from 'next/navigation';
import { createContext, useContext, useState, useTransition, type ReactNode } from 'react';
import { quickStatusAction, toggleFlagAction } from '@/app/(app)/tasks/actions';
import { toast } from './toast';

type Ctx = { selected: Set<string>; toggle: (id: string, on: boolean) => void; setAll: (ids: string[], on: boolean) => void; clear: () => void };
const BulkContext = createContext<Ctx | null>(null);

/**
 * Select several tasks and change them together. Each change goes through the same server action as
 * the one-task controls, one task at a time, so permissions and history work exactly as before.
 */
export function BulkProvider({ children }: { children: ReactNode }) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const toggle = (id: string, on: boolean) =>
    setSelected((s) => {
      const n = new Set(s);
      if (on) n.add(id);
      else n.delete(id);
      return n;
    });
  const setAll = (ids: string[], on: boolean) =>
    setSelected((s) => {
      const n = new Set(s);
      for (const id of ids) on ? n.add(id) : n.delete(id);
      return n;
    });
  return (
    <BulkContext.Provider value={{ selected, toggle, setAll, clear: () => setSelected(new Set()) }}>
      {children}
      <BulkBar />
    </BulkContext.Provider>
  );
}

export function BulkCheckbox({ id, label }: { id: string; label: string }) {
  const ctx = useContext(BulkContext);
  if (!ctx) return null;
  return (
    <input
      type="checkbox"
      className="h-4 w-4 cursor-pointer rounded border-line-strong accent-[var(--color-navy-800)]"
      checked={ctx.selected.has(id)}
      onChange={(e) => ctx.toggle(id, e.target.checked)}
      aria-label={`Select ${label}`}
    />
  );
}

export function BulkAllCheckbox({ ids }: { ids: string[] }) {
  const ctx = useContext(BulkContext);
  if (!ctx || !ids.length) return null;
  const all = ids.every((id) => ctx.selected.has(id));
  const some = !all && ids.some((id) => ctx.selected.has(id));
  return (
    <input
      type="checkbox"
      className="h-4 w-4 cursor-pointer rounded border-line-strong accent-[var(--color-navy-800)]"
      checked={all}
      ref={(el) => {
        if (el) el.indeterminate = some;
      }}
      onChange={(e) => ctx.setAll(ids, e.target.checked)}
      aria-label="Select all tasks you can change"
    />
  );
}

function BulkBar() {
  const ctx = useContext(BulkContext)!;
  const router = useRouter();
  const [pending, start] = useTransition();
  const n = ctx.selected.size;
  if (!n) return null;

  const run = (label: string, make: (id: string) => FormData, act: typeof quickStatusAction) =>
    start(async () => {
      const ids = [...ctx.selected];
      let ok = 0;
      let firstError = '';
      for (const id of ids) {
        const res = await act(undefined, make(id)).catch(() => ({ error: 'Network error' }) as const);
        if (res && 'ok' in res && res.ok) ok++;
        else if (res && 'error' in res && res.error && !firstError) firstError = res.error;
      }
      ctx.clear();
      router.refresh();
      if (ok === ids.length) toast(`${label}: ${ok} task${ok === 1 ? '' : 's'} updated.`);
      else toast(`${label}: ${ok} of ${ids.length} updated. ${firstError}`, 'error');
    });

  const status = (s: string) =>
    run(`Set to ${s}`, (id) => {
      const fd = new FormData();
      fd.set('id', id);
      fd.set('status', s);
      fd.set('blocker_reason', '');
      return fd;
    }, quickStatusAction);
  const flag = (on: boolean) =>
    run(on ? 'Flagged' : 'Unflagged', (id) => {
      const fd = new FormData();
      fd.set('id', id);
      fd.set('flag', on ? '1' : '0');
      return fd;
    }, toggleFlagAction);

  return (
    <div className="fixed inset-x-3 bottom-4 z-40 mx-auto flex max-w-2xl flex-wrap items-center gap-2 rounded-lg border border-navy-900 bg-navy-950 px-3 py-2 text-[13px] text-white shadow-[var(--shadow-pop)] lg:left-[calc(var(--sb-w)+1rem)]" role="region" aria-label="Bulk actions">
      <span className="mr-1 font-medium tabular-nums">{n} selected</span>
      <span className="text-white/40" aria-hidden>|</span>
      <span className="text-white/60">Status</span>
      {['To Do', 'Active', 'Done'].map((s) => (
        <button key={s} type="button" disabled={pending} onClick={() => status(s)} className="btn-xs btn bg-white/10 text-white hover:bg-white/20">
          {s}
        </button>
      ))}
      <span className="text-white/40" aria-hidden>|</span>
      <button type="button" disabled={pending} onClick={() => flag(true)} className="btn-xs btn bg-white/10 text-white hover:bg-white/20">
        ★ Flag
      </button>
      <button type="button" disabled={pending} onClick={() => flag(false)} className="btn-xs btn bg-white/10 text-white hover:bg-white/20">
        Unflag
      </button>
      <button type="button" disabled={pending} onClick={ctx.clear} className="btn-xs btn ml-auto text-white/70 hover:bg-white/10 hover:text-white">
        {pending ? 'Working…' : 'Clear'}
      </button>
    </div>
  );
}
