-- HR & Payroll Centre: employee HR profiles, salary structures, HR roles and settings, half-day approvals,
-- leave applications and balances, monthly payroll runs (draft -> finalised, versioned corrections) and
-- salary slips with self-service.
--
-- Safe for a live database: this migration only ADDS tables, columns, functions and one notification kind.
-- It changes two existing functions (decide_attendance_flags, review_attendance_flag) only to send half days
-- to the attendance approver once one is named in HR settings; with no approver named they behave as before.
-- No existing row is changed or deleted.
--
-- Money is stored in paise (bigint). Salary tables have no direct API access: every read and write goes
-- through the functions below, which check the HR role first.

-- ---------------------------------------------------------------------------
-- 0. Notifications: an "hr" kind and a link to open.
-- ---------------------------------------------------------------------------
alter table public.notifications add column if not exists link text check (link is null or (link like '/%' and length(link) <= 200));
alter table public.notifications drop constraint if exists notifications_kind_check,
  add constraint notifications_kind_check check (kind in
    ('assigned', 'review_requested', 'changes_requested', 'approved', 'forwarded', 'feedback',
     'completed', 'closed', 'reopened', 'due_soon', 'overdue', 'review_waiting', 'hr'));

create or replace function private.hr_notify(p_member uuid, p_title text, p_body text, p_link text, p_key text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_member is null then return; end if;
  if not exists (select 1 from public.members m where m.id = p_member and m.is_active) then return; end if;
  insert into public.notifications (member_id, kind, task_id, actor_id, title, body, dedupe_key, link)
  values (p_member, 'hr', null, private.member_for_user(), left(p_title, 300), left(coalesce(p_body, ''), 1000), p_key, p_link)
  on conflict (member_id, dedupe_key) where dedupe_key is not null do nothing;
end $$;

-- ---------------------------------------------------------------------------
-- 1. Settings and roles
-- ---------------------------------------------------------------------------
create table if not exists public.hr_settings (
  id boolean primary key default true check (id),
  salary_divisor text not null default 'calendar' check (salary_divisor in ('calendar', 'working', 'fixed')),
  fixed_divisor int not null default 30 check (fixed_divisor between 20 and 31),
  late_marks_per_half_day int check (late_marks_per_half_day is null or late_marks_per_half_day between 1 and 31),
  -- Sign-out grace: leaving up to this many minutes early is still a full day; more is a half day.
  half_day_early_minutes int default 30 check (half_day_early_minutes is null or half_day_early_minutes between 1 and 600),
  half_day_late_minutes int check (half_day_late_minutes is null or half_day_late_minutes between 1 and 600),
  full_day_min_minutes int check (full_day_min_minutes is null or full_day_min_minutes between 1 and 1440),
  half_day_min_minutes int check (half_day_min_minutes is null or half_day_min_minutes between 1 and 1440),
  half_days_count_from date not null default date '2026-12-28',
  cutoff_day int not null default 3 check (cutoff_day between 1 and 28),
  payout_day int not null default 7 check (payout_day between 1 and 28),
  attendance_approver uuid references public.members (id) on delete set null,
  auto_publish_slips boolean not null default false,
  email_slips boolean not null default false,
  slip_hide text[] not null default '{}',
  company_address text not null default '' check (length(company_address) <= 300),
  updated_by uuid references public.members (id) on delete set null,
  updated_at timestamptz not null default now()
);
insert into public.hr_settings (id) values (true) on conflict (id) do nothing;

create table if not exists public.hr_roles (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references public.members (id) on delete cascade,
  role text not null check (role in ('hr_admin', 'approver', 'payroll')),
  granted_by uuid references public.members (id) on delete set null,
  granted_at timestamptz not null default now(),
  revoked_by uuid references public.members (id) on delete set null,
  revoked_at timestamptz
);
create unique index if not exists hr_roles_active on public.hr_roles (member_id, role) where revoked_at is null;

-- The Super Admin holds every HR role. An HR Administrator holds every HR role too.
create or replace function private.hr_is(p_role text)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.is_admin()
      or exists (select 1 from public.hr_roles r
                  join public.members m on m.id = r.member_id and m.is_active
                 where r.member_id = private.me() and r.revoked_at is null and r.role in (p_role, 'hr_admin'))
$$;

create or replace function private.hr_can_approve()
returns boolean language sql stable security definer set search_path = '' as $$
  select private.hr_is('approver') or coalesce((select s.attendance_approver from public.hr_settings s) = private.me(), false)
$$;

-- Who is told about a new half day or leave request: the named approver, else every approver.
create or replace function private.hr_approvers()
returns setof uuid language sql stable security definer set search_path = '' as $$
  with named as (select s.attendance_approver as id from public.hr_settings s where s.attendance_approver is not null)
  select id from named
  union
  select m.id from public.members m
   where not exists (select 1 from named) and m.is_active
     and (m.access_role = 'admin'
          or exists (select 1 from public.hr_roles r where r.member_id = m.id and r.revoked_at is null and r.role in ('approver', 'hr_admin')))
$$;

create or replace function private.hr_payroll_people()
returns setof uuid language sql stable security definer set search_path = '' as $$
  select m.id from public.members m
   where m.is_active
     and (m.access_role = 'admin'
          or exists (select 1 from public.hr_roles r where r.member_id = m.id and r.revoked_at is null and r.role in ('payroll', 'hr_admin')))
$$;

create or replace function public.hr_access()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'hr_admin', private.hr_is('hr_admin'),
    'payroll', private.hr_is('payroll'),
    'approver', private.hr_can_approve(),
    'any', private.hr_is('hr_admin') or private.hr_is('payroll') or private.hr_can_approve())
$$;

create or replace function public.hr_roles_list()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.hr_is('hr_admin') then raise exception 'Only HR can see HR roles' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('member_id', m.id, 'name', m.name, 'access_role', m.access_role,
                    'roles', coalesce((select jsonb_agg(r.role order by r.role) from public.hr_roles r
                                        where r.member_id = m.id and r.revoked_at is null), '[]'::jsonb))
                    order by m.name)
                     from public.members m where m.is_active), '[]'::jsonb);
end $$;

-- Only the Super Admin gives or takes HR roles, because they open salary data.
create or replace function public.hr_set_roles(p_member uuid, p_roles text[])
returns void language plpgsql security definer set search_path = '' as $$
declare v_roles text[] := coalesce(p_roles, '{}');
begin
  if not private.is_admin() then raise exception 'Only the Super Admin can give HR roles' using errcode = '42501'; end if;
  if exists (select 1 from unnest(v_roles) x where x not in ('hr_admin', 'approver', 'payroll')) then
    raise exception 'Unknown HR role' using errcode = '22023';
  end if;
  if not exists (select 1 from public.members m where m.id = p_member and m.is_active) then
    raise exception 'Person not found' using errcode = 'P0002';
  end if;
  update public.hr_roles set revoked_at = now(), revoked_by = private.me()
   where member_id = p_member and revoked_at is null and role <> all (v_roles);
  insert into public.hr_roles (member_id, role, granted_by)
  select p_member, x, private.me() from unnest(v_roles) x
   where not exists (select 1 from public.hr_roles r where r.member_id = p_member and r.role = x and r.revoked_at is null);
  perform private.audit('hr_roles', p_member, 'roles_set', jsonb_build_object('roles', to_jsonb(v_roles)));
end $$;

create or replace function public.hr_settings_get()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v jsonb;
begin
  if private.me() is null then raise exception 'Not signed in' using errcode = '42501'; end if;
  select to_jsonb(s) - 'updated_by' into v from public.hr_settings s;
  v := v || jsonb_build_object('approver_name', (select m.name from public.members m
                                                   join public.hr_settings s on s.attendance_approver = m.id));
  -- Everyone can read the attendance rules; only HR sees the rest.
  if not private.hr_is('hr_admin') then
    v := jsonb_build_object(
      'half_day_early_minutes', v->'half_day_early_minutes', 'half_day_late_minutes', v->'half_day_late_minutes',
      'full_day_min_minutes', v->'full_day_min_minutes', 'half_day_min_minutes', v->'half_day_min_minutes',
      'half_days_count_from', v->'half_days_count_from', 'approver_name', v->'approver_name');
  end if;
  return v;
end $$;

