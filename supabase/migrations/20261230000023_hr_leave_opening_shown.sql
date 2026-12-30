-- Show a leave type in a person's balance when they have an opening balance or carried days, even when
-- employees cannot apply for that type themselves (for example Holiday Swap days that HR records).
create or replace function public.hr_leave_balances(p_member uuid default null, p_year int default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_member uuid := coalesce(p_member, private.me());
  v_year int := coalesce(p_year, extract(year from current_date)::int);
  v_start int := (select s.leave_year_start from public.hr_settings s);
begin
  if v_member is distinct from private.me() and not (private.hr_is('hr_admin') or private.hr_can_approve() or private.hr_is('payroll')) then
    raise exception 'You can only see your own leave balance' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('leave_type', p.leave_type, 'paid', p.paid, 'can_apply', p.can_apply,
             'yearly', ru.allowed, 'carried', c.carried, 'opening', o.opening, 'carry_forward', coalesce(ru.carry, false),
             'allowed', case when ru.allowed is null then null else ru.allowed + c.carried + o.opening end,
             'used', u.used, 'pending', pe.pending,
             'left', case when ru.allowed is null then null else ru.allowed + c.carried + o.opening - u.used end)
             order by p.paid desc, p.leave_type)
      from public.hr_leave_policies p
      cross join lateral private.hr_leave_rule(v_member, p.leave_type) ru
      cross join lateral (select private.hr_leave_carried(v_member, p.leave_type, v_year) as carried) c
      cross join lateral (select case when v_year = v_start then ru.opening else 0 end as opening) o
      cross join lateral (select coalesce((select sum(x.days) from private.hr_leave_used(v_member, make_date(v_year, 1, 1), make_date(v_year, 12, 31)) x
                                            where x.leave_type = p.leave_type), 0) as used) u
      cross join lateral (select coalesce(sum(private.hr_leave_days(v_member, r.start_date, r.end_date, v_year)), 0) as pending
                            from public.hr_leave_requests r
                           where r.member_id = v_member and r.leave_type = p.leave_type and r.status = 'Pending') pe
     where p.can_apply or u.used > 0 or o.opening > 0 or c.carried > 0), '[]'::jsonb);
end $$;
