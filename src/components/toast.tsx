'use client';

import { useEffect, useState } from 'react';

type Toast = { id: number; text: string; tone: 'success' | 'error' | 'info' };

const EVENT = 'opspulse:toast';

/** Show a short confirmation in the corner. Safe to call from any client component. */
export function toast(text: string, tone: Toast['tone'] = 'success') {
  if (typeof window === 'undefined' || !text) return;
  window.dispatchEvent(new CustomEvent(EVENT, { detail: { text, tone } }));
}

export function ToastHost() {
  const [items, setItems] = useState<Toast[]>([]);
  useEffect(() => {
    let n = 0;
    const on = (e: Event) => {
      const { text, tone } = (e as CustomEvent<{ text: string; tone: Toast['tone'] }>).detail;
      const id = ++n;
      setItems((list) => [...list.slice(-2), { id, text, tone }]);
      setTimeout(() => setItems((list) => list.filter((t) => t.id !== id)), tone === 'error' ? 8000 : 4500);
    };
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, []);
  return (
    <div className="pointer-events-none fixed inset-x-3 bottom-3 z-[60] flex flex-col items-center gap-2 sm:inset-x-auto sm:right-5 sm:items-end" aria-live="polite" role="status">
      {items.map((t) => (
        <div
          key={t.id}
          className={`toast-in pointer-events-auto flex max-w-sm items-start gap-2.5 rounded-lg border bg-surface px-3.5 py-2.5 text-[13.5px] shadow-[var(--shadow-pop)] ${
            t.tone === 'error' ? 'border-red-200 text-red-800' : 'border-line text-slate-800'
          }`}
        >
          <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${t.tone === 'error' ? 'bg-red-500' : t.tone === 'info' ? 'bg-navy-600' : 'bg-green-600'}`} aria-hidden />
          <span>{t.text}</span>
          <button type="button" className="-mr-1 ml-1 text-slate-400 hover:text-slate-700" aria-label="Dismiss" onClick={() => setItems((l) => l.filter((x) => x.id !== t.id))}>
            ×
          </button>
        </div>
      ))}
    </div>
  );
}
