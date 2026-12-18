-- CaseTracker: launch hardening and the season features (December 2026).
--
-- HOW TO RUN: Supabase dashboard → SQL Editor → New query → paste this whole
-- file → Run. Supabase warns about "destructive operations" because the script
-- replaces old rules with new ones; confirm it. A small table of results
-- appears at the end.
--
-- It is one transaction: either all of it happens or none of it. Running it
-- again is harmless. No rows are removed (it counts them before and after and
-- undoes itself if a number changed). It works whether or not the July
-- domain-lock migration was ever run, and replaces it.
--
-- The same end state for a brand-new project is in ../schema.sql.

begin;
set local lock_timeout = '15s';       -- if the app is busy, stop and say so instead of hanging
set local statement_timeout = '40s';    -- the SQL editor itself gives up after about a minute

lock table public.members, public.competitions, public.teams, public.team_members,
  public.interests, public.app_config, public.sync_requests in access exclusive mode;

-- Note how things stood, for the report at the end.
do $$
declare v_policy text;
begin
  select qual into v_policy from pg_policies where schemaname = 'public' and tablename = 'members' and policyname = 'members_select';
  perform set_config('casetracker.lock', case
    when v_policy like '%can_read%' then 'this migration had already been run; run again without harm'
    when v_policy like '%email_ok%' then 'it had been applied'
    else 'it had NOT been applied: until now any signed-in Google account could read the roster. Closed.' end, false);
  perform set_config('casetracker.counts', (select format('%s people, %s competitions, %s teams, %s team places, %s interests',
    (select count(*) from public.members), (select count(*) from public.competitions), (select count(*) from public.teams),
    (select count(*) from public.team_members), (select count(*) from public.interests))), false);
end $$;

-- ── New columns ──────────────────────────────────────

-- A list of at most p_max short, non-empty texts.
create or replace function public.short_list(p_list text[], p_max int, p_len int) returns boolean
language sql immutable set search_path = public as
$$ select cardinality(p_list) <= p_max
      and not exists (select 1 from unnest(p_list) x where x is null or btrim(x) = '' or char_length(x) > p_len) $$;

alter table public.members
  add column if not exists email_imported boolean not null default false,
  add column if not exists batch  text   not null default '' constraint members_batch check (char_length(batch) <= 40),
  add column if not exists skills text[] not null default '{}' constraint members_skills check (public.short_list(skills, 20, 40)),
  add column if not exists themes text[] not null default '{}' constraint members_themes check (public.short_list(themes, 20, 40)),
  add column if not exists bio    text   not null default '' constraint members_bio check (char_length(bio) <= 200);

alter table public.teams
  add column if not exists created_by  uuid,
  add column if not exists stage       text    not null default 'forming' constraint teams_stage check (stage in
    ('forming', 'registered', 'in_rounds', 'finals', 'won', 'runner_up', 'podium', 'out', 'withdrawn')),
  add column if not exists looking_for text[]  not null default '{}' constraint teams_looking_for check (public.short_list(looking_for, 10, 40)),
  add column if not exists open_to_requests boolean not null default true,
  add column if not exists open_join boolean not null default false;

alter table public.team_members
  add column if not exists added_by uuid;   -- unknown, so empty, for everyone already in a team

alter table public.app_config
  add column if not exists current_batch text not null default '' constraint app_config_batch check (char_length(current_batch) <= 40);

-- Fill them from what is already known. Triggers are off for this, so nobody's
-- "last edited by" is overwritten. On a second run nothing matches.
alter table public.members disable trigger user;
update public.members set email_imported = true   -- an email on an unclaimed row was put there by an import
  where user_id is null and btrim(coalesce(email, '')) <> '' and not email_imported;
alter table public.members enable trigger user;

alter table public.teams disable trigger user;
update public.teams set created_by = updated_by   -- never edited since it was made, so the last editor is the creator
  where created_by is null and updated_by is not null and updated_at = created_at;
update public.teams set stage = case
    when result = 'winner' then 'won' when result = 'runner-up' then 'runner_up'
    when result = 'eliminated' then 'out' when result = 'finalist' then 'finals'
    when result = 'qualified' or round > 0 then 'in_rounds' else 'registered' end
  where registered and stage = 'forming';
alter table public.teams enable trigger user;

-- ── New tables ───────────────────────────────────────

-- Links a team keeps for itself (deck, drive folder, submission form). A
-- separate table, because everything on `teams` is readable by the whole batch.
create table if not exists public.team_links (
  id         uuid primary key default gen_random_uuid(),
  team_id    text not null references public.teams (id) on delete cascade,
  label      text not null constraint team_links_label check (char_length(btrim(label)) between 1 and 80),
  url        text not null constraint team_links_url check (url ~* '^https?://[^[:space:]]+$' and char_length(url) <= 500),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid
);
create index if not exists team_links_team_idx on public.team_links (team_id);

create table if not exists public.team_tasks (
  id          uuid primary key default gen_random_uuid(),
  team_id     text not null references public.teams (id) on delete cascade,
  title       text not null constraint team_tasks_title check (char_length(btrim(title)) between 1 and 160),
  kind        text not null default 'task' constraint team_tasks_kind check (kind in ('task', 'submission', 'meeting', 'round')),
  due         timestamptz,
  assignee_id text references public.members (id) on delete set null,
  done        boolean not null default false,
  done_by     uuid,
  done_at     timestamptz,
  created_by  uuid,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  updated_by  uuid
);
create index if not exists team_tasks_team_idx on public.team_tasks (team_id);
create index if not exists team_tasks_assignee_idx on public.team_tasks (assignee_id);

-- Asking to join and being invited. Clients never write here directly.
create table if not exists public.team_requests (
  id          uuid primary key default gen_random_uuid(),
  team_id     text not null references public.teams (id) on delete cascade,
  member_id   text not null references public.members (id) on delete cascade,
  direction   text not null constraint team_requests_direction check (direction in ('request', 'invite')),
  message     text not null default '' constraint team_requests_message check (char_length(message) <= 200),
  status      text not null default 'pending' constraint team_requests_status check (status in ('pending', 'accepted', 'declined', 'cancelled')),
  created_by  uuid,
  created_at  timestamptz not null default now(),
  answered_by uuid,
  answered_at timestamptz,
  updated_at  timestamptz not null default now()
);
create unique index if not exists team_requests_one_pending on public.team_requests (team_id, member_id) where status = 'pending';
create index if not exists team_requests_member_idx on public.team_requests (member_id);

-- What people learned, filed under the competition across its seasons
-- (series_key 'hul-lime'), so it outlives both the author and the season.
create table if not exists public.playbook_notes (
  id               uuid primary key default gen_random_uuid(),
  series_key       text not null constraint playbook_notes_series check (series_key ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(series_key) <= 80),
  competition_id   text references public.competitions (id) on delete set null,
  author_member_id text references public.members (id) on delete set null,
  author_name      text not null default '' constraint playbook_notes_author check (char_length(author_name) <= 120),
  season_year      int not null default extract(year from now())::int constraint playbook_notes_year check (season_year between 2000 and 2100),
  result           text not null default '' constraint playbook_notes_result check (char_length(result) <= 60),
  kind             text not null default 'tip' constraint playbook_notes_kind check (kind in ('tip', 'format', 'experience', 'resource')),
  body             text not null constraint playbook_notes_body check (char_length(btrim(body)) between 1 and 2000),
  link             text not null default '' constraint playbook_notes_link check (link = '' or (link ~* '^https?://[^[:space:]]+$' and char_length(link) <= 500)),
  created_by       uuid,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  updated_by       uuid
);
create index if not exists playbook_notes_series_idx on public.playbook_notes (series_key);

create table if not exists public.announcements (
  id         uuid primary key default gen_random_uuid(),
  body       text not null constraint announcements_body check (char_length(btrim(body)) between 1 and 400),
  link       text not null default '' constraint announcements_link check (link = '' or (link ~* '^https?://[^[:space:]]+$' and char_length(link) <= 500)),
  expires_at timestamptz not null default now() + interval '7 days',
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid
);

-- Who did what. Written by triggers only; see audit_row() below.
create table if not exists public.audit_log (
  id             uuid primary key default gen_random_uuid(),
  at             timestamptz not null default now(),
  actor          uuid,                       -- auth user id; null for the sync bot and the SQL editor
  actor_email    text not null default '',
  actor_role     text not null default '',   -- authenticated | service_role | sql-editor
  action         text not null,              -- insert | update | delete
  table_name     text not null,
  row_id         text,                       -- "team|member" and "competition|member" for the two link tables
  competition_id text,
  changed        text[],                     -- updates only: the columns that changed
  old_row        jsonb                       -- the row before; null for inserts
);
create index if not exists audit_log_at_idx on public.audit_log (at desc);

-- ── Who is asking ────────────────────────────────────

create or replace function public.current_email() returns text
language sql stable security definer set search_path = public as
$$ select lower(coalesce(auth.jwt() ->> 'email', '')) $$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as
$$ select exists (select 1 from public.app_config where public.current_email() = any (admin_emails)) $$;

create or replace function public.is_banned() returns boolean
language sql stable security definer set search_path = public as
$$ select exists (select 1 from public.app_config where auth.uid() = any (banned)) $$;

