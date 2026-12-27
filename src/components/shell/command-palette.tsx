'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState, useTransition } from 'react';
import { searchAction, type SearchHit } from '@/app/search-actions';
import { Icon } from '../sidebar';
import { ICONS, visibleNav, type Access } from './nav';

type Entry = { key: string; label: string; hint?: string; href: string; icon: string; section: string };

const ACTIONS: (Entry & { need?: 'manager' })[] = [
  { key: 'new-task', label: 'New task', href: '/tasks/new', icon: ICONS.plus, section: 'Create' },
  { key: 'new-work', label: 'Log work or add a task for myself', href: '/work/new', icon: ICONS.plus, section: 'Create' },
  { key: 'new-backlog', label: 'Submit to Pending Backlog', href: '/backlog/new', icon: ICONS.plus, section: 'Create' },
  { key: 'new-routine', label: 'New routine', href: '/routines/new', icon: ICONS.plus, section: 'Create', need: 'manager' },
];

const KIND_ICON: Record<SearchHit['kind'], string> = { Task: ICONS.board, Backlog: ICONS.inbox, Routine: ICONS.repeat };

/** ⌘K / Ctrl+K: jump to any page, create something, or find a task, backlog item or routine. */
export function CommandPalette({ open, setOpen, access }: { open: boolean; setOpen: (v: boolean) => void; access: Access }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [active, setActive] = useState(0);
  const [searching, startSearch] = useTransition();

  useEffect(() => {
    if (open) {
      dialog.current?.showModal();
      setQ('');
      setHits([]);
      setActive(0);
      requestAnimationFrame(() => input.current?.focus());
    } else dialog.current?.close();
  }, [open]);

  // Debounced record search.
  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) {
      setHits([]);
      return;
    }
    const t = setTimeout(() => startSearch(async () => setHits(await searchAction(term).catch(() => []))), 180);
    return () => clearTimeout(t);
  }, [q]);

  const entries = useMemo<Entry[]>(() => {
    const term = q.trim().toLowerCase();
    const pages: Entry[] = visibleNav(access).map((i) => ({ key: i.href, label: i.label, hint: i.group, href: i.href, icon: i.icon, section: 'Go to' }));
    pages.push({ key: '/notifications', label: 'Notifications', hint: 'Workspace', href: '/notifications', icon: ICONS.bell, section: 'Go to' });
    pages.push({ key: '/account', label: 'My account', hint: 'PIN and profile', href: '/account', icon: ICONS.user, section: 'Go to' });
    const acts = ACTIONS.filter((a) => !a.need || access.isManager);
    const match = (e: Entry, extra = '') => !term || `${e.label} ${e.hint ?? ''} ${extra}`.toLowerCase().includes(term);
    const kw = Object.fromEntries(visibleNav(access).map((i) => [i.href, i.keywords ?? '']));
    const records: Entry[] = hits.map((h) => ({ key: h.href, label: h.title, hint: [h.code, h.meta].filter(Boolean).join(' · '), href: h.href, icon: KIND_ICON[h.kind], section: `${h.kind}s` }));
    return [...records, ...pages.filter((p) => match(p, kw[p.href])), ...acts.filter((a) => match(a))].slice(0, 40);
  }, [q, hits, access]);

  useEffect(() => setActive(0), [entries.length]);

  const go = (e: Entry | undefined) => {
    if (!e) return;
    setOpen(false);
    router.push(e.href);
  };

  let lastSection = '';
  return (
    <dialog
      ref={dialog}
      onClose={() => setOpen(false)}
      onClick={(e) => e.target === dialog.current && setOpen(false)}
      className="modal mt-[12vh] w-[min(38rem,calc(100vw-1.5rem))] overflow-hidden bg-surface"
      aria-label="Search and jump"
    >
      <div className="flex items-center gap-2.5 border-b border-line px-4">
        <Icon d={ICONS.search} className="h-4.5 w-4.5 text-slate-400" />
        <input
          ref={input}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setActive((a) => Math.min(a + 1, entries.length - 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActive((a) => Math.max(a - 1, 0));
            } else if (e.key === 'Enter') {
              e.preventDefault();
              go(entries[active]);
            }
          }}
          placeholder="Search tasks, routines, backlog or pages…"
          className="h-12 flex-1 bg-transparent text-[14.5px] text-slate-900 placeholder:text-slate-400 focus:outline-none"
          aria-label="Search"
          role="combobox"
          aria-expanded="true"
          aria-controls="palette-list"
          aria-activedescendant={entries[active] ? `pal-${active}` : undefined}
        />
        {searching && <span className="text-xs text-slate-400">Searching…</span>}
        <span className="kbd">Esc</span>
      </div>
      <ul id="palette-list" role="listbox" className="max-h-[min(26rem,60vh)] overflow-y-auto p-1.5">
        {entries.length === 0 && <li className="px-3 py-8 text-center text-sm text-slate-500">{q.trim().length >= 2 ? 'Nothing found.' : 'Type to search.'}</li>}
        {entries.map((e, i) => {
          const head = e.section !== lastSection ? e.section : null;
          lastSection = e.section;
          return (
            <li key={`${e.section}-${e.key}`} role="presentation">
              {head && <div className="eyebrow px-2.5 pb-1 pt-2.5">{head}</div>}
              <button
                id={`pal-${i}`}
                type="button"
                role="option"
                aria-selected={i === active}
                onMouseMove={() => setActive(i)}
                onClick={() => go(e)}
                className={`flex w-full items-center gap-3 rounded-md px-2.5 py-2 text-left text-[13.5px] ${i === active ? 'bg-navy-50 text-navy-900' : 'text-slate-700'}`}
              >
                <span className={i === active ? 'text-navy-700' : 'text-slate-400'}>
                  <Icon d={e.icon} className="h-4 w-4" />
                </span>
                <span className="min-w-0 flex-1 truncate">{e.label}</span>
                {e.hint && <span className="max-w-[45%] shrink-0 truncate text-xs text-slate-400">{e.hint}</span>}
              </button>
            </li>
          );
        })}
      </ul>
      <div className="flex items-center gap-3 border-t border-line bg-subtle px-4 py-2 text-[11.5px] text-slate-500">
        <span className="flex items-center gap-1"><span className="kbd">↑</span><span className="kbd">↓</span> move</span>
        <span className="flex items-center gap-1"><span className="kbd">↵</span> open</span>
      </div>
    </dialog>
  );
}
