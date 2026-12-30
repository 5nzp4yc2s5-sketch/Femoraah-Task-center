-- HR: probation, a monthly leave limit and salary changes inside a month.
--
-- * Probation (per employee, set by HR): until the probation end date the person can take only unpaid leave.
--   HR is reminded in the app a week before a probation ends.
-- * Monthly leave limit (per employee, empty = no limit): the most paid leave days in any one calendar month.
--   Unused days do not move to the next month. Holiday Swap days are not counted by either rule.
-- * Salary changes inside a month (for example a training salary that ends on the 9th): each day is paid at the
--   salary in force that day. Months with one salary come out exactly as before.
--
-- Safe for a live database: adds two nullable columns and functions, and replaces hr_calc, hr_leave_apply,
-- hr_leave_decide, hr_leave_rules, hr_leave_rules_save and hr_reminders_refresh. No row is changed.

alter table public.hr_employees add column if not exists probation_end date;
alter table public.hr_employees add column if not exists monthly_leave_limit numeric(4, 1)
  check (monthly_leave_limit is null or monthly_leave_limit between 0 and 31);

-- Leave days of a range that fall between two dates: working days, plus off days between two of its working
-- days when the sandwich rule is on for this person.
create or replace function private.hr_leave_days_between(p_member uuid, p_from date, p_to date, p_bfrom date, p_bto date)
returns numeric language plpgsql stable security definer set search_path = '' as $$
declare
  v_sand boolean := private.hr_sandwich_on(p_member);
  v_first date; v_last date; v_n numeric := 0; g date;
begin
  for g in select x::date from generate_series(p_from, p_to, interval '1 day') x loop
    if private.hr_is_working(p_member, g) then
      v_first := coalesce(v_first, g); v_last := g;
      if g between p_bfrom and p_bto then v_n := v_n + 1; end if;
    end if;
  end loop;
  if v_sand and v_first is not null then
    v_n := v_n + (select count(*) from generate_series(v_first, v_last, interval '1 day') x
                   where x::date between p_bfrom and p_bto and not private.hr_is_working(p_member, x::date));
  end if;
  return v_n;
end $$;

create or replace function private.hr_num(p numeric)
returns text language sql immutable set search_path = '' as $$
  select case when p = trunc(p) then trunc(p)::text else trim(trailing '0' from p::text) end
$$;

-- Raises an error when a paid leave would break this person's probation or monthly limit.
-- p_skip is a pending request to leave out of the count (the one being approved).
create or replace function private.hr_leave_check(p_member uuid, p_type text, p_from date, p_to date, p_skip uuid default null)
returns void language plpgsql stable security definer set search_path = '' as $$
declare
  e public.hr_employees;
  v_paid boolean;
  m date; m_end date; v_new numeric; v_have numeric;
begin
  select p.paid into v_paid from public.hr_leave_policies p where p.leave_type = p_type;
  if not coalesce(v_paid, false) or p_type = 'Holiday Swap' then return; end if;
  select * into e from public.hr_employees where member_id = p_member;
  if e.probation_end is not null and p_from <= e.probation_end then
    raise exception 'Only unpaid leave can be taken during probation, which ends on %', to_char(e.probation_end, 'DD Mon YYYY')
      using errcode = '22023';
  end if;
  if e.monthly_leave_limit is null then return; end if;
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

create or replace function public.hr_leave_apply(p_type text, p_from date, p_to date, p_reason text default '')
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_me uuid := private.me(); v_id uuid; v_name text; a uuid;
begin
  if v_me is null then raise exception 'Not signed in' using errcode = '42501'; end if;
  if not exists (select 1 from public.hr_leave_policies p where p.leave_type = p_type and p.can_apply) then
    raise exception 'Choose a leave type you can apply for' using errcode = '22023';
  end if;
  if p_from is null or p_to is null or p_to < p_from then raise exception 'Choose the first and last day of the leave' using errcode = '22023'; end if;
  if p_to - p_from > 60 then raise exception 'Apply for up to 60 days at a time' using errcode = '22023'; end if;
  if exists (select 1 from public.hr_leave_requests r where r.member_id = v_me and r.status = 'Pending'
              and r.start_date <= p_to and r.end_date >= p_from) then
    raise exception 'You already have a pending request for some of these days' using errcode = '22023';
  end if;
  if exists (select 1 from public.leaves l where l.member_id = v_me and l.start_date <= p_to and l.end_date >= p_from) then
    raise exception 'You are already on leave on some of these days' using errcode = '22023';
  end if;
  perform private.hr_leave_check(v_me, p_type, p_from, p_to);
  insert into public.hr_leave_requests (member_id, leave_type, start_date, end_date, reason)
  values (v_me, p_type, p_from, p_to, left(btrim(coalesce(p_reason, '')), 500)) returning id into v_id;
  v_name := private.member_name(v_me);
  for a in select * from private.hr_approvers() loop
    if a <> v_me then
      perform private.hr_notify(a, format('%s applied for %s', v_name, lower(p_type)),
        format('%s to %s', to_char(p_from, 'DD Mon'), to_char(p_to, 'DD Mon YYYY')), '/hr/approvals', 'hr-leave-' || v_id);
    end if;
  end loop;
  perform private.audit('hr_leave_request', v_id, 'applied', jsonb_build_object('type', p_type, 'from', p_from, 'to', p_to));
  return v_id;
