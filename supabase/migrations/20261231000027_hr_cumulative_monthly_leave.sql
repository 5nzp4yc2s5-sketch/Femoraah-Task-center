-- HR: monthly paid leave that adds up ("cumulative"): unused days carry into the next months, for management.
-- Safe for a live database: adds one column (default false, so nobody changes); adds hr_paid_taken; replaces hr_leave_check,
-- hr_leave_rules, hr_leave_rules_save and hr_leave_balances. No row is changed.

alter table public.hr_employees add column if not exists monthly_leave_cumulative boolean not null default false;

-- Paid leave (other than Holiday Swap) taken or waiting for approval between two days.
create or replace function private.hr_paid_taken(p_member uuid, p_from date, p_to date, p_skip uuid default null)
returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce((select sum(u.days) from private.hr_leave_used(p_member, p_from, p_to) u
                     join public.hr_leave_policies p on p.leave_type = u.leave_type
                    where p.paid and p.leave_type <> 'Holiday Swap'), 0)
       + coalesce((select sum(private.hr_leave_days_between(p_member, r.start_date, r.end_date, p_from, p_to))
                     from public.hr_leave_requests r join public.hr_leave_policies p on p.leave_type = r.leave_type
                    where r.member_id = p_member and r.status = 'Pending' and p.paid and p.leave_type <> 'Holiday Swap'
                      and r.id is distinct from p_skip and r.start_date <= p_to and r.end_date >= p_from), 0)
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
  for m in select x::date from generate_series(date_trunc('month', p_from), date_trunc('month', p_to), interval '1 month') x loop
    m_end := (m + interval '1 month')::date - 1;
    v_new := private.hr_leave_days_between(p_member, p_from, p_to, m, m_end);
    if v_new = 0 then continue; end if;
    select coalesce(sum(u.days), 0) into v_have
      from private.hr_leave_used(p_member, m, m_end) u
      join public.hr_leave_policies p on p.leave_type = u.leave_type
     where p.paid and p.leave_type <> 'Holiday Swap';
    v_have := v_have + coalesce((select sum(private.hr_leave_days_between(p_member, r.start_date, r.end_date, m, m_end))
                                   from public.hr_leave_requests r
                                   join public.hr_leave_policies p on p.leave_type = r.leave_type
                                  where r.member_id = p_member and r.status = 'Pending' and p.paid
                                    and p.leave_type <> 'Holiday Swap' and r.id is distinct from p_skip
                                    and r.start_date <= m_end and r.end_date >= m), 0);
    if v_have + v_new > e.monthly_leave_limit then
      raise exception 'This goes over the limit of % paid leave days in %: % already taken or asked for, % in this request',
        private.hr_num(e.monthly_leave_limit), to_char(m, 'FMMonth YYYY'),
        private.hr_num(v_have), private.hr_num(v_new) using errcode = '22023';
    end if;
  end loop;
end $$;

create or replace function public.hr_leave_rules(p_member uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not (private.hr_is('hr_admin') or private.hr_is('payroll')) then
    raise exception 'Only HR can see leave rules' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'sandwich_rule', private.hr_sandwich_on(p_member),
    'probation_end', (select e.probation_end from public.hr_employees e where e.member_id = p_member),
    'paid_leave_from', (select e.paid_leave_from from public.hr_employees e where e.member_id = p_member),
    'monthly_leave_limit', (select e.monthly_leave_limit from public.hr_employees e where e.member_id = p_member),
    'monthly_leave_cumulative', coalesce((select e.monthly_leave_cumulative from public.hr_employees e where e.member_id = p_member), false),
    'full_day_minutes', (select e.full_day_minutes from public.hr_employees e where e.member_id = p_member),
    'full_day_grace_minutes', (select e.full_day_grace_minutes from public.hr_employees e where e.member_id = p_member),
    'full_day_from', (select e.full_day_from from public.hr_employees e where e.member_id = p_member),
    'leave_year_start', (select s.leave_year_start from public.hr_settings s),
    'types', coalesce((select jsonb_agg(jsonb_build_object('leave_type', p.leave_type, 'paid', p.paid, 'can_apply', p.can_apply,
               'default_yearly', p.yearly_days, 'default_carry', p.carry_forward, 'carry_max', p.carry_max,
               'yearly_days', r.yearly_days, 'carry_forward', r.carry_forward, 'opening_days', coalesce(r.opening_days, 0))
               order by p.paid desc, p.leave_type)
             from public.hr_leave_policies p
             left join public.hr_employee_leave_rules r on r.member_id = p_member and r.leave_type = p.leave_type), '[]'::jsonb));