-- The institute gate; admins bypass it. A fresh project with no config row is
-- open to any signed-in account until the setup script has run.
create or replace function public.email_ok() returns boolean
language sql stable security definer set search_path = public as
$$ select public.is_admin()
       or not exists (select 1 from public.app_config)
       or exists (select 1 from public.app_config
                  where email_pattern = ''
                     or public.current_email() ~ ('^(' || email_pattern || ')$')) $$;

create or replace function public.can_read() returns boolean
language sql stable security definer set search_path = public as
$$ select auth.uid() is not null and not public.is_banned() and public.email_ok() $$;

create or replace function public.can_write() returns boolean
language sql stable security definer set search_path = public as
$$ select auth.uid() is not null and not public.is_banned() and public.email_ok() $$;

-- The roster entry this account has claimed, and the teams that person is on.
create or replace function public.my_member_id() returns text
language sql stable security definer set search_path = public as
$$ select id from public.members where user_id = auth.uid() $$;

create or replace function public.my_team_ids() returns text[]
language sql stable security definer set search_path = public as
$$ select coalesce(array_agg(tm.team_id), '{}')
   from public.team_members tm join public.members m on m.id = tm.member_id
   where m.user_id = auth.uid() $$;

-- Whose team is it? The people on it. Whoever made it also has a say, but only
-- while everybody in it was put there by them and nobody else has written tasks
-- or links. Without that limit, anyone could set up empty teams, wait for rivals
-- to fill them, and walk in. Adding the competition gives no say at all.
create or replace function public.has_say(p_team_id text) returns boolean
language sql stable security definer set search_path = public as
$$ select coalesce((select t.id = any (public.my_team_ids())
          or (t.created_by = auth.uid()
              and not exists (select 1 from public.team_members where team_id = t.id and added_by is distinct from auth.uid())
              and not exists (select 1 from public.team_tasks where team_id = t.id and created_by is distinct from auth.uid())
              and not exists (select 1 from public.team_links where team_id = t.id and created_by is distinct from auth.uid()))
        from public.teams t where t.id = p_team_id), false) $$;

-- What every refusing RPC returns: {"ok": false, "reason": …, "message": …}.
-- `reason` is for the app, `message` is written to be shown to a student.
create or replace function public.refuse(p_reason text, p_message text) returns jsonb
language sql immutable set search_path = public as
$$ select jsonb_build_object('ok', false, 'reason', p_reason, 'message', p_message) $$;

-- ── Attribution ──────────────────────────────────────
-- created_by / updated_by come from the signed-in account, never the client.
-- The service role is the exception on insert: a restore has to put the
-- original authors and dates back.

create or replace function public.stamp_row() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if auth.role() = 'service_role' then return new; end if;
    if to_jsonb(new) ? 'created_by' then
      -- Seed / sync rows (deterministic ids) belong to no one, so only admins
      -- can delete them through the creator-delete policy.
      new.created_by := case
        when new.id::text like 'seed_%' or new.id::text like 'unstop_%' then null
        else auth.uid() end;
    end if;
  else
    if to_jsonb(new) ? 'created_at' then new.created_at := old.created_at; end if;
    if to_jsonb(new) ? 'created_by' then new.created_by := old.created_by; end if;
  end if;
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end $$;

drop trigger if exists stamp_members on public.members;
create trigger stamp_members before insert or update on public.members for each row execute function public.stamp_row();
drop trigger if exists stamp_competitions on public.competitions;
create trigger stamp_competitions before insert or update on public.competitions for each row execute function public.stamp_row();
drop trigger if exists stamp_teams on public.teams;
create trigger stamp_teams before insert or update on public.teams for each row execute function public.stamp_row();
drop trigger if exists stamp_app_config on public.app_config;
create trigger stamp_app_config before update on public.app_config for each row execute function public.stamp_row();
drop trigger if exists stamp_team_links on public.team_links;
create trigger stamp_team_links before insert or update on public.team_links for each row execute function public.stamp_row();
drop trigger if exists stamp_team_tasks on public.team_tasks;
create trigger stamp_team_tasks before insert or update on public.team_tasks for each row execute function public.stamp_row();
drop trigger if exists stamp_playbook_notes on public.playbook_notes;
create trigger stamp_playbook_notes before insert or update on public.playbook_notes for each row execute function public.stamp_row();
drop trigger if exists stamp_announcements on public.announcements;
create trigger stamp_announcements before insert or update on public.announcements for each row execute function public.stamp_row();

create or replace function public.stamp_interest() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.role() is distinct from 'service_role' then new.created_by := auth.uid(); end if;
  return new;
end $$;
drop trigger if exists stamp_interests on public.interests;
create trigger stamp_interests before insert on public.interests for each row execute function public.stamp_interest();

-- team_members carries its competition_id (for the one-team-per-person rule);
-- keep it consistent with the team row, and note who put the person there.
create or replace function public.fill_team_competition() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  select competition_id into new.competition_id from public.teams where id = new.team_id;
  if new.competition_id is null then raise exception 'That team no longer exists.'; end if;
  if auth.role() is distinct from 'service_role' then new.added_by := auth.uid(); end if;
  return new;
end $$;
drop trigger if exists fill_team_members_comp on public.team_members;
create trigger fill_team_members_comp before insert on public.team_members for each row execute function public.fill_team_competition();

-- ── Rules on single rows ─────────────────────────────
-- "Client" below means a signed-in browser. The service role and the SQL
-- editor have no auth.uid() and are trusted.

create or replace function public.check_member() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_student boolean := auth.uid() is not null and not public.is_admin();
begin
  if tg_op = 'INSERT' then
    new.email := nullif(lower(btrim(new.email)), '');
    if v_student then
      if new.email is not null then
        raise exception 'Only an admin can put an email on a roster entry.';
      end if;
      if new.skills <> '{}' or new.themes <> '{}' or new.bio <> '' then
        raise exception 'Link this name to your account first, then fill in skills, themes and bio.';
      end if;
      new.batch := '';
    end if;
    if new.batch = '' and auth.role() is distinct from 'service_role' then
      new.batch := coalesce((select current_batch from public.app_config), '');
    end if;
    -- An email on an unclaimed row reserves that row for that address.
    new.email_imported := new.email_imported or (new.email is not null and new.user_id is null);
    return new;
  end if;

  if new.email is distinct from old.email then
    new.email := nullif(lower(btrim(new.email)), '');
    if new.email is null then new.email_imported := false;
    elsif new.user_id is null then new.email_imported := true; end if;
  end if;
  if v_student then
    if new.batch is distinct from old.batch then
      raise exception 'Only an admin can move someone to another batch.';
    end if;
    if (new.skills, new.themes, new.bio) is distinct from (old.skills, old.themes, old.bio)
       and old.user_id is distinct from auth.uid() then
      raise exception 'You can only edit your own skills, themes and bio.';
    end if;
    -- A name nobody has linked yet is everyone's to correct; a linked one is not.
    if (new.name, new.gender, new.background, new.domain, new.section, new.color)
         is distinct from (old.name, old.gender, old.background, old.domain, old.section, old.color)
       and old.user_id is not null and old.user_id is distinct from auth.uid() then
      raise exception 'Only % or an admin can edit this profile.', old.name;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists check_members on public.members;
create trigger check_members before insert or update on public.members for each row execute function public.check_member();

create or replace function public.check_competition() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not public.is_admin()
     and new.archived is distinct from (case when tg_op = 'UPDATE' then old.archived else false end) then
    raise exception 'Only an admin can archive or bring back a competition.';
  end if;
  -- Teams are refused new people by team_size, so lowering it shuts other
  -- people's teams. Setting the first limit is fine while every team fits.
  if tg_op = 'UPDATE' and auth.uid() is not null and not public.is_admin()
     and coalesce(new.team_size, 0) > 0 and new.team_size is distinct from old.team_size
     and (new.team_size < old.team_size
          or (coalesce(old.team_size, 0) <= 0
              and new.team_size < greatest(2, (select max(n) from (select count(*) as n from public.team_members
                                                where competition_id = old.id group by team_id) s))))
     and exists (select 1 from public.teams t where t.competition_id = old.id and not public.has_say(t.id)) then
    raise exception 'Other people have teams in this competition, so only an admin can make the team size smaller.';
  end if;
  return new;
end $$;
drop trigger if exists check_competitions on public.competitions;
create trigger check_competitions before insert or update on public.competitions for each row execute function public.check_competition();

-- Deleting a competition deletes its teams and all they hold, so whoever added
-- it can do that only while they could delete each of those teams. Runs as the
-- caller, like check_team_delete() below.
create or replace function public.check_competition_delete() returns trigger
language plpgsql set search_path = public as $$
begin
  if current_user in ('authenticated', 'anon') and not public.is_admin()
     and exists (select 1 from public.teams t where t.competition_id = old.id and not public.has_say(t.id)) then
    raise exception 'Other people have teams in this competition, so only an admin can delete it.';
  end if;
  return old;
end $$;
drop trigger if exists check_competition_deletes on public.competitions;
create trigger check_competition_deletes before delete on public.competitions for each row execute function public.check_competition_delete();

