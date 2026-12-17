-- The database as it was before 2026-12-18, for the migration tests. Not for use.

-- CaseTracker v3 — Supabase schema (batch scale, ~500 students).
-- Run this whole file in the Supabase SQL editor on a fresh project.
--
-- What Postgres gives us that Firestore couldn't:
--  • FK cascades: deleting a member cleans every team/interest row — the
--    ghost-member GC job no longer exists.
--  • unique (competition_id, member_id): one team per person per comp is a
--    DATABASE invariant, not a client transaction.
--  • Triggers stamp created_by/updated_by from auth.uid() server-side —
--    attribution is unforgeable, not merely rule-checked.
--  • Column grants: nobody can touch members.user_id/email/claimed_at except
--    through the claim RPCs — insider claim-hijack is structurally impossible.

-- ── Tables ───────────────────────────────────────────

create table public.members (
  id          text primary key,
  name        text not null,
  gender      text not null default 'male' check (gender in ('male','female')),
  background  text not null default 'engineering' check (background in ('engineering','non-engineering')),
  domain      text not null default 'General',
  section     text not null default '',
  color       text not null default '',
  email       text,                -- lowercase; pre-import to auto-link on first sign-in
  user_id     uuid unique references auth.users (id) on delete set null,
  claimed_at  timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  updated_by  uuid
);

create table public.competitions (
  id                text primary key,
  name              text not null,
  organizer         text not null default '',
  description       text not null default '',
  problem_statement text not null default '',
  format            text not null default '',
  image_url         text not null default '',
  external_link     text not null default '',
  team_size_min     int  not null default 0,
  team_size         int  not null default 0,
  team_size_label   text not null default '',
  rounds            int  not null default 0,
  deadline          date,
  prize             text not null default '',
  reg_fee           text not null default '',
  eligibility       text not null default '',
  tags              text[] not null default '{}',
  status            text not null default 'upcoming',
  is_individual     boolean not null default false,
  unconfirmed       boolean not null default false,
  timeline          jsonb not null default '[]',
  archived          boolean not null default false,
  unstop_id         text unique,
  source            text not null default '',
  seed_key          text unique,
  register_count    int,
  views_count       int,
  created_by        uuid,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  updated_by        uuid
);
create index competitions_archived_idx on public.competitions (archived);

create table public.teams (
  id             text primary key,
  competition_id text not null references public.competitions (id) on delete cascade,
  name           text not null default 'Team',
  registered     boolean not null default false,
  round          int not null default 0,
  result         text not null default '',
  locked         boolean not null default false,
  lead_id        text not null default '',   -- member id; stale values are ignored by the UI
  notes          text not null default '' check (char_length(notes) <= 2000),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  updated_by     uuid
);
create index teams_competition_idx on public.teams (competition_id);

create table public.team_members (
  team_id        text not null references public.teams (id) on delete cascade,
  competition_id text not null references public.competitions (id) on delete cascade,
  member_id      text not null references public.members (id) on delete cascade,
  created_at     timestamptz not null default now(), -- stable chip ordering
  primary key (team_id, member_id),
  -- THE invariant: one team per person per competition, enforced by the DB.
  unique (competition_id, member_id)
);
create index team_members_member_idx on public.team_members (member_id);

create table public.interests (
  competition_id text not null references public.competitions (id) on delete cascade,
  member_id      text not null references public.members (id) on delete cascade,
  created_at     timestamptz not null default now(),
  created_by     uuid,
  primary key (competition_id, member_id)
);
create index interests_member_idx on public.interests (member_id);

-- Singleton config row (created by the migration script / setup).
create table public.app_config (
  id                  boolean primary key default true check (id),
  admin_emails        text[] not null default '{}',
  email_pattern       text not null default '',
  banned              uuid[] not null default '{}',
  dismissed_seed_keys text[] not null default '{}',
  min_client_version  int not null default 3,
  migrated_at         timestamptz,
  updated_at          timestamptz not null default now(),
  updated_by          uuid
);

create table public.sync_requests (
  id           uuid primary key default gen_random_uuid(),
  url          text not null check (char_length(url) < 500),
  status       text not null default 'pending' check (status in ('pending','error')),
  error        text,
  requested_by uuid default auth.uid(),
  requested_at timestamptz not null default now(),
  processed_at timestamptz
);

-- ── Auth helpers ─────────────────────────────────────

create or replace function public.current_email() returns text
language sql stable security definer set search_path = public as
$$ select lower(coalesce(auth.jwt() ->> 'email', '')) $$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as
$$ select exists (select 1 from public.app_config where public.current_email() = any (admin_emails)) $$;

