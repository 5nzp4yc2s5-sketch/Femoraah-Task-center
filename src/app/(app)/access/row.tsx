'use client';

import { startTransition, useActionState, useEffect, useState } from 'react';
import { toast } from '@/components/toast';
import { saveAccessAction } from './actions';

import { AREA_COLS, type AccessPerson, type Role } from './shared';

const ROLE_OPTIONS: { value: Role; label: string }[] = [
  { value: 'member', label: 'Employee' },
  { value: 'manager', label: 'Admin' },
  { value: 'admin', label: 'Super Admin' },
];

function Check({ name, value, checked, onChange, disabled, label }: { name: string; value?: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; label: string }) {
  return (
    <label className={`inline-flex h-8 w-8 items-center justify-center rounded-md ${disabled ? 'cursor-not-allowed' : 'cursor-pointer hover:bg-subtle'}`} title={label}>
      <input
        type="checkbox"
        name={name}
        value={value}
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="h-4 w-4 cursor-pointer rounded border-line-strong accent-[var(--color-navy-800)] disabled:cursor-not-allowed disabled:opacity-40"
        aria-label={label}
      />
    </label>
  );
}

/** One person: access level, Finance, and admin areas. Saves the whole row at once. */
export function AccessRow({ p }: { p: AccessPerson }) {
  const [state, action, pending] = useActionState(saveAccessAction, undefined);
  const [role, setRole] = useState<Role>(p.role);
  const [finance, setFinance] = useState(p.finance);
  const [areas, setAreas] = useState<Set<string>>(new Set(p.areas));
  useEffect(() => {
    if (state?.ok) toast(state.ok);
    if (state?.error) toast(state.error, 'error');
  }, [state]);

  const superAdmin = role === 'admin';
  const dirty = role !== p.role || finance !== p.finance || (role === 'manager' && [...areas].sort().join() !== [...p.areas].sort().join());
  const locked = p.isSelf;

  return (
    <tr>
      <td>
        <div className="flex items-center gap-2.5">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-navy-100 text-[11px] font-semibold text-navy-800">
            {p.name
              .split(/\s+/)
              .slice(0, 2)
              .map((w) => w[0])
              .join('')
              .toUpperCase()}
          </span>
          <div className="min-w-0">
            <div className="truncate font-medium text-slate-900">
              {p.name} {p.isSelf && <span className="text-xs font-normal text-ink-3">(you)</span>}
            </div>
            <div className="truncate text-xs text-ink-3">{p.title || (p.hasLogin ? 'No job title' : 'No login yet')}</div>
          </div>
        </div>
      </td>
      <td>
        <select
          aria-label={`Access level for ${p.name}`}
          className="input h-8 w-36 py-0"
          value={role}
          disabled={locked || pending}
          onChange={(e) => setRole(e.target.value as Role)}
        >
          {ROLE_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </td>
      <td className="text-center">
        <Check name="finance" checked={superAdmin || finance} onChange={setFinance} disabled={locked || superAdmin || pending} label={`Finance for ${p.name}`} />
      </td>
      {AREA_COLS.map((a) => (
        <td key={a.key} className="text-center">
          <Check
            name="area"
            value={a.key}
            checked={superAdmin || (role === 'manager' && areas.has(a.key))}
            onChange={(on) =>
              setAreas((s) => {
                const n = new Set(s);
                if (on) n.add(a.key);
                else n.delete(a.key);
                return n;
              })
            }
            disabled={locked || role !== 'manager' || pending}
            label={`${a.label} for ${p.name}${role === 'member' ? ' (Admins only)' : ''}`}
          />
        </td>
      ))}
      <td className="text-right">
        {locked ? (
          <span className="text-xs text-ink-3">Everything</span>
        ) : (
          <button
            type="button"
            className={dirty ? 'btn-primary btn-sm' : 'btn-secondary btn-sm'}
            disabled={!dirty || pending}
            onClick={() => {
              const fd = new FormData();
              fd.set('id', p.id);
              fd.set('role', role);
              if (finance) fd.set('finance', 'on');
              for (const a of areas) fd.append('area', a);
              startTransition(() => action(fd));
            }}
          >
            {pending ? 'Saving…' : 'Save'}
          </button>
        )}
      </td>
    </tr>
  );
}