create or replace function public.hr_settings_save(p jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  o public.hr_settings;
  n public.hr_settings;
  v_approver uuid := nullif(p->>'attendance_approver', '')::uuid;
begin
  if not private.hr_is('hr_admin') then raise exception 'Only HR can change HR settings' using errcode = '42501'; end if;
  if v_approver is not null and not exists (select 1 from public.members m where m.id = v_approver and m.is_active) then
    raise exception 'The approver must be an active person' using errcode = '22023';
  end if;
  select * into o from public.hr_settings;
  update public.hr_settings set
    salary_divisor = coalesce(p->>'salary_divisor', salary_divisor),
    fixed_divisor = coalesce((p->>'fixed_divisor')::int, fixed_divisor),
    late_marks_per_half_day = case when p ? 'late_marks_per_half_day' then nullif(p->>'late_marks_per_half_day', '')::int else late_marks_per_half_day end,
    half_day_early_minutes = case when p ? 'half_day_early_minutes' then nullif(p->>'half_day_early_minutes', '')::int else half_day_early_minutes end,
    half_day_late_minutes = case when p ? 'half_day_late_minutes' then nullif(p->>'half_day_late_minutes', '')::int else half_day_late_minutes end,
    full_day_min_minutes = case when p ? 'full_day_min_minutes' then nullif(p->>'full_day_min_minutes', '')::int else full_day_min_minutes end,
    half_day_min_minutes = case when p ? 'half_day_min_minutes' then nullif(p->>'half_day_min_minutes', '')::int else half_day_min_minutes end,
    half_days_count_from = coalesce((p->>'half_days_count_from')::date, half_days_count_from),
    cutoff_day = coalesce((p->>'cutoff_day')::int, cutoff_day),
    payout_day = coalesce((p->>'payout_day')::int, payout_day),
    attendance_approver = case when p ? 'attendance_approver' then v_approver else attendance_approver end,
    auto_publish_slips = coalesce((p->>'auto_publish_slips')::boolean, auto_publish_slips),
    email_slips = coalesce((p->>'email_slips')::boolean, email_slips),
    slip_hide = case when p ? 'slip_hide' then array(select jsonb_array_elements_text(p->'slip_hide')) else slip_hide end,
    company_address = coalesce(left(btrim(p->>'company_address'), 300), company_address),
    updated_by = private.me(), updated_at = now()
  returning * into n;
  perform private.audit('hr_settings', null, 'saved', jsonb_build_object('before', to_jsonb(o), 'after', to_jsonb(n)));
end $$;

-- ---------------------------------------------------------------------------
-- 2. Employee HR profile and salary structure (one employee record: public.members)
-- ---------------------------------------------------------------------------
create table if not exists public.hr_employees (
  member_id uuid primary key references public.members (id) on delete cascade,
  employee_code text unique check (employee_code is null or length(btrim(employee_code)) between 1 and 30),
  department text not null default '' check (length(department) <= 80),
  designation text not null default '' check (length(designation) <= 120),
  date_of_joining date,
  date_of_leaving date,
  work_location text not null default '' check (length(work_location) <= 120),
  updated_by uuid references public.members (id) on delete set null,
  updated_at timestamptz not null default now(),
  check (date_of_leaving is null or date_of_joining is null or date_of_leaving >= date_of_joining)
);

create table if not exists public.hr_salary_structures (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references public.members (id) on delete cascade,
  effective_from date not null,
  ctc_annual_paise bigint not null default 0 check (ctc_annual_paise >= 0),
  basic_paise bigint not null default 0 check (basic_paise >= 0),
  hra_paise bigint not null default 0 check (hra_paise >= 0),
  special_paise bigint not null default 0 check (special_paise >= 0),
  other_allow_paise bigint not null default 0 check (other_allow_paise >= 0),
  variable_paise bigint not null default 0 check (variable_paise >= 0),
  pf_applies boolean not null default false,
  esi_applies boolean not null default false,
  pt_paise bigint not null default 0 check (pt_paise >= 0),
  tds_paise bigint not null default 0 check (tds_paise >= 0),
  other_ded_paise bigint not null default 0 check (other_ded_paise >= 0),
  other_ded_label text not null default '' check (length(other_ded_label) <= 80),
  note text not null default '' check (length(note) <= 500),
  created_by uuid references public.members (id) on delete set null,
  created_at timestamptz not null default now(),
  voided_by uuid references public.members (id) on delete set null,
  voided_at timestamptz,
  check (basic_paise + hra_paise + special_paise + other_allow_paise > 0)
);
create unique index if not exists hr_salary_one_per_date on public.hr_salary_structures (member_id, effective_from) where voided_at is null;

create or replace function private.hr_structure_for(p_member uuid, p_date date)
returns public.hr_salary_structures language sql stable security definer set search_path = '' as $$
  select s.* from public.hr_salary_structures s
   where s.member_id = p_member and s.voided_at is null and s.effective_from <= p_date
   order by s.effective_from desc limit 1
$$;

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
      'has_salary', exists (select 1 from public.hr_salary_structures s where s.member_id = m.id and s.voided_at is null))
      order by m.is_active desc, m.name)
      from public.members m left join public.hr_employees e on e.member_id = m.id), '[]'::jsonb);
end $$;

create or replace function public.hr_employee_save(p_member uuid, p jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare o jsonb; v_reports uuid;
begin
  if not private.hr_is('hr_admin') then raise exception 'Only HR can change employee profiles' using errcode = '42501'; end if;
  if not exists (select 1 from public.members m where m.id = p_member) then raise exception 'Person not found' using errcode = 'P0002'; end if;
  select to_jsonb(e) into o from public.hr_employees e where e.member_id = p_member;
  insert into public.hr_employees (member_id, employee_code, department, designation, date_of_joining, date_of_leaving, work_location, updated_by)
  values (p_member, nullif(btrim(p->>'employee_code'), ''), left(btrim(coalesce(p->>'department', '')), 80),
          left(btrim(coalesce(p->>'designation', '')), 120), nullif(p->>'date_of_joining', '')::date,
          nullif(p->>'date_of_leaving', '')::date, left(btrim(coalesce(p->>'work_location', '')), 120), private.me())
  on conflict (member_id) do update set
    employee_code = excluded.employee_code, department = excluded.department, designation = excluded.designation,
    date_of_joining = excluded.date_of_joining, date_of_leaving = excluded.date_of_leaving,
    work_location = excluded.work_location, updated_by = excluded.updated_by, updated_at = now();
  if p ? 'reports_to' then
    v_reports := nullif(p->>'reports_to', '')::uuid;
    if v_reports = p_member then raise exception 'Someone cannot report to themselves' using errcode = '22023'; end if;
    update public.members set reports_to = v_reports, updated_at = now() where id = p_member and reports_to is distinct from v_reports;
  end if;
  perform private.audit('hr_employee', p_member, 'profile_saved', jsonb_build_object('before', o, 'after', p));
end $$;

create or replace function public.hr_salary_save(p_member uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_from date := (p->>'effective_from')::date;
begin
  if not (private.hr_is('hr_admin') or private.hr_is('payroll')) then
    raise exception 'Only HR or payroll can change salaries' using errcode = '42501';
  end if;
  if v_from is null then raise exception 'Choose the date this salary starts from' using errcode = '22023'; end if;
  if exists (select 1 from public.hr_payroll_runs r where r.status = 'Finalised' and r.month >= date_trunc('month', v_from)::date)
     and not private.hr_is('hr_admin') then
    raise exception 'That month''s payroll is finalised. Ask HR to reopen it first.' using errcode = '42501';
  end if;
  -- A new structure on the same date replaces the old one (kept, voided).
  update public.hr_salary_structures set voided_at = now(), voided_by = private.me()
   where member_id = p_member and effective_from = v_from and voided_at is null;
  insert into public.hr_salary_structures (member_id, effective_from, ctc_annual_paise, basic_paise, hra_paise, special_paise,
    other_allow_paise, variable_paise, pf_applies, esi_applies, pt_paise, tds_paise, other_ded_paise, other_ded_label, note, created_by)
  values (p_member, v_from, coalesce((p->>'ctc_annual_paise')::bigint, 0), coalesce((p->>'basic_paise')::bigint, 0),
    coalesce((p->>'hra_paise')::bigint, 0), coalesce((p->>'special_paise')::bigint, 0), coalesce((p->>'other_allow_paise')::bigint, 0),
    coalesce((p->>'variable_paise')::bigint, 0), coalesce((p->>'pf_applies')::boolean, false), coalesce((p->>'esi_applies')::boolean, false),
    coalesce((p->>'pt_paise')::bigint, 0), coalesce((p->>'tds_paise')::bigint, 0), coalesce((p->>'other_ded_paise')::bigint, 0),
    left(btrim(coalesce(p->>'other_ded_label', '')), 80), left(btrim(coalesce(p->>'note', '')), 500), private.me())
  returning id into v_id;
  -- Salary figures are never written to the audit log, only that a change was made and by whom.
  perform private.audit('hr_salary', p_member, 'salary_saved', jsonb_build_object('structure', v_id, 'effective_from', v_from));
  return v_id;
end $$;

create or replace function public.hr_salary_void(p_id uuid, p_note text default '')
returns void language plpgsql security definer set search_path = '' as $$
declare v_member uuid;
begin
  if not private.hr_is('hr_admin') then raise exception 'Only HR can remove a salary entry' using errcode = '42501'; end if;
  update public.hr_salary_structures set voided_at = now(), voided_by = private.me()
   where id = p_id and voided_at is null returning member_id into v_member;
  if v_member is null then raise exception 'Salary entry not found' using errcode = 'P0002'; end if;
  perform private.audit('hr_salary', v_member, 'salary_removed', jsonb_build_object('structure', p_id, 'note', p_note));
end $$;

-- ---------------------------------------------------------------------------
-- 3. Leave policies, applications and balances
-- ---------------------------------------------------------------------------
alter type public.leave_type add value if not exists 'Unpaid Leave';

create table if not exists public.hr_leave_policies (
  leave_type text primary key check (leave_type in ('Annual Leave', 'Sick Leave', 'Casual Leave', 'Holiday Swap', 'Other', 'Unpaid Leave')),
  paid boolean not null default true,
  yearly_days numeric(5, 1) check (yearly_days is null or yearly_days between 0 and 366),
  can_apply boolean not null default true,
  updated_at timestamptz not null default now()
);
insert into public.hr_leave_policies (leave_type, paid, yearly_days, can_apply) values
  ('Annual Leave', true, 12, true), ('Sick Leave', true, 6, true), ('Casual Leave', true, 6, true),
  ('Holiday Swap', true, null, false), ('Other', true, null, false), ('Unpaid Leave', false, null, true)
on conflict (leave_type) do nothing;

create table if not exists public.hr_leave_requests (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references public.members (id) on delete cascade,
  leave_type text not null references public.hr_leave_policies (leave_type),
  start_date date not null,
  end_date date not null,
  reason text not null default '' check (length(reason) <= 500),
  status text not null default 'Pending' check (status in ('Pending', 'Approved', 'Rejected', 'Cancelled')),
  decided_by uuid references public.members (id) on delete set null,
  decided_at timestamptz,
  decision_note text not null default '' check (length(decision_note) <= 500),
  leave_id uuid references public.leaves (id) on delete set null,
  created_at timestamptz not null default now(),
  check (end_date >= start_date and end_date - start_date <= 60)
);
create index if not exists hr_leave_requests_member on public.hr_leave_requests (member_id, start_date);

-- A scheduled working day for this person (holidays count only when p_with_holidays).
create or replace function private.hr_is_working(p_member uuid, p_date date, p_with_holidays boolean default false)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare pk record;
begin
  select * into pk from private.schedule_pick(p_member, p_date);
  if (pk.sched).id is null then
    return extract(isodow from p_date) <> 7 and (p_with_holidays or private.holiday_for(p_member, p_date) is null);
  end if;
  return extract(isodow from p_date)::smallint = any ((pk.sched).working_days)
     and (p_with_holidays or private.holiday_for(p_member, p_date) is null);
end $$;

-- Working days a leave takes, inside one calendar year.
create or replace function private.hr_leave_days(p_member uuid, p_from date, p_to date, p_year int)
returns numeric language sql stable security definer set search_path = '' as $$
  select count(*)::numeric from generate_series(greatest(p_from, make_date(p_year, 1, 1)), least(p_to, make_date(p_year, 12, 31)), interval '1 day') g
   where private.hr_is_working(p_member, g::date)
$$;

create or replace function public.hr_leave_balances(p_member uuid default null, p_year int default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_member uuid := coalesce(p_member, private.me());
  v_year int := coalesce(p_year, extract(year from current_date)::int);
begin
  if v_member is distinct from private.me() and not (private.hr_is('hr_admin') or private.hr_can_approve() or private.hr_is('payroll')) then
    raise exception 'You can only see your own leave balance' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('leave_type', p.leave_type, 'paid', p.paid, 'can_apply', p.can_apply,
             'allowed', p.yearly_days, 'used', u.used, 'pending', pe.pending,
             'left', case when p.yearly_days is null then null else p.yearly_days - u.used end)
             order by p.paid desc, p.leave_type)
      from public.hr_leave_policies p
      cross join lateral (select coalesce(sum(private.hr_leave_days(v_member, l.start_date, l.end_date, v_year)), 0) as used
                            from public.leaves l
                           where l.member_id = v_member and l.leave_type::text = p.leave_type
                             and l.start_date <= make_date(v_year, 12, 31) and l.end_date >= make_date(v_year, 1, 1)) u
      cross join lateral (select coalesce(sum(private.hr_leave_days(v_member, r.start_date, r.end_date, v_year)), 0) as pending
                            from public.hr_leave_requests r
                           where r.member_id = v_member and r.leave_type = p.leave_type and r.status = 'Pending') pe
     where p.can_apply or u.used > 0), '[]'::jsonb);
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