end $$;

create or replace function public.hr_leave_decide(p_id uuid, p_approve boolean, p_note text default '')
returns void language plpgsql security definer set search_path = '' as $$
declare r public.hr_leave_requests; v_leave uuid;
begin
  if not (private.hr_is('hr_admin') or private.hr_can_approve()) then
    raise exception 'Only HR or the approver can decide leave' using errcode = '42501';
  end if;
  select * into r from public.hr_leave_requests where id = p_id for update;
  if r.id is null then raise exception 'Leave request not found' using errcode = 'P0002'; end if;
  if r.status <> 'Pending' then raise exception 'This request was already decided' using errcode = '22023'; end if;
  if r.member_id = private.me() and not private.is_admin() then
    raise exception 'Someone else has to decide your own leave' using errcode = '42501';
  end if;
  if p_approve then
    if exists (select 1 from public.leaves l where l.member_id = r.member_id and l.start_date <= r.end_date and l.end_date >= r.start_date) then
      raise exception 'This person is already on leave on some of these days' using errcode = '22023';
    end if;
    perform private.hr_leave_check(r.member_id, r.leave_type, r.start_date, r.end_date, r.id);
    execute 'insert into public.leaves (member_id, leave_type, start_date, end_date, note, created_by)
             values ($1, $2::public.leave_type, $3, $4, $5, $6) returning id'
      into v_leave using r.member_id, r.leave_type, r.start_date, r.end_date, left(r.reason, 500), private.me();
  end if;
  update public.hr_leave_requests
     set status = case when p_approve then 'Approved' else 'Rejected' end, decided_by = private.me(), decided_at = now(),
         decision_note = left(btrim(coalesce(p_note, '')), 500), leave_id = v_leave
   where id = p_id;
  perform private.hr_notify(r.member_id,
    format('Your %s was %s', lower(r.leave_type), case when p_approve then 'approved' else 'not approved' end),
    format('%s to %s%s', to_char(r.start_date, 'DD Mon'), to_char(r.end_date, 'DD Mon YYYY'),
           case when btrim(coalesce(p_note, '')) <> '' then '. ' || btrim(p_note) else '' end),
    '/my-hr', 'hr-leave-decided-' || p_id);
  perform private.audit('hr_leave_request', p_id, case when p_approve then 'approved' else 'rejected' end, jsonb_build_object('note', p_note));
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

create or replace function public.hr_reminders_refresh()
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := private.me();
  v_today date := private.hr_today();
  d record; c record; a uuid; pb record;
begin
  if v_me is null then return; end if;
  for d in select * from private.attendance_days(v_today - 1, v_today, v_me) loop
    if d.login_status = 'Late' then
      perform private.hr_notify_self(v_me, format('You signed in %s min late on %s', d.minutes_late, to_char(d.work_date, 'DD Mon')),
        'Late marks are counted in your attendance.', '/attendance', 'hr-late-' || d.work_date);
    elsif d.work_date < v_today and d.day_type = 'Working Day' and d.first_login is null and not d.exempt then
      perform private.hr_notify_self(v_me, format('No sign-in recorded on %s', to_char(d.work_date, 'DD Mon')),
        'If you were working, request a correction on the Attendance page.', '/attendance', 'hr-missing-' || d.work_date);
    end if;
  end loop;
  if private.hr_is('hr_admin') then
    for pb in select e.member_id, e.probation_end from public.hr_employees e join public.members mm on mm.id = e.member_id and mm.is_active
               where e.probation_end between v_today and v_today + 7 loop
      perform private.hr_notify_self(v_me, format('Probation ends on %s: %s', to_char(pb.probation_end, 'DD Mon'), private.member_name(pb.member_id)),
        'Decide whether to confirm them, and set any new leave rules on their page.', '/hr/employees/' || pb.member_id,
        'hr-probation-' || pb.member_id || '-' || pb.probation_end);
    end loop;
  end if;
  if private.hr_can_approve() then
    perform private.hr_half_day_sync(v_today - 7, v_today);
    for c in select ac.id, ac.member_id, ac.work_date from public.attendance_corrections ac
              where ac.status = 'Pending' and ac.created_at > now() - interval '14 days' loop
      perform private.hr_notify_self(v_me, format('Attendance correction to review: %s, %s', private.member_name(c.member_id), to_char(c.work_date, 'DD Mon')),
        '', '/attendance/exceptions', 'hr-corr-' || c.id);
    end loop;
  end if;
end $$;

