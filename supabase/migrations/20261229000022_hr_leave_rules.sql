-- HR leave rules for each employee: the sandwich rule and carry forward.
--
-- * Sandwich rule (switched on per employee, off by default): a weekly off or holiday that falls between two
--   leave days (in one leave or two leaves side by side) counts as leave too, of the type of the leave before it.
--   With the rule off, off days inside a leave are not counted as leave.
-- * Carry forward (set per leave type, and per employee where needed; off by default = non-cumulative):
--   unused days of a year move into the next year, up to an optional cap. Counting starts in the year set in
--   HR settings (2027 by default), and HR can enter an opening balance per employee for that first year.
-- * Each employee can also have their own yearly allowance for a leave type.
--
-- Safe for a live database: only adds columns (with defaults that keep today's behaviour), one table and
-- functions; replaces hr_days, hr_calc and the leave-balance functions from migration 021.

alter table public.hr_employees add column if not exists sandwich_rule boolean not null default false;
alter table public.hr_leave_policies add column if not exists carry_forward boolean not null default false;
alter table public.hr_leave_policies add column if not exists carry_max numeric(5, 1)
  check (carry_max is null or carry_max between 0 and 366);
alter table public.hr_settings add column if not exists leave_year_start int not null default 2027
  check (leave_year_start between 2020 and 2100);

create table if not exists public.hr_employee_leave_rules (
  member_id uuid not null references public.members (id) on delete cascade,
  leave_type text not null references public.hr_leave_policies (leave_type) on delete cascade,
  yearly_days numeric(5, 1) check (yearly_days is null or yearly_days between 0 and 366),
  carry_forward boolean,
  opening_days numeric(5, 1) not null default 0 check (opening_days between 0 and 366),
  updated_by uuid references public.members (id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (member_id, leave_type)
);
alter table public.hr_employee_leave_rules enable row level security;
revoke all on public.hr_employee_leave_rules from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Sandwich rule
-- ---------------------------------------------------------------------------
create or replace function private.hr_sandwich_on(p_member uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select e.sandwich_rule from public.hr_employees e where e.member_id = p_member), false)
$$;

-- The leave type a non-working day takes under the sandwich rule, or null when it is not sandwiched:
-- the nearest working day before it and the nearest working day after it must both be leave days.
create or replace function private.hr_sandwich_type(p_member uuid, p_date date)
returns text language plpgsql stable security definer set search_path = '' as $$
declare v_prev date; v_next date; v_type text; i int;
begin
  if private.hr_is_working(p_member, p_date) then return null; end if;
  for i in 1..14 loop
    if private.hr_is_working(p_member, p_date - i) then v_prev := p_date - i; exit; end if;
  end loop;
  for i in 1..14 loop
    if private.hr_is_working(p_member, p_date + i) then v_next := p_date + i; exit; end if;
  end loop;
  if v_prev is null or v_next is null then return null; end if;
  select l.leave_type::text into v_type from public.leaves l
   where l.member_id = p_member and v_prev between l.start_date and l.end_date limit 1;
  if v_type is null then return null; end if;
  if not exists (select 1 from public.leaves l where l.member_id = p_member and v_next between l.start_date and l.end_date) then
    return null;
  end if;
  return v_type;
end $$;

-- Leave days of one request or leave, inside one calendar year: its working days, plus the off days inside it
-- that sit between two of its working days when the sandwich rule is on for this person.
create or replace function private.hr_leave_days(p_member uuid, p_from date, p_to date, p_year int)
returns numeric language plpgsql stable security definer set search_path = '' as $$
declare
  v_sand boolean := private.hr_sandwich_on(p_member);
  v_first date; v_last date; v_n numeric := 0; g date;
begin
  for g in select x::date from generate_series(p_from, p_to, interval '1 day') x loop
    if private.hr_is_working(p_member, g) then
      v_first := coalesce(v_first, g); v_last := g;
      if extract(year from g)::int = p_year then v_n := v_n + 1; end if;
    end if;
  end loop;
  if v_sand and v_first is not null then
    v_n := v_n + (select count(*) from generate_series(v_first, v_last, interval '1 day') x
                   where extract(year from x)::int = p_year and not private.hr_is_working(p_member, x::date));
  end if;
  return v_n;
end $$;

-- Leave used by type between two dates, from approved leaves, with the sandwich rule applied.
create or replace function private.hr_leave_used(p_member uuid, p_from date, p_to date)
returns table (leave_type text, days numeric) language plpgsql stable security definer set search_path = '' as $$
declare
  v_sand boolean := private.hr_sandwich_on(p_member);
  g date; v_t text;
  v_days jsonb := '{}'::jsonb;
begin
  -- Each leave's own days, and the two weeks after it (off days there may sit before the next leave).
  for g in select distinct x::date from public.leaves lv
             cross join lateral generate_series(lv.start_date, lv.end_date + 14, interval '1 day') x
            where lv.member_id = p_member and lv.start_date <= p_to and lv.end_date >= p_from - 14
              and x::date between p_from and p_to loop
    v_t := null;
    if private.hr_is_working(p_member, g) then
      select lv.leave_type::text into v_t from public.leaves lv
       where lv.member_id = p_member and g between lv.start_date and lv.end_date limit 1;
    elsif v_sand then
      v_t := private.hr_sandwich_type(p_member, g);
    end if;
    if v_t is not null then
      v_days := jsonb_set(v_days, array[v_t], to_jsonb(coalesce((v_days->>v_t)::numeric, 0) + 1));
    end if;
  end loop;
  return query select j.k, j.v::numeric from jsonb_each_text(v_days) as j(k, v);
end $$;

-- ---------------------------------------------------------------------------
-- Balances with each person's allowance and carry forward
-- ---------------------------------------------------------------------------
create or replace function private.hr_leave_rule(p_member uuid, p_type text)
returns table (allowed numeric, carry boolean, carry_max numeric, opening numeric)
language sql stable security definer set search_path = '' as $$
  select coalesce(r.yearly_days, p.yearly_days), coalesce(r.carry_forward, p.carry_forward), p.carry_max, coalesce(r.opening_days, 0)
    from public.hr_leave_policies p
    left join public.hr_employee_leave_rules r on r.member_id = p_member and r.leave_type = p.leave_type
   where p.leave_type = p_type
$$;

-- Days carried into p_year for one leave type.
create or replace function private.hr_leave_carried(p_member uuid, p_type text, p_year int)
returns numeric language plpgsql stable security definer set search_path = '' as $$
declare
  v_start int := (select s.leave_year_start from public.hr_settings s);
  r record; y int; v_carry numeric := 0; v_used numeric; v_left numeric;
begin
  select * into r from private.hr_leave_rule(p_member, p_type);
  if r.allowed is null or not coalesce(r.carry, false) or p_year <= v_start then return 0; end if;
  for y in v_start .. p_year - 1 loop
    select coalesce(sum(u.days), 0) into v_used
      from private.hr_leave_used(p_member, make_date(y, 1, 1), make_date(y, 12, 31)) u where u.leave_type = p_type;
    v_left := r.allowed + v_carry + case when y = v_start then r.opening else 0 end - v_used;
    v_carry := greatest(0, v_left);
    if r.carry_max is not null then v_carry := least(v_carry, r.carry_max); end if;
  end loop;
  return v_carry;
end $$;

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
     where p.can_apply or u.used > 0), '[]'::jsonb);