create or replace function public.hr_leave_cancel(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.hr_leave_requests set status = 'Cancelled', decided_at = now(), decided_by = private.me()
   where id = p_id and member_id = private.me() and status = 'Pending';
  if not found then raise exception 'Only your own pending request can be cancelled' using errcode = '42501'; end if;
  perform private.audit('hr_leave_request', p_id, 'cancelled', '{}'::jsonb);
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

create or replace function public.hr_leave_requests_list(p_status text default null, p_member uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_all boolean := private.hr_is('hr_admin') or private.hr_can_approve();
begin
  if private.me() is null then raise exception 'Not signed in' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', r.id, 'member_id', r.member_id, 'name', m.name, 'leave_type', r.leave_type,
             'paid', p.paid, 'start_date', r.start_date, 'end_date', r.end_date,
             'days', private.hr_leave_days(r.member_id, r.start_date, r.end_date, extract(year from r.start_date)::int)
                     + case when extract(year from r.end_date) <> extract(year from r.start_date)
                            then private.hr_leave_days(r.member_id, r.start_date, r.end_date, extract(year from r.end_date)::int) else 0 end,
             'reason', r.reason, 'status', r.status, 'decision_note', r.decision_note,
             'decided_by_name', (select d.name from public.members d where d.id = r.decided_by), 'decided_at', r.decided_at,
             'created_at', r.created_at)
             order by (r.status = 'Pending') desc, r.start_date desc)
      from public.hr_leave_requests r join public.members m on m.id = r.member_id
      join public.hr_leave_policies p on p.leave_type = r.leave_type
     where (v_all or r.member_id = private.me())
       and (p_status is null or r.status = p_status)
       and (p_member is null or r.member_id = p_member)), '[]'::jsonb);
end $$;

-- The leave types and their rules (every signed-in person can read them, to apply for leave).
create or replace function public.hr_leave_policies()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if private.me() is null then raise exception 'Not signed in' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('leave_type', p.leave_type, 'paid', p.paid, 'yearly_days', p.yearly_days,
                    'can_apply', p.can_apply) order by p.paid desc, p.leave_type) from public.hr_leave_policies p), '[]'::jsonb);
end $$;

