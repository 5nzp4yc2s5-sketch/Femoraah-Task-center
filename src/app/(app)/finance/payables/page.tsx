import Link from 'next/link';
import { requireFinance } from '@/lib/session';
import { createClient } from '@/lib/supabase/server';
import { fmtDate } from '@/lib/format';
import { OUT_CATEGORIES, PAYABLE_FILTERS, PAYABLE_TYPES, PRIORITIES, PRIORITY_RANK, daysBetween, inr, monthBounds, monthName, payableStatus, payableType, todayIn, type PayPriority, type PayableType } from '@/lib/finance';
import { EmptyState, Notice, PageHeader } from '@/components/ui';
import { loadAccounts, loadPayables, refreshPlans } from '../data';
import { Money, PriorityTag, ToneBadge, accountName, categoryName } from '../parts';
import { FilterForm, RememberFilters } from '@/components/filters';
import { Suspense } from 'react';

export const metadata = { title: 'Payments due' };

type SP = { status?: string; priority?: string; category?: string; account?: string; q?: string; sort?: string; month?: string; type?: string };
const UUID = /^[0-9a-f-]{36}$/i;
const ROW: Record<string, string> = { red: 'bg-red-50/70', amber: 'bg-amber-50/70', green: '', grey: 'text-slate-500', blue: '' };

