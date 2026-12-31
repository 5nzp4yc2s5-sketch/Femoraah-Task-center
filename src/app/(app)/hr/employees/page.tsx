import Link from 'next/link';
import { redirect } from 'next/navigation';
import { requireHr } from '@/lib/session';
import { createClient } from '@/lib/supabase/server';
import { fmtDate, friendlyError } from '@/lib/format';
import type { Employee } from '@/lib/hr';
import { EmptyState, Notice, PageHeader } from '@/components/ui';
import { Face, Money, Pill } from '../parts';

export const metadata = { title: 'Employees' };

type SP = { q?: string; dept?: string };

function EmployeeCard({ e }: { e: Employee }) {
  return (
    <Link
      href={`/hr/employees/${e.member_id}`}
      className={`card group flex flex-col items-center gap-2 px-4 pb-4 pt-5 text-center transition hover:-translate-y-0.5 hover:border-line-strong hover:shadow-md ${e.is_active ? '' : 'opacity-75'}`}
    >
      <Face name={e.name} size="xl" />
      <div className="mt-1 min-w-0 max-w-full">
        <div className="truncate text-[15px] font-semibold text-slate-900 group-hover:underline">{e.name}</div>
        <div className="truncate text-[13px] text-ink-3">{e.designation || 'No designation yet'}</div>
      </div>
      <div className="flex flex-wrap justify-center gap-1.5">
        {e.department && <Pill tone="blue">{e.department}</Pill>}
        {e.employee_code && <Pill>{e.employee_code}</Pill>}
        {e.probation_end && <Pill tone="amber">{`Probation till ${fmtDate(e.probation_end)}`}</Pill>}
        {!e.has_salary && e.is_active && <Pill tone="amber">No salary yet</Pill>}
      </div>
      {e.monthly_gross_paise != null && (
        <div className="mt-1 text-lg font-semibold tracking-tight text-slate-900">
          <Money paise={e.monthly_gross_paise} />
          <span className="ml-1 text-xs font-normal text-ink-3">a month</span>
        </div>
      )}
      <div className="text-xs text-ink-3">
        {e.date_of_joining ? `Joined ${fmtDate(e.date_of_joining)}` : 'No joining date'}
        {!e.is_active && e.date_of_leaving ? ` · Left ${fmtDate(e.date_of_leaving)}` : ''}
      </div>
    </Link>
  );
}

export default async function EmployeesPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const me = await requireHr();
  if (!(me.hr.hrAdmin || me.hr.payroll)) redirect('/hr');
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('hr_employees_list');
  const all = (Array.isArray(data) ? data : []) as Employee[];

  const term = (sp.q ?? '').trim().toLowerCase().slice(0, 80);
  const depts = [...new Set(all.filter((e) => e.is_active && e.department).map((e) => e.department))].sort((a, b) => a.localeCompare(b));
  const dept = sp.dept && depts.includes(sp.dept) ? sp.dept : '';
  const shown = all.filter((e) => {
    if (dept && e.department !== dept) return false;
    if (term && ![e.name, e.designation, e.department, e.employee_code ?? '', e.email ?? ''].join(' ').toLowerCase().includes(term)) return false;
    return true;
  });
  const active = shown.filter((e) => e.is_active);
  const former = shown.filter((e) => !e.is_active);
  const noSalary = all.filter((e) => e.is_active && !e.has_salary).length;

  const link = (over: SP) => {
    const q = new URLSearchParams();
    const m = { q: sp.q ?? '', dept, ...over };
    for (const [k, v] of Object.entries(m)) if (v) q.set(k, v);
    const s = q.toString();
    return s ? `/hr/employees?${s}` : '/hr/employees';
  };
  const chip = (on: boolean) =>
    `rounded-full border px-3 py-1.5 text-sm font-medium transition ${on ? 'border-navy-800 bg-navy-800 text-white' : 'border-line bg-white text-slate-700 hover:border-navy-600/40'}`;

  return (
    <>
      <PageHeader
        title="Employees"
        meta={
          <span className="text-sm text-ink-3">
            {all.filter((e) => e.is_active).length} people
            {noSalary > 0 && me.hr.payroll ? ` · ${noSalary} with no salary yet` : ''}
          </span>
        }
      />
      <Notice>
        New people are added in <Link href="/team/new" className="link">Team Management</Link>. The HR Centre uses the same people, so there is no second list.
      </Notice>
      {error && <Notice tone="error">{friendlyError(error.message)}</Notice>}

      <form role="search" method="get" action="/hr/employees" className="mb-3 flex gap-2">
        {dept && <input type="hidden" name="dept" value={dept} />}
        <input name="q" defaultValue={sp.q} placeholder="Search by name, ID or role…" className="input max-w-sm" aria-label="Search employees" />
        <button type="submit" className="btn-secondary">Search</button>
        {(term || dept) && (
          <Link href="/hr/employees" className="btn-ghost">
            Clear
          </Link>
        )}
      </form>

      {depts.length > 0 && (
        <div className="mb-5 flex flex-wrap gap-2" aria-label="Department">
          <Link href={link({ dept: '' })} className={chip(!dept)} aria-current={!dept ? 'true' : undefined}>
            Everyone
          </Link>
          {depts.map((d) => (
            <Link key={d} href={link({ dept: d })} className={chip(dept === d)} aria-current={dept === d ? 'true' : undefined}>
              {d}
            </Link>
          ))}
        </div>
      )}

      {active.length === 0 ? (
        <EmptyState
          icon="search"
          title={all.length === 0 ? 'No people yet' : 'Nobody matches'}
          body={all.length === 0 ? 'Add people in Team Management and they show up here.' : 'Try another name or department.'}
        />
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {active.map((e) => (
            <EmployeeCard key={e.member_id} e={e} />
          ))}
        </div>
      )}

      {former.length > 0 && (
        <details className="mt-8">
          <summary className="cursor-pointer text-[15px] font-semibold text-slate-900">
            Former employees <span className="font-normal text-ink-3">({former.length})</span>
          </summary>
          <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
            {former.map((e) => (
              <EmployeeCard key={e.member_id} e={e} />
            ))}
          </div>
        </details>
      )}
    </>
  );
}