end $$;

create or replace function public.hr_leave_rules_save(p_member uuid, p jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare t jsonb; v_before jsonb;
begin
  if not private.hr_is('hr_admin') then raise exception 'Only HR can change leave rules' using errcode = '42501'; end if;
  if not exists (select 1 from public.members m where m.id = p_member) then raise exception 'Person not found' using errcode = 'P0002'; end if;
  v_before := public.hr_leave_rules(p_member);
  if p ? 'sandwich_rule' then
    insert into public.hr_employees (member_id, sandwich_rule, updated_by)
    values (p_member, coalesce((p->>'sandwich_rule')::boolean, false), private.me())
    on conflict (member_id) do update set sandwich_rule = excluded.sandwich_rule, updated_by = excluded.updated_by, updated_at = now();
  end if;
  if p ? 'monthly_leave_cumulative' then
    insert into public.hr_employees (member_id, updated_by) values (p_member, private.me()) on conflict (member_id) do nothing;
    update public.hr_employees set monthly_leave_cumulative = coalesce((p->>'monthly_leave_cumulative')::boolean, false),
           updated_by = private.me(), updated_at = now()
     where member_id = p_member;
  end if;
  if p ? 'paid_leave_from' then
    insert into public.hr_employees (member_id, updated_by) values (p_member, private.me()) on conflict (member_id) do nothing;
    update public.hr_employees set paid_leave_from = nullif(p->>'paid_leave_from', '')::date, updated_by = private.me(), updated_at = now()
     where member_id = p_member;
  end if;
  if p ? 'probation_end' or p ? 'monthly_leave_limit' then
    insert into public.hr_employees (member_id, updated_by) values (p_member, private.me()) on conflict (member_id) do nothing;
    update public.hr_employees
       set probation_end = case when p ? 'probation_end' then nullif(p->>'probation_end', '')::date else probation_end end,
           monthly_leave_limit = case when p ? 'monthly_leave_limit' then nullif(p->>'monthly_leave_limit', '')::numeric else monthly_leave_limit end,
           updated_by = private.me(), updated_at = now()
     where member_id = p_member;
  end if;
  if p ? 'full_day_minutes' then
    insert into public.hr_employees (member_id, updated_by) values (p_member, private.me()) on conflict (member_id) do nothing;
    update public.hr_employees
       set full_day_from = case when full_day_minutes is distinct from nullif(p->>'full_day_minutes', '')::int
                                 then (now() at time zone 'Asia/Kolkata')::date else full_day_from end,
           full_day_minutes = nullif(p->>'full_day_minutes', '')::int,
           full_day_grace_minutes = coalesce(nullif(p->>'full_day_grace_minutes', '')::int, 0),
           updated_by = private.me(), updated_at = now()
     where member_id = p_member;
  end if;
  for t in select * from jsonb_array_elements(coalesce(p->'types', '[]'::jsonb)) loop
    if not exists (select 1 from public.hr_leave_policies x where x.leave_type = t->>'leave_type') then
      raise exception 'Unknown leave type' using errcode = '22023';
    end if;
    insert into public.hr_employee_leave_rules (member_id, leave_type, yearly_days, carry_forward, opening_days, updated_by)
    values (p_member, t->>'leave_type', nullif(t->>'yearly_days', '')::numeric, nullif(t->>'carry_forward', '')::boolean,
            coalesce(nullif(t->>'opening_days', '')::numeric, 0), private.me())
    on conflict (member_id, leave_type) do update set yearly_days = excluded.yearly_days, carry_forward = excluded.carry_forward,
      opening_days = excluded.opening_days, updated_by = excluded.updated_by, updated_at = now();
  end loop;
  perform private.audit('hr_leave_rules', p_member, 'saved', jsonb_build_object('before', v_before, 'after', p));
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
             'month_used', case when p.paid and p.leave_type <> 'Holiday Swap' and e.monthly_leave_limit is not null then v_month end,
             'month_left', case when p.paid and p.leave_type <> 'Holiday Swap' and e.monthly_leave_limit is not null then
                             greatest(0, least(v_cap - v_month,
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

revoke execute on all functions in schema private from public, anon;
grant execute on all functions in schema private to authenticated;
