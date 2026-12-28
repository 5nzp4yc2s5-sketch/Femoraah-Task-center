import Link from 'next/link';
import { requireAdmin } from '@/lib/session';
import { createClient } from '@/lib/supabase/server';
import { friendlyError } from '@/lib/format';
import type { TeamRow } from '@/lib/types';
import { ErrorState, PageHeader, Panel } from '@/components/ui';
import { AccessRow } from './row';
import { AREA_COLS, type AccessPerson, type Role } from './shared';

export const metadata = { title: 'Access' };

const plural = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`;

const LEVELS: { key: Role; role: string; what: string }[] = [
  { key: 'member', role: 'Employee', what: 'Their own work, tasks shared with them, the Team Calendar, their own attendance, and anything you share with them.' },
  { key: 'manager', role: 'Admin', what: 'Plus every task and routine, the Team Dashboard, backlog approvals and Data Review. Tick the admin areas below to add more.' },
  { key: 'admin', role: 'Super Admin', what: 'Everything, including people, logins, PINs, Finance, Control Center and this page.' },
];

export default async function AccessPage() {
  const me = await requireAdmin();
  const supabase = await createClient();
  const [{ data: team, error }, { data: grants }, { data: fin }] = await Promise.all([
    supabase.rpc('team_overview'),
    supabase.from('admin_area_grants').select('member_id, area').is('revoked_at', null),
    supabase.from('finance_access').select('member_id').is('revoked_at', null),
  ]);

  const areaMap = new Map<string, string[]>();
  for (const g of (grants ?? []) as { member_id: string; area: string }[]) areaMap.set(g.member_id, [...(areaMap.get(g.member_id) ?? []), g.area]);
  const finSet = new Set(((fin ?? []) as { member_id: string }[]).map((f) => f.member_id));
  const rows = ((team ?? []) as TeamRow[]).filter((m) => m.is_active);
  const people: AccessPerson[] = rows.map((m) => ({
    id: m.member_id,
    name: m.name,
    title: m.role_title ?? '',
    role: m.access_role as Role,
    finance: finSet.has(m.member_id),
    areas: areaMap.get(m.member_id) ?? [],
    hasLogin: m.has_login,
    isSelf: m.member_id === me.memberId,
  }));
  const count = (pred: (p: AccessPerson) => boolean) => people.filter(pred).length;

  return (
    <>
      <PageHeader
        title="Access"
        subtitle="Choose what each person can open. Changes apply the next time their page loads. Only you can see this page."
        actions={
          <Link href="/team" className="btn-secondary">
            Team Management
          </Link>
        }
      />

      <div className="mb-5 grid gap-3 sm:grid-cols-3">
        {LEVELS.map((l) => (
          <div key={l.role} className="card px-4 py-3">
            <div className="flex items-baseline justify-between">
              <span className="text-[13.5px] font-semibold text-slate-900">{l.role}</span>
              <span className="text-xs tabular-nums text-ink-3">{plural(count((p) => p.role === l.key))}</span>
            </div>
            <p className="mt-1 text-[12.5px] leading-5 text-ink-3">{l.what}</p>
          </div>
        ))}
      </div>

      {error ? (
        <ErrorState body={friendlyError(error.message)} />
      ) : (
        <Panel title="Who can open what" hint="Admin areas can only be given to an Admin. Super Admins always have everything." bodyClassName="">
          <div className="overflow-x-auto">
            <table className="sheet min-w-[860px]">
              <thead>
                <tr>
                  <th>Person</th>
                  <th>Access level</th>
                  <th className="text-center">Finance</th>
                  {AREA_COLS.map((a) => (
                    <th key={a.key} className="text-center">
                      {a.label}
                    </th>
                  ))}
                  <th />
                </tr>
              </thead>
              <tbody>
                {people.map((p) => (
                  <AccessRow key={p.id} p={p} />
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}

      <div className="mt-5 grid gap-3 md:grid-cols-2">
        <Panel title="Shared one at a time">
          <ul className="space-y-1.5 text-[13.5px] text-slate-700">
            <li>
              <Link href="/credentials" className="link">Credentials</Link>: open a login and choose who can use it.
            </li>
            <li>
              <Link href="/sheets" className="link">Google Sheets</Link>: each sheet lists the people who can see it.
            </li>
            <li>
              <Link href="/tasks" className="link">Tasks</Link>: add someone as a collaborator on the task.
            </li>
          </ul>
        </Panel>
        <Panel title="Not possible yet">
          <p className="text-[13.5px] text-slate-700">
            Giving an Employee one admin area, hiding single modules like the Task Board from someone, or sharing the Control Center would need a change to the database rules. Ask me if you want any of these, and I&rsquo;ll show you exactly what would change first.
          </p>
        </Panel>
      </div>
    </>
  );
}