create or replace function public.hr_leave_policy_save(p_type text, p_paid boolean, p_yearly numeric, p_can_apply boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.hr_is('hr_admin') then raise exception 'Only HR can change leave policies' using errcode = '42501'; end if;
  update public.hr_leave_policies set paid = p_paid, yearly_days = p_yearly, can_apply = p_can_apply, updated_at = now()
   where leave_type = p_type;
  if not found then raise exception 'Unknown leave type' using errcode = 'P0002'; end if;
  perform private.audit('hr_leave_policy', null, 'saved', jsonb_build_object('type', p_type, 'paid', p_paid, 'yearly', p_yearly, 'can_apply', p_can_apply));
end $$;

-- ---------------------------------------------------------------------------
-- 4. Half-day approvals
-- ---------------------------------------------------------------------------
create table if not exists public.hr_half_day_reviews (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references public.members (id) on delete cascade,
  work_date date not null,
  rule text not null check (rule in ('early', 'late', 'short')),
  minutes int,
  status text not null default 'Pending' check (status in ('Pending', 'Clarification', 'Approved', 'Rejected')),
  flag_id uuid references public.attendance_flags (id) on delete set null,
  question text not null default '' check (length(question) <= 500),
  employee_reply text not null default '' check (length(employee_reply) <= 1000),
  decided_by uuid references public.members (id) on delete set null,
  decided_at timestamptz,
  note text not null default '' check (length(note) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (member_id, work_date)
);


-- What each person-day counts as for pay, from attendance and the HR rules.
-- kind: present | half | absent | paid_leave | unpaid_leave | holiday | weekly_off | exempt | upcoming | no_schedule
-- rule (for half / absent from short hours): early | late | short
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
begin
  select * into s from public.hr_settings;
  for d in select * from private.attendance_days(p_from, p_to, p_member) loop
    member_id := d.member_id; work_date := d.work_date; rule := null; minutes := null; late := false;
    missing_logout := false; worked_minutes := d.worked_minutes; leave_type := d.leave_type;
    first_login := d.first_login; last_logout := d.last_logout; open_session := coalesce(d.open_session, false);
    if d.day_type = 'On Leave' then
      select p.paid into v_paid from public.hr_leave_policies p where p.leave_type = d.leave_type;
      kind := case when coalesce(v_paid, true) then 'paid_leave' else 'unpaid_leave' end;
    elsif d.day_type = 'Holiday' then kind := 'holiday';
    elsif d.day_type = 'Weekly Off' then kind := 'weekly_off';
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

-- Make a review for every possible half day in the range. A decision already made on the matching
-- attendance exception is taken over; a pending review that no longer applies (e.g. after a correction) goes away.
create or replace function private.hr_half_day_sync(p_from date, p_to date, p_member uuid default null)
returns int language plpgsql security definer set search_path = '' as $$
declare
  x record;
  v_flag public.attendance_flags;
  v_status text;
  v_id uuid;
  v_new int := 0;
  a uuid;
begin
  for x in select * from private.hr_days(p_from, p_to, p_member) h where h.kind = 'half' loop
    v_flag := null;
    select f.* into v_flag from public.attendance_flags f
     where f.member_id = x.member_id and f.work_date = x.work_date
       and f.flag_type = case x.rule when 'early' then 'Early Logout' when 'late' then 'Late Login' else '-' end;
    v_status := case when v_flag.decision in ('Approved', 'Waived') then 'Approved'
                     when v_flag.decision = 'Rejected' then 'Rejected' else 'Pending' end;
    v_id := null;
    insert into public.hr_half_day_reviews (member_id, work_date, rule, minutes, status, flag_id, employee_reply,
                                            decided_by, decided_at, note)
    values (x.member_id, x.work_date, x.rule, x.minutes, v_status, v_flag.id, coalesce(v_flag.employee_explanation, ''),
            case when v_status <> 'Pending' then v_flag.reviewed_by end,
            case when v_status <> 'Pending' then v_flag.reviewed_at end,
            case when v_status <> 'Pending' then coalesce(v_flag.review_note, '') else '' end)
    on conflict (member_id, work_date) do nothing
    returning id into v_id;
    if v_id is not null and v_status = 'Pending' then
      v_new := v_new + 1;
      for a in select * from private.hr_approvers() loop
        if a <> x.member_id then
          perform private.hr_notify(a, format('Half day to review: %s, %s', private.member_name(x.member_id), to_char(x.work_date, 'DD Mon')),
            case x.rule when 'early' then format('Signed out %s min before the end of the day', x.minutes)
                        when 'late' then format('Signed in %s min late', x.minutes)
                        else format('Worked %s h %s min', x.minutes / 60, x.minutes % 60) end,
            '/hr/approvals', 'hr-half-' || v_id);
        end if;
      end loop;
    elsif v_id is null then
      -- Existing review: keep rule and minutes current; take over a decision made on the exception.
      update public.hr_half_day_reviews r
         set rule = x.rule, minutes = x.minutes, flag_id = coalesce(r.flag_id, v_flag.id),
             employee_reply = case when r.employee_reply = '' then coalesce(v_flag.employee_explanation, '') else r.employee_reply end,
             status = case when r.status in ('Pending', 'Clarification') and v_status <> 'Pending' then v_status else r.status end,
             decided_by = case when r.status in ('Pending', 'Clarification') and v_status <> 'Pending' then v_flag.reviewed_by else r.decided_by end,
             decided_at = case when r.status in ('Pending', 'Clarification') and v_status <> 'Pending' then v_flag.reviewed_at else r.decided_at end,
             updated_at = now()
       where r.member_id = x.member_id and r.work_date = x.work_date
         and ((r.rule, r.minutes) is distinct from (x.rule, x.minutes)
              or (r.status in ('Pending', 'Clarification') and v_status <> 'Pending')
              or (r.flag_id is null and v_flag.id is not null));
    end if;
  end loop;
  delete from public.hr_half_day_reviews r
   where r.work_date between p_from and p_to and (p_member is null or r.member_id = p_member)
     and r.status = 'Pending' and r.decided_at is null and r.question = ''
     and not exists (select 1 from private.hr_days(r.work_date, r.work_date, r.member_id) h where h.kind = 'half');
  return v_new;
end $$;

create or replace function public.hr_half_days(p_from date, p_to date, p_status text default null, p_member uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_all boolean := private.hr_can_approve() or private.hr_is('hr_admin');
begin
  if private.me() is null then raise exception 'Not signed in' using errcode = '42501'; end if;
  if not v_all and p_member is distinct from private.me() then p_member := private.me(); end if;
  perform private.hr_half_day_sync(p_from, p_to, p_member);
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', r.id, 'member_id', r.member_id, 'name', m.name, 'work_date', r.work_date,
             'rule', r.rule, 'minutes', r.minutes, 'status', r.status, 'question', r.question, 'employee_reply', r.employee_reply,
             'note', r.note, 'decided_by_name', (select d.name from public.members d where d.id = r.decided_by), 'decided_at', r.decided_at,
             'first_login', h.first_login, 'last_logout', h.last_logout, 'worked_minutes', h.worked_minutes)
             order by (r.status in ('Pending', 'Clarification')) desc, r.work_date desc, m.name)
      from public.hr_half_day_reviews r join public.members m on m.id = r.member_id
      left join lateral (select * from private.hr_days(r.work_date, r.work_date, r.member_id)) h on true
     where r.work_date between p_from and p_to
       and (p_member is null or r.member_id = p_member)
       and (p_status is null or r.status = p_status or (p_status = 'Open' and r.status in ('Pending', 'Clarification')))), '[]'::jsonb);
end $$;

-- Approve (full day), Reject (half day stands) or ask the employee a question.
create or replace function public.hr_half_day_decide(p_ids uuid[], p_decision text, p_note text default '')
returns int language plpgsql security definer set search_path = '' as $$
declare r public.hr_half_day_reviews; v_n int := 0; v_note text := left(btrim(coalesce(p_note, '')), 500);
begin
  if not private.hr_can_approve() then raise exception 'Only the attendance approver can decide half days' using errcode = '42501'; end if;
  if p_decision not in ('Approved', 'Rejected', 'Clarification') then raise exception 'Choose approve, reject or ask a question' using errcode = '22023'; end if;
  if p_decision = 'Clarification' and v_note = '' then raise exception 'Type the question for the employee' using errcode = '22023'; end if;
  for r in select * from public.hr_half_day_reviews where id = any (p_ids) for update loop
    if r.member_id = private.me() and not private.is_admin() then continue; end if;
    if exists (select 1 from public.hr_payroll_runs pr where pr.status = 'Finalised' and pr.month = date_trunc('month', r.work_date)::date) then
      raise exception 'Payroll for % is finalised. Reopen it before changing a half day.', to_char(r.work_date, 'Mon YYYY') using errcode = '22023';
    end if;
    if p_decision = 'Clarification' then
      update public.hr_half_day_reviews set status = 'Clarification', question = v_note, updated_at = now() where id = r.id;
      perform private.hr_notify(r.member_id, format('Question about your half day on %s', to_char(r.work_date, 'DD Mon')), v_note,
                                '/my-hr', 'hr-half-q-' || r.id || '-' || md5(v_note));
    else
      update public.hr_half_day_reviews
         set status = p_decision, note = v_note, decided_by = private.me(), decided_at = now(), updated_at = now()
       where id = r.id;
      if r.flag_id is not null then
        update public.attendance_flags
           set status = 'Resolved', decision = p_decision, review_note = v_note, reviewed_by = private.me(), reviewed_at = now(), updated_at = now()
         where id = r.flag_id and (decision is distinct from p_decision or status <> 'Resolved');
      end if;
      perform private.hr_notify(r.member_id,
        case p_decision when 'Approved' then format('%s counted as a full day', to_char(r.work_date, 'DD Mon'))
                        else format('%s stays a half day', to_char(r.work_date, 'DD Mon')) end,
        v_note, '/my-hr', 'hr-half-d-' || r.id || '-' || p_decision);
    end if;
    perform private.audit('hr_half_day', r.id, lower(p_decision), jsonb_build_object('note', v_note, 'date', r.work_date, 'member', r.member_id));
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

-- The employee answers a question, or explains a pending half day.
create or replace function public.hr_half_day_reply(p_id uuid, p_text text)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.hr_half_day_reviews; a uuid;
begin
  select * into r from public.hr_half_day_reviews where id = p_id for update;
  if r.id is null or private.me() is null or r.member_id is distinct from private.me() then
    raise exception 'Only your own half day can be answered' using errcode = '42501';
  end if;
  if r.status not in ('Pending', 'Clarification') then raise exception 'This half day was already decided' using errcode = '22023'; end if;
  if btrim(coalesce(p_text, '')) = '' then raise exception 'Type your answer' using errcode = '22023'; end if;
  update public.hr_half_day_reviews set employee_reply = left(btrim(p_text), 1000), status = 'Pending', updated_at = now() where id = p_id;
  if r.flag_id is not null then
    update public.attendance_flags set employee_explanation = left(btrim(p_text), 1000), updated_at = now() where id = r.flag_id;
  end if;
  for a in select * from private.hr_approvers() loop
    perform private.hr_notify(a, format('%s answered about %s', private.member_name(r.member_id), to_char(r.work_date, 'DD Mon')),
                              left(btrim(p_text), 300), '/hr/approvals', 'hr-half-a-' || p_id || '-' || md5(p_text));
  end loop;