-- One person-month of pay. Each day is paid at the salary in force that day.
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
  -- Salary changes inside the month: each day at the salary in force that day.
  s_g public.hr_salary_structures; v_n int; v_d date; v_rate numeric;
  a_basic numeric; a_hra numeric; a_special numeric; a_other numeric; v_gross_avg numeric;
  r_absent numeric; r_unpaid numeric; r_half numeric;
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

    r_absent := 0; r_unpaid := 0; r_half := 0;
    v_days := '[]'::jsonb; v_seen := '{}';
    for h in select * from private.hr_days(v_from, v_to, m.id) order by work_date loop
      v_seen := v_seen || h.work_date;
      v_st := null;
      s_g := private.hr_structure_for(m.id, h.work_date);
      v_rate := coalesce(s_g.basic_paise + s_g.hra_paise + s_g.special_paise + s_g.other_allow_paise, 0) / v_divisor;
      if h.kind = 'half' then
        select r.status into v_st from public.hr_half_day_reviews r where r.member_id = m.id and r.work_date = h.work_date;
        if v_st = 'Approved' then c_half_approved := c_half_approved + 1; c_present := c_present + 1;
        elsif v_st = 'Rejected' then c_half := c_half + 1; r_half := r_half + 0.5 * v_rate;
        else c_half_pending := c_half_pending + 1; r_half := r_half + 0.5 * v_rate; end if;
      elsif h.kind = 'present' then c_present := c_present + 1;
      elsif h.kind = 'exempt' then c_exempt := c_exempt + 1;
      elsif h.kind = 'absent' then
        c_absent := c_absent + 1; r_absent := r_absent + v_rate;
        if h.rule = 'short' then c_short_absent := c_short_absent + 1; end if;
      elsif h.kind = 'unpaid_leave' then
        if h.rule = 'sandwich' or private.hr_is_working(m.id, h.work_date) then
          c_unpaid_leave := c_unpaid_leave + 1; r_unpaid := r_unpaid + v_rate;
        end if;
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

    v_late_units := case when s.late_marks_per_half_day is not null then floor(c_late::numeric / s.late_marks_per_half_day) * 0.5 else 0 end;
    v_unpaid := c_absent + c_unpaid_leave + 0.5 * (c_half + c_half_pending) + v_late_units;
    v_paid := greatest(0, v_eligible - v_unpaid);
    v_pr := least(1, v_eligible / v_divisor);
    v_paid_ratio := least(1, v_paid / v_divisor);

    v_gross_fixed := st.basic_paise + st.hra_paise + st.special_paise + st.other_allow_paise;
    v_day_rate := v_gross_fixed / v_divisor;
    -- Average of each part over the days employed (on the divisor's basis), each day at its own salary.
    a_basic := 0; a_hra := 0; a_special := 0; a_other := 0; v_n := 0;
    for v_d in select x::date from generate_series(v_from, v_to, interval '1 day') x loop
      continue when s.salary_divisor = 'working' and not private.hr_is_working(m.id, v_d, true);
      s_g := private.hr_structure_for(m.id, v_d);
      v_n := v_n + 1;
      a_basic := a_basic + coalesce(s_g.basic_paise, 0); a_hra := a_hra + coalesce(s_g.hra_paise, 0);
      a_special := a_special + coalesce(s_g.special_paise, 0); a_other := a_other + coalesce(s_g.other_allow_paise, 0);
    end loop;
    if v_n = 0 then
      a_basic := st.basic_paise; a_hra := st.hra_paise; a_special := st.special_paise; a_other := st.other_allow_paise;
    else
      a_basic := a_basic / v_n; a_hra := a_hra / v_n; a_special := a_special / v_n; a_other := a_other / v_n;
    end if;
    v_gross_avg := a_basic + a_hra + a_special + a_other;
    e_basic := round(a_basic * v_pr); e_hra := round(a_hra * v_pr);
    e_special := round(a_special * v_pr); e_other := round(a_other * v_pr);

    select coalesce(sum(a.amount_paise) filter (where a.kind = 'incentive'), 0),
           coalesce(sum(a.amount_paise) filter (where a.kind = 'deduction'), 0),
           coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'kind', a.kind, 'label', a.label, 'amount_paise', a.amount_paise)
                              order by a.created_at), '[]'::jsonb)
      into v_incent, d_adj, v_adj
      from public.hr_payroll_adjustments a
     where a.month = v_start and a.member_id = m.id and a.voided_at is null;
    v_gross := e_basic + e_hra + e_special + e_other + v_incent;

    d_absent := round(r_absent);
    d_unpaid := round(r_unpaid);
    d_half := round(r_half);
    d_late := round(v_gross_avg / v_divisor * v_late_units);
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
    d_pf := case when st.pf_applies then round(0.12 * least(a_basic * v_paid_ratio, 1500000)) else 0 end;
    d_esi := case when st.esi_applies and v_gross_fixed <= 2100000 then ceil(0.0075 * (v_gross_avg * v_paid_ratio + v_incent)) else 0 end;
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

revoke execute on all functions in schema private from public, anon;
grant execute on all functions in schema private to authenticated;