-- `stage` is the new field, `registered` the one older app versions know.
-- forming = not registered; withdrawn = either; every other stage = registered.
-- Runs as the caller, like check_team_delete() below: leaving a team or moving
-- to another one clears the lead from inside a trusted function.
create or replace function public.check_team() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if new.stage = 'forming' and new.registered then new.stage := 'registered'; end if;
    if new.stage not in ('forming', 'withdrawn') then new.registered := true; end if;
    return new;
  end if;

  if (new.name, new.registered, new.round, new.result, new.lead_id, new.notes,
      new.locked, new.stage, new.looking_for, new.open_to_requests, new.open_join)
     is distinct from (old.name, old.registered, old.round, old.result, old.lead_id, old.notes,
      old.locked, old.stage, old.looking_for, old.open_to_requests, old.open_join)
     and current_user in ('authenticated', 'anon') and not public.is_admin() and not public.has_say(old.id) then
    raise exception 'Only people in this team or an admin can change that.';
  end if;

  if new.stage is distinct from old.stage then
    if new.stage = 'forming' then new.registered := false;
    elsif new.stage <> 'withdrawn' then new.registered := true; end if;
  elsif new.registered and not old.registered then
    new.stage := 'registered';
  elsif old.registered and not new.registered and new.stage <> 'withdrawn' then
    if new.stage <> 'registered' and auth.uid() is not null then
      raise exception 'This team is past registration. Change its stage instead.';
    end if;
    new.stage := 'forming';
  end if;
  return new;
end $$;
drop trigger if exists check_teams on public.teams;
create trigger check_teams before insert or update on public.teams for each row execute function public.check_team();

-- Runs as the caller on purpose: cascades and the trusted functions run as the
-- table owner, and must not be stopped by it.
create or replace function public.check_team_delete() returns trigger
language plpgsql set search_path = public as $$
begin
  if current_user in ('authenticated', 'anon') and not public.is_admin() and not public.has_say(old.id) then
    raise exception 'Only people in this team or an admin can delete it.';
  end if;
  return old;
end $$;
drop trigger if exists check_team_deletes on public.teams;
create trigger check_team_deletes before delete on public.teams for each row execute function public.check_team_delete();

-- Size and lock hold for every path into a team, admins and functions
-- included. Locking the team row makes two people racing for one seat queue up.
create or replace function public.check_team_join() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_name text; v_locked boolean; v_max int; v_count int;
begin
  if auth.uid() is null then return new; end if;
  select t.name, t.locked, c.team_size into v_name, v_locked, v_max
    from public.teams t join public.competitions c on c.id = t.competition_id
    where t.id = new.team_id for update of t;
  if exists (select 1 from public.team_members where team_id = new.team_id and member_id = new.member_id) then
    return new; -- already there: the primary key decides what happens
  end if;
  if v_locked then raise exception '% is locked.', v_name; end if;
  select count(*) into v_count from public.team_members where team_id = new.team_id;
  if v_max > 0 and v_count >= v_max then raise exception '% is full (% of %).', v_name, v_count, v_max; end if;
  return new;
end $$;
drop trigger if exists check_team_joins on public.team_members;
create trigger check_team_joins before insert on public.team_members for each row execute function public.check_team_join();

-- Someone got into a team: settle what they had pending for that competition.
-- Invites from other teams stay open; taking one up later is their own choice.
create or replace function public.settle_requests() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.role() = 'service_role' then return null; end if; -- restores bring their own statuses
  update public.team_requests r
     set status = case when r.team_id = new.team_id then 'accepted' else 'cancelled' end,
         answered_by = auth.uid(), answered_at = now(), updated_at = now()
    from public.teams t
   where t.id = r.team_id and t.competition_id = new.competition_id
     and r.member_id = new.member_id and r.status = 'pending'
     and (r.team_id = new.team_id or r.direction = 'request');
  return null;
end $$;
drop trigger if exists settle_requests on public.team_members;
create trigger settle_requests after insert on public.team_members for each row execute function public.settle_requests();

-- Someone left a team: their tasks go back to the pile.
create or replace function public.unassign_tasks() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.team_tasks set assignee_id = null where team_id = old.team_id and assignee_id = old.member_id;
  return null;
end $$;
drop trigger if exists unassign_tasks on public.team_members;
create trigger unassign_tasks after delete on public.team_members for each row execute function public.unassign_tasks();

create or replace function public.check_team_link() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return new; end if;
  perform 1 from public.teams where id = new.team_id for update;
  if (select count(*) from public.team_links where team_id = new.team_id) >= 12 then
    raise exception 'A team can keep 12 links at most. Remove one first.';
  end if;
  return new;
end $$;
drop trigger if exists check_team_links on public.team_links;
create trigger check_team_links before insert on public.team_links for each row execute function public.check_team_link();

create or replace function public.check_team_task() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return new; end if;
  if tg_op = 'INSERT' then
    perform 1 from public.teams where id = new.team_id for update;
    if (select count(*) from public.team_tasks where team_id = new.team_id) >= 100 then
      raise exception 'A team can have 100 tasks at most. Delete some finished ones first.';
    end if;
  end if;
  if new.assignee_id is not null
     and (tg_op = 'INSERT' or new.assignee_id is distinct from old.assignee_id)
     and not exists (select 1 from public.team_members where team_id = new.team_id and member_id = new.assignee_id) then
    raise exception 'A task can only go to someone in this team.';
  end if;
  if not new.done then
    new.done_by := null; new.done_at := null;
  elsif tg_op = 'INSERT' or not old.done then
    new.done_by := auth.uid(); new.done_at := now();
  end if;
  return new;
end $$;
drop trigger if exists check_team_tasks on public.team_tasks;
create trigger check_team_tasks before insert or update on public.team_tasks for each row execute function public.check_team_task();

-- A note keeps its author's name as text, so it outlives the roster entry.
-- An admin can post a senior's advice by sending that person's author_name.
create or replace function public.check_note() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_me text; v_name text;
begin
  new.series_key := lower(btrim(new.series_key));
  if tg_op = 'UPDATE' or auth.uid() is null then return new; end if;
  select id, name into v_me, v_name from public.members where user_id = auth.uid();
  if public.is_admin() and btrim(new.author_name) <> '' then
    new.author_member_id := null;
  elsif v_me is not null then
    new.author_member_id := v_me; new.author_name := v_name;
  elsif public.is_admin() then
    new.author_member_id := null; new.author_name := 'Admin';
  else
    raise exception 'Pick your name from the roster first, then post.';
  end if;
  return new;
end $$;
drop trigger if exists check_notes on public.playbook_notes;
create trigger check_notes before insert or update on public.playbook_notes for each row execute function public.check_note();

-- The settings that can lock everyone out are checked here, whoever saves them.
create or replace function public.check_config() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_linked int; v_matched int; v_sample text;
begin
  new.admin_emails := coalesce((select array_agg(distinct lower(btrim(e))) from unnest(new.admin_emails) e where btrim(e) <> ''), '{}');
  if cardinality(new.admin_emails) = 0 then
    raise exception 'There has to be at least one admin.';
  end if;

  new.email_pattern := btrim(new.email_pattern);
  if new.email_pattern <> '' and (tg_op = 'INSERT' or new.email_pattern is distinct from old.email_pattern) then
    begin
      perform '' ~ new.email_pattern, '' ~ ('^(' || new.email_pattern || ')$');
    exception when invalid_regular_expression then
      raise exception 'That email pattern is not a valid regular expression. Example: .*@email[.]iimcal[.]ac[.]in';
    end;
    if auth.uid() is not null then
      if not (public.current_email() = any (new.admin_emails)
              or public.current_email() ~ ('^(' || new.email_pattern || ')$')) then
        raise exception 'That would lock you out: you are not on the admin list and % does not match the pattern.', public.current_email();
      end if;
      select count(*), count(*) filter (where email ~ ('^(' || new.email_pattern || ')$')), min(email)
        into v_linked, v_matched, v_sample
        from public.members where user_id is not null and email is not null;
      if v_linked > 0 and v_matched = 0 then
        raise exception 'That pattern would lock out all % linked students (for example %). It has to match the whole address, like .*@email[.]iimcal[.]ac[.]in', v_linked, v_sample;
      end if;
    end if;
  end if;

  if tg_op = 'UPDATE' and auth.uid() is not null and new.min_client_version is distinct from old.min_client_version
     and (new.min_client_version < 1 or new.min_client_version > old.min_client_version + 1) then
    raise exception 'The minimum version can only go up one step at a time (it is % now). A number higher than the live app locks everyone out.', old.min_client_version;
  end if;
  return new;
end $$;
drop trigger if exists check_app_config on public.app_config;
create trigger check_app_config before insert or update on public.app_config for each row execute function public.check_config();

-- ── The 20-row guard ─────────────────────────────────
-- One request from a student can touch 20 rows at most. Runs as the caller, so
-- it sees who is really asking: the service role, cascades and the trusted
-- functions (which run as the owner) pass.

create or replace function public.guard_bulk() returns trigger
language plpgsql set search_path = public as $$
declare v_rows int;
begin
  if current_user not in ('authenticated', 'anon') or public.is_admin() then return null; end if;
  select count(*) into v_rows from changed_rows;
  if tg_table_name = 'members' and tg_op = 'INSERT' and v_rows > 1 then
    raise exception 'Only an admin can import a list of people. Add people one at a time, or send an admin the list.';
  end if;
  if v_rows > 20 then
    raise exception 'That would change % rows at once. Only an admin can change more than 20 in one go.', v_rows;
  end if;
  return null;