end $$;

-- Half days in the exceptions queue go to the attendance approver once one is named in HR settings.
create or replace function private.hr_half_day_guard(p_ids uuid[])
returns void language plpgsql stable security definer set search_path = '' as $$
declare s public.hr_settings;
begin
  select * into s from public.hr_settings;
  if s.attendance_approver is null or private.hr_can_approve() then return; end if;
  if exists (select 1 from public.attendance_flags f
              where f.id = any (p_ids) and f.work_date >= s.half_days_count_from
                and ((f.flag_type = 'Early Logout' and s.half_day_early_minutes is not null and coalesce(f.minutes, 0) > s.half_day_early_minutes)
                  or (f.flag_type = 'Late Login' and s.half_day_late_minutes is not null and coalesce(f.minutes, 0) >= s.half_day_late_minutes))) then
    raise exception 'Half days are decided by %, the attendance approver', private.member_name(s.attendance_approver) using errcode = '42501';
  end if;
end $$;

create or replace function public.decide_attendance_flags(p_ids uuid[], p_decision text, p_note text default '')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := private.me();
  v_note text := left(btrim(coalesce(p_note, '')), 1000);
  v_total int := (select count(distinct x) from unnest(coalesce(p_ids, '{}'::uuid[])) x where x is not null);
  v_ids uuid[];
begin
  if not private.has_area('attendance') then raise exception 'Only an admin can decide attendance exceptions' using errcode = '42501'; end if;
  perform private.hr_half_day_guard(p_ids);
  if p_decision is null or p_decision not in ('Approved', 'Rejected', 'Waived') then
    raise exception 'Choose Approve, Reject or Waive' using errcode = '22023';
  end if;
  if v_total = 0 then raise exception 'Select at least one exception' using errcode = '22023'; end if;
  if v_total > 500 then raise exception 'Decide up to 500 exceptions at a time' using errcode = '22023'; end if;
  with done as (
    update public.attendance_flags f
       set status = 'Resolved', decision = p_decision, review_note = v_note,
           reviewed_by = v_me, reviewed_at = now(), updated_at = now()
     where f.id = any (p_ids) and f.status <> 'Resolved'
    returning f.id)
  select coalesce(array_agg(done.id), '{}') into v_ids from done;
  if cardinality(v_ids) > 0 then
    perform private.audit('attendance_flag', null, 'bulk_' || lower(p_decision),
                          jsonb_build_object('count', cardinality(v_ids), 'flags', to_jsonb(v_ids), 'note', v_note));
    -- Keep the HR half-day review in step with the exception.
    update public.hr_half_day_reviews r
       set status = case when p_decision = 'Rejected' then 'Rejected' else 'Approved' end,
           decided_by = v_me, decided_at = now(), note = left(v_note, 500), updated_at = now()
     where r.flag_id = any (v_ids) and r.status in ('Pending', 'Clarification');
  end if;
  return jsonb_build_object('decided', cardinality(v_ids), 'skipped', v_total - cardinality(v_ids));
end $$;

create or replace function public.review_attendance_flag(p_flag uuid, p_status public.flag_review_status, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.has_area('attendance') then raise exception 'Only an admin can review attendance flags' using errcode = '42501'; end if;
  perform private.hr_half_day_guard(array[p_flag]);
  update public.attendance_flags
     set status = p_status, review_note = left(btrim(coalesce(p_note, '')), 1000),
         decision = case when p_status = 'Open' then null else decision end,
         reviewed_by = case when p_status = 'Open' then null else private.me() end,
         reviewed_at = case when p_status = 'Open' then null else now() end,
         updated_at = now()
   where id = p_flag;
  if not found then raise exception 'Flag not found' using errcode = 'P0002'; end if;
  perform private.audit('attendance_flag', p_flag, lower(p_status::text), jsonb_build_object('note', p_note));
end $$;

-- ---------------------------------------------------------------------------
-- 5. Payroll: adjustments, the calculator, monthly runs
-- ---------------------------------------------------------------------------
create table if not exists public.hr_payroll_runs (
  id uuid primary key default gen_random_uuid(),
  month date not null check (extract(day from month) = 1),
  version int not null check (version >= 1),
  status text not null default 'Finalised' check (status in ('Finalised', 'Superseded')),
  note text not null default '' check (length(note) <= 500),
  finalised_by uuid references public.members (id) on delete set null,
  finalised_at timestamptz not null default now(),
  settings jsonb not null default '{}'::jsonb,
  superseded_by uuid references public.members (id) on delete set null,
  superseded_at timestamptz,
  correction_reason text not null default '' check (length(correction_reason) <= 500),
  unique (month, version)
);
create unique index if not exists hr_payroll_one_final on public.hr_payroll_runs (month) where status = 'Finalised';

create table if not exists public.hr_payroll_lines (
  run_id uuid not null references public.hr_payroll_runs (id) on delete restrict,
  member_id uuid not null references public.members (id) on delete restrict,
  line jsonb not null,
  gross_paise bigint not null,
  deductions_paise bigint not null,
  net_paise bigint not null,
  primary key (run_id, member_id)
);

create table if not exists public.hr_payroll_adjustments (
  id uuid primary key default gen_random_uuid(),
  month date not null check (extract(day from month) = 1),
  member_id uuid not null references public.members (id) on delete cascade,
  kind text not null check (kind in ('incentive', 'deduction')),
  label text not null check (length(btrim(label)) between 1 and 80),
  amount_paise bigint not null check (amount_paise > 0),
  created_by uuid references public.members (id) on delete set null,
  created_at timestamptz not null default now(),
  voided_by uuid references public.members (id) on delete set null,
  voided_at timestamptz
);
create index if not exists hr_payroll_adjustments_month on public.hr_payroll_adjustments (month, member_id);

create or replace function private.hr_month(p date)
returns date language sql immutable set search_path = '' as $$ select date_trunc('month', p)::date $$;

create or replace function private.hr_today()
returns date language sql stable security definer set search_path = '' as $$
  select (now() at time zone coalesce((select a.timezone from public.app_settings a limit 1), 'Asia/Kolkata'))::date
$$;

-- One person-month of pay. Deterministic: the same attendance, settings, salary and adjustments always give
-- the same figures. Money in paise. Days still to come in the month count as paid.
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
        if private.hr_is_working(m.id, h.work_date) then c_unpaid_leave := c_unpaid_leave + 1; end if;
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

-- The month's payroll: the finalised (frozen) figures when there are any, otherwise worked out now.
create or replace function public.hr_payroll(p_month date)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_month date := private.hr_month(p_month);
  r public.hr_payroll_runs;
  v_lines jsonb;
begin
  if not private.hr_is('payroll') then raise exception 'Only payroll can see salaries' using errcode = '42501'; end if;
  select * into r from public.hr_payroll_runs where month = v_month and status = 'Finalised';
  if r.id is not null then
    select coalesce(jsonb_agg(l.line order by l.line->>'name'), '[]'::jsonb) into v_lines from public.hr_payroll_lines l where l.run_id = r.id;
  else
    perform private.hr_half_day_sync(v_month, least((v_month + interval '1 month')::date - 1, private.hr_today()));
    select coalesce(jsonb_agg(x order by x->>'name'), '[]'::jsonb) into v_lines from private.hr_calc(v_month) x;
  end if;
  return jsonb_build_object(
    'month', v_month, 'status', case when r.id is null then 'Draft' else 'Finalised' end,
    'run', case when r.id is null then null else jsonb_build_object('id', r.id, 'version', r.version, 'finalised_at', r.finalised_at,
             'finalised_by_name', private.member_name(r.finalised_by), 'note', r.note) end,
    'versions', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'version', x.version, 'status', x.status,
                  'finalised_at', x.finalised_at, 'finalised_by_name', private.member_name(x.finalised_by),
                  'superseded_at', x.superseded_at, 'superseded_by_name', private.member_name(x.superseded_by),
                  'correction_reason', x.correction_reason) order by x.version desc)
                  from public.hr_payroll_runs x where x.month = v_month), '[]'::jsonb),
    'month_over', ((v_month + interval '1 month')::date - 1) <= private.hr_today(),
    'lines', v_lines);
end $$;

