-- SUPERSEDED by 2026-12-18_launch-hardening.sql, which includes this. Do not run
-- it after that one: it would bring the slower, per-row read rules back.
--
-- Lock CaseTracker to @email.iimcal.ac.in accounts.
-- Run once in the Supabase SQL editor (Dashboard → SQL). Idempotent.
--
-- Two parts:
--   1. Set the write/read pattern to the institute domain.
--   2. Recreate the SELECT policies so reads require the domain too
--      (previously reads were open to any signed-in account).
-- Admins (app_config.admin_emails) bypass the pattern — the intentional
-- escape hatch so you can't lock yourself out.

begin;

-- 1. The domain pattern. It's a Postgres regex, full-string anchored by
--    email_ok() as ^(...)$, so dots are escaped and any local-part matches.
update public.app_config
   set email_pattern = '.*@email[.]iimcal[.]ac[.]in'
 where id;

-- 2. Reads now require not-banned AND email_ok() (was: not-banned only).
drop policy if exists members_select      on public.members;
drop policy if exists competitions_select on public.competitions;
drop policy if exists teams_select        on public.teams;
drop policy if exists team_members_select on public.team_members;
drop policy if exists interests_select    on public.interests;
drop policy if exists app_config_select   on public.app_config;

create policy members_select      on public.members       for select to authenticated using (not public.is_banned() and public.email_ok());
create policy competitions_select on public.competitions  for select to authenticated using (not public.is_banned() and public.email_ok());
create policy teams_select        on public.teams         for select to authenticated using (not public.is_banned() and public.email_ok());
create policy team_members_select on public.team_members  for select to authenticated using (not public.is_banned() and public.email_ok());
create policy interests_select    on public.interests     for select to authenticated using (not public.is_banned() and public.email_ok());
create policy app_config_select   on public.app_config    for select to authenticated using (not public.is_banned() and public.email_ok());

commit;
