// Test harness: a throwaway Postgres (PGlite) dressed up as a Supabase project.
// Everything is owned by a NON-superuser, like Supabase's `postgres` role.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
export const REPO = join(HERE, '..', '..')
const { PGlite } = await import(process.env.PGLITE || '@electric-sql/pglite').catch(() => {
  console.error('Needs an embedded Postgres. In the project folder run:  npm install --no-save @electric-sql/pglite@0.2.17'); process.exit(1)
})
export const MIGRATION = join(HERE, '..', 'migrations', '2026-12-18_launch-hardening.sql')
export const D = '@email.iimcal.ac.in'
export const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

export async function makeDb(schema, { strict = false, storage = true } = {}) {
  const db = new PGlite()
  await db.exec(`
    create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    create role sb_owner nologin createrole; grant anon, authenticated, service_role to sb_owner;
    grant all on schema public to sb_owner; alter schema public owner to sb_owner; grant create on database postgres to sb_owner;
    create schema auth; create table auth.users (id uuid primary key, email text);
    create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(auth.jwt() ->> 'sub', '')::uuid $$;
    create function auth.role() returns text language sql stable as $$ select auth.jwt() ->> 'role' $$;
    grant usage on schema auth, public to anon, authenticated, service_role, sb_owner;
    grant references, select on auth.users to sb_owner;
    create publication supabase_realtime; alter publication supabase_realtime owner to sb_owner;`)
  if (storage) await db.exec(`
    create schema storage; grant usage on schema storage to sb_owner, anon, authenticated, service_role;
    create table storage.buckets (id text primary key, name text, public boolean default false, file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets (id), name text);
    alter table storage.objects enable row level security;
    grant all on storage.buckets to sb_owner; grant all on storage.objects to sb_owner, anon, authenticated, service_role;`)
  await db.exec('set role sb_owner')
  const open = `alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant all on functions to anon, authenticated, service_role;`
  await db.exec(open)
  // 'new' = schema.sql, 'old' = before December 2026, 'old-unlocked' = also without the July domain lock
  const sql = readFileSync(schema === 'new' ? join(HERE, '..', 'schema.sql') : join(HERE, 'old-schema.sql'), 'utf8')
  await db.exec(schema === 'old-unlocked' ? sql.replaceAll('using (not public.is_banned() and public.email_ok())', 'using (not public.is_banned())') : sql)
  if (strict) await db.exec(open.replaceAll('grant all', 'revoke all').replaceAll(' to anon', ' from anon'))

  const t = { db }
  t.root = async (q, p) => { await db.exec('set role sb_owner'); return (await db.query(q, p)).rows }
  t.one = async (q, p) => Object.values((await t.root(q, p))[0] ?? {})[0]
  t.users = async (n) => { await db.exec('reset role'); for (let i = 1; i <= n; i++) await db.query('insert into auth.users values ($1, $2) on conflict do nothing', [uuid(i), `u${i}`]); await db.exec('set role sb_owner') }
  // One PostgREST request: its own transaction, the caller's role and claims.
  t.as = async (who, sql, params = []) => {
    const claims = who === 'service' ? { role: 'service_role' } : { sub: uuid(who[0]), email: who[1], role: 'authenticated' }
    try {
      return await db.transaction(async (tx) => {
        await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)])
        await tx.exec(`set local role ${claims.role}`)
        const r = await tx.query(sql, params)
        return { rows: r.rows, n: r.affectedRows || r.rows.length }
      })
    } catch (e) { return { error: e.message, code: e.code } }
  }
  t.rpc = async (who, name, args = {}) => {
    const keys = Object.keys(args)
    const r = await t.as(who, `select public.${name}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`,
      keys.map((k) => (args[k] !== null && typeof args[k] === 'object' ? JSON.stringify(args[k]) : args[k])))
    return r.error ? r : r.rows[0].r === '' ? { void: true } : r.rows[0].r
  }
  t.migrate = async () => { await db.exec('set role sb_owner'); const res = await db.exec(readFileSync(MIGRATION, 'utf8')); return res.filter((x) => x.rows?.length).at(-1).rows }
  return t
}

// Test bookkeeping
export const tally = { pass: 0, fail: 0 }
export function ok(name, cond, detail) {
  if (cond) { tally.pass++; console.log(`  ok    ${name}`) } else { tally.fail++; console.log(`  FAIL  ${name}  →  ${JSON.stringify(detail)}`) }
}
export const head = (s) => console.log(`\n${s}`)

