-- HR: leave that staff add for themselves goes to the approver first, holiday swaps included.
-- Managers (and admins) still record leave in the Calendar directly; everyone else's Calendar leave becomes a request.
-- Changes: hr_leave_requests gets swap_for_date and backup_member_id; hr_leave_apply takes them (and accepts Holiday Swap);
-- hr_leave_decide copies them onto the leave; only managers may add, change or delete rows in leaves directly.
-- Existing leave rows and requests are not changed.

alter table public.hr_leave_requests add column if not exists swap_for_date date;
alter table public.hr_leave_requests add column if not exists backup_member_id uuid references public.members (id) on delete set null;

drop function if exists public.hr_leave_apply(text, date, date, text);

create function public.hr_leave_apply(p_type text, p_from date, p_to date, p_reason text default '',
                                      p_swap_for date default null, p_backup uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_me uuid := private.me(); v_id uuid; v_name text; a uuid; v_reason text;
begin
  if v_me is null then raise exception 'Not signed in' using errcode = '42501'; end if;
  -- Holiday Swap is asked for here too (from the Calendar), so it goes to the approver.
  if not exists (select 1 from public.hr_leave_policies p where p.leave_type = p_type and (p.can_apply or p.leave_type = 'Holiday Swap')) then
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
  if p_swap_for is not null and p_type <> 'Holiday Swap' then
    raise exception 'Only a Holiday Swap names a day to work instead' using errcode = '22023';
  end if;
  if p_swap_for is not null and p_swap_for between p_from and p_to then
    raise exception 'The day you will work cannot fall inside the leave dates' using errcode = '22023';
  end if;
  if p_backup is not null and (p_backup = v_me or not exists (select 1 from public.members m where m.id = p_backup and m.is_active)) then
    raise exception 'Choose a backup other than yourself' using errcode = '22023';
  end if;
  perform private.hr_leave_check(v_me, p_type, p_from, p_to);
  v_reason := btrim(coalesce(p_reason, ''));
  if p_swap_for is not null then
    v_reason := btrim(format('Will work on %s instead. %s', to_char(p_swap_for, 'DD Mon YYYY'), v_reason));
  end if;
  insert into public.hr_leave_requests (member_id, leave_type, start_date, end_date, reason, swap_for_date, backup_member_id)
  values (v_me, p_type, p_from, p_to, left(v_reason, 500), p_swap_for, p_backup) returning id into v_id;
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
    execute 'insert into public.leaves (member_id, leave_type, start_date, end_date, note, created_by, swap_for_date, backup_member_id)
             values ($1, $2::public.leave_type, $3, $4, $5, $6, $7, $8) returning id'
      into v_leave using r.member_id, r.leave_type, r.start_date, r.end_date, left(r.reason, 500), private.me(),
                         r.swap_for_date, r.backup_member_id;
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

alter policy leaves_insert on public.leaves with check (private.is_manager());
alter policy leaves_update on public.leaves using (private.is_manager()) with check (private.is_manager());
alter policy leaves_delete on public.leaves using (private.is_manager());

revoke execute on function public.hr_leave_apply(text, date, date, text, date, uuid) from public, anon;
grant execute on function public.hr_leave_apply(text, date, date, text, date, uuid) to authenticated;