export default async function PayablesPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const me = await requireFinance();
  const supabase = await createClient();
  await refreshPlans(supabase);
  const today = todayIn(me.timezone);
  const [all, accounts] = await Promise.all([loadPayables(supabase), loadAccounts(supabase, true)]);
  const byId = new Map(accounts.map((a) => [a.id, a]));

  const status = PAYABLE_FILTERS.some((f) => f.key === sp.status) ? sp.status! : 'open';
  const priority = PRIORITIES.some((p) => p.key === sp.priority) ? (sp.priority as PayPriority) : '';
  const category = OUT_CATEGORIES.some((c) => c.key === sp.category) ? sp.category! : '';
  const account = sp.account && UUID.test(sp.account) ? sp.account : '';
  const term = (sp.q ?? '').trim().toLowerCase().slice(0, 80);
  const sort = sp.sort === 'priority' || sp.sort === 'amount' ? sp.sort : 'due';
  const month = sp.month === 'this' || sp.month === 'next' ? sp.month : '';
  const type = PAYABLE_TYPES.some((t) => t.key === sp.type) ? (sp.type as PayableType) : '';
  const thisMonth = monthBounds(today, 0);
  const nextMonth = monthBounds(today, 1);
  const thisLabel = monthName(thisMonth.start);
  const nextLabel = monthName(nextMonth.start);

  // Links that change one filter and keep the rest.
  const link = (over: Partial<SP>) => {
    const q = new URLSearchParams();
    const merged: SP = { status: status === 'open' ? '' : status, priority, category, account, q: sp.q ?? '', sort: sort === 'due' ? '' : sort, month, type, ...over };
    for (const [k, v] of Object.entries(merged)) if (v) q.set(k, String(v));
    const qs = q.toString();
    return qs ? `/finance/payables?${qs}` : '/finance/payables';
  };

  const withStatus = all.map((p) => ({ p, s: payableStatus(p, today), left: p.amount_paise - p.paid_paise }));
  const inMonth = (p: (typeof all)[number]) => {
    const open = p.state === 'open' || p.state === 'scheduled' || p.state === 'on_hold';
    if (month === 'this') return (p.due_date >= thisMonth.start && p.due_date < thisMonth.end) || (open && p.due_date < thisMonth.start);
    if (month === 'next') return p.due_date >= nextMonth.start && p.due_date < nextMonth.end;
    return true;
  };
  const beforeType = withStatus
    .filter(({ p, s }) => {
      if (!inMonth(p)) return false;
      const open = p.state === 'open' || p.state === 'scheduled' || p.state === 'on_hold';
      if (status === 'open' && !open) return false;
      if (status === 'attention' && !(open && p.state !== 'on_hold' && (s.key === 'overdue' || s.key === 'partial' || daysBetween(today, p.due_date) <= 3))) return false;
      if (!['open', 'attention', 'all'].includes(status) && s.key !== status) return false;
      if (priority && p.priority !== priority) return false;
      if (category && p.category !== category) return false;
      if (account && p.account_id !== account) return false;
      if (term && ![p.title, p.payee, p.notes].join(' ').toLowerCase().includes(term)) return false;
      return true;
    });
  const live = (r: (typeof beforeType)[number]) => r.p.state !== 'cancelled' && r.p.state !== 'paid';
  const byType = PAYABLE_TYPES.map((t) => {
    const these = beforeType.filter((r) => payableType(r.p) === t.key);
    return { ...t, count: these.filter(live).length, left: these.filter(live).reduce((s, r) => s + r.left, 0) };
  });
  const rows = beforeType
    .filter((r) => !type || payableType(r.p) === type)
    .sort((a, b) => {
      if (sort === 'priority') return PRIORITY_RANK[a.p.priority] - PRIORITY_RANK[b.p.priority] || a.p.due_date.localeCompare(b.p.due_date);
      if (sort === 'amount') return b.left - a.left;
      return a.p.due_date.localeCompare(b.p.due_date) || PRIORITY_RANK[a.p.priority] - PRIORITY_RANK[b.p.priority];
    });
  const total = rows.filter((r) => r.p.state !== 'cancelled' && r.p.state !== 'paid').reduce((s, r) => s + r.left, 0);
  const hasFilters = Boolean(priority || category || account || term || status !== 'open' || sort !== 'due' || month || type);
  const groups = type ? [{ key: type, label: PAYABLE_TYPES.find((t) => t.key === type)!.label, rows }] : PAYABLE_TYPES.map((t) => ({ key: t.key, label: t.label, rows: rows.filter((r) => payableType(r.p) === t.key) })).filter((g) => g.rows.length > 0);
  const chip = (on: boolean) => `rounded-full border px-3 py-1.5 text-sm font-medium transition ${on ? 'border-navy-800 bg-navy-800 text-white' : 'border-line bg-white text-slate-700 hover:border-navy-600/40'}`;

  return (
    <>
      <PageHeader
        title="Payments due"
        subtitle="Vendors, salaries, rent, taxes, card bills and EMIs. Nothing is paid or moved automatically: you record each payment and every change yourself."
        actions={<Link href="/finance/payables/new" className="btn-primary whitespace-nowrap">Add a payment due</Link>}
      />

      <div className="mb-3 flex flex-wrap items-center gap-2" aria-label="Month">
        <Link href={link({ month: 'this' })} className={chip(month === 'this')} aria-current={month === 'this' ? 'true' : undefined}>This month ({thisLabel})</Link>
        <Link href={link({ month: 'next' })} className={chip(month === 'next')} aria-current={month === 'next' ? 'true' : undefined}>Next month ({nextLabel})</Link>
        <Link href={link({ month: '' })} className={chip(month === '')} aria-current={month === '' ? 'true' : undefined}>All dates</Link>
      </div>

      <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
        {byType.map((t) => (
          <Link key={t.key} href={link({ type: type === t.key ? '' : t.key })} className={`card block p-4 transition hover:border-navy-600/40 ${type === t.key ? 'ring-2 ring-navy-800' : ''}`} aria-current={type === t.key ? 'true' : undefined}>
            <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">{t.label}</div>
            <div className="mt-1 text-2xl font-semibold tabular-nums text-navy-900">{inr(t.left)}</div>
            <div className="mt-1 text-xs text-slate-500">{t.count} still to pay{type === t.key ? ' · showing only these, tap to show all' : ''}</div>
          </Link>
        ))}
      </div>

      <Suspense>
        <RememberFilters />
      </Suspense>
      <FilterForm className="card mb-4 grid grid-cols-2 gap-2 p-2.5 sm:grid-cols-3 lg:grid-cols-6">
        {month && <input type="hidden" name="month" value={month} />}
        {type && <input type="hidden" name="type" value={type} />}
        <input name="q" defaultValue={sp.q} placeholder="Search title, payee or notes…" className="input col-span-2" aria-label="Search payments" />
        <select name="status" defaultValue={status} className="input col-span-2 sm:col-span-1" aria-label="Status">
          {PAYABLE_FILTERS.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
        </select>
        <select name="priority" defaultValue={priority} className="input" aria-label="Priority">
          <option value="">Any priority</option>
          {PRIORITIES.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
        </select>
        <select name="category" defaultValue={category} className="input" aria-label="Category">
          <option value="">All categories</option>
          {OUT_CATEGORIES.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
        </select>
        <select name="account" defaultValue={account} className="input" aria-label="Pay from">
          <option value="">Any account</option>
          {accounts.filter((a) => !a.archived_at).map((a) => <option key={a.id} value={a.id}>{accountName(a)}</option>)}
        </select>
        <div className="col-span-2 flex flex-wrap items-center gap-2 sm:col-span-3 lg:col-span-6">
          <label className="flex items-center gap-1.5 text-sm text-slate-700">
            Sort by
            <select name="sort" defaultValue={sort} className="input w-auto">
              <option value="due">Due date</option>
              <option value="priority">Priority</option>
              <option value="amount">Amount left, largest first</option>
            </select>
          </label>
          <div className="ml-auto flex gap-2">
            {hasFilters && <Link href="/finance/payables?reset=1" className="btn-ghost">Clear</Link>}
            <button className="btn-secondary" type="submit">Apply</button>
          </div>
        </div>
      </FilterForm>

      <p className="mb-2 text-xs text-slate-500">
        {rows.length} payment{rows.length === 1 ? '' : 's'} · {inr(total)} still to pay
      </p>

      {rows.length === 0 ? (
        all.length === 0 ? (
          <EmptyState title="No payments due yet" body="Add what the business owes: vendor bills, rent, salaries, taxes. EMIs are added from Loans & EMIs." action={<Link href="/finance/payables/new" className="btn-primary">Add a payment due</Link>} />
        ) : (
          <Notice>No payments match these filters.</Notice>
        )
      ) : (
        <div className="card overflow-x-auto">
          <table className="sheet">
            <thead>
              <tr><th>Due</th><th>Payment</th><th>Priority</th><th>Category</th><th className="text-right">Amount</th><th className="text-right">Still to pay</th><th>Status</th></tr>
            </thead>
            {groups.map((g) => (
            <tbody key={g.key}>
              <tr className="bg-navy-50">
                <th colSpan={5} className="text-left text-sm font-semibold text-navy-900">{g.label}</th>
                <th className="text-right text-sm font-semibold text-navy-900"><Money paise={g.rows.filter(live).reduce((s, r) => s + r.left, 0)} /></th>
                <th className="text-xs font-normal text-slate-500">{g.rows.filter(live).length} to pay</th>
              </tr>
              {g.rows.map(({ p, s, left }) => (
                <tr key={p.id} className={ROW[s.tone]}>
                  <td className="whitespace-nowrap text-sm">
                    {fmtDate(p.due_date)}
                    {p.due_date !== p.original_due_date && <div className="text-xs text-slate-500">was {fmtDate(p.original_due_date)}</div>}
                  </td>
                  <td>
                    <Link href={`/finance/payables/${p.id}`} className="font-medium text-navy-900 hover:underline">{p.title}</Link>
                    <div className="text-xs text-slate-500">
                      {[p.payee, p.account_id ? `from ${accountName(byId.get(p.account_id))}` : '', p.recurrence !== 'none' ? 'repeats' : ''].filter(Boolean).join(' · ')}
                    </div>
                  </td>
                  <td><PriorityTag priority={p.priority} /></td>
                  <td className="text-sm">{categoryName(p.category)}</td>
                  <td className="text-right"><Money paise={p.amount_paise} /></td>
                  <td className="text-right font-semibold">{p.state === 'paid' || p.state === 'cancelled' ? '—' : <Money paise={left} />}</td>
                  <td><ToneBadge tone={s.tone}>{s.label}</ToneBadge></td>
                </tr>
              ))}
            </tbody>
            ))}
          </table>
        </div>
      )}
    </>
  );
}
