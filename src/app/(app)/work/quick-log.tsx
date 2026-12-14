'use client';

import { startTransition, useActionState, useEffect, useRef, useState } from 'react';
import { logTimeAction, timerStartAction, timerStopAction } from './actions';
import { hm, parseDuration } from '@/lib/work';

type Option = { id: string; label: string };

const CHIPS = [
  ['15m', 15],
  ['30m', 30],
  ['45m', 45],
  ['1h', 60],
  ['1h 30m', 90],
  ['2h', 120],
] as const;

function Elapsed({ since }: { since: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const s = Math.max(0, Math.floor((now - new Date(since).getTime()) / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return (
    <span className="tabular-nums" suppressHydrationWarning>
      {h > 0 && `${h}:`}
      {String(m).padStart(h > 0 ? 2 : 1, '0')}
      <span className="tick">:</span>
      {String(sec).padStart(2, '0')}
    </span>
  );
}

/** The running timer, shown on My Work and on the task it belongs to. */
export function RunningTimer({ title, startedAt, taskHref }: { title: string; startedAt: string; taskHref?: string | null }) {
  const [state, action, pending] = useActionState(timerStopAction, undefined);
  const [note, setNote] = useState('');
  return (
    <div className="slide-in flex flex-col gap-3 rounded-xl border border-navy-100 bg-navy-50 px-4 py-3 sm:flex-row sm:items-center">
      <span className="relative flex h-3 w-3 shrink-0" aria-hidden>
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-400 opacity-60" />
        <span className="relative inline-flex h-3 w-3 rounded-full bg-red-500" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="text-xs font-medium text-slate-500">Timer running</div>
        <div className="truncate font-medium text-slate-900">
          {taskHref ? <a href={taskHref} className="hover:underline">{title}</a> : title}
        </div>
      </div>
      <div className="text-2xl font-semibold text-navy-900"><Elapsed since={startedAt} /></div>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          startTransition(() => action(fd));
        }}
      >
        <input name="description" value={note} onChange={(e) => setNote(e.target.value)} className="input w-44" placeholder="What did you do? (optional)" maxLength={1000} />
        <button className="btn-primary" disabled={pending}>{pending ? 'Stopping…' : 'Stop'}</button>
      </form>
      {state?.error && <p className="text-sm text-red-700">{state.error}</p>}
    </div>
  );
}

/**
 * Quick add: type what you did, tap a time, press Enter. Everything else is optional and folded away.
 * With `taskId` it logs against that task (the task page uses it).
 */
export function QuickLog({
  today,
  projects = [],
  tasks = [],
  taskId = null,
  timerRunning = false,
}: {
  today: string;
  projects?: Option[];
  tasks?: Option[];
  taskId?: string | null;
  timerRunning?: boolean;
}) {
  const [state, action, pending] = useActionState(logTimeAction, undefined);
  const [timerState, timerAction, timerPending] = useActionState(timerStartAction, undefined);
  const [duration, setDuration] = useState('');
  const [more, setMore] = useState(false);
  const [flash, setFlash] = useState(0);
  const form = useRef<HTMLFormElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const minutes = parseDuration(duration);

  useEffect(() => {
    if (state?.ok) {
      form.current?.reset();
      setDuration('');
      setFlash((n) => n + 1);
      titleRef.current?.focus();
    }
  }, [state]);

  const err = state?.error ?? timerState?.error;
  return (
    <form
      ref={form}
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (pending) return;
        const fd = new FormData(e.currentTarget);
        startTransition(() => action(fd));
      }}
    >
      {taskId && <input type="hidden" name="task_id" value={taskId} />}
      <div className="flex flex-col gap-2 sm:flex-row">
        {!taskId && (
          <input
            ref={titleRef}
            name="title"
            className="input sm:flex-1"
            placeholder="What did you work on?  e.g. Prepare Myntra sales report"
            maxLength={200}
            aria-label="What did you work on"
            autoComplete="off"
          />
        )}
        {taskId && (
          <input name="description" className="input sm:flex-1" placeholder="What did you do? (optional)" maxLength={2000} aria-label="What did you do" />
        )}
        <div className="flex gap-2">
          <input
            name="duration"
            value={duration}
            onChange={(e) => setDuration(e.target.value)}
            className={`input w-28 tabular-nums ${duration && minutes === null ? 'border-red-400' : ''}`}
            placeholder="1h 45m"
            aria-label="Time spent"
            inputMode="text"
            autoComplete="off"
          />
          <button type="submit" className="btn-primary min-w-[76px]" disabled={pending}>
            {pending ? 'Logging…' : 'Log'}
          </button>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {CHIPS.map(([label, m]) => (
          <button
            key={label}
            type="button"
            onClick={() => setDuration(label)}
            className={`rounded-full border px-2.5 py-1 text-xs font-medium transition-all active:scale-95 ${
              minutes === m ? 'border-navy-700 bg-navy-700 text-white' : 'border-line-strong bg-surface text-slate-700 hover:border-navy-600'
            }`}
          >
            {label}
          </button>
        ))}
        {minutes !== null && minutes > 0 && <span className="ml-1 text-xs text-slate-500">= {hm(minutes)}</span>}
        <span className="flex-1" />
        {!timerRunning && (
          <button
            type="button"
            className="btn-ghost px-2.5 py-1 text-xs"
            disabled={timerPending}
            onClick={() => {
              if (!form.current) return;
              const fd = new FormData(form.current);
              startTransition(() => timerAction(fd));
            }}
          >
            <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="currentColor" aria-hidden><path d="M8 5v14l11-7z" /></svg>
            {timerPending ? 'Starting…' : 'Start timer instead'}
          </button>
        )}
        <button type="button" className="btn-ghost px-2.5 py-1 text-xs" onClick={() => setMore((v) => !v)} aria-expanded={more}>
          {more ? 'Fewer details' : 'More details'}
        </button>
      </div>

      <div className={`grid gap-3 overflow-hidden transition-all duration-300 sm:grid-cols-2 lg:grid-cols-4 ${more ? 'max-h-[600px] opacity-100' : 'max-h-0 opacity-0'}`} aria-hidden={!more}>
        <label className="block">
          <span className="label">Date</span>
          <input type="date" name="work_date" className="input" defaultValue={today} max={today} tabIndex={more ? 0 : -1} />
        </label>
        <label className="block">
          <span className="label">Start / end (optional)</span>
          <span className="flex gap-1.5">
            <input type="time" name="started" className="input" tabIndex={more ? 0 : -1} aria-label="Start time" />
            <input type="time" name="ended" className="input" tabIndex={more ? 0 : -1} aria-label="End time" />
          </span>
        </label>
        {!taskId && tasks.length > 0 && (
          <label className="block">
            <span className="label">For a task (optional)</span>
            <select name="task_id" className="input" defaultValue="" tabIndex={more ? 0 : -1}>
              <option value="">No task, just a work log</option>
              {tasks.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
            </select>
          </label>
        )}
        {projects.length > 0 && (
          <label className="block">
            <span className="label">Project (optional)</span>
            <select name="project_id" className="input" defaultValue="" tabIndex={more ? 0 : -1}>
              <option value="">None</option>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
          </label>
        )}
        {!taskId && (
          <label className="block sm:col-span-2">
            <span className="label">Short description (optional)</span>
            <input name="description" className="input" maxLength={2000} placeholder="Analysed product-wise sales, returns and revenue" tabIndex={more ? 0 : -1} />
          </label>
        )}
        <label className="block sm:col-span-2">
          <span className="label">Link (optional)</span>
          <input name="link" className="input" placeholder="https://docs.google.com/…" maxLength={2000} tabIndex={more ? 0 : -1} />
        </label>
      </div>

      {err && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{err}</p>}
      {state?.ok && (
        <p key={flash} role="status" className="pop-in inline-flex items-center gap-2 rounded-full bg-green-50 px-3 py-1 text-sm font-medium text-green-800">
          <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
          {state.ok}
        </p>
      )}
    </form>
  );
}