end $$;

do $$
declare t text;
begin
  foreach t in array array['members', 'competitions', 'teams', 'team_members', 'interests', 'sync_requests',
                           'team_links', 'team_tasks', 'playbook_notes', 'announcements'] loop
    execute format('drop trigger if exists guard_bulk_insert on public.%I', t);
    execute format('drop trigger if exists guard_bulk_update on public.%I', t);
    execute format('drop trigger if exists guard_bulk_delete on public.%I', t);
    execute format('create trigger guard_bulk_insert after insert on public.%I referencing new table as changed_rows for each statement execute function public.guard_bulk()', t);
    execute format('create trigger guard_bulk_update after update on public.%I referencing old table as changed_rows for each statement execute function public.guard_bulk()', t);
    execute format('create trigger guard_bulk_delete after delete on public.%I referencing old table as changed_rows for each statement execute function public.guard_bulk()', t);
  end loop;
end $$;

-- ── Audit log ────────────────────────────────────────
-- Who did what, when, and the row as it was before. Kept to the newest 20,000
-- entries and 180 days; one entry is at most about 8 KB, so the worst case is
-- 160 MB and the normal case a few MB. The 6-hourly backups hold a copy.

create or replace function public.trim_audit_log() returns void
language sql security definer set search_path = public as $$
  delete from public.audit_log
   where at < now() - interval '180 days'
      or at <= (select a.at from public.audit_log a order by a.at desc offset 20000 limit 1)
$$;

create or replace function public.audit_row() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_old jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  v_row jsonb := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
  v_changed text[];
  v_bot boolean := coalesce(auth.role(), '') = 'service_role';