create or replace function public.is_banned() returns boolean
language sql stable security definer set search_path = public as
$$ select exists (select 1 from public.app_config where auth.uid() = any (banned)) $$;

-- Optional institute-domain gate, enforced on writes; admins bypass. A fresh
-- project with no config row is open to any signed-in account (bootstrap).
create or replace function public.email_ok() returns boolean
language sql stable security definer set search_path = public as
$$ select public.is_admin()
       or not exists (select 1 from public.app_config)
       or exists (select 1 from public.app_config
                  where email_pattern = ''
                     or public.current_email() ~ ('^(' || email_pattern || ')$')) $$;

create or replace function public.can_write() returns boolean
language sql stable security definer set search_path = public as
$$ select auth.uid() is not null and not public.is_banned() and public.email_ok() $$;

-- ── Attribution triggers (unforgeable audit trail) ───

create or replace function public.stamp_row() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    -- created_at: left to the column default (or an explicit value — the
    -- migration script preserves historical timestamps; a client forging one
    -- only changes cosmetic sort order).
    if to_jsonb(new) ? 'created_by' then
      -- Seed / sync docs (deterministic ids) belong to no one, so only
      -- admins can ever delete them via the creator-delete policy.
      new.created_by := case
        when new.id like 'seed_%' or new.id like 'unstop_%' then null
        else auth.uid() end;
    end if;
  else
    -- immutable columns (guarded: not every stamped table has them)
    if to_jsonb(new) ? 'created_at' then new.created_at := old.created_at; end if;
    if to_jsonb(new) ? 'created_by' then new.created_by := old.created_by; end if;
  end if;
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end $$;

create trigger stamp_members       before insert or update on public.members       for each row execute function public.stamp_row();
create trigger stamp_competitions  before insert or update on public.competitions  for each row execute function public.stamp_row();
create trigger stamp_teams         before insert or update on public.teams         for each row execute function public.stamp_row();
create trigger stamp_app_config    before update           on public.app_config    for each row execute function public.stamp_row();

-- team_members carries its competition_id (for the uniqueness invariant);
-- keep it consistent with the team row no matter what the client sends.
create or replace function public.fill_team_competition() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  select competition_id into new.competition_id from public.teams where id = new.team_id;
  if new.competition_id is null then raise exception 'unknown team %', new.team_id; end if;
  return new;
end $$;
create trigger fill_team_members_comp before insert on public.team_members for each row execute function public.fill_team_competition();

create or replace function public.stamp_interest() returns trigger
language plpgsql security definer set search_path = public as $$
begin new.created_by := auth.uid(); return new; end $$;
create trigger stamp_interests before insert on public.interests for each row execute function public.stamp_interest();

-- ── RPCs ─────────────────────────────────────────────

-- Atomic claim: one profile per account, fails loudly if someone else holds
-- it. SECURITY DEFINER because user_id/email/claimed_at have no column grant.
create or replace function public.claim_profile(p_member_id text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_target public.members%rowtype;
begin
  if v_uid is null then return jsonb_build_object('ok', false, 'reason', 'signed-out'); end if;
  if not public.can_write() then return jsonb_build_object('ok', false, 'reason', 'blocked'); end if;
  select * into v_target from public.members where id = p_member_id for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'missing'); end if;
  if v_target.user_id is not null and v_target.user_id <> v_uid then
    return jsonb_build_object('ok', false, 'reason', 'taken');
  end if;
  update public.members set user_id = null, email = null, claimed_at = null
    where user_id = v_uid and id <> p_member_id;
  update public.members set user_id = v_uid, email = public.current_email(), claimed_at = now()
    where id = p_member_id;
  return jsonb_build_object('ok', true);
end $$;