create or replace function public.hr_payroll_line(p_month date, p_member uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_month date := private.hr_month(p_month); v jsonb;
begin
  if not private.hr_is('payroll') then raise exception 'Only payroll can see salaries' using errcode = '42501'; end if;
  select l.line into v from public.hr_payroll_lines l join public.hr_payroll_runs r on r.id = l.run_id
   where r.month = v_month and r.status = 'Finalised' and l.member_id = p_member;
  if v is null then
    perform private.hr_half_day_sync(v_month, least((v_month + interval '1 month')::date - 1, private.hr_today()), p_member);
    select x into v from private.hr_calc(v_month, p_member) x limit 1;
  end if;
  return v;
end $$;

create or replace function public.hr_adjustment_save(p_month date, p_member uuid, p_kind text, p_label text, p_amount bigint)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_month date := private.hr_month(p_month); v_id uuid;
begin
  if not private.hr_is('payroll') then raise exception 'Only payroll can add incentives or deductions' using errcode = '42501'; end if;
  if exists (select 1 from public.hr_payroll_runs where month = v_month and status = 'Finalised') then
    raise exception 'This month''s payroll is finalised. Reopen it to make changes.' using errcode = '22023';
  end if;
  insert into public.hr_payroll_adjustments (month, member_id, kind, label, amount_paise, created_by)
  values (v_month, p_member, p_kind, left(btrim(p_label), 80), p_amount, private.me()) returning id into v_id;
  perform private.audit('hr_adjustment', p_member, 'added', jsonb_build_object('id', v_id, 'month', v_month, 'kind', p_kind, 'label', p_label));
  return v_id;
end $$;

create or replace function public.hr_adjustment_void(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare a public.hr_payroll_adjustments;
begin
  if not private.hr_is('payroll') then raise exception 'Only payroll can change adjustments' using errcode = '42501'; end if;
  select * into a from public.hr_payroll_adjustments where id = p_id and voided_at is null;
  if a.id is null then raise exception 'Not found' using errcode = 'P0002'; end if;
  if exists (select 1 from public.hr_payroll_runs where month = a.month and status = 'Finalised') then
    raise exception 'This month''s payroll is finalised. Reopen it to make changes.' using errcode = '22023';
  end if;
  update public.hr_payroll_adjustments set voided_at = now(), voided_by = private.me() where id = p_id;
  perform private.audit('hr_adjustment', a.member_id, 'removed', jsonb_build_object('id', p_id, 'month', a.month));
end $$;

-- ---------------------------------------------------------------------------
-- 6. Salary slips
-- ---------------------------------------------------------------------------
create table if not exists public.hr_salary_slips (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.hr_payroll_runs (id) on delete restrict,
  member_id uuid not null references public.members (id) on delete restrict,
  month date not null,
  version int not null,
  status text not null default 'Generated' check (status in ('Generated', 'Published', 'Viewed')),
  generated_at timestamptz not null default now(),
  published_at timestamptz,
  viewed_at timestamptz,
  download_count int not null default 0,
  unique (run_id, member_id)
);
create index if not exists hr_salary_slips_member on public.hr_salary_slips (member_id, month desc);

create or replace function private.hr_publish(p_slip uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare sl public.hr_salary_slips;
begin
  update public.hr_salary_slips set status = 'Published', published_at = now()
   where id = p_slip and status = 'Generated' returning * into sl;
  if sl.id is not null then
    perform private.hr_notify(sl.member_id, format('Your salary slip for %s is ready', to_char(sl.month, 'FMMonth YYYY')),
      case when sl.version > 1 then format('This is a corrected slip (version %s).', sl.version) else '' end,
      '/my-hr/slips', 'hr-slip-' || sl.id);
  end if;
end $$;

-- Freeze the month: save every line, create a slip per person. Half days must all be decided first.
create or replace function public.hr_payroll_finalise(p_month date, p_note text default '')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_month date := private.hr_month(p_month);
  v_end date := (private.hr_month(p_month) + interval '1 month')::date - 1;
  v_run uuid; v_version int; v_open int; x jsonb; n int := 0; sl uuid; a uuid;
  s public.hr_settings;
begin
  if not private.hr_is('payroll') then raise exception 'Only payroll can finalise payroll' using errcode = '42501'; end if;
  if exists (select 1 from public.hr_payroll_runs where month = v_month and status = 'Finalised') then
    raise exception '% is already finalised', to_char(v_month, 'FMMonth YYYY') using errcode = '22023';
  end if;
  if v_end > private.hr_today() then
    raise exception '% is not over yet. Finalise it from %.', to_char(v_month, 'FMMonth'), to_char(v_end, 'DD Mon') using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtext('hr_payroll_' || v_month));
  perform private.hr_half_day_sync(v_month, v_end);
  select count(*) into v_open from public.hr_half_day_reviews r
   where r.work_date between v_month and v_end and r.status in ('Pending', 'Clarification')
     and exists (select 1 from public.hr_salary_structures st where st.member_id = r.member_id and st.voided_at is null);
  if v_open > 0 then
    raise exception '% half day(s) still wait for a decision. Decide them in Approvals first.', v_open using errcode = '22023';
  end if;
  select * into s from public.hr_settings;
  select coalesce(max(version), 0) + 1 into v_version from public.hr_payroll_runs where month = v_month;
  insert into public.hr_payroll_runs (month, version, status, note, finalised_by, settings)
  values (v_month, v_version, 'Finalised', left(btrim(coalesce(p_note, '')), 500), private.me(),
          to_jsonb(s) - 'updated_by' - 'updated_at' - 'company_address')
  returning id into v_run;
  for x in select * from private.hr_calc(v_month) loop
    if x->>'status' <> 'ok' then continue; end if;
    insert into public.hr_payroll_lines (run_id, member_id, line, gross_paise, deductions_paise, net_paise)
    values (v_run, (x->>'member_id')::uuid, x, (x->'earnings'->>'gross')::bigint, (x->'deductions'->>'total')::bigint, (x->>'net')::bigint);
    insert into public.hr_salary_slips (run_id, member_id, month, version)
    values (v_run, (x->>'member_id')::uuid, v_month, v_version) returning id into sl;
    if s.auto_publish_slips then perform private.hr_publish(sl); end if;
    n := n + 1;
  end loop;
  for a in select * from private.hr_payroll_people() loop
    perform private.hr_notify(a, format('Payroll for %s finalised', to_char(v_month, 'FMMonth YYYY')),
      format('%s people, version %s', n, v_version), '/hr/payroll?month=' || to_char(v_month, 'YYYY-MM'), 'hr-run-' || v_run);
  end loop;
  perform private.audit('hr_payroll_run', v_run, 'finalised', jsonb_build_object('month', v_month, 'version', v_version, 'people', n));
  return jsonb_build_object('run_id', v_run, 'version', v_version, 'people', n);
end $$;

-- The authorised correction workflow: HR reopens a finalised month with a reason. The old version and its
-- slips are kept unchanged as history; finalising again makes the next version.
create or replace function public.hr_payroll_reopen(p_month date, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_month date := private.hr_month(p_month); r public.hr_payroll_runs; a uuid;
begin
  if not private.hr_is('hr_admin') then raise exception 'Only HR can reopen a finalised payroll' using errcode = '42501'; end if;
  if btrim(coalesce(p_reason, '')) = '' then raise exception 'Give the reason for the correction' using errcode = '22023'; end if;
  update public.hr_payroll_runs set status = 'Superseded', superseded_by = private.me(), superseded_at = now(),
         correction_reason = left(btrim(p_reason), 500)
   where month = v_month and status = 'Finalised' returning * into r;
  if r.id is null then raise exception 'This month is not finalised' using errcode = '22023'; end if;
  for a in select * from private.hr_payroll_people() loop
    perform private.hr_notify(a, format('Payroll for %s reopened for correction', to_char(v_month, 'FMMonth YYYY')),
      left(btrim(p_reason), 300), '/hr/payroll?month=' || to_char(v_month, 'YYYY-MM'), 'hr-reopen-' || r.id);
  end loop;
  perform private.audit('hr_payroll_run', r.id, 'reopened', jsonb_build_object('month', v_month, 'version', r.version, 'reason', p_reason));
end $$;

create or replace function public.hr_slips_publish(p_month date, p_members uuid[] default null)
returns int language plpgsql security definer set search_path = '' as $$
declare v_month date := private.hr_month(p_month); sl record; n int := 0;
begin
  if not private.hr_is('payroll') then raise exception 'Only payroll can publish salary slips' using errcode = '42501'; end if;
  for sl in select x.id from public.hr_salary_slips x join public.hr_payroll_runs r on r.id = x.run_id
             where r.month = v_month and r.status = 'Finalised' and x.status = 'Generated'
               and (p_members is null or x.member_id = any (p_members)) loop
    perform private.hr_publish(sl.id);
    n := n + 1;
  end loop;
  perform private.audit('hr_salary_slip', null, 'published', jsonb_build_object('month', v_month, 'count', n));
  return n;
end $$;

-- HR list of slips, searchable by person, month and year. History versions included.
create or replace function public.hr_slips(p_month date default null, p_member uuid default null, p_year int default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.hr_is('payroll') then raise exception 'Only payroll can see salary slips' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', sl.id, 'member_id', sl.member_id, 'name', m.name, 'month', sl.month, 'version', sl.version,
             'current', r.status = 'Finalised', 'status', sl.status, 'generated_at', sl.generated_at, 'published_at', sl.published_at,
             'viewed_at', sl.viewed_at, 'net_paise', l.net_paise, 'gross_paise', l.gross_paise, 'deductions_paise', l.deductions_paise,
             'employee_code', l.line->>'employee_code')
             order by sl.month desc, m.name, sl.version desc)
      from public.hr_salary_slips sl
      join public.hr_payroll_runs r on r.id = sl.run_id
      join public.hr_payroll_lines l on l.run_id = sl.run_id and l.member_id = sl.member_id
      join public.members m on m.id = sl.member_id
     where (p_month is null or sl.month = private.hr_month(p_month))
       and (p_member is null or sl.member_id = p_member)
       and (p_year is null or extract(year from sl.month) = p_year)), '[]'::jsonb);