begin
  if tg_op = 'UPDATE' then
    select array_agg(n.key order by n.key) into v_changed from jsonb_each(v_row) n
      where n.value is distinct from v_old -> n.key and n.key not in ('updated_at', 'updated_by');
    if v_changed is null then return null; end if; -- nothing really changed
  end if;
  -- The sync bot refreshes dates and counts all day, and a restore re-inserts
  -- whole tables. Neither belongs here; what it deletes or rewrites does.
  if v_bot and (
       (tg_op = 'INSERT' and tg_table_name <> 'competitions')
       or (tg_op = 'UPDATE' and tg_table_name = 'competitions' and v_changed <@ array[
             'deadline', 'status', 'prize', 'register_count', 'views_count', 'archived', 'timeline', 'tags', 'unstop_id', 'source'])) then
    return null;
  end if;

  if octet_length(v_old::text) > 8000 then
    select jsonb_object_agg(key, case when jsonb_typeof(value) = 'string' and char_length(value #>> '{}') > 300
                                      then to_jsonb(left(value #>> '{}', 300) || ' [cut]') else value end)
      into v_old from jsonb_each(v_old);
    if octet_length(v_old::text) > 8000 then
      v_old := jsonb_build_object('id', v_old -> 'id', 'name', left(v_old ->> 'name', 200), 'cut', true);
    end if;
  end if;

  insert into public.audit_log (at, actor, actor_email, actor_role, action, table_name, row_id, competition_id, changed, old_row)
  values (clock_timestamp(), auth.uid(), public.current_email(), coalesce(auth.role(), 'sql-editor'), lower(tg_op), tg_table_name,
          case tg_table_name
            when 'team_members' then (v_row ->> 'team_id') || '|' || (v_row ->> 'member_id')
            when 'interests' then (v_row ->> 'competition_id') || '|' || (v_row ->> 'member_id')
            else v_row ->> 'id' end,
          case when tg_table_name = 'competitions' then v_row ->> 'id' else v_row ->> 'competition_id' end,
          v_changed, v_old);
  if random() < 0.01 then perform public.trim_audit_log(); end if;
  return null;
end $$;

do $$
declare t text;
begin
  foreach t in array array['members', 'competitions', 'teams', 'team_members', 'interests',
                           'team_links', 'team_tasks', 'playbook_notes', 'announcements'] loop
    execute format('drop trigger if exists audit_row on public.%I', t);
    execute format('create trigger audit_row after insert or update or delete on public.%I for each row execute function public.audit_row()', t);
  end loop;
end $$;

-- ── RPCs: names ──────────────────────────────────────

-- One profile per account, and never someone else's: a row an admin imported
-- with an email can only be claimed from that address.
create or replace function public.claim_profile(p_member_id text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_target public.members%rowtype;
begin
  if v_uid is null then return public.refuse('signed-out', 'Sign in first.'); end if;
  if not public.can_write() then
    return public.refuse('blocked', 'This account can''t make changes. Sign in with your institute account, or ask an admin.');
  end if;
  select * into v_target from public.members where id = p_member_id for update;
  if not found then return public.refuse('missing', 'That name is no longer on the roster.'); end if;
  if v_target.user_id is not null and v_target.user_id <> v_uid then
    return public.refuse('taken', 'Someone has already linked that name. If that is wrong, ask an admin to release it.');
  end if;
  if v_target.user_id is null and v_target.email_imported
     and lower(v_target.email) <> public.current_email() and not public.is_admin() then
    return public.refuse('email-mismatch', 'That name is set aside for a different email address. If it is you, ask an admin to correct the email on it.');
  end if;
  update public.members
     set user_id = null, claimed_at = null, email = case when email_imported then email end
   where user_id = v_uid and id <> p_member_id;
  update public.members
     set user_id = v_uid, claimed_at = coalesce(claimed_at, now()),
         email = case when email_imported then email else public.current_email() end
   where id = p_member_id;
  return jsonb_build_object('ok', true);
end $$;

-- Unlink a name: yours, or anyone's if you are an admin. An imported email stays.
create or replace function public.release_profile(p_member_id text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not (public.is_admin()
          or exists (select 1 from public.members where id = p_member_id and user_id = auth.uid())) then
    raise exception 'You can only unlink your own name.';
  end if;
  update public.members
     set user_id = null, claimed_at = null, email = case when email_imported then email end
   where id = p_member_id;
end $$;

-- Admin: correct the email a name is reserved for ('' removes the reservation).
create or replace function public.set_member_email(p_member_id text, p_email text) returns void
language plpgsql security definer set search_path = public as $$
declare v_email text := nullif(lower(btrim(p_email)), ''); v_claimed boolean;
begin
  if not public.is_admin() then raise exception 'Only an admin can change the email on a roster entry.'; end if;
  if v_email is not null and v_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' then raise exception 'That does not look like an email address.'; end if;
  select user_id is not null into v_claimed from public.members where id = p_member_id for update;
  if not found then raise exception 'That name is no longer on the roster.'; end if;
  if v_claimed then raise exception 'That name is linked to an account. Release it first, then change the email.'; end if;
  update public.members set email = v_email where id = p_member_id;
end $$;

-- Admin: merge two entries for the same person. One transaction.
create or replace function public.merge_members(p_loser text, p_keeper text) returns void
language plpgsql security definer set search_path = public as $$
declare v_loser public.members%rowtype;
begin
  if not (public.is_admin() or coalesce(auth.role(), '') = 'service_role') then raise exception 'Only an admin can merge people.'; end if;
  if p_loser = p_keeper then raise exception 'Pick two different people to merge.'; end if;
  select * into v_loser from public.members where id = p_loser for update;
  if not found then raise exception 'The duplicate is no longer on the roster.'; end if;
  perform 1 from public.members where id = p_keeper for update;
  if not found then raise exception 'The person to keep is no longer on the roster.'; end if;

  -- memberships: repoint unless the keeper is already in a team of that competition
  update public.team_members tm set member_id = p_keeper
    where tm.member_id = p_loser
      and not exists (select 1 from public.team_members k
                      where k.competition_id = tm.competition_id and k.member_id = p_keeper);
  update public.team_tasks t set assignee_id = p_keeper
    where t.assignee_id = p_loser
      and exists (select 1 from public.team_members k where k.team_id = t.team_id and k.member_id = p_keeper);
  delete from public.team_members where member_id = p_loser;
  update public.teams set lead_id = p_keeper where lead_id = p_loser;

  insert into public.interests (competition_id, member_id)
    select competition_id, p_keeper from public.interests where member_id = p_loser
    on conflict do nothing;
  delete from public.interests where member_id = p_loser;

  update public.team_requests r set member_id = p_keeper
    where r.member_id = p_loser
      and not exists (select 1 from public.team_requests k where k.team_id = r.team_id and k.member_id = p_keeper);
  update public.playbook_notes set author_member_id = p_keeper where author_member_id = p_loser;

  -- free the unique user_id before moving the claim
  update public.members set user_id = null, claimed_at = null where id = p_loser;
  update public.members k set
      email_imported = case when k.email is null then v_loser.email_imported else k.email_imported end,
      email      = coalesce(k.email, v_loser.email),
      user_id    = v_loser.user_id,
      claimed_at = v_loser.claimed_at
    where k.id = p_keeper and k.user_id is null;
  update public.members k set
      section = case when k.section = ''   then v_loser.section else k.section end,
      color   = case when k.color   = ''   then v_loser.color   else k.color end,
      skills  = case when k.skills  = '{}' then v_loser.skills  else k.skills end,
      themes  = case when k.themes  = '{}' then v_loser.themes  else k.themes end,
      bio     = case when k.bio     = ''   then v_loser.bio     else k.bio end
    where k.id = p_keeper;
  delete from public.members where id = p_loser;
end $$;

-- ── RPCs: teams ──────────────────────────────────────

-- Teams compete, so nobody gets into one, and its tasks and links, unless it
-- agrees. These are the cases where there is nobody to ask: the team is open to
-- all, it is still the caller's own, or it is empty and holds nothing private.
create or replace function public.can_walk_in(p_team_id text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select t.open_join or public.has_say(t.id)
        or not (exists (select 1 from public.team_members where team_id = t.id)
                or exists (select 1 from public.team_tasks where team_id = t.id)
                or exists (select 1 from public.team_links where team_id = t.id))
      from public.teams t where t.id = p_team_id), false)
$$;

-- The only way in or out of a team. Puts one person in one team, or in none
-- when p_target is empty. Everything is checked before the old membership goes,
-- so a refusal changes nothing. Internal; p_why says who is asking:
--   'join'    the person, for themselves
--   'agreed'  both sides have said yes (an accepted request or invite)
--   'move'    someone at the board. Admins may move anyone. Everyone else, the
--             person who added the competition included, may add people to a
--             team they have a say in (has_say), take people out of one, and
--             always take themselves out.
create or replace function public.place_member(p_comp text, p_member text, p_target text, p_why text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_from public.teams%rowtype; v_to public.teams%rowtype; v_max int; v_count int; v_person text;
        v_self boolean := coalesce(p_member = public.my_member_id(), false);
        v_any boolean := p_why = 'agreed' or (p_why = 'move' and public.is_admin());
begin
  -- Person first, then both teams in a fixed order: races queue up, never deadlock.
  select name into v_person from public.members where id = p_member for no key update;
  if not found then return public.refuse('no-such-person', 'That person is no longer on the roster.'); end if;
  perform 1 from public.teams t
    where t.competition_id = p_comp
      and (t.id = p_target or t.id in (select team_id from public.team_members where competition_id = p_comp and member_id = p_member))
    order by t.id for update;
  select t.* into v_from from public.teams t join public.team_members tm on tm.team_id = t.id
    where tm.competition_id = p_comp and tm.member_id = p_member;

  if coalesce(p_target, '') = '' then
    if v_from.id is null then return jsonb_build_object('ok', true, 'already', true); end if;
    if v_from.locked then return public.refuse('locked', format('%s is locked. Unlock it first.', v_from.name)); end if;
  else
    select t.* into v_to from public.teams t where t.id = p_target and t.competition_id = p_comp;
    if not found then return public.refuse('missing', 'That team no longer exists.'); end if;
    if v_to.id = v_from.id then return jsonb_build_object('ok', true, 'already', true, 'team_id', v_to.id); end if;
    if v_to.locked then return public.refuse('locked', format('%s is locked.', v_to.name)); end if;
    if v_from.locked then
      return public.refuse('current-team-locked', format('%s is in %s, which is locked. It has to be unlocked first.', v_person, v_from.name));
    end if;
    select team_size into v_max from public.competitions where id = p_comp;
    select count(*) into v_count from public.team_members where team_id = p_target;
    if v_max > 0 and v_count >= v_max then
      return public.refuse('full', format('%s is full (%s of %s).', v_to.name, v_count, v_max));
    end if;
  end if;

  if not v_any then
    if v_from.id is not null and not v_self and not public.has_say(v_from.id) then
      return public.refuse('not-yours', format('%s is in %s. Only %s or that team can change that.', v_person, v_from.name, v_person));
    end if;
    if v_to.id is not null and v_self and not public.can_walk_in(v_to.id) then
      return public.refuse('ask-first', case when v_count > 0 then format('Ask %s to let you in.', v_to.name)
        else format('%s is empty but still has its old tasks and links. Ask an admin, or start a new team.', v_to.name) end);
    end if;
    if v_to.id is not null and not v_self and not public.has_say(v_to.id) then
      return public.refuse('not-yours', format('Only people in %s can add someone to it.', v_to.name));
    end if;
  end if;

  if v_from.id is not null then
    delete from public.team_members where team_id = v_from.id and member_id = p_member;
    if v_from.lead_id = p_member then update public.teams set lead_id = '' where id = v_from.id; end if;
  end if;
  if v_to.id is not null then
    insert into public.team_members (team_id, competition_id, member_id) values (v_to.id, p_comp, p_member);
  end if;
  return jsonb_strip_nulls(jsonb_build_object('ok', true, 'team_id', v_to.id, 'moved_from', v_from.name));
end $$;

-- Move someone (the drag and drop board).
create or replace function public.move_member_to_team(p_comp text, p_member text, p_target text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not public.can_write() then
    return public.refuse('blocked', 'This account can''t make changes. Sign in with your institute account, or ask an admin.');
  end if;
  return public.place_member(p_comp, p_member, p_target, 'move');
end $$;

-- Why this account cannot act as a student right now; null when it can.
create or replace function public.not_ready() returns jsonb
language sql stable security definer set search_path = public as $$
  select case
    when auth.uid() is null then public.refuse('signed-out', 'Sign in first.')
    when not public.can_write() then public.refuse('blocked', 'This account can''t make changes. Sign in with your institute account, or ask an admin.')
    when public.my_member_id() is null then public.refuse('no-profile', 'Pick your name from the roster first.')
  end
$$;

-- Put yourself in a team, where can_walk_in() allows it; otherwise the answer is
-- 'ask-first' and request_to_join is the way. If you are in another team for the
-- same competition you are moved. Calling it twice is fine.
create or replace function public.join_team(p_team_id text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_stop jsonb := public.not_ready(); v_comp text;
begin
  if v_stop is not null then return v_stop; end if;
  select competition_id into v_comp from public.teams where id = p_team_id;
  if not found then return public.refuse('missing', 'That team no longer exists.'); end if;
  return public.place_member(v_comp, public.my_member_id(), p_team_id, 'join');
end $$;

-- Take yourself out of a team. Calling it twice is fine.
create or replace function public.leave_team(p_team_id text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_stop jsonb := public.not_ready(); v_comp text;
begin
  if v_stop is not null then return v_stop; end if;
  select competition_id into v_comp from public.team_members
    where team_id = p_team_id and member_id = public.my_member_id();
  if not found then return jsonb_build_object('ok', true, 'already', true); end if;
  return public.place_member(v_comp, public.my_member_id(), null, 'join');
end $$;

-- Auto-balance and shuffle. Admins only.
--   p_assignments: {"teamId": ["memberId", …]};  p_new_teams: [{"id", "name"}]
--   p_clear_leads = false (auto-balance): only ADDS people who are free now.
--   p_clear_leads = true (shuffle): reseats the listed people. Anyone who
--     joined since the app last refreshed keeps their place.
-- Nobody who was in a team ends up in none. Locked teams are never touched.
create or replace function public.apply_team_assignments(
  p_comp text, p_assignments jsonb default '{}', p_new_teams jsonb default '[]', p_clear_leads boolean default false
) returns void
language plpgsql security definer set search_path = public as $$
declare r record; v_max int; v_open text[]; v_left text[] := '{}'; v_team text; v_member text;
begin
  if auth.role() is distinct from 'service_role' and not (public.can_write() and public.is_admin()) then
    raise exception 'Only an admin can auto-balance or shuffle teams.';
  end if;
  select team_size into v_max from public.competitions where id = p_comp;
  if not found then raise exception 'That competition no longer exists.'; end if;
  if jsonb_array_length(coalesce(p_new_teams, '[]')) > 300 then raise exception 'That is too many new teams at once.'; end if;

  insert into public.teams (id, competition_id, name)
    select x.id, p_comp, coalesce(x.name, 'Team') from jsonb_to_recordset(coalesce(p_new_teams, '[]')) as x(id text, name text)
    on conflict (id) do nothing;
  perform 1 from public.teams where competition_id = p_comp order by id for update;
  select coalesce(array_agg(t.id), '{}') into v_open from public.teams t
    where t.competition_id = p_comp and not t.locked and coalesce(p_assignments, '{}') ? t.id;

  if p_clear_leads then
    delete from public.team_members tm
      where tm.team_id = any (v_open)
        and tm.member_id in (select x from jsonb_each(p_assignments) a, jsonb_array_elements_text(a.value) x);
    update public.teams set lead_id = '' where id = any (v_open) and lead_id <> '';
  end if;

  for r in
    select a.key as team_id, m.id as member_id
      from jsonb_each(coalesce(p_assignments, '{}')) a
      cross join lateral jsonb_array_elements_text(a.value) with ordinality m(id, seat)
      join public.members p on p.id = m.id
      order by m.seat, a.key
  loop
    continue when exists (select 1 from public.team_members where competition_id = p_comp and member_id = r.member_id);
    if r.team_id = any (v_open)
       and (v_max <= 0 or (select count(*) from public.team_members where team_id = r.team_id) < v_max) then
      insert into public.team_members (team_id, competition_id, member_id) values (r.team_id, p_comp, r.member_id);
    elsif p_clear_leads then
      v_left := array_append(v_left, r.member_id);
    end if;
  end loop;

  -- Shuffle only: a latecomer took the seat, so find another one or open a team.
  foreach v_member in array v_left loop
    continue when exists (select 1 from public.team_members where competition_id = p_comp and member_id = v_member);
    select t.id into v_team from public.teams t
      left join public.team_members tm on tm.team_id = t.id
      where t.id = any (v_open)
      group by t.id having v_max <= 0 or count(tm.member_id) < v_max
      order by count(tm.member_id), t.id limit 1;
    if not found then
      v_team := 'team_' || replace(gen_random_uuid()::text, '-', '');
      insert into public.teams (id, competition_id, name)
        select v_team, p_comp, 'Team ' || (count(*) + 1) from public.teams where competition_id = p_comp;
      v_open := array_append(v_open, v_team);
    end if;
    insert into public.team_members (team_id, competition_id, member_id) values (v_team, p_comp, v_member);
  end loop;
end $$;

-- ── RPCs: requests and invites ───────────────────────

-- Ask to join. One open item per team and person, 10 open requests per person.
create or replace function public.request_to_join(p_team_id text, p_message text default '') returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_stop jsonb := public.not_ready(); v_me text := public.my_member_id(); v_team public.teams%rowtype;
        v_max int; v_open public.team_requests%rowtype; v_id uuid; v_text text := btrim(coalesce(p_message, ''));
begin
  if v_stop is not null then return v_stop; end if;
  if char_length(v_text) > 200 then return public.refuse('too-long', 'Keep the message under 200 characters.'); end if;
  perform 1 from public.members where id = v_me for no key update; -- one request at a time per person
  select * into v_team from public.teams where id = p_team_id;
  if not found then return public.refuse('missing', 'That team no longer exists.'); end if;
  if exists (select 1 from public.team_members where team_id = p_team_id and member_id = v_me) then
    return jsonb_build_object('ok', true, 'already', true);
  end if;
  select * into v_open from public.team_requests where team_id = p_team_id and member_id = v_me and status = 'pending';
  if found then
    if v_open.direction = 'invite' then
      return public.refuse('already-invited', format('%s has already invited you. Accept the invite instead.', v_team.name)) || jsonb_build_object('id', v_open.id);
    end if;
    return jsonb_build_object('ok', true, 'already', true, 'id', v_open.id);
  end if;
  if v_team.locked then return public.refuse('locked', format('%s is locked.', v_team.name)); end if;
  select team_size into v_max from public.competitions where id = v_team.competition_id;
  if v_max > 0 and (select count(*) from public.team_members where team_id = p_team_id) >= v_max then
    return public.refuse('full', format('%s is full.', v_team.name));
  end if;
  if public.can_walk_in(p_team_id) then
    return public.refuse('can-join', format('You can join %s straight away, no need to ask.', v_team.name));
  end if;
  if not exists (select 1 from public.team_members where team_id = p_team_id) then
    return public.refuse('not-open', format('%s is empty, so nobody can answer. Ask an admin, or start a new team.', v_team.name));
  end if;
  if not v_team.open_to_requests then return public.refuse('not-open', format('%s is not taking requests.', v_team.name)); end if;
  if (select count(*) from public.team_requests where member_id = v_me and status = 'pending' and direction = 'request') >= 10 then
    return public.refuse('too-many', 'You have 10 requests open already. Cancel one first.');
  end if;
  delete from public.team_requests where team_id = p_team_id and member_id = v_me; -- keep only the latest per pair
  insert into public.team_requests (team_id, member_id, direction, message, created_by)
    values (p_team_id, v_me, 'request', v_text, auth.uid()) returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;

-- Invite someone to a team you are on. 20 open invites per sender.
create or replace function public.invite_to_team(p_team_id text, p_member_id text, p_message text default '') returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_stop jsonb := public.not_ready(); v_team public.teams%rowtype; v_name text;
        v_max int; v_open public.team_requests%rowtype; v_id uuid; v_text text := btrim(coalesce(p_message, ''));
begin
  if v_stop is not null then return v_stop; end if;
  if char_length(v_text) > 200 then return public.refuse('too-long', 'Keep the message under 200 characters.'); end if;
  select * into v_team from public.teams where id = p_team_id;
  if not found then return public.refuse('missing', 'That team no longer exists.'); end if;
  if not (p_team_id = any (public.my_team_ids())) then
    return public.refuse('not-on-team', format('Only people in %s can invite someone to it.', v_team.name));
  end if;
  select name into v_name from public.members where id = p_member_id for no key update;
  if not found then return public.refuse('no-such-person', 'That person is no longer on the roster.'); end if;
  if exists (select 1 from public.team_members where team_id = p_team_id and member_id = p_member_id) then
    return jsonb_build_object('ok', true, 'already', true);
  end if;
  select * into v_open from public.team_requests where team_id = p_team_id and member_id = p_member_id and status = 'pending';
  if found then
    if v_open.direction = 'request' then
      return public.refuse('already-asked', format('%s has already asked to join. Accept that request instead.', v_name)) || jsonb_build_object('id', v_open.id);
    end if;
    return jsonb_build_object('ok', true, 'already', true, 'id', v_open.id);
  end if;
  if v_team.locked then return public.refuse('locked', format('%s is locked. Unlock it before inviting anyone.', v_team.name)); end if;
  select team_size into v_max from public.competitions where id = v_team.competition_id;
  if v_max > 0 and (select count(*) from public.team_members where team_id = p_team_id) >= v_max then
    return public.refuse('full', format('%s is full.', v_team.name));
  end if;
  if (select count(*) from public.team_requests where created_by = auth.uid() and status = 'pending' and direction = 'invite') >= 20 then
    return public.refuse('too-many', 'You have 20 invites open already. Cancel one first.');
  end if;
  delete from public.team_requests where team_id = p_team_id and member_id = p_member_id;
  insert into public.team_requests (team_id, member_id, direction, message, created_by)
    values (p_team_id, p_member_id, 'invite', v_text, auth.uid()) returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;

-- Say yes or no. The team answers a request; the invited person answers an invite.
create or replace function public.answer_team_request(p_id uuid, p_accept boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_stop jsonb := public.not_ready(); r public.team_requests%rowtype; v_comp text; v_res jsonb := '{}';
        v_answer text := case when p_accept then 'accepted' else 'declined' end;
begin
  if v_stop is not null then return v_stop; end if;
  select * into r from public.team_requests where id = p_id;
  if not found or not (r.member_id = public.my_member_id() or r.team_id = any (public.my_team_ids())) then
    return public.refuse('missing', 'That request is no longer there.');
  end if;
  if r.direction = 'request' and not (r.team_id = any (public.my_team_ids())) then
    return public.refuse('not-yours', 'Only the team can answer this request.');
  end if;
  if r.direction = 'invite' and r.member_id <> public.my_member_id() then
    return public.refuse('not-yours', 'Only the person invited can answer this.');
  end if;
  -- The person first, like every other way into a team, so races queue up.
  perform 1 from public.members where id = r.member_id for no key update;
  select * into r from public.team_requests where id = p_id for update;
  if not found then return public.refuse('missing', 'That request is no longer there.'); end if;
  if r.status = v_answer then return jsonb_build_object('ok', true, 'already', true, 'status', r.status); end if;
  if r.status <> 'pending' then return public.refuse('closed', format('This was already %s.', r.status)); end if;
  if p_accept then
    select competition_id into v_comp from public.teams where id = r.team_id;
    v_res := public.place_member(v_comp, r.member_id, r.team_id, 'agreed');
    if not (v_res ->> 'ok')::boolean then return v_res; end if; -- still pending, nothing changed
  end if;
  update public.team_requests
     set status = v_answer, answered_by = auth.uid(), answered_at = now(), updated_at = now()
   where id = p_id;
  return v_res || jsonb_build_object('ok', true, 'status', v_answer);
end $$;

-- Take back your own request, or an invite your team sent.
create or replace function public.cancel_team_request(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_stop jsonb := public.not_ready(); r public.team_requests%rowtype;
begin
  if v_stop is not null then return v_stop; end if;
  select * into r from public.team_requests where id = p_id for update;
  if not found or not (r.member_id = public.my_member_id() or r.team_id = any (public.my_team_ids())) then
    return public.refuse('missing', 'That request is no longer there.');
  end if;
  if r.direction = 'request' and r.member_id <> public.my_member_id() then
    return public.refuse('not-yours', 'Only the person who asked can cancel this. You can decline it.');
  end if;
  if r.direction = 'invite' and not (r.team_id = any (public.my_team_ids())) then
    return public.refuse('not-yours', 'Only the team can cancel an invite. You can decline it.');
  end if;
  if r.status = 'cancelled' then return jsonb_build_object('ok', true, 'already', true, 'status', 'cancelled'); end if;
  if r.status <> 'pending' then return public.refuse('closed', format('This was already %s.', r.status)); end if;
  update public.team_requests set status = 'cancelled', answered_by = auth.uid(), answered_at = now(), updated_at = now() where id = p_id;
  return jsonb_build_object('ok', true, 'status', 'cancelled');
end $$;

-- ── RPCs: a new year ─────────────────────────────────

-- Everyone added from now on belongs to p_batch; finished competitions are
-- archived. People, teams and notes from before all stay. The app counts an
-- empty batch as the current one, so people without one get the name of the
-- batch that is ending. The very first call has no such name and leaves them.
create or replace function public.start_new_batch(p_batch text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_batch text := btrim(coalesce(p_batch, '')); v_before text; v_labelled int := 0; v_archived int; v_undated int;
        v_today text := to_char(now() at time zone 'Asia/Kolkata', 'YYYY-MM-DD');
begin
  if not public.is_admin() then raise exception 'Only an admin can start a new batch.'; end if;
  if v_batch = '' or char_length(v_batch) > 40 then raise exception 'Give the new batch a short name, for example 2027-29.'; end if;
  select current_batch into v_before from public.app_config for update;
  update public.app_config set current_batch = v_batch where current_batch <> v_batch;
  if v_before <> '' and v_before <> v_batch then
    update public.members set batch = v_before where batch = '';
    get diagnostics v_labelled = row_count;
  end if;

  -- Finished = marked completed, or every known date (timeline included) has passed.
  with last_day as (
    select c.id, c.status, greatest(to_char(c.deadline, 'YYYY-MM-DD'),
             (select max(e ->> 'date')
                from jsonb_array_elements(case when jsonb_typeof(c.timeline) = 'array' then c.timeline else '[]' end) e
               where e ->> 'date' ~ '^\d{4}-\d{2}-\d{2}$')) as ends
      from public.competitions c where not c.archived)
  update public.competitions c set archived = true
    from last_day d where d.id = c.id and (d.status = 'completed' or d.ends < v_today);
  get diagnostics v_archived = row_count;
  select count(*) into v_undated from public.competitions where not archived and deadline is null;
  return jsonb_build_object('ok', true, 'batch', v_batch, 'previous', v_before, 'already', v_before = v_batch,
                            'labelled', v_labelled, 'archived', v_archived, 'undated_left', v_undated);
end $$;

-- ── Who can read and write what ──────────────────────
-- Every check is wrapped in (select …), so it runs once per statement instead
-- of once per row. At 4,800 memberships that was the difference between about
-- 650 ms and 3 ms.

alter table public.members        enable row level security;
alter table public.competitions   enable row level security;
alter table public.teams          enable row level security;
alter table public.team_members   enable row level security;
alter table public.interests      enable row level security;
alter table public.app_config     enable row level security;
alter table public.sync_requests  enable row level security;
alter table public.team_links     enable row level security;
alter table public.team_tasks     enable row level security;
alter table public.team_requests  enable row level security;
alter table public.playbook_notes enable row level security;
alter table public.announcements  enable row level security;
alter table public.audit_log      enable row level security;

-- The batch reads everything in this block; outsiders and banned accounts nothing.
drop policy if exists members_select on public.members;
create policy members_select on public.members for select to authenticated using ((select public.can_read()));
drop policy if exists competitions_select on public.competitions;
create policy competitions_select on public.competitions for select to authenticated using ((select public.can_read()));
drop policy if exists teams_select on public.teams;
create policy teams_select on public.teams for select to authenticated using ((select public.can_read()));
drop policy if exists team_members_select on public.team_members;
create policy team_members_select on public.team_members for select to authenticated using ((select public.can_read()));
drop policy if exists interests_select on public.interests;
create policy interests_select on public.interests for select to authenticated using ((select public.can_read()));
drop policy if exists app_config_select on public.app_config;
create policy app_config_select on public.app_config for select to authenticated using ((select public.can_read()));
drop policy if exists playbook_notes_select on public.playbook_notes;
create policy playbook_notes_select on public.playbook_notes for select to authenticated using ((select public.can_read()));
drop policy if exists announcements_select on public.announcements;
create policy announcements_select on public.announcements for select to authenticated
  using ((select public.can_read()) and (expires_at > now() or (select public.is_admin())));

-- Shared, community-trust writes. The finer rules (20 rows, who may delete a
-- competition or a team, or lock one) are the triggers above, so that a refusal explains itself.
drop policy if exists members_insert on public.members;
create policy members_insert on public.members for insert to authenticated with check ((select public.can_write()));
drop policy if exists members_update on public.members;
create policy members_update on public.members for update to authenticated
  using ((select public.can_write())) with check ((select public.can_write()));
drop policy if exists members_delete on public.members;
create policy members_delete on public.members for delete to authenticated using ((select public.is_admin()));

drop policy if exists competitions_insert on public.competitions;
create policy competitions_insert on public.competitions for insert to authenticated with check ((select public.can_write()));
drop policy if exists competitions_update on public.competitions;
create policy competitions_update on public.competitions for update to authenticated
  using ((select public.can_write())) with check ((select public.can_write()));
drop policy if exists competitions_delete on public.competitions;
create policy competitions_delete on public.competitions for delete to authenticated
  using ((select public.can_write()) and ((select public.is_admin()) or created_by = (select auth.uid())));

drop policy if exists teams_all on public.teams;
drop policy if exists teams_insert on public.teams;
create policy teams_insert on public.teams for insert to authenticated with check ((select public.can_write()));
drop policy if exists teams_update on public.teams;
create policy teams_update on public.teams for update to authenticated
  using ((select public.can_write())) with check ((select public.can_write()));
drop policy if exists teams_delete on public.teams;
create policy teams_delete on public.teams for delete to authenticated using ((select public.can_write()));

drop policy if exists team_members_all on public.team_members; -- written only by the functions, see place_member

drop policy if exists interests_all on public.interests;
drop policy if exists interests_insert on public.interests;
create policy interests_insert on public.interests for insert to authenticated with check ((select public.can_write()));
drop policy if exists interests_delete on public.interests;
create policy interests_delete on public.interests for delete to authenticated using ((select public.can_write()));

drop policy if exists app_config_update on public.app_config;
create policy app_config_update on public.app_config for update to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

drop policy if exists sync_requests_insert on public.sync_requests;
create policy sync_requests_insert on public.sync_requests for insert to authenticated
  with check ((select public.can_write()) and status = 'pending' and requested_by = (select auth.uid()));
drop policy if exists sync_requests_select on public.sync_requests;
create policy sync_requests_select on public.sync_requests for select to authenticated
  using ((select public.can_read()) and ((select public.is_admin()) or requested_by = (select auth.uid())));

-- Private to one team (and admins): rivals in the batch must not see these.
drop policy if exists team_links_all on public.team_links;
create policy team_links_all on public.team_links for all to authenticated
  using ((select public.can_write()) and ((select public.is_admin()) or team_id = any ((select public.my_team_ids())::text[])))
  with check ((select public.can_write()) and ((select public.is_admin()) or team_id = any ((select public.my_team_ids())::text[])));
drop policy if exists team_tasks_all on public.team_tasks;
create policy team_tasks_all on public.team_tasks for all to authenticated
  using ((select public.can_write()) and ((select public.is_admin()) or team_id = any ((select public.my_team_ids())::text[])))
  with check ((select public.can_write()) and ((select public.is_admin()) or team_id = any ((select public.my_team_ids())::text[])));

-- The team and the person concerned, nobody else. Written only by the RPCs.
drop policy if exists team_requests_select on public.team_requests;
create policy team_requests_select on public.team_requests for select to authenticated
  using ((select public.can_read()) and (member_id = (select public.my_member_id()) or team_id = any ((select public.my_team_ids())::text[])));

drop policy if exists playbook_notes_insert on public.playbook_notes;
create policy playbook_notes_insert on public.playbook_notes for insert to authenticated with check ((select public.can_write()));
drop policy if exists playbook_notes_update on public.playbook_notes;
create policy playbook_notes_update on public.playbook_notes for update to authenticated
  using ((select public.can_write()) and (created_by = (select auth.uid()) or author_member_id = (select public.my_member_id())))
  with check ((select public.can_write()));
drop policy if exists playbook_notes_delete on public.playbook_notes;
create policy playbook_notes_delete on public.playbook_notes for delete to authenticated
  using ((select public.can_write()) and ((select public.is_admin()) or created_by = (select auth.uid()) or author_member_id = (select public.my_member_id())));

drop policy if exists announcements_insert on public.announcements;
create policy announcements_insert on public.announcements for insert to authenticated with check ((select public.is_admin()));
drop policy if exists announcements_update on public.announcements;
create policy announcements_update on public.announcements for update to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
drop policy if exists announcements_delete on public.announcements;
create policy announcements_delete on public.announcements for delete to authenticated using ((select public.is_admin()));

drop policy if exists audit_log_select on public.audit_log;
create policy audit_log_select on public.audit_log for select to authenticated using ((select public.is_admin()));

-- Grants are spelled out because newer Supabase projects no longer open new
-- tables to the API by themselves. Columns left out (claims, authors, dates)
-- can only be set by the database.
revoke all on public.members, public.competitions, public.teams, public.team_members, public.interests,
  public.app_config, public.sync_requests, public.team_links, public.team_tasks, public.team_requests,
  public.playbook_notes, public.announcements, public.audit_log from anon, authenticated;

grant select on public.members, public.competitions, public.teams, public.team_members, public.interests,
  public.app_config, public.sync_requests, public.team_links, public.team_tasks, public.team_requests,
  public.playbook_notes, public.announcements, public.audit_log to authenticated;

grant insert (id, name, gender, background, domain, section, color, email, batch, skills, themes, bio),
      update (name, gender, background, domain, section, color, batch, skills, themes, bio),
      delete on public.members to authenticated;
grant insert, update, delete on public.competitions to authenticated;
grant insert, delete,
      update (name, registered, round, result, locked, lead_id, notes, stage, looking_for, open_to_requests, open_join)
      on public.teams to authenticated;
grant insert, delete on public.interests to authenticated;
grant update (admin_emails, email_pattern, banned, dismissed_seed_keys, min_client_version) on public.app_config to authenticated;
grant insert on public.sync_requests to authenticated;
grant insert (id, team_id, label, url), update (label, url), delete on public.team_links to authenticated;
grant insert (id, team_id, title, kind, due, assignee_id, done),
      update (title, kind, due, assignee_id, done), delete on public.team_tasks to authenticated;
grant insert (id, series_key, competition_id, author_name, season_year, result, kind, body, link),
      update (series_key, competition_id, season_year, result, kind, body, link), delete on public.playbook_notes to authenticated;
grant insert (id, body, link, expires_at), update (body, link, expires_at), delete on public.announcements to authenticated;

-- The service role runs the sync, the backup and the restore. Even it can only
-- add to the audit log, never change or delete what is there.
grant select, insert, update, delete on public.members, public.competitions, public.teams, public.team_members, public.interests,
  public.app_config, public.sync_requests, public.team_links, public.team_tasks, public.team_requests,
  public.playbook_notes, public.announcements to service_role;
revoke all on public.audit_log from service_role;
grant select, insert on public.audit_log to service_role;

-- Functions: nothing for signed-out visitors, and the internal ones for nobody.
revoke execute on function
  public.current_email(), public.is_admin(), public.is_banned(), public.email_ok(), public.can_read(), public.can_write(),
  public.my_member_id(), public.my_team_ids(), public.has_say(text), public.refuse(text, text), public.short_list(text[], int, int),
  public.claim_profile(text), public.release_profile(text), public.set_member_email(text, text), public.merge_members(text, text),
  public.move_member_to_team(text, text, text), public.join_team(text), public.leave_team(text),
  public.apply_team_assignments(text, jsonb, jsonb, boolean),
  public.request_to_join(text, text), public.invite_to_team(text, text, text),
  public.answer_team_request(uuid, boolean), public.cancel_team_request(uuid), public.start_new_batch(text),
  public.place_member(text, text, text, text), public.can_walk_in(text), public.not_ready(), public.trim_audit_log()
  from public, anon, authenticated;
grant execute on function
  public.current_email(), public.is_admin(), public.is_banned(), public.email_ok(), public.can_read(), public.can_write(),
  public.my_member_id(), public.my_team_ids(), public.has_say(text), public.refuse(text, text), public.short_list(text[], int, int),
  public.claim_profile(text), public.release_profile(text), public.set_member_email(text, text), public.merge_members(text, text),
  public.move_member_to_team(text, text, text), public.join_team(text), public.leave_team(text),
  public.apply_team_assignments(text, jsonb, jsonb, boolean),
  public.request_to_join(text, text), public.invite_to_team(text, text, text),
  public.answer_team_request(uuid, boolean), public.cancel_team_request(uuid), public.start_new_batch(text)
  to authenticated, service_role;

-- ── Board activity ───────────────────────────────────
-- One row per competition, with the moment its teams, places or interests
-- last changed. The app asks "what changed since I last looked" and reloads
-- only those competitions, instead of the whole board, every time it opens or
-- reconnects. Written by the triggers below only; nobody can write it directly.
-- The time is taken when the change is saved (commit), once per change and
-- competition, so two saves in different competitions never wait on each other.
create table if not exists public.board_activity (
  competition_id text primary key,
  changed_at     timestamptz not null default clock_timestamp(),
  tx             bigint not null default 0
);
create index if not exists board_activity_changed_idx on public.board_activity (changed_at);

create or replace function public.bump_board() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_comp text;
begin
  for v_comp in
    select distinct c from unnest(case tg_op when 'INSERT' then array[new.competition_id]
                                             when 'DELETE' then array[old.competition_id]
                                             else array[new.competition_id, old.competition_id] end) c
     where c is not null
  loop
    insert into public.board_activity as b (competition_id, changed_at, tx)
    values (v_comp, clock_timestamp(), txid_current())
    on conflict (competition_id) do update set changed_at = excluded.changed_at, tx = excluded.tx
      where b.tx is distinct from excluded.tx;
  end loop;
  return null;
end $$;

do $$
declare t text;
begin
  foreach t in array array['teams', 'team_members', 'interests'] loop
    execute format('drop trigger if exists bump_board on public.%I', t);
    execute format('create constraint trigger bump_board after insert or update or delete on public.%I deferrable initially deferred for each row execute function public.bump_board()', t);
  end loop;
end $$;

alter table public.board_activity enable row level security;
drop policy if exists board_activity_select on public.board_activity;
create policy board_activity_select on public.board_activity for select to authenticated using ((select public.can_read()));
revoke all on public.board_activity from anon, authenticated;
grant select on public.board_activity to authenticated;
grant select, insert, update, delete on public.board_activity to service_role;

-- Live updates go only to the people looking at that competition or team.
-- For a filter to work on deletions too (someone leaving a team), Postgres has
-- to log the whole old row.
alter table public.teams        replica identity full;
alter table public.team_members replica identity full;
alter table public.interests    replica identity full;
alter table public.team_tasks   replica identity full;

-- ── Realtime ─────────────────────────────────────────
-- Live: the board, plus a team's own tasks and requests (the rules above apply,
-- so only that team receives them). Links, playbook, announcements and the
-- audit log are fetched when a page opens.
do $$
declare t text;
begin
  foreach t in array array['members', 'competitions', 'teams', 'team_members', 'interests', 'app_config',
                           'team_tasks', 'team_requests'] loop
    if not exists (select 1 from pg_publication_tables
                   where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;


-- ── Calendar file ────────────────────────────────────
-- One public file, deadlines.ics, uploaded by the sync job with the service
-- key. No storage policy is created, and without one clients cannot write.
do $$
begin
  if to_regclass('storage.buckets') is null then
    perform set_config('casetracker.bucket', 'no storage on this database; skipped', false);
    return;
  end if;
  insert into storage.buckets (id, name, public, file_size_limit) values ('calendar', 'calendar', true, 1048576)
    on conflict (id) do update set public = true, file_size_limit = 1048576;
  perform set_config('casetracker.bucket', 'ready', false);
exception when others then
  perform set_config('casetracker.bucket', 'NOT created (' || sqlerrm || '). Make it by hand: Storage → New bucket → name "calendar", public.', false);
end $$;


-- ── The institute lock ───────────────────────────────
-- An empty pattern means any Google account gets in. The app itself has only
-- let @email.iimcal.ac.in (and admins) through since July, so an empty pattern
-- is filled with exactly that. A pattern that is already set is left alone.
do $$
declare v_before text; v_matched int; v_linked int;
begin
  select email_pattern into v_before from public.app_config;
  if not found then
    perform set_config('casetracker.pattern', 'no settings row yet: run scripts/migrate-to-supabase.mjs to create the first admin', false);
    return;
  end if;
  update public.app_config set email_pattern = '.*@email[.]iimcal[.]ac[.]in' where email_pattern = '';
  begin
    select count(*), count(*) filter (where m.email ~ ('^(' || c.email_pattern || ')$') or m.email = any (c.admin_emails))
      into v_linked, v_matched
      from public.app_config c left join public.members m on m.user_id is not null and m.email is not null where m.id is not null;
    perform set_config('casetracker.pattern', format('%s  |  %s of %s linked accounts can sign in with it',
      case when v_before = '' then 'was EMPTY (open to everyone), now .*@email[.]iimcal[.]ac[.]in' else 'kept: ' || v_before end,
      v_matched, v_linked), false);
  exception when invalid_regular_expression then
    perform set_config('casetracker.pattern', 'BROKEN pattern in place: ' || v_before || '. Fix it on the Admin page; students cannot get in until then.', false);
  end;
end $$;

-- Nothing may have gone missing.
do $$
declare v_now text := (select format('%s people, %s competitions, %s teams, %s team places, %s interests',
    (select count(*) from public.members), (select count(*) from public.competitions), (select count(*) from public.teams),
    (select count(*) from public.team_members), (select count(*) from public.interests)));
begin
  if v_now <> current_setting('casetracker.counts') then
    raise exception 'Row counts changed (% before, % after). Nothing was saved.', current_setting('casetracker.counts'), v_now;
  end if;
end $$;

notify pgrst, 'reload schema';
commit;

-- The report.
select * from (values
  (1, 'July domain lock',  current_setting('casetracker.lock', true)),
  (2, 'Email pattern',     current_setting('casetracker.pattern', true)),
  (3, 'Data, before and after', current_setting('casetracker.counts', true)),
  (4, 'Calendar bucket',   current_setting('casetracker.bucket', true)),
  (5, 'Other storage rules that let clients write', (select count(*)::text from pg_policies
        where schemaname = 'storage' and tablename = 'objects' and cmd <> 'SELECT') || ' (should be 0, or none that cover the calendar bucket)'),
  (6, 'Admins',            (select array_to_string(admin_emails, ', ') from public.app_config))
) r(n, what, result) order by n;