-- Release a claim: yours, or any (admin).
create or replace function public.release_profile(p_member_id text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not (public.is_admin()
          or exists (select 1 from public.members where id = p_member_id and user_id = auth.uid())) then
    raise exception 'not allowed';
  end if;
  update public.members set user_id = null, email = null, claimed_at = null where id = p_member_id;
end $$;

-- Atomic move (RLS applies — runs as the caller). Locks the target team row
-- so concurrent drags can't oversubscribe it; the unique constraint guards
-- everything else.
create or replace function public.move_member_to_team(p_comp text, p_member text, p_target text) returns jsonb
language plpgsql security invoker set search_path = public as $$
declare
  v_locked boolean; v_target_comp text; v_max int; v_count int;
begin
  if p_target is not null and p_target <> '' then
    select t.locked, t.competition_id, c.team_size into v_locked, v_target_comp, v_max
      from public.teams t join public.competitions c on c.id = t.competition_id
      where t.id = p_target for update of t;
    if not found or v_target_comp <> p_comp then return jsonb_build_object('ok', false, 'reason', 'missing'); end if;
    if v_locked then return jsonb_build_object('ok', false, 'reason', 'locked'); end if;
  end if;

  -- pull the member out of every UNLOCKED team in this comp (except target)
  delete from public.team_members tm using public.teams t
    where tm.team_id = t.id and tm.competition_id = p_comp and tm.member_id = p_member
      and not t.locked and (p_target is null or p_target = '' or tm.team_id <> p_target);
  update public.teams t set lead_id = ''
    where t.competition_id = p_comp and t.lead_id = p_member and not t.locked
      and not exists (select 1 from public.team_members tm where tm.team_id = t.id and tm.member_id = p_member);

  if p_target is not null and p_target <> '' then
    if exists (select 1 from public.team_members where team_id = p_target and member_id = p_member) then
      return jsonb_build_object('ok', true);
    end if;
    -- Still in a LOCKED team of this comp (the delete above skips locked):
    -- the insert would silently no-op on the uniqueness constraint, so fail
    -- loudly instead of reporting a move that didn't happen.
    if exists (select 1 from public.team_members tm join public.teams t on t.id = tm.team_id
               where tm.competition_id = p_comp and tm.member_id = p_member and t.locked) then
      return jsonb_build_object('ok', false, 'reason', 'locked');
    end if;
    select count(*) into v_count from public.team_members where team_id = p_target;
    if v_max > 0 and v_count >= v_max then return jsonb_build_object('ok', false, 'reason', 'full'); end if;
    insert into public.team_members (team_id, competition_id, member_id)
      values (p_target, p_comp, p_member)
      on conflict do nothing;
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- Bulk team surgery (shuffle / auto-balance) in one transaction.
-- p_assignments: {"teamId": ["memberId", …]}; p_new_teams: [{"id","name"}].
-- Locked teams are never touched.
create or replace function public.apply_team_assignments(
  p_comp text, p_assignments jsonb default '{}', p_new_teams jsonb default '[]', p_clear_leads boolean default false
) returns void
language plpgsql security invoker set search_path = public as $$
declare r record; v_tid text; v_ids jsonb;
begin
  for r in select * from jsonb_to_recordset(coalesce(p_new_teams, '[]'::jsonb)) as x(id text, name text) loop
    insert into public.teams (id, competition_id, name) values (r.id, p_comp, coalesce(r.name, 'Team'))
      on conflict (id) do nothing;
  end loop;
  -- Two passes, NOT one: a member moving from team B to team A would violate
  -- unique (competition_id, member_id) while B's old row still exists, and
  -- the on-conflict skip would silently drop them from BOTH teams.
  for v_tid in select key from jsonb_each(coalesce(p_assignments, '{}'::jsonb)) loop
    if exists (select 1 from public.teams where id = v_tid and competition_id = p_comp and not locked) then
      delete from public.team_members where team_id = v_tid;
    end if;
  end loop;
  for v_tid, v_ids in select key, value from jsonb_each(coalesce(p_assignments, '{}'::jsonb)) loop
    if exists (select 1 from public.teams where id = v_tid and competition_id = p_comp and not locked) then
      insert into public.team_members (team_id, competition_id, member_id)
        select v_tid, p_comp, x from jsonb_array_elements_text(v_ids) as x
        on conflict do nothing; -- residual conflicts = member sits in a LOCKED team of this comp
      if p_clear_leads then update public.teams set lead_id = '' where id = v_tid; end if;
    end if;
  end loop;
end $$;

-- Merge duplicate people (admin-only): repoints every team/interest/lead
-- reference, moves the claim, deletes the loser. One transaction.
create or replace function public.merge_members(p_loser text, p_keeper text) returns void
language plpgsql security definer set search_path = public as $$
declare v_loser public.members%rowtype;
begin
  if not (public.is_admin() or auth.role() = 'service_role') then raise exception 'admins only'; end if;
  if p_loser = p_keeper then raise exception 'loser and keeper are the same member'; end if;
  select * into v_loser from public.members where id = p_loser for update;
  if not found then raise exception 'loser % not in roster', p_loser; end if;
  perform 1 from public.members where id = p_keeper for update;
  if not found then raise exception 'keeper % not in roster', p_keeper; end if;

  -- memberships: repoint unless the keeper is already in a team of that comp
  update public.team_members tm set member_id = p_keeper
    where tm.member_id = p_loser
      and not exists (select 1 from public.team_members k
                      where k.competition_id = tm.competition_id and k.member_id = p_keeper);
  delete from public.team_members where member_id = p_loser;
  update public.teams set lead_id = p_keeper where lead_id = p_loser;

  insert into public.interests (competition_id, member_id)
    select competition_id, p_keeper from public.interests where member_id = p_loser
    on conflict do nothing;
  delete from public.interests where member_id = p_loser;

  -- free the unique user_id before moving the claim
  update public.members set user_id = null, email = null, claimed_at = null where id = p_loser;
  update public.members k set
    user_id    = coalesce(k.user_id, v_loser.user_id),
    email      = coalesce(k.email, v_loser.email),
    claimed_at = coalesce(k.claimed_at, v_loser.claimed_at),
    section    = case when k.section = '' then coalesce(v_loser.section, '') else k.section end,
    color      = case when k.color   = '' then coalesce(v_loser.color, '')   else k.color end
  where k.id = p_keeper and k.user_id is null;
  update public.members k set
    section = case when k.section = '' then coalesce(v_loser.section, '') else k.section end,
    color   = case when k.color   = '' then coalesce(v_loser.color, '')   else k.color end
  where k.id = p_keeper and k.user_id is not null;

  delete from public.members where id = p_loser;
end $$;

-- ── Row Level Security ───────────────────────────────

alter table public.members       enable row level security;
alter table public.competitions  enable row level security;
alter table public.teams         enable row level security;
alter table public.team_members  enable row level security;
alter table public.interests     enable row level security;
alter table public.app_config    enable row level security;
alter table public.sync_requests enable row level security;

-- Reads: any signed-in, non-banned account (community-trust inside the batch).
-- Reads require the institute domain too (email_ok bypasses for admins and
-- while the project is un-bootstrapped), so outsiders see nothing at all —
-- not just a write wall.
create policy members_select      on public.members       for select to authenticated using (not public.is_banned() and public.email_ok());
create policy competitions_select on public.competitions  for select to authenticated using (not public.is_banned() and public.email_ok());
create policy teams_select        on public.teams         for select to authenticated using (not public.is_banned() and public.email_ok());
create policy team_members_select on public.team_members  for select to authenticated using (not public.is_banned() and public.email_ok());
create policy interests_select    on public.interests     for select to authenticated using (not public.is_banned() and public.email_ok());
create policy app_config_select   on public.app_config    for select to authenticated using (not public.is_banned() and public.email_ok());

-- Writes: signed-in + not banned + email pattern (admins bypass the pattern).
create policy members_insert      on public.members       for insert to authenticated with check (public.can_write());
create policy members_update      on public.members       for update to authenticated using (public.can_write()) with check (public.can_write());
create policy members_delete      on public.members       for delete to authenticated using (public.is_admin());

create policy competitions_insert on public.competitions  for insert to authenticated with check (public.can_write());
create policy competitions_update on public.competitions  for update to authenticated using (public.can_write()) with check (public.can_write());
create policy competitions_delete on public.competitions  for delete to authenticated
  using (public.is_admin() or created_by = auth.uid());

create policy teams_all           on public.teams         for all to authenticated using (public.can_write()) with check (public.can_write());
create policy team_members_all    on public.team_members  for all to authenticated using (public.can_write()) with check (public.can_write());
create policy interests_all       on public.interests     for all to authenticated using (public.can_write()) with check (public.can_write());

create policy app_config_update   on public.app_config    for update to authenticated using (public.is_admin()) with check (public.is_admin());

create policy sync_requests_insert on public.sync_requests for insert to authenticated
  with check (public.can_write() and status = 'pending' and requested_by = auth.uid());

-- Column-level hardening: the claim binding (user_id/email/claimed_at) and
-- audit columns are writable ONLY through the SECURITY DEFINER RPCs.
revoke insert, update on public.members from authenticated, anon;
grant insert (id, name, gender, background, domain, section, color, email) on public.members to authenticated;
grant update (name, gender, background, domain, section, color) on public.members to authenticated;

revoke insert, update on public.app_config from authenticated, anon;
grant update (admin_emails, email_pattern, banned, dismissed_seed_keys, min_client_version) on public.app_config to authenticated;

-- Everything is signed-in only; anon gets nothing.
revoke all on public.members, public.competitions, public.teams, public.team_members,
  public.interests, public.app_config, public.sync_requests from anon;

-- ── Realtime ─────────────────────────────────────────
alter publication supabase_realtime add table
  public.members, public.competitions, public.teams,
  public.team_members, public.interests, public.app_config;