end $$;

create or replace function public.hr_leave_policies()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if private.me() is null then raise exception 'Not signed in' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('leave_type', p.leave_type, 'paid', p.paid, 'yearly_days', p.yearly_days,
                    'can_apply', p.can_apply, 'carry_forward', p.carry_forward, 'carry_max', p.carry_max)
                    order by p.paid desc, p.leave_type) from public.hr_leave_policies p), '[]'::jsonb);
end $$;

create or replace function public.hr_leave_carry_save(p_type text, p_carry boolean, p_max numeric default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.hr_is('hr_admin') then raise exception 'Only HR can change leave policies' using errcode = '42501'; end if;
  update public.hr_leave_policies set carry_forward = coalesce(p_carry, false), carry_max = p_max, updated_at = now()
   where leave_type = p_type;
  if not found then raise exception 'Unknown leave type' using errcode = 'P0002'; end if;
  perform private.audit('hr_leave_policy', null, 'carry_saved', jsonb_build_object('type', p_type, 'carry', p_carry, 'max', p_max));
end $$;

-- One person's leave rules: the sandwich rule and, per leave type, their allowance, carry forward and opening balance.
create or replace function public.hr_leave_rules(p_member uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not (private.hr_is('hr_admin') or private.hr_is('payroll')) then
    raise exception 'Only HR can see leave rules' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'sandwich_rule', private.hr_sandwich_on(p_member),
    'leave_year_start', (select s.leave_year_start from public.hr_settings s),
    'types', coalesce((select jsonb_agg(jsonb_build_object('leave_type', p.leave_type, 'paid', p.paid, 'can_apply', p.can_apply,
               'default_yearly', p.yearly_days, 'default_carry', p.carry_forward, 'carry_max', p.carry_max,
               'yearly_days', r.yearly_days, 'carry_forward', r.carry_forward, 'opening_days', coalesce(r.opening_days, 0))
               order by p.paid desc, p.leave_type)
             from public.hr_leave_policies p
             left join public.hr_employee_leave_rules r on r.member_id = p_member and r.leave_type = p.leave_type), '[]'::jsonb));
end $$;

-- p: { sandwich_rule: bool, types: [{ leave_type, yearly_days (null = the type's), carry_forward (null = the type's), opening_days }] }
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
  delete from public.hr_employee_leave_rules r
   where r.member_id = p_member and r.yearly_days is null and r.carry_forward is null and r.opening_days = 0;
  perform private.audit('hr_leave_rules', p_member, 'saved', jsonb_build_object('before', v_before, 'after', p));
end $$;

-- ---------------------------------------------------------------------------
-- Pay days: off days inside or between leaves
-- ---------------------------------------------------------------------------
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
      if v_done and s.half_day_min_minutes is not null and d.worked_minutes < s.half_day_min_minutes then
        kind := 'absent'; rule := 'short'; minutes := d.worked_minutes;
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

-- The pay calculator from migration 021, counting unpaid days that the sandwich rule adds.
create or replace function private.hr_calc(p_month date, p_member uuid default null)
returns setof jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  s public.hr_settings;
  v_start date := private.hr_month(p_month);
  v_end date := (private.hr_month(p_month) + interval '1 month')::date - 1;
  v_dim int;
  m record;
  e public.hr_employees;
  st public.hr_salary_structures;
  v_from date; v_to date;
  h record;
  v_st text;
  v_days jsonb;
  v_divisor numeric; v_eligible numeric;
  c_present int; c_absent int; c_half int; c_half_pending int; c_half_approved int; c_unpaid_leave int;
  c_paid_leave int; c_holiday int; c_off int; c_upcoming int; c_late int; c_missing int; c_exempt int; c_short_absent int;
  v_late_units numeric; v_unpaid numeric; v_paid numeric; v_pr numeric; v_paid_ratio numeric;
  v_gross_fixed bigint; v_day_rate numeric;
  e_basic bigint; e_hra bigint; e_special bigint; e_other bigint; v_incent bigint; v_gross bigint;
  d_absent bigint; d_unpaid bigint; d_half bigint; d_late bigint; d_att bigint;
  d_pf bigint; d_esi bigint; d_pt bigint; d_tds bigint; d_other bigint; d_adj bigint; d_total bigint; v_net bigint;
  v_adj jsonb; v_flags jsonb; v_seen date[];
begin
  select * into s from public.hr_settings;
  v_dim := v_end - v_start + 1;
  for m in select mm.id, mm.name, mm.role_title, mm.is_active, mm.deactivated_at from public.members mm
            where (p_member is null or mm.id = p_member) order by mm.name loop
    e := null;
    select * into e from public.hr_employees where member_id = m.id;
    st := private.hr_structure_for(m.id, v_end);
    v_from := greatest(v_start, coalesce(e.date_of_joining, v_start));
    v_to := least(v_end, coalesce(e.date_of_leaving, case when not m.is_active then m.deactivated_at::date end, v_end));
    if v_from > v_to then continue; end if;
    if st.id is null then
      if m.is_active then
        return next jsonb_build_object('member_id', m.id, 'name', m.name, 'status', 'no_salary',
          'employee_code', e.employee_code, 'department', coalesce(e.department, ''),
          'designation', coalesce(nullif(e.designation, ''), m.role_title, ''));
      end if;
      continue;
    end if;

    c_present := 0; c_absent := 0; c_half := 0; c_half_pending := 0; c_half_approved := 0; c_unpaid_leave := 0;
    c_paid_leave := 0; c_holiday := 0; c_off := 0; c_upcoming := 0; c_late := 0; c_missing := 0; c_exempt := 0; c_short_absent := 0;
    v_days := '[]'::jsonb; v_seen := '{}';
    for h in select * from private.hr_days(v_from, v_to, m.id) order by work_date loop
      v_seen := v_seen || h.work_date;
      v_st := null;
      if h.kind = 'half' then
        select r.status into v_st from public.hr_half_day_reviews r where r.member_id = m.id and r.work_date = h.work_date;
        if v_st = 'Approved' then c_half_approved := c_half_approved + 1; c_present := c_present + 1;
        elsif v_st = 'Rejected' then c_half := c_half + 1;
        else c_half_pending := c_half_pending + 1; end if;
      elsif h.kind = 'present' then c_present := c_present + 1;
      elsif h.kind = 'exempt' then c_exempt := c_exempt + 1;
      elsif h.kind = 'absent' then
        c_absent := c_absent + 1;
        if h.rule = 'short' then c_short_absent := c_short_absent + 1; end if;
      elsif h.kind = 'unpaid_leave' then
        if h.rule = 'sandwich' or private.hr_is_working(m.id, h.work_date) then c_unpaid_leave := c_unpaid_leave + 1; end if;
      elsif h.kind = 'paid_leave' then c_paid_leave := c_paid_leave + 1;
      elsif h.kind = 'holiday' then c_holiday := c_holiday + 1;
      elsif h.kind = 'weekly_off' then c_off := c_off + 1;
      elsif h.kind = 'upcoming' then c_upcoming := c_upcoming + 1;
      end if;
      if h.late then c_late := c_late + 1; end if;
      if h.missing_logout then c_missing := c_missing + 1; end if;
      v_days := v_days || jsonb_build_object('d', h.work_date, 'k', h.kind, 'r', h.rule, 'm', h.minutes, 'late', h.late,
                                             'nl', h.missing_logout, 'st', v_st, 'w', h.worked_minutes, 'lt', h.leave_type);
    end loop;
    -- Days after today (not listed by attendance) are still to come.
    c_upcoming := c_upcoming + (select count(*) from generate_series(v_from, v_to, interval '1 day') g
                                  where g::date > private.hr_today() and not (g::date = any (v_seen)));

    -- Divisor and the days this person was employed in the month, on that basis.
    if s.salary_divisor = 'working' then
      v_divisor := (select count(*) from generate_series(v_start, v_end, interval '1 day') g where private.hr_is_working(m.id, g::date, true));
      v_eligible := (select count(*) from generate_series(v_from, v_to, interval '1 day') g where private.hr_is_working(m.id, g::date, true));
      if v_divisor = 0 then v_divisor := v_dim; v_eligible := v_to - v_from + 1; end if;
    elsif s.salary_divisor = 'fixed' then
      v_divisor := s.fixed_divisor;
      v_eligible := case when v_from = v_start and v_to = v_end then s.fixed_divisor else least(s.fixed_divisor, v_to - v_from + 1) end;
    else
      v_divisor := v_dim; v_eligible := v_to - v_from + 1;
    end if;

    v_late_units := case when s.late_marks_per_half_day is not null then floor(c_late::numeric / s.late_marks_per_half_day) * 0.5 else 0 end;
    v_unpaid := c_absent + c_unpaid_leave + 0.5 * (c_half + c_half_pending) + v_late_units;
    v_paid := greatest(0, v_eligible - v_unpaid);
    v_pr := least(1, v_eligible / v_divisor);
    v_paid_ratio := least(1, v_paid / v_divisor);

    v_gross_fixed := st.basic_paise + st.hra_paise + st.special_paise + st.other_allow_paise;
    v_day_rate := v_gross_fixed / v_divisor;
    e_basic := round(st.basic_paise * v_pr); e_hra := round(st.hra_paise * v_pr);
    e_special := round(st.special_paise * v_pr); e_other := round(st.other_allow_paise * v_pr);

    select coalesce(sum(a.amount_paise) filter (where a.kind = 'incentive'), 0),
           coalesce(sum(a.amount_paise) filter (where a.kind = 'deduction'), 0),
           coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'kind', a.kind, 'label', a.label, 'amount_paise', a.amount_paise)
                              order by a.created_at), '[]'::jsonb)
      into v_incent, d_adj, v_adj
      from public.hr_payroll_adjustments a
     where a.month = v_start and a.member_id = m.id and a.voided_at is null;
    v_gross := e_basic + e_hra + e_special + e_other + v_incent;

    d_absent := round(v_day_rate * c_absent);
    d_unpaid := round(v_day_rate * c_unpaid_leave);
    d_half := round(v_day_rate * 0.5 * (c_half + c_half_pending));
    d_late := round(v_day_rate * v_late_units);
    d_att := least(d_absent + d_unpaid + d_half + d_late, e_basic + e_hra + e_special + e_other);
    -- Keep the parts adding up when the cap applies.
    if d_att < d_absent + d_unpaid + d_half + d_late then
      d_late := greatest(0, d_att - d_absent - d_unpaid - d_half);
      d_half := greatest(0, least(d_half, d_att - d_absent - d_unpaid));
      d_unpaid := greatest(0, least(d_unpaid, d_att - d_absent));
      d_absent := least(d_absent, d_att);
    end if;

    -- Statutory: employee PF 12% of earned basic up to the Rs 15,000 wage ceiling; employee ESI 0.75% of earned
    -- gross when the fixed gross is Rs 21,000 or less. Professional tax and TDS are the monthly amounts HR enters.
    d_pf := case when st.pf_applies then round(0.12 * least(st.basic_paise * v_paid_ratio, 1500000)) else 0 end;
    d_esi := case when st.esi_applies and v_gross_fixed <= 2100000 then ceil(0.0075 * (v_gross_fixed * v_paid_ratio + v_incent)) else 0 end;
    d_pt := case when v_paid > 0 then st.pt_paise else 0 end;
    d_tds := st.tds_paise;
    d_other := st.other_ded_paise + d_adj;
    d_total := d_att + d_pf + d_esi + d_pt + d_tds + d_other;
    v_net := greatest(0, v_gross - d_total);

    v_flags := '[]'::jsonb;
    if c_half_pending > 0 then v_flags := v_flags || jsonb_build_object('key', 'half_pending', 'count', c_half_pending); end if;
    if c_missing > 0 then v_flags := v_flags || jsonb_build_object('key', 'missing_logout', 'count', c_missing); end if;
    if c_absent > 0 then v_flags := v_flags || jsonb_build_object('key', 'absent', 'count', c_absent); end if;
    if e.date_of_joining is null then v_flags := v_flags || jsonb_build_object('key', 'no_joining_date'); end if;
    if c_upcoming > 0 then v_flags := v_flags || jsonb_build_object('key', 'month_not_over', 'count', c_upcoming); end if;

    return next jsonb_build_object(
      'member_id', m.id, 'name', m.name, 'status', 'ok',
      'employee_code', e.employee_code, 'department', coalesce(e.department, ''),
      'designation', coalesce(nullif(e.designation, ''), m.role_title, ''),
      'date_of_joining', e.date_of_joining, 'date_of_leaving', e.date_of_leaving,
      'month', v_start, 'period_from', v_from, 'period_to', v_to, 'days_in_month', v_dim,
      'divisor_basis', s.salary_divisor, 'divisor', v_divisor, 'eligible_days', v_eligible,
      'paid_days', v_paid, 'unpaid_days', v_unpaid,
      'counts', jsonb_build_object('present', c_present, 'absent', c_absent, 'short_absent', c_short_absent,
        'half_days', c_half, 'half_pending', c_half_pending, 'half_approved', c_half_approved,
        'unpaid_leave', c_unpaid_leave, 'paid_leave', c_paid_leave, 'holidays', c_holiday, 'weekly_off', c_off,
        'upcoming', c_upcoming, 'late', c_late, 'late_units', v_late_units, 'missing_logout', c_missing, 'exempt', c_exempt),
      'structure', jsonb_build_object('id', st.id, 'effective_from', st.effective_from, 'ctc_annual_paise', st.ctc_annual_paise,
        'gross_fixed_paise', v_gross_fixed, 'variable_paise', st.variable_paise, 'pf_applies', st.pf_applies, 'esi_applies', st.esi_applies),
      'day_rate_paise', round(v_day_rate),
      'earnings', jsonb_build_object('basic', e_basic, 'hra', e_hra, 'special', e_special, 'other', e_other,
        'incentives', v_incent, 'gross', v_gross),
      'deductions', jsonb_build_object('absence', d_absent, 'unpaid_leave', d_unpaid, 'half_day', d_half, 'late', d_late,
        'pf', d_pf, 'esi', d_esi, 'pt', d_pt, 'tds', d_tds, 'other', d_other,
        'other_label', st.other_ded_label, 'total', d_total),
      'adjustments', v_adj, 'net', v_net, 'flags', v_flags, 'days', v_days);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Access
-- ---------------------------------------------------------------------------
revoke execute on all functions in schema private from public, anon;
grant execute on all functions in schema private to authenticated;
revoke execute on function public.hr_leave_rules(uuid), public.hr_leave_rules_save(uuid, jsonb),
  public.hr_leave_carry_save(text, boolean, numeric) from public, anon;
grant execute on function public.hr_leave_rules(uuid), public.hr_leave_rules_save(uuid, jsonb),
  public.hr_leave_carry_save(text, boolean, numeric) to authenticated;