end $$;

-- One slip with what is needed to draw it. The employee sees only their own published, current slips.
create or replace function public.hr_slip(p_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare sl public.hr_salary_slips; r public.hr_payroll_runs; l public.hr_payroll_lines; s public.hr_settings; c public.company_profile;
begin
  select * into sl from public.hr_salary_slips where id = p_id;
  if sl.id is null then raise exception 'Salary slip not found' using errcode = 'P0002'; end if;
  select * into r from public.hr_payroll_runs where id = sl.run_id;
  if not private.hr_is('payroll') then
    if sl.member_id is distinct from private.me() or sl.status = 'Generated' or r.status <> 'Finalised' then
      raise exception 'Salary slip not found' using errcode = 'P0002';
    end if;
    update public.hr_salary_slips set status = 'Viewed', viewed_at = coalesce(viewed_at, now()), download_count = download_count + 1
     where id = p_id;
  end if;
  select * into l from public.hr_payroll_lines where run_id = sl.run_id and member_id = sl.member_id;
  select * into s from public.hr_settings;
  select * into c from public.company_profile limit 1;
  return jsonb_build_object('id', sl.id, 'month', sl.month, 'version', sl.version, 'status', sl.status,
    'current', r.status = 'Finalised', 'finalised_at', r.finalised_at, 'line', l.line,
    'company', jsonb_build_object('name', coalesce(c.company_name, ''), 'address', s.company_address,
                                  'logo_mime', c.logo_mime, 'logo_data', c.logo_data),
    'hide', to_jsonb(s.slip_hide));
end $$;

create or replace function public.hr_my_slips()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', sl.id, 'month', sl.month, 'version', sl.version, 'status', sl.status,
           'published_at', sl.published_at, 'gross_paise', l.gross_paise, 'deductions_paise', l.deductions_paise,
           'net_paise', l.net_paise, 'paid_days', l.line->'paid_days', 'days_in_month', l.line->'days_in_month',
           'divisor', l.line->'divisor')
           order by sl.month desc), '[]'::jsonb)
    from public.hr_salary_slips sl
    join public.hr_payroll_runs r on r.id = sl.run_id and r.status = 'Finalised'
    join public.hr_payroll_lines l on l.run_id = sl.run_id and l.member_id = sl.member_id
   where sl.member_id = private.me() and sl.status <> 'Generated'
$$;

-- ---------------------------------------------------------------------------
-- 7. Overview, attendance month, employee profile, reports, reminders
-- ---------------------------------------------------------------------------
create or replace function public.hr_overview()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_today date := private.hr_today();
  v_month date := private.hr_month(private.hr_today());
  s public.hr_settings;
  v_pay boolean := private.hr_is('payroll');
  v_est bigint; v_people int; v_run public.hr_payroll_runs;
  t record;
begin
  if not (private.hr_is('hr_admin') or private.hr_is('payroll') or private.hr_can_approve()) then
    raise exception 'Only HR can see the HR overview' using errcode = '42501';
  end if;
  select * into s from public.hr_settings;
  perform private.hr_half_day_sync(v_month - 7, v_today);
  select count(*) filter (where d.first_login is not null) as present,
         count(*) filter (where d.day_type = 'Working Day' and d.first_login is null and not d.exempt) as not_in,
         count(*) filter (where d.day_type = 'On Leave') as on_leave,
         count(*) filter (where d.login_status = 'Late') as late,
         count(*) filter (where d.open_session) as working_now,
         coalesce(jsonb_agg(jsonb_build_object('member_id', d.member_id, 'name', d.member_name, 'day_type', d.day_type,
                     'login_status', d.login_status, 'first_login', d.first_login, 'open', d.open_session, 'tz', d.tz)
                   order by d.member_name), '[]'::jsonb) as people
    into t
    from private.attendance_days(v_today, v_today) d
    join public.members m on m.id = d.member_id and m.is_active;
  if v_pay then
    select coalesce(sum((x->>'net')::bigint), 0), count(*) filter (where x->>'status' = 'ok')
      into v_est, v_people from private.hr_calc(v_month) x;
  end if;
  select * into v_run from public.hr_payroll_runs where month = (v_month - interval '1 month')::date and status = 'Finalised';
  return jsonb_build_object(
    'today', v_today, 'month', v_month,
    'employees', (select count(*) from public.members m where m.is_active),
    'present', t.present, 'not_in', t.not_in, 'on_leave', t.on_leave, 'late', t.late, 'working_now', t.working_now,
    'people_today', t.people,
    'half_pending', (select count(*) from public.hr_half_day_reviews r where r.status in ('Pending', 'Clarification')),
    'leave_pending', (select count(*) from public.hr_leave_requests r where r.status = 'Pending'),
    'corrections_pending', (select count(*) from public.attendance_corrections c where c.status = 'Pending'),
    'no_salary', case when v_pay then (select count(*) from public.members m where m.is_active
                    and not exists (select 1 from public.hr_salary_structures st where st.member_id = m.id and st.voided_at is null)) end,
    'estimated_payroll_paise', v_est, 'payroll_people', v_people,
    'last_month', (v_month - interval '1 month')::date,
    'last_month_finalised', v_run.id is not null,
    'cutoff_date', make_date(extract(year from v_month)::int, extract(month from v_month)::int, s.cutoff_day),
    'payout_date', case when v_run.id is not null
                        then (v_month + interval '1 month')::date + (s.payout_day - 1)
                        else v_month + (s.payout_day - 1) end,
    'payout_for', case when v_run.id is not null then v_month else (v_month - interval '1 month')::date end,
    'last_month_net_paise', case when v_pay and v_run.id is not null then (select sum(l.net_paise) from public.hr_payroll_lines l where l.run_id = v_run.id) end);
end $$;

create or replace function public.hr_attendance_month(p_month date)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_month date := private.hr_month(p_month);
  v_end date := least((private.hr_month(p_month) + interval '1 month')::date - 1, private.hr_today());
begin
  if not (private.hr_is('hr_admin') or private.hr_is('payroll') or private.hr_can_approve()) then
    raise exception 'Only HR can see everyone''s attendance here' using errcode = '42501';
  end if;
  perform private.hr_half_day_sync(v_month, v_end);
  return coalesce((
    select jsonb_agg(jsonb_build_object('member_id', p.member_id, 'name', p.name, 'days', p.days,
             'present', p.present, 'absent', p.absent, 'half', p.half, 'leave', p.leave, 'late', p.late, 'missing', p.missing)
             order by p.name)
      from (select h.member_id, m.name,
                   jsonb_agg(jsonb_build_object('d', h.work_date, 'k', h.kind, 'r', h.rule, 'm', h.minutes, 'late', h.late,
                              'nl', h.missing_logout, 'st', r.status, 'lt', h.leave_type) order by h.work_date) as days,
                   count(*) filter (where h.kind in ('present', 'exempt') or (h.kind = 'half' and r.status = 'Approved')) as present,
                   count(*) filter (where h.kind = 'absent') as absent,
                   count(*) filter (where h.kind = 'half' and coalesce(r.status, 'Pending') <> 'Approved') as half,
                   count(*) filter (where h.kind in ('paid_leave', 'unpaid_leave')) as leave,
                   count(*) filter (where h.late) as late,
                   count(*) filter (where h.missing_logout) as missing
              from private.hr_days(v_month, v_end) h
              join public.members m on m.id = h.member_id
              left join public.hr_half_day_reviews r on r.member_id = h.member_id and r.work_date = h.work_date
             group by h.member_id, m.name) p), '[]'::jsonb);
end $$;

