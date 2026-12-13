-- OpsPulse Workspace: Task & Time Management (work logs, time tracking, review handovers, notifications).
--
-- Builds on the existing Task Board instead of starting a second task system:
--   * a task keeps one "holder" (tasks.owner_id, shown as Assigned to) = the person who must act next;
--   * a review handover moves the task to the reviewer and records it in task_handovers;
--   * everyone who held the task stays able to see it (they are added as collaborators);
--   * time is logged in time_entries, either against a task or as a stand-alone work log.
--
-- Safe for a live database: this migration only ADDS columns (all nullable or with defaults),
-- tables, functions, views, one guard trigger and one notification trigger on tasks.
-- Existing tasks keep working unchanged: their new "stage" column stays empty and the app shows
-- a stage derived from the status they already have. No existing function, policy, view or row
-- is changed. Routine tasks are untouched (only a "convert to task" function reads them).

-- ---------------------------------------------------------------------------
-- Projects (optional tag for tasks and work logs). Departments are the existing teams.
-- ---------------------------------------------------------------------------
create table if not exists public.work_projects (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 80),
  team_id uuid references public.teams (id) on delete set null,
  is_active boolean not null default true,
  created_by uuid references public.members (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists work_projects_name_uq on public.work_projects (lower(btrim(name)));

-- ---------------------------------------------------------------------------
-- New task columns (additive)
-- ---------------------------------------------------------------------------
alter table public.tasks
  add column if not exists stage text check (stage is null or stage in
    ('Created', 'In Progress', 'In Review', 'Changes Requested', 'Approved', 'Completed', 'Closed')),
  add column if not exists expected_minutes int check (expected_minutes is null or expected_minutes between 1 and 100000),
  add column if not exists reviewer_id uuid references public.members (id) on delete set null,
  add column if not exists review_requested_by uuid references public.members (id) on delete set null,
  add column if not exists team_id uuid references public.teams (id) on delete set null,
  add column if not exists project_id uuid references public.work_projects (id) on delete set null,
  add column if not exists source_routine_id uuid references public.routines (id) on delete set null,
  add column if not exists accepted_at timestamptz,
  add column if not exists stage_changed_at timestamptz,
  add column if not exists closed_at timestamptz,
  add column if not exists closed_by uuid references public.members (id) on delete set null;

comment on column public.tasks.stage is
  'Task & Time workflow stage. Null for tasks that never used the workflow; the app derives one from status.';
comment on column public.tasks.reviewer_id is 'Required reviewer: the task cannot be completed until this person has approved it.';
comment on column public.tasks.review_requested_by is 'Who sent the task for review; requested changes go back to them.';

create index if not exists tasks_stage_idx on public.tasks (stage) where stage is not null;
create index if not exists tasks_review_requested_by_idx on public.tasks (review_requested_by) where review_requested_by is not null;

-- ---------------------------------------------------------------------------
-- Handovers, comments and links (append-only history)
-- ---------------------------------------------------------------------------
create table if not exists public.task_handovers (
  id bigint generated always as identity primary key,
  task_id uuid not null references public.tasks (id) on delete restrict,
  action text not null check (action in
    ('created', 'accepted', 'started', 'submitted', 'changes_requested', 'approved', 'forwarded',
     'completed', 'closed', 'reopened', 'converted_from_routine')),
  actor_id uuid references public.members (id) on delete set null,
  from_member_id uuid references public.members (id) on delete set null,
  to_member_id uuid references public.members (id) on delete set null,
  stage_before text,
  stage_after text,
  note text not null default '' check (length(note) <= 2000),
  created_at timestamptz not null default now()
);
create index if not exists task_handovers_task on public.task_handovers (task_id, created_at);
create index if not exists task_handovers_to on public.task_handovers (to_member_id, created_at desc);

create table if not exists public.task_comments (
  id bigint generated always as identity primary key,
  task_id uuid not null references public.tasks (id) on delete restrict,
  author_id uuid references public.members (id) on delete set null,
  kind text not null default 'comment' check (kind in ('comment', 'feedback')),
  body text not null check (length(btrim(body)) between 1 and 4000),
  created_at timestamptz not null default now()
);
create index if not exists task_comments_task on public.task_comments (task_id, created_at);

create table if not exists public.task_links (
  id bigint generated always as identity primary key,
  task_id uuid not null references public.tasks (id) on delete restrict,
  url text not null check (length(url) <= 2000 and url ~ '^https?://[^[:space:]<>"''\\]+$'),
  label text not null default '' check (length(label) <= 120),
  added_by uuid references public.members (id) on delete set null,
  added_at timestamptz not null default now(),
  removed_by uuid references public.members (id) on delete set null,
  removed_at timestamptz
);
create index if not exists task_links_task on public.task_links (task_id);

-- ---------------------------------------------------------------------------
-- Time entries: manual entries, timer runs and stand-alone work logs
-- ---------------------------------------------------------------------------
create table if not exists public.time_entries (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references public.members (id) on delete restrict,
  task_id uuid references public.tasks (id) on delete restrict,
  title text not null default '' check (length(title) <= 200),
  description text not null default '' check (length(description) <= 2000),
  project_id uuid references public.work_projects (id) on delete set null,
  work_date date not null,
  minutes int not null check (minutes between 0 and 1440),
  started_at timestamptz,
  ended_at timestamptz,
  source text not null default 'manual' check (source in ('manual', 'timer')),
  link_url text check (link_url is null or (length(link_url) <= 2000 and link_url ~ '^https?://[^[:space:]<>"''\\]+$')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  edited_at timestamptz,
  voided_at timestamptz,
  voided_by uuid references public.members (id) on delete set null,
  void_reason text check (void_reason is null or length(void_reason) <= 500),
  -- A work log names what was done; time against a task can rely on the task title.
  check (task_id is not null or length(btrim(title)) > 0),
  -- Only a running timer has no end and 0 minutes.
  check ((source = 'timer' and ended_at is null) or minutes >= 1),
  check (ended_at is null or started_at is null or ended_at >= started_at)
);
create index if not exists time_entries_member_date on public.time_entries (member_id, work_date desc);
create index if not exists time_entries_task on public.time_entries (task_id) where task_id is not null;
create index if not exists time_entries_date on public.time_entries (work_date);
-- One running timer per person.
create unique index if not exists time_entries_one_running on public.time_entries (member_id)
  where source = 'timer' and ended_at is null and voided_at is null;

-- Every edit and void keeps the before and after values.
create table if not exists public.time_entry_changes (
  id bigint generated always as identity primary key,
  entry_id uuid not null references public.time_entries (id) on delete restrict,
  task_id uuid references public.tasks (id) on delete restrict,
  changed_by uuid references public.members (id) on delete set null,
  action text not null check (action in ('edited', 'voided')),
  old_values jsonb not null,
  new_values jsonb not null,
  reason text not null default '' check (length(reason) <= 500),
  created_at timestamptz not null default now()
);
create index if not exists time_entry_changes_entry on public.time_entry_changes (entry_id, created_at);

-- ---------------------------------------------------------------------------
-- In-app notifications
-- ---------------------------------------------------------------------------
create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references public.members (id) on delete restrict,
  kind text not null check (kind in
    ('assigned', 'review_requested', 'changes_requested', 'approved', 'forwarded', 'feedback',
     'completed', 'closed', 'reopened', 'due_soon', 'overdue', 'review_waiting')),
  task_id uuid references public.tasks (id) on delete restrict,
  actor_id uuid references public.members (id) on delete set null,
  title text not null check (length(title) <= 300),
  body text not null default '' check (length(body) <= 1000),
  dedupe_key text,
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index if not exists notifications_member on public.notifications (member_id, created_at desc);
create unique index if not exists notifications_dedupe on public.notifications (member_id, dedupe_key) where dedupe_key is not null;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
create or replace function private.wf_active()
returns boolean language sql stable set search_path = '' as $$
  select coalesce(current_setting('opspulse.workflow', true), '') = '1'
$$;

create or replace function private.wf_begin()
returns void language sql set search_path = '' as $$
  select set_config('opspulse.workflow', '1', true)
$$;

create or replace function private.wf_end()
returns void language sql set search_path = '' as $$
  select set_config('opspulse.workflow', '', true)
$$;

-- The stage a task is in, also for tasks that never used the workflow.
create or replace function public.task_stage(p_stage text, p_status public.task_status)
returns text language sql immutable set search_path = '' as $$
  select coalesce(p_stage, case p_status::text
    when 'To Do' then 'Created'
    when 'Done' then 'Completed'
    else 'In Progress' end)
$$;

create or replace function private.notify(p_member uuid, p_kind text, p_task uuid, p_title text, p_body text default '', p_key text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := private.member_for_user();
begin
  if p_member is null or p_member is not distinct from v_actor then return; end if;
  if not exists (select 1 from public.members m where m.id = p_member and m.is_active) then return; end if;
  insert into public.notifications (member_id, kind, task_id, actor_id, title, body, dedupe_key)
  values (p_member, p_kind, p_task, v_actor, left(p_title, 300), left(coalesce(p_body, ''), 1000), p_key)
  on conflict (member_id, dedupe_key) where dedupe_key is not null do nothing;
end $$;

create or replace function private.member_name(p_member uuid)
returns text language sql stable security definer set search_path = '' as $$
  select coalesce((select m.name from public.members m where m.id = p_member), 'Someone')
$$;

-- Keep everyone who has held a task able to see it after it moves on.
create or replace function private.keep_participant(p_task uuid, p_member uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_member is null then return; end if;
  if exists (select 1 from public.tasks t where t.id = p_task
             and p_member in (t.created_by, t.assigned_by)) then return; end if;
  insert into public.task_collaborators (task_id, member_id, added_by)
  values (p_task, p_member, private.member_for_user())
  on conflict (task_id, member_id) do nothing;
end $$;

create or replace function private.log_handover(p_task uuid, p_action text, p_from uuid, p_to uuid,
                                                p_before text, p_after text, p_note text)
returns void language sql security definer set search_path = '' as $$
  insert into public.task_handovers (task_id, action, actor_id, from_member_id, to_member_id, stage_before, stage_after, note)
  values (p_task, p_action, private.me(), p_from, p_to, p_before, p_after, coalesce(btrim(p_note), ''))
$$;

-- Load a task for a workflow step: must exist, be visible, not archived. Locks the row.
create or replace function private.wf_task(p_task uuid)
returns public.tasks language plpgsql security definer set search_path = '' as $$
declare t public.tasks;
begin
  if private.me() is null then raise exception 'Not signed in' using errcode = '42501'; end if;
  select * into t from public.tasks where id = p_task for update;
  if not found or not private.can_view_task(t.id, t.owner_id, t.created_by, t.assigned_by) then
    raise exception 'Task not found' using errcode = 'P0002';
  end if;
  if t.archived_at is not null then raise exception 'This task is archived' using errcode = '42501'; end if;
  return t;
end $$;

create or replace function private.require_holder(t public.tasks)
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if private.me() is distinct from t.owner_id and not private.is_manager() then
    raise exception 'Only % (who holds this task now) or an admin can do this', private.member_name(t.owner_id) using errcode = '42501';
  end if;
end $$;

-- Total minutes logged on a task (voided entries and running timers excluded).
create or replace function private.task_minutes(p_task uuid)
returns int language sql stable security definer set search_path = '' as $$
  select coalesce(sum(e.minutes), 0)::int from public.time_entries e
  where e.task_id = p_task and e.voided_at is null and not (e.source = 'timer' and e.ended_at is null)
$$;

-- ---------------------------------------------------------------------------
-- Guard trigger on tasks: direct edits through the API cannot skip the workflow.
-- Named so it runs after tasks_before (triggers fire in name order).
-- ---------------------------------------------------------------------------
create or replace function private.tasks_wf_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  if not private.is_api_caller() or private.wf_active() then return new; end if;
  -- Workflow columns only change through the workflow functions.
  if new.stage is distinct from old.stage or new.reviewer_id is distinct from old.reviewer_id
     or new.review_requested_by is distinct from old.review_requested_by or new.closed_at is distinct from old.closed_at
     or new.closed_by is distinct from old.closed_by or new.source_routine_id is distinct from old.source_routine_id then
    raise exception 'Use the task actions to change the workflow' using errcode = '42501';
  end if;
  if old.stage = 'Closed' and not private.is_manager() then
    raise exception 'This task is closed. Ask an admin to reopen it.' using errcode = '42501';
  end if;
  if old.stage = 'In Review' and not private.is_manager()
     and (new.owner_id is distinct from old.owner_id or new.status is distinct from old.status) then
    raise exception 'This task is waiting for review. The reviewer approves it or asks for changes.' using errcode = '42501';
  end if;
  -- A workflow task only finishes through Mark Completed, which checks the required approvals.
  if old.stage is not null and old.stage not in ('Completed', 'Closed') and new.status = 'Done' and old.status <> 'Done' then
    raise exception 'Use Mark Completed on the task page: it checks that every review is approved.' using errcode = '42501';
  end if;
  -- An admin reopening or reassigning by hand moves the stage along so it never contradicts the status.
  if old.stage in ('Completed', 'Closed') and new.status <> 'Done' then
    new.stage := 'In Progress'; new.closed_at := null; new.closed_by := null; new.stage_changed_at := now();
  elsif old.stage in ('In Review', 'Changes Requested') and new.owner_id is distinct from old.owner_id then
    new.stage := 'In Progress'; new.review_requested_by := null; new.stage_changed_at := now();
  elsif old.stage = 'Created' and new.status <> 'To Do' then
    new.stage := 'In Progress'; new.stage_changed_at := now();
  end if;
  return new;
end $$;

do $$ begin
  if not exists (select 1 from pg_trigger where tgname = 'tasks_wf_guard' and tgrelid = 'public.tasks'::regclass) then
    create trigger tasks_wf_guard before update on public.tasks
      for each row execute function private.tasks_wf_guard();
  end if;
end $$;

-- New task or new holder outside the workflow functions: tell the person it is now theirs.
create or replace function private.tasks_wf_notify()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if private.wf_active() then return null; end if;
  if tg_op = 'INSERT' then
    perform private.notify(new.owner_id, 'assigned', new.id,
      private.member_name(new.assigned_by) || ' assigned you “' || new.title || '”',
      case when new.due_date is not null then 'Due ' || to_char(new.due_date, 'DD Mon') else '' end);
  elsif new.owner_id is distinct from old.owner_id then
    perform private.notify(new.owner_id, 'assigned', new.id,
      private.member_name(private.member_for_user()) || ' assigned you “' || new.title || '”', '');
  end if;
  return null;
end $$;

do $$ begin
  if not exists (select 1 from pg_trigger where tgname = 'tasks_wf_notify' and tgrelid = 'public.tasks'::regclass) then
    create trigger tasks_wf_notify after insert or update of owner_id on public.tasks
      for each row execute function private.tasks_wf_notify();
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Creating tasks (manager-assigned or self-created) and converting routines
-- ---------------------------------------------------------------------------
create or replace function public.work_task_create(
  p_title text, p_details text, p_owners uuid[], p_priority public.task_priority default 'Medium',
  p_start date default null, p_due date default null, p_expected_minutes int default null,
  p_reviewer uuid default null, p_team uuid default null, p_project uuid default null,
  p_links jsonb default '[]'::jsonb, p_source_routine uuid default null)
returns uuid[] language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := private.me();
  v_owner uuid;
  v_id uuid;
  v_ids uuid[] := '{}';
  v_link jsonb;
begin
  if v_me is null then raise exception 'Not signed in' using errcode = '42501'; end if;
  if p_owners is null or cardinality(p_owners) = 0 then raise exception 'Choose who the task is for' using errcode = '23514'; end if;
  if cardinality(p_owners) > 30 then raise exception 'Choose at most 30 people' using errcode = '23514'; end if;
  -- Employees create tasks for themselves; assigning work to other people is for admins.
  if not private.is_manager() and exists (select 1 from unnest(p_owners) o where o is distinct from v_me) then
    raise exception 'Only admins can assign tasks to other people' using errcode = '42501';
  end if;
  if p_due is not null and p_start is not null and p_due < p_start then
    raise exception 'Due date cannot be before the start date' using errcode = '23514';
  end if;
  if p_reviewer is not null then perform private.assert_active_member(p_reviewer, 'Reviewer'); end if;
  if p_source_routine is not null and not exists (
       select 1 from public.routines r where r.id = p_source_routine
       and (private.is_manager() or v_me in (r.owner_id, r.backup_member_id))) then
    raise exception 'Routine not found' using errcode = 'P0002';
  end if;
  perform private.wf_begin();
  foreach v_owner in array (select array_agg(distinct o) from unnest(p_owners) o) loop
    perform private.assert_active_member(v_owner, 'Assigned to');
    insert into public.tasks (title, details, owner_id, assigned_by, created_by, priority, status, start_date, due_date,
                              stage, stage_changed_at, expected_minutes, reviewer_id, team_id, project_id, source_routine_id)
    values (btrim(p_title), coalesce(p_details, ''), v_owner, v_me, v_me, coalesce(p_priority, 'Medium'), 'To Do', p_start, p_due,
            'Created', now(), p_expected_minutes, case when p_reviewer = v_owner then null else p_reviewer end,
            p_team, p_project, p_source_routine)
    returning id into v_id;
    perform private.log_handover(v_id, case when p_source_routine is null then 'created' else 'converted_from_routine' end,
                                 null, v_owner, null, 'Created', '');
    if v_owner <> v_me then
      perform private.notify(v_owner, 'assigned', v_id,
        private.member_name(v_me) || ' assigned you “' || btrim(p_title) || '”',
        concat_ws(' · ', p_priority::text || ' priority',
                  case when p_due is not null then 'due ' || to_char(p_due, 'DD Mon') end));
    end if;
    for v_link in select * from jsonb_array_elements(coalesce(p_links, '[]'::jsonb)) loop
      if coalesce(v_link ->> 'url', '') <> '' then
        insert into public.task_links (task_id, url, label, added_by)
        values (v_id, btrim(v_link ->> 'url'), left(coalesce(v_link ->> 'label', ''), 120), v_me);
      end if;
    end loop;
    v_ids := v_ids || v_id;
  end loop;
  perform private.wf_end();
  return v_ids;
end $$;

-- A routine that needs real work becomes a detailed task. The routine itself does not change.
create or replace function public.routine_to_task(p_routine uuid, p_title text default null, p_details text default '',
  p_owner uuid default null, p_priority public.task_priority default 'Medium', p_due date default null,
  p_expected_minutes int default null, p_reviewer uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare r public.routines; v_ids uuid[];
begin
  select * into r from public.routines where id = p_routine;
  if not found then raise exception 'Routine not found' using errcode = 'P0002'; end if;
  v_ids := public.work_task_create(coalesce(nullif(btrim(p_title), ''), r.title),
    concat_ws(E'\n\n', nullif(btrim(p_details), ''), 'From routine RTN-' || lpad(r.routine_no::text, 3, '0') || ': ' || r.title),
    array[coalesce(p_owner, case when private.is_manager() then r.owner_id else private.me() end)], p_priority, private.today(), p_due, p_expected_minutes, p_reviewer,
    null, null, '[]'::jsonb, p_routine);
  return v_ids[1];
end $$;

-- ---------------------------------------------------------------------------
-- Workflow steps
-- ---------------------------------------------------------------------------
create or replace function public.work_task_start(p_task uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare t public.tasks := private.wf_task(p_task); v_stage text := public.task_stage(t.stage, t.status);
begin
  perform private.require_holder(t);
  if v_stage not in ('Created', 'Changes Requested', 'Approved') then
    raise exception 'This task is already %', lower(v_stage) using errcode = '23514';
  end if;
  perform private.wf_begin();
  update public.tasks set stage = 'In Progress', stage_changed_at = now(),
         status = case when status = 'Blocked' then status else 'Active' end,
         accepted_at = coalesce(accepted_at, now())
   where id = t.id;
  perform private.log_handover(t.id, 'started', null, null, v_stage, 'In Progress', '');
  perform private.wf_end();
  return 'In Progress';
end $$;

create or replace function public.work_task_submit(p_task uuid, p_to uuid, p_note text default '')
returns text language plpgsql security definer set search_path = '' as $$
declare t public.tasks := private.wf_task(p_task); v_stage text := public.task_stage(t.stage, t.status); v_me uuid := private.me();
begin
  perform private.require_holder(t);
  if v_stage not in ('Created', 'In Progress', 'Changes Requested', 'Approved') then
    raise exception 'A % task cannot be sent for review', lower(v_stage) using errcode = '23514';
  end if;
  if p_to is null or p_to = t.owner_id then raise exception 'Choose someone else to review it' using errcode = '23514'; end if;
  perform private.assert_active_member(p_to, 'Reviewer');
  perform private.wf_begin();
  perform private.keep_participant(t.id, t.owner_id);
  update public.tasks set stage = 'In Review', stage_changed_at = now(), owner_id = p_to,
         review_requested_by = t.owner_id,
         status = 'Active', progress_note = left(coalesce(nullif(btrim(p_note), ''), 'Sent for review'), 1000),
         accepted_at = coalesce(accepted_at, now())
   where id = t.id;
  perform private.log_handover(t.id, 'submitted', t.owner_id, p_to, v_stage, 'In Review', p_note);
  if coalesce(btrim(p_note), '') <> '' then
    insert into public.task_comments (task_id, author_id, kind, body) values (t.id, v_me, 'comment', btrim(p_note));
  end if;
  perform private.notify(p_to, 'review_requested', t.id,
    private.member_name(t.owner_id) || ' sent “' || t.title || '” for your review',
    coalesce(nullif(btrim(p_note), ''), ''));
  perform private.wf_end();
  return 'In Review';
end $$;

create or replace function public.work_task_request_changes(p_task uuid, p_feedback text)
returns text language plpgsql security definer set search_path = '' as $$
declare t public.tasks := private.wf_task(p_task); v_back uuid; v_me uuid := private.me();
begin
  perform private.require_holder(t);
  if t.stage is distinct from 'In Review' then raise exception 'This task is not waiting for review' using errcode = '23514'; end if;
  if coalesce(btrim(p_feedback), '') = '' then raise exception 'Say what needs to change' using errcode = '23514'; end if;
  v_back := coalesce(t.review_requested_by, t.created_by);
  perform private.assert_active_member(v_back, 'The person who sent it');
  perform private.wf_begin();
  perform private.keep_participant(t.id, t.owner_id);
  update public.tasks set stage = 'Changes Requested', stage_changed_at = now(), owner_id = v_back,
         review_requested_by = null, status = 'Active', progress_note = left('Changes requested: ' || btrim(p_feedback), 1000)
   where id = t.id;
  perform private.log_handover(t.id, 'changes_requested', t.owner_id, v_back, 'In Review', 'Changes Requested', p_feedback);
  insert into public.task_comments (task_id, author_id, kind, body) values (t.id, v_me, 'feedback', btrim(p_feedback));
  perform private.notify(v_back, 'changes_requested', t.id,
    private.member_name(t.owner_id) || ' asked for changes on “' || t.title || '”', btrim(p_feedback));
  perform private.wf_end();
  return 'Changes Requested';
end $$;

-- Approve. With p_forward_to the task goes on to the next person; without it, back to whoever sent it.
create or replace function public.work_task_approve(p_task uuid, p_forward_to uuid default null, p_note text default '')
returns text language plpgsql security definer set search_path = '' as $$
declare t public.tasks := private.wf_task(p_task); v_next uuid; v_me uuid := private.me();
begin
  perform private.require_holder(t);
  if t.stage is distinct from 'In Review' then raise exception 'This task is not waiting for review' using errcode = '23514'; end if;
  v_next := coalesce(p_forward_to, t.review_requested_by, t.created_by);
  perform private.assert_active_member(v_next, 'Next person');
  perform private.wf_begin();
  perform private.keep_participant(t.id, t.owner_id);
  update public.tasks set stage = 'Approved', stage_changed_at = now(), owner_id = v_next, review_requested_by = null,
         status = 'Active',
         progress_note = left(case when p_forward_to is not null then 'Approved by ' || private.member_name(t.owner_id) || ', forwarded to ' || private.member_name(v_next)
                                   else 'Approved by ' || private.member_name(t.owner_id) end, 1000)
   where id = t.id;
  perform private.log_handover(t.id, 'approved', t.owner_id, v_next, 'In Review', 'Approved', p_note);
  if coalesce(btrim(p_note), '') <> '' then
    insert into public.task_comments (task_id, author_id, kind, body) values (t.id, v_me, 'feedback', btrim(p_note));
  end if;
  if p_forward_to is not null then
    perform private.notify(v_next, 'forwarded', t.id,
      private.member_name(t.owner_id) || ' approved “' || t.title || '” and passed it to you', coalesce(btrim(p_note), ''));
    if t.review_requested_by is not null and t.review_requested_by <> v_next then
      perform private.notify(t.review_requested_by, 'approved', t.id,
        private.member_name(t.owner_id) || ' approved your work on “' || t.title || '”',
        'Forwarded to ' || private.member_name(v_next));
    end if;
  else
    perform private.notify(v_next, 'approved', t.id,
      private.member_name(t.owner_id) || ' approved “' || t.title || '”', coalesce(btrim(p_note), ''));
  end if;
  perform private.wf_end();
  return 'Approved';
end $$;

-- Pass a review on to someone else without deciding (e.g. "Shruti should check the numbers").
create or replace function public.work_task_forward(p_task uuid, p_to uuid, p_note text default '')
returns text language plpgsql security definer set search_path = '' as $$
declare t public.tasks := private.wf_task(p_task); v_me uuid := private.me();
begin
  perform private.require_holder(t);
  if t.stage is distinct from 'In Review' then raise exception 'Only a task in review can be passed on' using errcode = '23514'; end if;
  if p_to is null or p_to = t.owner_id then raise exception 'Choose someone else' using errcode = '23514'; end if;
  perform private.assert_active_member(p_to, 'Next reviewer');
  perform private.wf_begin();
  perform private.keep_participant(t.id, t.owner_id);
  update public.tasks set owner_id = p_to, stage_changed_at = now(),
         progress_note = left('Review passed to ' || private.member_name(p_to), 1000)
   where id = t.id;
  perform private.log_handover(t.id, 'forwarded', t.owner_id, p_to, 'In Review', 'In Review', p_note);
  if coalesce(btrim(p_note), '') <> '' then
    insert into public.task_comments (task_id, author_id, kind, body) values (t.id, v_me, 'comment', btrim(p_note));
  end if;
  perform private.notify(p_to, 'review_requested', t.id,
    private.member_name(t.owner_id) || ' passed “' || t.title || '” to you for review', coalesce(btrim(p_note), ''));
  perform private.wf_end();
  return 'In Review';
end $$;

-- Mark Completed: only when nothing is waiting for review and the required reviewer (if any) approved.
create or replace function public.work_task_complete(p_task uuid, p_note text default '')
returns text language plpgsql security definer set search_path = '' as $$
declare t public.tasks := private.wf_task(p_task); v_stage text := public.task_stage(t.stage, t.status);
begin
  perform private.require_holder(t);
  if v_stage not in ('Created', 'In Progress', 'Approved', 'Changes Requested') then
    raise exception 'A % task cannot be marked completed', lower(v_stage) using errcode = '23514';
  end if;
  if v_stage = 'Changes Requested' then
    raise exception 'Changes were requested. Make them and send it for review again.' using errcode = '23514';
  end if;
  if t.reviewer_id is not null and not exists (
       select 1 from public.task_handovers h where h.task_id = t.id and h.action = 'approved' and h.from_member_id = t.reviewer_id) then
    raise exception '% must approve this task before it can be completed', private.member_name(t.reviewer_id) using errcode = '23514';
  end if;
  perform private.wf_begin();
  update public.tasks set stage = 'Completed', stage_changed_at = now(), status = 'Done',
         progress_note = left(coalesce(nullif(btrim(p_note), ''), 'Completed'), 1000)
   where id = t.id;
  perform private.log_handover(t.id, 'completed', null, null, v_stage, 'Completed', p_note);
  if t.assigned_by <> t.owner_id then
    perform private.notify(t.assigned_by, 'completed', t.id,
      private.member_name(t.owner_id) || ' completed “' || t.title || '”', coalesce(btrim(p_note), ''));
  end if;
  perform private.wf_end();
  return 'Completed';
end $$;

-- Close: final. The holder, the person who assigned it, its creator or an admin.
create or replace function public.work_task_close(p_task uuid, p_note text default '')
returns text language plpgsql security definer set search_path = '' as $$
declare t public.tasks := private.wf_task(p_task); v_me uuid := private.me(); v_stage text;
begin
  if not (private.is_manager() or v_me in (t.owner_id, t.assigned_by, t.created_by)) then
    raise exception 'Only the person holding it, the person who assigned it or an admin can close this task' using errcode = '42501';
  end if;
  v_stage := public.task_stage(t.stage, t.status);
  if v_stage <> 'Completed' then raise exception 'Mark the task completed before closing it' using errcode = '23514'; end if;
  perform private.wf_begin();
  update public.tasks set stage = 'Closed', stage_changed_at = now(), closed_at = now(), closed_by = v_me where id = t.id;
  perform private.log_handover(t.id, 'closed', null, null, 'Completed', 'Closed', p_note);
  perform private.notify(t.assigned_by, 'closed', t.id, private.member_name(v_me) || ' closed “' || t.title || '”', coalesce(btrim(p_note), ''));
  if t.created_by <> t.assigned_by then
    perform private.notify(t.created_by, 'closed', t.id, private.member_name(v_me) || ' closed “' || t.title || '”', coalesce(btrim(p_note), ''));
  end if;
  perform private.wf_end();
  return 'Closed';
end $$;

-- Reopen a completed or closed task (admins and the person who assigned it).
create or replace function public.work_task_reopen(p_task uuid, p_to uuid default null, p_note text default '')
returns text language plpgsql security definer set search_path = '' as $$
declare t public.tasks := private.wf_task(p_task); v_me uuid := private.me(); v_to uuid; v_stage text := public.task_stage(t.stage, t.status);
begin
  if not (private.is_manager() or v_me = t.assigned_by) then
    raise exception 'Only an admin or the person who assigned it can reopen a task' using errcode = '42501';
  end if;
  if v_stage not in ('Completed', 'Closed') then raise exception 'This task is still open' using errcode = '23514'; end if;
  if coalesce(btrim(p_note), '') = '' then raise exception 'Say why it is being reopened' using errcode = '23514'; end if;
  v_to := coalesce(p_to, t.owner_id);
  perform private.assert_active_member(v_to, 'Assigned to');
  perform private.wf_begin();
  perform private.keep_participant(t.id, t.owner_id);
  update public.tasks set stage = 'In Progress', stage_changed_at = now(), status = 'Active', owner_id = v_to,
         closed_at = null, closed_by = null, progress_note = left('Reopened: ' || btrim(p_note), 1000)
   where id = t.id;
  perform private.log_handover(t.id, 'reopened', t.owner_id, v_to, v_stage, 'In Progress', p_note);
  perform private.notify(v_to, 'reopened', t.id, private.member_name(v_me) || ' reopened “' || t.title || '”', btrim(p_note));
  perform private.wf_end();
  return 'In Progress';
end $$;

create or replace function public.work_task_comment(p_task uuid, p_body text)
returns bigint language plpgsql security definer set search_path = '' as $$
declare t public.tasks := private.wf_task(p_task); v_me uuid := private.me(); v_id bigint; v_who uuid;
begin
  if coalesce(btrim(p_body), '') = '' then raise exception 'Write a comment first' using errcode = '23514'; end if;
  insert into public.task_comments (task_id, author_id, kind, body) values (t.id, v_me, 'comment', btrim(p_body)) returning id into v_id;
  -- Tell the people working on it (holder, assigner, the person waiting on the review).
  for v_who in select distinct x from unnest(array[t.owner_id, t.assigned_by, t.review_requested_by]) x where x is not null loop
    perform private.notify(v_who, 'feedback', t.id, private.member_name(v_me) || ' commented on “' || t.title || '”', left(btrim(p_body), 300));
  end loop;
  return v_id;
end $$;

create or replace function public.work_task_add_link(p_task uuid, p_url text, p_label text default '')
returns bigint language plpgsql security definer set search_path = '' as $$
declare t public.tasks := private.wf_task(p_task); v_id bigint;
begin
  insert into public.task_links (task_id, url, label, added_by) values (t.id, btrim(p_url), left(coalesce(btrim(p_label), ''), 120), private.me())
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.work_task_remove_link(p_link bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare l public.task_links; t public.tasks;
begin
  select * into l from public.task_links where id = p_link and removed_at is null;
  if not found then raise exception 'Link not found' using errcode = 'P0002'; end if;
  t := private.wf_task(l.task_id);
  if not (private.is_manager() or private.me() in (l.added_by, t.owner_id, t.assigned_by)) then
    raise exception 'You cannot remove this link' using errcode = '42501';
  end if;
  update public.task_links set removed_at = now(), removed_by = private.me() where id = p_link;
end $$;

-- ---------------------------------------------------------------------------
-- Time
-- ---------------------------------------------------------------------------
-- An entry is locked for its author once the task is completed/closed or approved after it was logged.
create or replace function private.time_entry_locked(e public.time_entries)
returns boolean language sql stable security definer set search_path = '' as $$
  select e.voided_at is not null
    or (e.task_id is not null and (
      exists (select 1 from public.tasks t where t.id = e.task_id and t.stage in ('Completed', 'Closed'))
      or exists (select 1 from public.task_handovers h where h.task_id = e.task_id and h.action = 'approved' and h.created_at > e.created_at)))
$$;

create or replace function private.check_time_task(p_task uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare t public.tasks;
begin
  if p_task is null then return; end if;
  select * into t from public.tasks where id = p_task;
  if not found or not private.can_view_task(t.id, t.owner_id, t.created_by, t.assigned_by) then
    raise exception 'Task not found' using errcode = 'P0002';
  end if;
  if t.archived_at is not null then raise exception 'This task is archived' using errcode = '23514'; end if;
  if t.stage = 'Closed' then raise exception 'This task is closed. Time can no longer be logged on it.' using errcode = '23514'; end if;
end $$;

create or replace function public.time_log(p_task uuid, p_title text, p_description text, p_date date, p_minutes int,
  p_started time default null, p_ended time default null, p_project uuid default null, p_link text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_me uuid := private.me(); v_id uuid; v_tz text := coalesce((select timezone from public.app_settings limit 1), 'UTC');
  v_minutes int := p_minutes;
begin
  if v_me is null then raise exception 'Not signed in' using errcode = '42501'; end if;
  perform private.check_time_task(p_task);
  if p_date is null then p_date := private.today(); end if;
  if p_date > private.today() then raise exception 'Time cannot be logged for a future date' using errcode = '23514'; end if;
  if p_date < private.today() - 60 then raise exception 'Time can be logged up to 60 days back' using errcode = '23514'; end if;
  if p_started is not null and p_ended is not null then
    if p_ended <= p_started then raise exception 'End time must be after start time' using errcode = '23514'; end if;
    if v_minutes is null or v_minutes = 0 then v_minutes := (extract(epoch from (p_ended - p_started)) / 60)::int; end if;
  end if;
  if v_minutes is null or v_minutes < 1 then raise exception 'Enter the time spent' using errcode = '23514'; end if;
  if v_minutes > 960 then raise exception 'One entry can be at most 16 hours' using errcode = '23514'; end if;
  insert into public.time_entries (member_id, task_id, title, description, project_id, work_date, minutes, started_at, ended_at, source, link_url)
  values (v_me, p_task, btrim(coalesce(p_title, '')), btrim(coalesce(p_description, '')),
          coalesce(p_project, (select t.project_id from public.tasks t where t.id = p_task)),
          p_date, v_minutes,
          case when p_started is not null then (p_date + p_started) at time zone v_tz end,
          case when p_ended is not null then (p_date + p_ended) at time zone v_tz end,
          'manual', nullif(btrim(coalesce(p_link, '')), ''))
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.timer_start(p_task uuid default null, p_title text default '', p_project uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_me uuid := private.me(); v_id uuid;
begin
  if v_me is null then raise exception 'Not signed in' using errcode = '42501'; end if;
  if exists (select 1 from public.time_entries e where e.member_id = v_me and e.source = 'timer' and e.ended_at is null and e.voided_at is null) then
    raise exception 'A timer is already running. Stop it first.' using errcode = '23505';
  end if;
  perform private.check_time_task(p_task);
  if p_task is null and coalesce(btrim(p_title), '') = '' then raise exception 'Say what you are working on' using errcode = '23514'; end if;
  insert into public.time_entries (member_id, task_id, title, project_id, work_date, minutes, started_at, source)
  values (v_me, p_task, btrim(coalesce(p_title, '')), coalesce(p_project, (select t.project_id from public.tasks t where t.id = p_task)),
          private.today(), 0, now(), 'timer')
  returning id into v_id;
  return v_id;
end $$;

-- Stop my running timer. Runs longer than 12 hours are capped (a forgotten timer) and say so.
create or replace function public.timer_stop(p_description text default '')
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_me uuid := private.me(); e public.time_entries; v_min int;
begin
  if v_me is null then raise exception 'Not signed in' using errcode = '42501'; end if;
  select * into e from public.time_entries where member_id = v_me and source = 'timer' and ended_at is null and voided_at is null for update;
  if not found then raise exception 'No timer is running' using errcode = 'P0002'; end if;
  v_min := greatest(1, round(extract(epoch from (now() - e.started_at)) / 60.0)::int);
  update public.time_entries
     set ended_at = now(), minutes = least(v_min, 720), updated_at = now(),
         description = btrim(concat_ws(' ', nullif(btrim(coalesce(p_description, '')), ''),
                                      case when v_min > 720 then '(timer ran ' || v_min / 60 || 'h; capped at 12h)' end))
   where id = e.id;
  return e.id;
end $$;

create or replace function public.time_entry_edit(p_entry uuid, p_date date, p_minutes int, p_title text, p_description text, p_reason text default '')
returns void language plpgsql security definer set search_path = '' as $$
declare v_me uuid := private.me(); e public.time_entries; v_new public.time_entries;
begin
  if v_me is null then raise exception 'Not signed in' using errcode = '42501'; end if;
  select * into e from public.time_entries where id = p_entry for update;
  if not found or not (e.member_id = v_me or private.is_manager()) then raise exception 'Entry not found' using errcode = 'P0002'; end if;
  if e.voided_at is not null then raise exception 'This entry was removed' using errcode = '23514'; end if;
  if e.source = 'timer' and e.ended_at is null then raise exception 'Stop the timer first' using errcode = '23514'; end if;
  if private.time_entry_locked(e) and not private.is_manager() then
    raise exception 'This time was approved with the task and is locked. Ask an admin to correct it.' using errcode = '42501';
  end if;
  if e.member_id <> v_me and coalesce(btrim(p_reason), '') = '' then
    raise exception 'Say why you are changing someone else''s time' using errcode = '23514';
  end if;
  if p_minutes is null or p_minutes < 1 or p_minutes > 960 then raise exception 'Time must be between 1 minute and 16 hours' using errcode = '23514'; end if;
  if p_date is null or p_date > private.today() then raise exception 'Choose a date that is not in the future' using errcode = '23514'; end if;
  if e.task_id is null and coalesce(btrim(p_title), '') = '' then raise exception 'A work log needs a title' using errcode = '23514'; end if;
  update public.time_entries set work_date = p_date, minutes = p_minutes, title = btrim(coalesce(p_title, '')),
         description = btrim(coalesce(p_description, '')), edited_at = now(), updated_at = now()
   where id = e.id returning * into v_new;
  insert into public.time_entry_changes (entry_id, task_id, changed_by, action, old_values, new_values, reason)
  values (e.id, e.task_id, v_me, 'edited',
          jsonb_build_object('work_date', e.work_date, 'minutes', e.minutes, 'title', e.title, 'description', e.description),
          jsonb_build_object('work_date', v_new.work_date, 'minutes', v_new.minutes, 'title', v_new.title, 'description', v_new.description),
          coalesce(btrim(p_reason), ''));
end $$;

-- "Delete" a time entry: it stays in the database, marked removed, with who and why.
create or replace function public.time_entry_void(p_entry uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_me uuid := private.me(); e public.time_entries;
begin
  if v_me is null then raise exception 'Not signed in' using errcode = '42501'; end if;
  select * into e from public.time_entries where id = p_entry for update;
  if not found or not (e.member_id = v_me or private.is_manager()) then raise exception 'Entry not found' using errcode = 'P0002'; end if;
  if e.voided_at is not null then return; end if;
  if private.time_entry_locked(e) and not private.is_manager() then
    raise exception 'This time was approved with the task and is locked. Ask an admin to correct it.' using errcode = '42501';
  end if;
  if coalesce(btrim(p_reason), '') = '' then raise exception 'Say why this time is being removed' using errcode = '23514'; end if;
  update public.time_entries set voided_at = now(), voided_by = v_me, void_reason = left(btrim(p_reason), 500), updated_at = now(),
         ended_at = coalesce(ended_at, case when source = 'timer' then now() end), minutes = greatest(minutes, 1)
   where id = e.id;
  insert into public.time_entry_changes (entry_id, task_id, changed_by, action, old_values, new_values, reason)
  values (e.id, e.task_id, v_me, 'voided', jsonb_build_object('minutes', e.minutes, 'work_date', e.work_date),
          jsonb_build_object('minutes', 0), btrim(p_reason));
end $$;

-- ---------------------------------------------------------------------------
-- Notifications: reminders (generated when someone opens the app) and read marks
-- ---------------------------------------------------------------------------
create or replace function public.work_reminders_refresh()
returns int language plpgsql security definer set search_path = '' as $$
declare v_me uuid := private.me(); v_today date := private.today(); v_n int := 0; r record;
begin
  if v_me is null then return 0; end if;
  for r in select t.id, t.title, t.due_date from public.tasks t
           where t.owner_id = v_me and t.archived_at is null and t.status <> 'Done' and t.due_date is not null
             and t.due_date between v_today - 30 and v_today + 1 loop
    if r.due_date < v_today then
      perform private.notify_self(v_me, 'overdue', r.id, '“' || r.title || '” is overdue',
        'It was due ' || to_char(r.due_date, 'DD Mon'), 'overdue:' || r.id || ':' || v_today);
    else
      perform private.notify_self(v_me, 'due_soon', r.id, '“' || r.title || '” is due ' || case when r.due_date = v_today then 'today' else 'tomorrow' end,
        '', 'due:' || r.id || ':' || r.due_date);
    end if;
    v_n := v_n + 1;
  end loop;
  for r in select t.id, t.title, t.stage_changed_at, t.review_requested_by from public.tasks t
           where t.owner_id = v_me and t.stage = 'In Review' and t.archived_at is null
             and t.stage_changed_at < now() - interval '24 hours' loop
    perform private.notify_self(v_me, 'review_waiting', r.id,
      '“' || r.title || '” has waited ' || greatest(1, extract(day from now() - r.stage_changed_at)::int) || ' day(s) for your review',
      'Sent by ' || private.member_name(r.review_requested_by), 'waiting:' || r.id || ':' || v_today);
    v_n := v_n + 1;
  end loop;
  -- The person waiting on a slow review hears about it too.
  for r in select t.id, t.title, t.owner_id from public.tasks t
           where t.review_requested_by = v_me and t.stage = 'In Review' and t.archived_at is null
             and t.stage_changed_at < now() - interval '48 hours' loop
    perform private.notify_self(v_me, 'review_waiting', r.id,
      '“' || r.title || '” is still waiting for ' || private.member_name(r.owner_id) || '’s review', '',
      'waiting-sender:' || r.id || ':' || v_today);
  end loop;
  return v_n;
end $$;

-- Same as notify, but allowed to address the signed-in person (reminders are for yourself).
create or replace function private.notify_self(p_member uuid, p_kind text, p_task uuid, p_title text, p_body text, p_key text)
returns void language sql security definer set search_path = '' as $$
  insert into public.notifications (member_id, kind, task_id, actor_id, title, body, dedupe_key)
  values (p_member, p_kind, p_task, null, left(p_title, 300), left(coalesce(p_body, ''), 1000), p_key)
  on conflict (member_id, dedupe_key) where dedupe_key is not null do nothing
$$;

create or replace function public.notifications_mark_read(p_ids uuid[] default null)
returns int language plpgsql security definer set search_path = '' as $$
declare v_me uuid := private.me(); v_n int;
begin
  if v_me is null then raise exception 'Not signed in' using errcode = '42501'; end if;
  update public.notifications set read_at = now()
   where member_id = v_me and read_at is null and (p_ids is null or id = any (p_ids));
  get diagnostics v_n = row_count;
  return v_n;
end $$;

-- Projects (admins and managers).
create or replace function public.work_project_save(p_id uuid, p_name text, p_team uuid default null, p_active boolean default true)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if not private.is_manager() then raise exception 'Only admins can manage projects' using errcode = '42501'; end if;
  if p_id is null then
    insert into public.work_projects (name, team_id, is_active, created_by) values (btrim(p_name), p_team, coalesce(p_active, true), private.me())
    returning id into v_id;
  else
    update public.work_projects set name = btrim(p_name), team_id = p_team, is_active = coalesce(p_active, true), updated_at = now()
     where id = p_id returning id into v_id;
    if v_id is null then raise exception 'Project not found' using errcode = 'P0002'; end if;
  end if;
  return v_id;
end $$;

-- ---------------------------------------------------------------------------
-- Views (row access follows the underlying tables)
-- ---------------------------------------------------------------------------
create or replace view public.work_task_board with (security_invoker = true) as
select
  b.*,
  public.task_stage(t.stage, t.status) as stage,
  t.stage is not null as in_workflow,
  t.expected_minutes,
  t.reviewer_id, rv.name as reviewer_name,
  t.review_requested_by, rq.name as review_requested_by_name,
  t.team_id, tm.name as team_name,
  t.project_id, pj.name as project_name,
  t.source_routine_id, t.accepted_at, t.stage_changed_at, t.closed_at, t.closed_by,
  coalesce(tt.minutes, 0)::int as logged_minutes,
  coalesce(tt.people, 0)::int as logged_people
from public.task_board b
join public.tasks t on t.id = b.id
left join public.members rv on rv.id = t.reviewer_id
left join public.members rq on rq.id = t.review_requested_by
left join public.teams tm on tm.id = t.team_id
left join public.work_projects pj on pj.id = t.project_id
left join lateral (
  select sum(e.minutes) as minutes, count(distinct e.member_id) as people
  from public.time_entries e
  where e.task_id = t.id and e.voided_at is null and not (e.source = 'timer' and e.ended_at is null)
) tt on true;

create or replace view public.time_entry_board with (security_invoker = true) as
select e.id, e.member_id, m.name as member_name, e.task_id,
       case when e.task_id is not null then 'TSK-' || lpad(t.task_no::text, 3, '0') end as task_code,
       coalesce(nullif(e.title, ''), t.title) as title, e.title as own_title, t.title as task_title,
       e.description, e.project_id, p.name as project_name, e.work_date, e.minutes, e.started_at, e.ended_at, e.source,
       (e.source = 'timer' and e.ended_at is null and e.voided_at is null) as is_running,
       e.link_url, e.created_at, e.edited_at, e.voided_at, e.void_reason, e.voided_by,
       private.time_entry_locked(e) as is_locked,
       (select mt.team_id from public.member_teams mt where mt.member_id = e.member_id and mt.effective_from <= e.work_date
         order by mt.effective_from desc limit 1) as team_id
from public.time_entries e
join public.members m on m.id = e.member_id
left join public.tasks t on t.id = e.task_id
left join public.work_projects p on p.id = e.project_id;

-- ---------------------------------------------------------------------------
-- Row Level Security and grants
-- ---------------------------------------------------------------------------
alter table public.work_projects enable row level security;
alter table public.task_handovers enable row level security;
alter table public.task_comments enable row level security;
alter table public.task_links enable row level security;
alter table public.time_entries enable row level security;
alter table public.time_entry_changes enable row level security;
alter table public.notifications enable row level security;

grant select on public.work_projects, public.task_handovers, public.task_comments, public.task_links,
                public.time_entries, public.time_entry_changes, public.notifications to authenticated;
grant select on public.work_task_board, public.time_entry_board to authenticated;

create policy work_projects_read on public.work_projects for select to authenticated
  using (private.me() is not null);
create policy task_handovers_read on public.task_handovers for select to authenticated
  using (exists (select 1 from public.tasks t where t.id = task_id));
create policy task_comments_read on public.task_comments for select to authenticated
  using (exists (select 1 from public.tasks t where t.id = task_id));
create policy task_links_read on public.task_links for select to authenticated
  using (exists (select 1 from public.tasks t where t.id = task_id));
create policy time_entries_read on public.time_entries for select to authenticated
  using (private.me() is not null and (member_id = private.me() or private.is_manager()
         or (task_id is not null and exists (select 1 from public.tasks t where t.id = task_id))));
create policy time_entry_changes_read on public.time_entry_changes for select to authenticated
  using (exists (select 1 from public.time_entries e where e.id = entry_id));
create policy notifications_read on public.notifications for select to authenticated
  using (member_id = private.me());

-- Writes only through the functions above, and only for signed-in people.
revoke execute on function
  public.task_stage(text, public.task_status),
  public.work_task_create(text, text, uuid[], public.task_priority, date, date, int, uuid, uuid, uuid, jsonb, uuid),
  public.routine_to_task(uuid, text, text, uuid, public.task_priority, date, int, uuid),
  public.work_task_start(uuid),
  public.work_task_submit(uuid, uuid, text),
  public.work_task_request_changes(uuid, text),
  public.work_task_approve(uuid, uuid, text),
  public.work_task_forward(uuid, uuid, text),
  public.work_task_complete(uuid, text),
  public.work_task_close(uuid, text),
  public.work_task_reopen(uuid, uuid, text),
  public.work_task_comment(uuid, text),
  public.work_task_add_link(uuid, text, text),
  public.work_task_remove_link(bigint),
  public.time_log(uuid, text, text, date, int, time, time, uuid, text),
  public.timer_start(uuid, text, uuid),
  public.timer_stop(text),
  public.time_entry_edit(uuid, date, int, text, text, text),
  public.time_entry_void(uuid, text),
  public.work_reminders_refresh(),
  public.notifications_mark_read(uuid[]),
  public.work_project_save(uuid, text, uuid, boolean)
from public, anon;
grant execute on function
  public.task_stage(text, public.task_status),
  public.work_task_create(text, text, uuid[], public.task_priority, date, date, int, uuid, uuid, uuid, jsonb, uuid),
  public.routine_to_task(uuid, text, text, uuid, public.task_priority, date, int, uuid),
  public.work_task_start(uuid),
  public.work_task_submit(uuid, uuid, text),
  public.work_task_request_changes(uuid, text),
  public.work_task_approve(uuid, uuid, text),
  public.work_task_forward(uuid, uuid, text),
  public.work_task_complete(uuid, text),
  public.work_task_close(uuid, text),
  public.work_task_reopen(uuid, uuid, text),
  public.work_task_comment(uuid, text),
  public.work_task_add_link(uuid, text, text),
  public.work_task_remove_link(bigint),
  public.time_log(uuid, text, text, date, int, time, time, uuid, text),
  public.timer_start(uuid, text, uuid),
  public.timer_stop(text),
  public.time_entry_edit(uuid, date, int, text, text, text),
  public.time_entry_void(uuid, text),
  public.work_reminders_refresh(),
  public.notifications_mark_read(uuid[]),
  public.work_project_save(uuid, text, uuid, boolean)
to authenticated;
grant execute on all functions in schema private to authenticated;
