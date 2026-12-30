-- HR: a full day measured in hours from sign-in, for each employee (used for the warehouse team),
-- and leave balances that show the monthly limit month by month.
--
-- When a person has "full day hours" set, their day is a full day when the time from first sign-in to last
-- sign-out is at least those hours minus their grace (9 hours with 15 minutes' grace: 8 h 45 min). Less is a
-- half day, sent to the approver like any other half day. Signing in late simply means signing out later, so the
-- early sign-out rule does not apply to them. Everyone without the setting is unchanged.
--
-- Safe for a live database: adds three columns and two functions; replaces hr_days, hr_leave_rules,
-- hr_leave_rules_save and hr_leave_balances. No row is changed.

alter table public.hr_employees add column if not exists full_day_minutes int
  check (full_day_minutes is null or full_day_minutes between 60 and 960);
alter table public.hr_employees add column if not exists full_day_grace_minutes int not null default 0
  check (full_day_grace_minutes between 0 and 120);
-- The first day the rule counts, so turning it on never changes days already worked under the old rule.
alter table public.hr_employees add column if not exists full_day_from date;

-- The signed-in person's own full-day rule, for the timer at the top of the app.
create or replace function public.hr_my_day_rule()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('full_day_minutes', e.full_day_minutes, 'grace_minutes', e.full_day_grace_minutes)
    from public.hr_employees e where e.member_id = private.me()
$$;

-- What each person-day counts as for pay (adds the full-day-hours rule).
create or replace function private.hr_days(p_from date, p_to date, p_member uuid default null)
returns table (member_id uuid, work_date date, kind text, rule text, minutes int, late boolean, missing_logout boolean,
               worked_minutes int, leave_type text, first_login timestamptz, last_logout timestamptz, open_session boolean)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  s public.hr_settings;
  d record;
  v_paid boolean;
  v_done boolean;
  v_t text;
  v_full int; v_grace int; v_span int; v_full_from date;
begin
  select * into s from public.hr_settings;
  for d in select * from private.attendance_days(p_from, p_to, p_member) loop
    member_id := d.member_id; work_date := d.work_date; rule := null; minutes := null; late := false;
    missing_logout := false; worked_minutes := d.worked_minutes; leave_type := d.leave_type;
    first_login := d.first_login; last_logout := d.last_logout; open_session := coalesce(d.open_session, false);
    if d.day_type in ('On Leave', 'Holiday', 'Weekly Off') and (d.day_type <> 'On Leave' or not private.hr_is_working(d.member_id, d.work_date)) then
      -- A day off: it counts as leave only under the sandwich rule.
      v_t := case when private.hr_sandwich_on(d.member_id) then private.hr_sandwich_type(d.member_id, d.work_date) end;
      if v_t is not null then
        select p.paid into v_paid from public.hr_leave_policies p where p.leave_type = v_t;
        kind := case when coalesce(v_paid, true) then 'paid_leave' else 'unpaid_leave' end;
        rule := 'sandwich'; leave_type := v_t;
      elsif d.day_type = 'Holiday' or (d.day_type = 'On Leave' and private.holiday_for(d.member_id, d.work_date) is not null) then
        kind := 'holiday'; leave_type := null;
      else
        kind := 'weekly_off'; leave_type := null;
      end if;
    elsif d.day_type = 'On Leave' then
      select p.paid into v_paid from public.hr_leave_policies p where p.leave_type = d.leave_type;
      kind := case when coalesce(v_paid, true) then 'paid_leave' else 'unpaid_leave' end;
    elsif d.day_type = 'No Schedule' then kind := 'no_schedule';
    elsif d.exempt then kind := 'exempt';
    elsif d.first_login is null then
      kind := case when d.work_date >= (now() at time zone coalesce(d.tz, 'Asia/Kolkata'))::date then 'upcoming' else 'absent' end;
    else
      kind := 'present';
      late := d.login_status = 'Late';
      missing_logout := d.incomplete_sessions > 0 and d.last_logout is null and not coalesce(d.open_session, false);
      v_done := not coalesce(d.open_session, false) and d.last_logout is not null;
      select e.full_day_minutes, e.full_day_grace_minutes, e.full_day_from into v_full, v_grace, v_full_from from public.hr_employees e where e.member_id = d.member_id;
      if v_done and s.half_day_min_minutes is not null and d.worked_minutes < s.half_day_min_minutes then
        kind := 'absent'; rule := 'short'; minutes := d.worked_minutes;
      elsif v_full is not null and d.work_date >= coalesce(v_full_from, '-infinity'::date) then
        -- Full day in hours from first sign-in to last sign-out (signing in late means signing out later).
        v_span := floor(extract(epoch from (d.last_logout - d.first_login)) / 60);
        if v_done and d.work_date >= s.half_days_count_from and v_span < v_full - coalesce(v_grace, 0) then
          kind := 'half'; rule := 'short'; minutes := v_span;
        end if;
      elsif d.work_date >= s.half_days_count_from then
        if s.half_day_early_minutes is not null and coalesce(d.minutes_early, 0) > s.half_day_early_minutes then
          kind := 'half'; rule := 'early'; minutes := d.minutes_early;
        elsif s.half_day_late_minutes is not null and coalesce(d.minutes_late, 0) >= s.half_day_late_minutes then
          kind := 'half'; rule := 'late'; minutes := d.minutes_late;
        elsif v_done and s.full_day_min_minutes is not null and d.worked_minutes < s.full_day_min_minutes then
          kind := 'half'; rule := 'short'; minutes := d.worked_minutes;
        end if;
      end if;
    end if;
    return next;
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
    'monthly_leave_limit', (select e.monthly_leave_limit from public.hr_employees e where e.member_id = p_member),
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

-- Half days under the full-day-hours rule, for the attendance pages: one row per working day of each person on the rule
-- that the caller may see (their own, or everyone for attendance managers).
create or replace function public.attendance_hour_days(p_from date, p_to date, p_member uuid default null)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('member_id', h.member_id, 'work_date', h.work_date,
           'half', h.kind = 'half', 'minutes', h.minutes, 'status', r.status) order by h.work_date), '[]'::jsonb)
    from public.hr_employees e
    cross join lateral private.hr_days(p_from, p_to, e.member_id) h
    left join public.hr_half_day_reviews r on r.member_id = h.member_id and r.work_date = h.work_date
   where e.full_day_minutes is not null
     and (p_member is null or e.member_id = p_member)
     and (private.has_area('attendance') or e.member_id = private.me())
     and h.kind in ('present', 'half')
     and h.work_date >= coalesce(e.full_day_from, '-infinity'::date)
$$;

-- Leave balances also show the monthly limit: what is left this month, for people on a monthly limit.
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
begin
  select * into e from public.hr_employees where member_id = v_member;
  if e.monthly_leave_limit is not null then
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
             'month_limit', case when p.paid and p.leave_type <> 'Holiday Swap' then e.monthly_leave_limit end,
             'month_used', case when p.paid and p.leave_type <> 'Holiday Swap' and e.monthly_leave_limit is not null then v_month end,
             'month_left', case when p.paid and p.leave_type <> 'Holiday Swap' and e.monthly_leave_limit is not null then
                             greatest(0, least(e.monthly_leave_limit - v_month,
                                               coalesce(ru.allowed + c.carried + o.opening - u.used, e.monthly_leave_limit))) end)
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
revoke execute on function public.hr_my_day_rule() from public, anon;
grant execute on function public.hr_my_day_rule() to authenticated;
revoke execute on function public.attendance_hour_days(date, date, uuid) from public, anon;
grant execute on function public.attendance_hour_days(date, date, uuid) to authenticated;
