-- Attendance sign-in checks: network tag on each session, and one account per device per day.
-- The web server reads the network address from the hosting platform's headers (never from the browser)
-- and keeps a random device id in an http-only cookie. Both are written here with the service role only.
-- Signed-in users can read their own rows (admins: everyone's) and can never edit them.

-- 1. Network tag on each attendance session (first sign-in of the session).
alter table public.attendance_sessions
  add column if not exists login_ip text check (login_ip is null or length(login_ip) <= 64),
  add column if not exists login_place text check (login_place is null or length(login_place) <= 120);

-- 2. Every sign-in per device, used to allow only one account per device per day.
create table if not exists public.attendance_device_logins (
  id uuid primary key default gen_random_uuid(),
  device_id text not null check (length(device_id) between 16 and 64),
  member_id uuid not null references public.members (id) on delete cascade,
  work_date date not null,
  ip text check (ip is null or length(ip) <= 64),
  place text check (place is null or length(place) <= 120),
  blocked boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists attendance_device_logins_device_day on public.attendance_device_logins (device_id, work_date);
create index if not exists attendance_device_logins_member_day on public.attendance_device_logins (member_id, work_date);
alter table public.attendance_device_logins enable row level security;
grant select on public.attendance_device_logins to authenticated;
drop policy if exists att_device_logins_read on public.attendance_device_logins;
create policy att_device_logins_read on public.attendance_device_logins for select to authenticated
  using (private.is_admin() or member_id = private.me());

-- 3. New exception type for a blocked second account on a device.
alter table public.attendance_flags drop constraint if exists attendance_flags_flag_type_check,
  add constraint attendance_flags_flag_type_check check (flag_type in ('Late Login', 'Early Logout', 'No Login', 'Incomplete Session',
    'Repeated Late Login', 'Repeated Early Logout', 'Late Logout', 'Long Break', 'Shared Device'));

-- Before a sign-in is completed: is this device already used today by a different account?
-- The person is found by username/email (login page) or by auth user (PIN re-check page).
-- When blocked, the attempt is logged and both people get a Shared Device exception for the day.
create or replace function public.service_device_gate(p_device text, p_identifier text default null, p_user uuid default null,
                                                        p_ip text default null, p_place text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_member uuid;
  v_name text;
  v_date date;
  v_other uuid;
  v_other_name text;
begin
  if p_device is null or length(p_device) not between 16 and 64 then
    return jsonb_build_object('allowed', true);
  end if;
  if p_user is not null then
    select m.id, m.name into v_member, v_name from public.members m where m.user_id = p_user limit 1;
  elsif p_identifier is not null then
    select m.id, m.name into v_member, v_name
      from public.members m join auth.users u on u.id = m.user_id
     where m.is_active and (m.username = lower(p_identifier) or lower(u.email) = lower(p_identifier))
     limit 1;
  end if;
  if v_member is null then return jsonb_build_object('allowed', true); end if;

  v_date := (now() at time zone private.member_timezone(v_member))::date;
  select d.member_id, m.name into v_other, v_other_name
    from public.attendance_device_logins d join public.members m on m.id = d.member_id
   where d.device_id = p_device and d.work_date = v_date and d.member_id <> v_member and not d.blocked
   order by d.created_at limit 1;
  if v_other is null then return jsonb_build_object('allowed', true); end if;

  insert into public.attendance_device_logins (device_id, member_id, work_date, ip, place, blocked)
  values (p_device, v_member, v_date, left(p_ip, 64), left(p_place, 120), true);
  insert into public.attendance_flags (member_id, work_date, flag_type, actual_at, reason)
  values (v_member, v_date, 'Shared Device', now(),
          format('Tried to sign in on a phone or laptop that %s had already used today. The sign-in was blocked.', v_other_name))
  on conflict (member_id, work_date, flag_type) do nothing;
  insert into public.attendance_flags (member_id, work_date, flag_type, actual_at, reason)
  values (v_other, v_date, 'Shared Device', now(),
          format('Their phone or laptop was used to try to sign in as %s. The sign-in was blocked.', v_name))
  on conflict (member_id, work_date, flag_type) do nothing;
  return jsonb_build_object('allowed', false);
end $$;

-- After a successful PIN sign-in: log the device and tag the open attendance session with the network.
-- A repeated sign-in into the same open session keeps the first address. Never blocks sign-in.
create or replace function public.service_record_attendance_signin(p_user uuid, p_device text, p_ip text, p_place text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_member uuid;
  v_ip text := nullif(nullif(left(btrim(coalesce(p_ip, '')), 64), ''), 'unknown');
  v_place text := nullif(left(btrim(coalesce(p_place, '')), 120), '');
  v_id uuid;
begin
  if p_user is null then return null; end if;
  select m.id into v_member from public.members m where m.user_id = p_user limit 1;
  if v_member is null then return null; end if;
  if p_device is not null and length(p_device) between 16 and 64 then
    insert into public.attendance_device_logins (device_id, member_id, work_date, ip, place)
    values (p_device, v_member, (now() at time zone private.member_timezone(v_member))::date, v_ip, v_place);
  end if;
  if v_ip is null then return null; end if;
  update public.attendance_sessions s
     set login_ip = v_ip, login_place = v_place, updated_at = now()
   where s.id = (select o.id from public.attendance_sessions o
                  where o.member_id = v_member and o.source = 'app'
                    and o.logout_at is null and o.incomplete_at is null and o.corrected_logout_at is null
                  order by o.login_at desc limit 1)
     and s.login_ip is null
  returning s.id into v_id;
  return v_id;
end $$;

revoke execute on function public.service_device_gate(text, text, uuid, text, text) from public, anon, authenticated;
revoke execute on function public.service_record_attendance_signin(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.service_device_gate(text, text, uuid, text, text) to service_role;
grant execute on function public.service_record_attendance_signin(uuid, text, text, text) to service_role;
