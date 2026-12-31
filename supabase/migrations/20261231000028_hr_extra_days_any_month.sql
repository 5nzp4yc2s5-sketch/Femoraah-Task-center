-- HR: extra paid days for the year (an opening balance or days carried in) can be used in any month on top of
-- the monthly limit, and never lapse at month end. Used for Zinia's 4.5 days carried into 2027.
-- Safe for a live database: adds hr_leave_bank and hr_month_excess; replaces hr_leave_check, hr_leave_balances and
-- hr_employees_list (now with each person's probation end).
-- No row is changed.

-- Extra paid days for the year that are not tied to a month: the opening balance (for example days carried over
-- by exception) and days carried in from last year, on paid types other than Holiday Swap.
create or replace function private.hr_leave_bank(p_member uuid, p_year int)
returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(sum(case when p_year = (select s.leave_year_start from public.hr_settings s) then ru.opening else 0 end
                      + private.hr_leave_carried(p_member, p.leave_type, p_year)), 0)
    from public.hr_leave_policies p
    cross join lateral private.hr_leave_rule(p_member, p.leave_type) ru
   where p.paid and p.leave_type <> 'Holiday Swap'
$$;

-- Paid days over the monthly limit across a year's months, counting an optional new request.
create or replace function private.hr_month_excess(p_member uuid, p_year int, p_limit numeric, p_skip uuid default null,
                                                    p_from date default null, p_to date default null)
returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(sum(greatest(0, private.hr_paid_taken(p_member, x::date, ((x + interval '1 month')::date - 1), p_skip)
                                  + case when p_from is null then 0
                                         else private.hr_leave_days_between(p_member, p_from, p_to, x::date, ((x + interval '1 month')::date - 1)) end
                                  - p_limit)), 0)
    from generate_series(make_date(p_year, 1, 1), make_date(p_year, 12, 1), interval '1 month') x
$$;

create or replace function private.hr_leave_check(p_member uuid, p_type text, p_from date, p_to date, p_skip uuid default null)
returns void language plpgsql stable security definer set search_path = '' as $$
declare
  e public.hr_employees;
  v_paid boolean;
  m date; m_end date; v_new numeric; v_have numeric; v_start date; v_last date; v_n int;
begin
  select p.paid into v_paid from public.hr_leave_policies p where p.leave_type = p_type;
  if not coalesce(v_paid, false) or p_type = 'Holiday Swap' then return; end if;
  select * into e from public.hr_employees where member_id = p_member;
  if e.probation_end is not null and p_from <= e.probation_end then
    raise exception 'Only unpaid leave can be taken during probation, which ends on %', to_char(e.probation_end, 'DD Mon YYYY')
      using errcode = '22023';
  end if;
  if e.paid_leave_from is not null and p_from < e.paid_leave_from then
    raise exception 'Paid leave starts on %', to_char(e.paid_leave_from, 'DD Mon YYYY') using errcode = '22023';
  end if;
  if e.monthly_leave_limit is null then return; end if;
  if e.monthly_leave_cumulative then
    -- Unused days add up: by the end of each month, paid leave taken or asked for since the start may not pass
    -- the limit times the months so far. Every month up to the last one with leave booked must still hold.
    v_start := date_trunc('month', coalesce(e.paid_leave_from, make_date((select s.leave_year_start from public.hr_settings s), 1, 1)))::date;
    if p_from < v_start then
      raise exception 'Paid leave starts on %', to_char(v_start, 'DD Mon YYYY') using errcode = '22023';
    end if;
    v_last := greatest(date_trunc('month', p_to)::date,
                       coalesce((select max(date_trunc('month', r.end_date))::date from public.hr_leave_requests r
                                  where r.member_id = p_member and r.status = 'Pending'), v_start),
                       coalesce((select max(date_trunc('month', l.end_date))::date from public.leaves l where l.member_id = p_member), v_start));
    v_n := 0;
    for m in select x::date from generate_series(v_start, v_last, interval '1 month') x loop
      v_n := v_n + 1;
      m_end := (m + interval '1 month')::date - 1;
      v_new := private.hr_leave_days_between(p_member, p_from, p_to, v_start, m_end);
      v_have := private.hr_paid_taken(p_member, v_start, m_end, p_skip);
      if v_new > 0 and v_have + v_new > e.monthly_leave_limit * v_n then
        raise exception 'This goes over the paid leave earned by the end of %: % days earned, % already taken or asked for, % in this request',
          to_char(m, 'FMMonth YYYY'), private.hr_num(e.monthly_leave_limit * v_n), private.hr_num(v_have), private.hr_num(v_new)
          using errcode = '22023';
      end if;
    end loop;
    return;
  end if;
  -- Each month allows the monthly limit; days over it come out of the year's extra days (opening or carried), if any.
  for v_n in select distinct extract(year from x)::int from generate_series(date_trunc('month', p_from), date_trunc('month', p_to), interval '1 month') x loop
    v_have := private.hr_month_excess(p_member, v_n, e.monthly_leave_limit, p_skip, p_from, p_to);
    if v_have > private.hr_leave_bank(p_member, v_n) then
      for m in select x::date from generate_series(date_trunc('month', greatest(p_from, make_date(v_n, 1, 1))),
                                                   date_trunc('month', least(p_to, make_date(v_n, 12, 31))), interval '1 month') x loop
        m_end := (m + interval '1 month')::date - 1;
        v_new := private.hr_leave_days_between(p_member, p_from, p_to, m, m_end);
        if v_new = 0 then continue; end if;
        v_have := private.hr_paid_taken(p_member, m, m_end, p_skip);
        if v_have + v_new > e.monthly_leave_limit then
          raise exception 'This goes over the limit of % paid leave days in %: % already taken or asked for, % in this request%',
            private.hr_num(e.monthly_leave_limit), to_char(m, 'FMMonth YYYY'), private.hr_num(v_have), private.hr_num(v_new),
            case when private.hr_leave_bank(p_member, v_n) > 0
                 then format(', and only %s of the %s extra days are left',
                             private.hr_num(greatest(0, private.hr_leave_bank(p_member, v_n)
                                                      - private.hr_month_excess(p_member, v_n, e.monthly_leave_limit, p_skip))),
                             private.hr_num(private.hr_leave_bank(p_member, v_n))) else '' end
            using errcode = '22023';
        end if;
      end loop;
    end if;
  end loop;
end $$;

create or replace function public.hr_leave_balances(p_member uuid default null, p_year int default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_member uuid := coalesce(p_member, private.me());
  v_year int := coalesce(p_year, extract(year from current_date)::int);
  v_start int := (select s.leave_year_start from public.hr_settings s);
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_m date := date_trunc('month', (now() at time zone 'Asia/Kolkata'))::date;
  v_m_end date := (date_trunc('month', (now() at time zone 'Asia/Kolkata')) + interval '1 month')::date - 1;
  e public.hr_employees;
  v_month numeric := 0;
  v_cap numeric;
  v_acc date;
  v_extra numeric := 0;
begin
  select * into e from public.hr_employees where member_id = v_member;
  v_cap := e.monthly_leave_limit;
  if e.monthly_leave_cumulative then
    v_acc := date_trunc('month', coalesce(e.paid_leave_from, make_date(v_start, 1, 1)))::date;
  end if;
  if e.monthly_leave_limit is not null and e.monthly_leave_cumulative and v_acc <= v_m then
    -- Earned so far: the limit for each month from the start to this month, less what is taken or asked for.
    v_cap := e.monthly_leave_limit * ((extract(year from v_m) - extract(year from v_acc)) * 12 + extract(month from v_m) - extract(month from v_acc) + 1);
    v_month := private.hr_paid_taken(v_member, v_acc, v_m_end);
  elsif e.monthly_leave_limit is not null then
    v_extra := greatest(0, private.hr_leave_bank(v_member, extract(year from v_m)::int)
                         - private.hr_month_excess(v_member, extract(year from v_m)::int, e.monthly_leave_limit));
    -- Paid leave taken or asked for this month, all limited types together (as hr_leave_check counts it).
    select coalesce(sum(u.days), 0) into v_month
      from private.hr_leave_used(v_member, v_m, v_m_end) u
      join public.hr_leave_policies p on p.leave_type = u.leave_type
     where p.paid and p.leave_type <> 'Holiday Swap';
    v_month := v_month + coalesce((select sum(private.hr_leave_days_between(v_member, r.start_date, r.end_date, v_m, v_m_end))
                                     from public.hr_leave_requests r
                                     join public.hr_leave_policies p on p.leave_type = r.leave_type
                                    where r.member_id = v_member and r.status = 'Pending' and p.paid
                                      and p.leave_type <> 'Holiday Swap' and r.start_date <= v_m_end and r.end_date >= v_m), 0);
  end if;
  if v_member is distinct from private.me() and not (private.hr_is('hr_admin') or private.hr_can_approve() or private.hr_is('payroll')) then
    raise exception 'You can only see your own leave balance' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('leave_type', p.leave_type, 'paid', p.paid, 'can_apply', p.can_apply,
             'yearly', ru.allowed, 'carried', c.carried, 'opening', o.opening, 'carry_forward', coalesce(ru.carry, false),
             'allowed', case when ru.allowed is null then null else ru.allowed + c.carried + o.opening end,
             'used', u.used, 'pending', pe.pending,
             'left', case when ru.allowed is null then null else ru.allowed + c.carried + o.opening - u.used end,
             'probation_end', case when p.paid and p.leave_type <> 'Holiday Swap' and e.probation_end >= v_today then e.probation_end end,
             'leave_from', case when p.paid and p.leave_type <> 'Holiday Swap' and e.paid_leave_from > v_today then e.paid_leave_from end,
             'month_limit', case when p.paid and p.leave_type <> 'Holiday Swap' then e.monthly_leave_limit end,
             'month_cumulative', case when p.paid and p.leave_type <> 'Holiday Swap' and e.monthly_leave_limit is not null then coalesce(e.monthly_leave_cumulative, false) end,
             'month_extra_left', case when p.paid and p.leave_type <> 'Holiday Swap' and e.monthly_leave_limit is not null then v_extra end,
             'month_used', case when p.paid and p.leave_type <> 'Holiday Swap' and e.monthly_leave_limit is not null then v_month end,
             'month_left', case when p.paid and p.leave_type <> 'Holiday Swap' and e.monthly_leave_limit is not null then
                             greatest(0, least(greatest(0, v_cap - v_month),
                                               coalesce(ru.allowed + c.carried + o.opening - u.used, v_cap))) end)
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

-- The employee directory also says who is on probation.
create or replace function public.hr_employees_list()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_pay boolean := private.hr_is('payroll');
begin
  if not (private.hr_is('hr_admin') or private.hr_is('payroll')) then
    raise exception 'Only HR can see the employee directory' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'member_id', m.id, 'name', m.name, 'email', m.email, 'is_active', m.is_active, 'access_role', m.access_role,
      'employee_code', e.employee_code, 'department', coalesce(e.department, ''),
      'designation', coalesce(nullif(e.designation, ''), m.role_title, ''),
      'date_of_joining', e.date_of_joining, 'date_of_leaving', e.date_of_leaving, 'work_location', coalesce(e.work_location, ''),
      'reports_to', m.reports_to, 'reports_to_name', (select r.name from public.members r where r.id = m.reports_to),
      'monthly_gross_paise', case when v_pay then (select st.basic_paise + st.hra_paise + st.special_paise + st.other_allow_paise
                                                    from private.hr_structure_for(m.id, current_date) st) end,
      'probation_end', case when e.probation_end >= (now() at time zone 'Asia/Kolkata')::date then e.probation_end end,
      'has_salary', exists (select 1 from public.hr_salary_structures s where s.member_id = m.id and s.voided_at is null))
      order by m.is_active desc, m.name)
      from public.members m left join public.hr_employees e on e.member_id = m.id), '[]'::jsonb);
end $$;

revoke execute on all functions in schema private from public, anon;
grant execute on all functions in schema private to authenticated;