// A small batch as the live project might hold it, written under the OLD schema.
export const OWNER = [1, 'owner@gmail.com'], PRIYA = [2, 'priya26' + D], ARJUN = [3, 'arjun26' + D], KIRAN = [4, 'kiran26' + D],
  BAD = [5, 'bad26' + D], MEERA = [6, 'meera26' + D], STRANGER = [9, 'stranger@gmail.com'], NEW = [10, 'new26' + D]
export async function sample(t, { pattern = '' } = {}) {
  await t.users(40)
  await t.root(`insert into app_config (admin_emails, email_pattern, migrated_at) values ('{owner@gmail.com}', $1, now())`, [pattern])
  await t.root(`insert into members (id, name, email, section) values
    ('owner', 'Deraj Owner', null, 'A'), ('priya', 'Priya Sharma', 'priya26${D}', 'A'), ('arjun', 'Arjun Rao', 'arjun26${D}', 'B'),
    ('kiran', 'Kiran Das', '', 'B'), ('bad', 'Bad Apple', null, 'C'), ('meera', 'Meera Iyer', null, 'C')`)
  await t.root(`insert into members (id, name, section) select 'p' || g, 'Person ' || g, 'D' from generate_series(1, 60) g`)
  for (const [w, m] of [[OWNER, 'owner'], [KIRAN, 'kiran'], [BAD, 'bad'], [MEERA, 'meera']]) await t.rpc(w, 'claim_profile', { p_member_id: m })
  await t.root(`insert into competitions (id, name, team_size, deadline, status) select 'unstop_' || g, 'Comp ' || g, 3, current_date + g, 'open' from generate_series(1, 30) g`)
  await t.root(`insert into competitions (id, name, team_size, deadline, status, timeline) values
    ('old_done', 'Done last year', 4, current_date - 60, 'completed', '[]'),
    ('old_running', 'Closed, finale ahead', 4, current_date - 5, 'ongoing', jsonb_build_array(jsonb_build_object('label', 'Finale', 'date', to_char(current_date + 20, 'YYYY-MM-DD')))),
    ('undated', 'No date yet', 4, null, 'upcoming', '[]')`)
  await t.as(KIRAN, `insert into competitions (id, name, team_size) values ('kirans', 'Kiran''s own comp', 3)`)
  for (const [id, comp] of [['tA', 'unstop_1'], ['tB', 'unstop_1'], ['tC', 'unstop_2'], ['tK', 'kirans']]) {
    await t.as(KIRAN, `insert into teams (id, competition_id, name) values ($1, $2, $3)`, [id, comp, 'Team ' + id.slice(1)])
  }
  for (const [team, comp, m] of [['tA', 'unstop_1', 'p1'], ['tA', 'unstop_1', 'p2'], ['tB', 'unstop_1', 'p3'], ['tB', 'unstop_1', 'meera'], ['tC', 'unstop_2', 'kiran'], ['tK', 'kirans', 'p1']]) {
    await t.as(KIRAN, `insert into team_members (team_id, competition_id, member_id) values ($1, $2, $3)`, [team, comp, m])
  }
  await t.as(MEERA, `update teams set registered = true, result = 'finalist', notes = 'mentor: X', lead_id = 'meera' where id = 'tB'`)
  await t.as(KIRAN, `update teams set registered = true where id = 'tC'`)
  await t.root(`insert into interests (competition_id, member_id) select 'unstop_1', 'p' || g from generate_series(1, 25) g`)
}
export const snapshot = async (t, cols = {}) => {
  const out = {}
  for (const [tb, c] of Object.entries({ members: 'id,name,gender,background,domain,section,color,email,user_id,claimed_at,created_at,updated_at,updated_by',
    competitions: 'id,name,team_size,deadline,status,archived,created_by,created_at,updated_at,updated_by', teams: 'id,competition_id,name,registered,round,result,locked,lead_id,notes,created_at,updated_at,updated_by',
    team_members: 'team_id,competition_id,member_id,created_at', interests: 'competition_id,member_id,created_at,created_by', ...cols })) {
    out[tb] = await t.root(`select ${c} from ${tb} order by 1, 2, 3`)
  }
  return JSON.stringify(out)
}