create or replace function public.hr_employee_get(p_member uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_pay boolean := private.hr_is('payroll'); m public.members; e public.hr_employees;
begin
  if not (private.hr_is('hr_admin') or private.hr_is('payroll')) then
    raise exception 'Only HR can open employee profiles' using errcode = '42501';
  end if;
  select * into m from public.members where id = p_member;
  if m.id is null then raise exception 'Person not found' using errcode = 'P0002'; end if;
  select * into e from public.hr_employees where member_id = p_member;
  return jsonb_build_object(
    'member_id', m.id, 'name', m.name, 'email', m.email, 'is_active', m.is_active, 'access_role', m.access_role,
    'role_title', m.role_title, 'reports_to', m.reports_to, 'reports_to_name', private.member_name(m.reports_to),
    'employee_code', e.employee_code, 'department', coalesce(e.department, ''), 'designation', coalesce(nullif(e.designation, ''), m.role_title),
    'date_of_joining', e.date_of_joining, 'date_of_leaving', e.date_of_leaving, 'work_location', coalesce(e.work_location, ''),
    'hr_roles', coalesce((select jsonb_agg(r.role) from public.hr_roles r where r.member_id = m.id and r.revoked_at is null), '[]'::jsonb),
    'schedule', (select jsonb_build_object('start', (pk.sched).start_time, 'end', (pk.sched).end_time, 'days', (pk.sched).working_days,
                   'grace', (pk.sched).grace_minutes, 'source', pk.source)
                   from private.schedule_pick(m.id, private.hr_today()) pk),
    'salary', case when v_pay then coalesce((select jsonb_agg(to_jsonb(st) - 'created_by' - 'voided_by'
                   || jsonb_build_object('created_by_name', private.member_name(st.created_by)) order by st.effective_from desc)
                   from public.hr_salary_structures st where st.member_id = m.id and st.voided_at is null), '[]'::jsonb) end,
    'payroll_history', case when v_pay then coalesce((select jsonb_agg(jsonb_build_object('month', r.month, 'version', r.version,
                   'gross_paise', l.gross_paise, 'deductions_paise', l.deductions_paise, 'net_paise', l.net_paise,
                   'paid_days', l.line->'paid_days', 'divisor', l.line->'divisor') order by r.month desc)
                   from public.hr_payroll_lines l join public.hr_payroll_runs r on r.id = l.run_id and r.status = 'Finalised'
                   where l.member_id = m.id), '[]'::jsonb) end,
    'leave_balance', public.hr_leave_balances(m.id));
end $$;

-- Monthly totals for reports: finalised months from the frozen runs, the open months worked out now.
create or replace function public.hr_payroll_report(p_from date, p_to date)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_m date; v_out jsonb := '[]'::jsonb; r public.hr_payroll_runs; v_rows jsonb;
begin
  if not private.hr_is('payroll') then raise exception 'Only payroll can see payroll reports' using errcode = '42501'; end if;
  if p_to < p_from or (private.hr_month(p_to) - private.hr_month(p_from)) > 366 then
    raise exception 'Choose up to 12 months' using errcode = '22023';
  end if;
  v_m := private.hr_month(p_from);
  while v_m <= private.hr_month(p_to) and v_m <= private.hr_today() loop
    r := null;
    select * into r from public.hr_payroll_runs where month = v_m and status = 'Finalised';
    if r.id is not null then
      select coalesce(jsonb_agg(jsonb_build_object('member_id', l.member_id, 'name', l.line->>'name', 'department', l.line->>'department',
               'gross', l.gross_paise, 'deductions', l.deductions_paise, 'net', l.net_paise,
               'paid_days', l.line->'paid_days', 'divisor', l.line->'divisor', 'counts', l.line->'counts', 'ded', l.line->'deductions')), '[]'::jsonb)
        into v_rows from public.hr_payroll_lines l where l.run_id = r.id;
    else
      select coalesce(jsonb_agg(jsonb_build_object('member_id', x->>'member_id', 'name', x->>'name', 'department', x->>'department',
               'gross', (x->'earnings'->>'gross')::bigint, 'deductions', (x->'deductions'->>'total')::bigint, 'net', (x->>'net')::bigint,
               'paid_days', x->'paid_days', 'divisor', x->'divisor', 'counts', x->'counts', 'ded', x->'deductions')), '[]'::jsonb)
        into v_rows from private.hr_calc(v_m) x where x->>'status' = 'ok';
    end if;
    v_out := v_out || jsonb_build_object('month', v_m, 'finalised', r.id is not null, 'version', r.version, 'rows', v_rows);
    v_m := (v_m + interval '1 month')::date;
  end loop;
  return v_out;
end $$;

-- Called on page load for the signed-in person: their own late / missing sign-in notes, and for approvers any
-- new half days and attendance corrections waiting. Cheap, and repeat calls add nothing (dedupe keys).
create or replace function public.hr_reminders_refresh()
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := private.me();
  v_today date := private.hr_today();
  d record; c record; a uuid;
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
  if private.hr_can_approve() then
    perform private.hr_half_day_sync(v_today - 7, v_today);
    for c in select ac.id, ac.member_id, ac.work_date from public.attendance_corrections ac
              where ac.status = 'Pending' and ac.created_at > now() - interval '14 days' loop
      perform private.hr_notify_self(v_me, format('Attendance correction to review: %s, %s', private.member_name(c.member_id), to_char(c.work_date, 'DD Mon')),
        '', '/attendance/exceptions', 'hr-corr-' || c.id);
    end loop;
  end if;
end $$;

create or replace function private.hr_notify_self(p_member uuid, p_title text, p_body text, p_link text, p_key text)
returns void language sql security definer set search_path = '' as $$
  insert into public.notifications (member_id, kind, task_id, actor_id, title, body, dedupe_key, link)
  values (p_member, 'hr', null, null, left(p_title, 300), left(coalesce(p_body, ''), 1000), p_key, p_link)
  on conflict (member_id, dedupe_key) where dedupe_key is not null do nothing
$$;

-- ---------------------------------------------------------------------------
-- 8. Access: no direct table access; everything goes through the functions above.
-- ---------------------------------------------------------------------------
alter table public.hr_settings enable row level security;
alter table public.hr_roles enable row level security;
alter table public.hr_employees enable row level security;
alter table public.hr_salary_structures enable row level security;
alter table public.hr_leave_policies enable row level security;
alter table public.hr_leave_requests enable row level security;
alter table public.hr_half_day_reviews enable row level security;
alter table public.hr_payroll_runs enable row level security;
alter table public.hr_payroll_lines enable row level security;
alter table public.hr_payroll_adjustments enable row level security;
alter table public.hr_salary_slips enable row level security;
revoke all on public.hr_settings, public.hr_roles, public.hr_employees, public.hr_salary_structures, public.hr_leave_policies,
  public.hr_leave_requests, public.hr_half_day_reviews, public.hr_payroll_runs, public.hr_payroll_lines,
  public.hr_payroll_adjustments, public.hr_salary_slips from anon, authenticated;

revoke execute on all functions in schema private from public, anon;
grant execute on all functions in schema private to authenticated;
revoke execute on function
  public.hr_access(), public.hr_roles_list(), public.hr_set_roles(uuid, text[]), public.hr_settings_get(), public.hr_settings_save(jsonb),
  public.hr_employees_list(), public.hr_employee_save(uuid, jsonb), public.hr_salary_save(uuid, jsonb), public.hr_salary_void(uuid, text),
  public.hr_leave_balances(uuid, int), public.hr_leave_apply(text, date, date, text), public.hr_leave_cancel(uuid),
  public.hr_leave_decide(uuid, boolean, text), public.hr_leave_requests_list(text, uuid), public.hr_leave_policy_save(text, boolean, numeric, boolean), public.hr_leave_policies(),
  public.hr_half_days(date, date, text, uuid), public.hr_half_day_decide(uuid[], text, text), public.hr_half_day_reply(uuid, text),
  public.hr_payroll(date), public.hr_payroll_line(date, uuid), public.hr_adjustment_save(date, uuid, text, text, bigint), public.hr_adjustment_void(uuid),
  public.hr_payroll_finalise(date, text), public.hr_payroll_reopen(date, text), public.hr_slips_publish(date, uuid[]),
  public.hr_slips(date, uuid, int), public.hr_slip(uuid), public.hr_my_slips(),
  public.hr_overview(), public.hr_attendance_month(date), public.hr_employee_get(uuid), public.hr_payroll_report(date, date),
  public.hr_reminders_refresh()
from public, anon;
grant execute on function
  public.hr_access(), public.hr_roles_list(), public.hr_set_roles(uuid, text[]), public.hr_settings_get(), public.hr_settings_save(jsonb),
  public.hr_employees_list(), public.hr_employee_save(uuid, jsonb), public.hr_salary_save(uuid, jsonb), public.hr_salary_void(uuid, text),
  public.hr_leave_balances(uuid, int), public.hr_leave_apply(text, date, date, text), public.hr_leave_cancel(uuid),
  public.hr_leave_decide(uuid, boolean, text), public.hr_leave_requests_list(text, uuid), public.hr_leave_policy_save(text, boolean, numeric, boolean), public.hr_leave_policies(),
  public.hr_half_days(date, date, text, uuid), public.hr_half_day_decide(uuid[], text, text), public.hr_half_day_reply(uuid, text),
  public.hr_payroll(date), public.hr_payroll_line(date, uuid), public.hr_adjustment_save(date, uuid, text, text, bigint), public.hr_adjustment_void(uuid),
  public.hr_payroll_finalise(date, text), public.hr_payroll_reopen(date, text), public.hr_slips_publish(date, uuid[]),
  public.hr_slips(date, uuid, int), public.hr_slip(uuid), public.hr_my_slips(),
  public.hr_overview(), public.hr_attendance_month(date), public.hr_employee_get(uuid), public.hr_payroll_report(date, date),
  public.hr_reminders_refresh()
to authenticated;
