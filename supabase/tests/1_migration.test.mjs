// The migration itself: applies, applies twice, loses nothing, and ends in the
// same state as a fresh schema.sql.
import { makeDb, sample, snapshot, ok, head, tally, STRANGER, KIRAN } from './harness.mjs'

const catalog = async (t) => {
  const q = {
    columns: `select table_name, column_name, data_type, is_nullable, column_default from information_schema.columns where table_schema = 'public' order by 1, 2`,
    constraints: `select conrelid::regclass::text t, pg_get_constraintdef(oid) d from pg_constraint where connamespace = 'public'::regnamespace order by 1, 2`,
    indexes: `select indexname, indexdef from pg_indexes where schemaname = 'public' order by 1`,
    policies: `select tablename, policyname, cmd, roles::text, qual, with_check from pg_policies where schemaname = 'public' order by 1, 2`,
    functions: `select p.proname, pg_get_functiondef(p.oid) d, p.prosecdef from pg_proc p where pronamespace = 'public'::regnamespace order by 1, 2`,
    triggers: `select pg_get_triggerdef(oid) d from pg_trigger where not tgisinternal order by 1`,
    table_grants: `select table_name, grantee, privilege_type from information_schema.role_table_grants where table_schema = 'public' and grantee in ('anon', 'authenticated') order by 1, 2, 3`,
    column_grants: `select table_name, column_name, grantee, privilege_type from information_schema.column_privileges where table_schema = 'public' and grantee in ('anon', 'authenticated') order by 1, 2, 3, 4`,
    function_grants: `select routine_name, grantee from information_schema.routine_privileges where routine_schema = 'public' and grantee in ('anon', 'authenticated', 'PUBLIC') and routine_name not in (select proname from pg_proc where prorettype = 'trigger'::regtype) order by 1, 2`,
    realtime: `select tablename from pg_publication_tables order by 1`,
    replica_identity: `select relname, relreplident from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' order by 1`,
  }
  const out = {}
  for (const [k, s] of Object.entries(q)) out[k] = (await t.root(s)).map((r) => JSON.stringify(r))
  return out
}

const fresh = await catalog(await makeDb('new'))
for (const [label, schema, pattern, strict] of [
  ['live project WITHOUT the July lock, empty pattern', 'old-unlocked', '', false],
  ['live project WITH the July lock', 'old', '.*@email[.]iimcal[.]ac[.]in', false],
  ['same, on a project that no longer opens new tables by default', 'old', '.*@email[.]iimcal[.]ac[.]in', true]]) {
  head(`Migration on a ${label}`)
  const t = await makeDb(schema, { strict })
  await sample(t, { pattern })
  const before = await snapshot(t)
  if (!pattern) ok('before: a stranger\'s Gmail can read the roster', (await t.as(STRANGER, 'select * from members')).n > 0)
  const r1 = await t.migrate()
  console.log(r1.map((r) => `        ${r.what}: ${r.result}`).join('\n'))
  ok('first run: every old row and column is unchanged, dates and editors included', (await snapshot(t)) === before)
  ok('existing stage follows the registered flag and result', JSON.stringify(await t.root('select id, stage, registered from teams order by id')) ===
    JSON.stringify([{ id: 'tA', stage: 'forming', registered: false }, { id: 'tB', stage: 'finals', registered: true }, { id: 'tC', stage: 'registered', registered: true }, { id: 'tK', stage: 'forming', registered: false }]), await t.root('select id, stage, registered from teams order by id'))
  ok('untouched teams get their creator back, edited ones stay unknown', JSON.stringify((await t.root('select id, created_by is not null c from teams order by id')).map((r) => r.c)) === '[true,false,false,true]', await t.root('select id, created_by from teams order by id'))
  ok('imported emails on unclaimed rows are marked as reserved, claimed ones are not', (await t.one(`select string_agg(id, ',' order by id) from members where email_imported`)) === 'arjun,priya')
  const after1 = await snapshot(t, { members: '*', teams: '*' })
  const r2 = await t.migrate()
  console.log(`        second run says: ${r2[0].result}`)
  ok('second run changes nothing', (await snapshot(t, { members: '*', teams: '*' })) === after1)
  ok('a stranger\'s Gmail now reads nothing', (await t.as(STRANGER, 'select * from members')).n === 0)
  ok('a student still reads the roster', (await t.as(KIRAN, 'select * from members')).n === 66)
  const now = await catalog(t)
  for (const k of Object.keys(fresh)) {
    const missing = fresh[k].filter((x) => !now[k].includes(x)), extra = now[k].filter((x) => !fresh[k].includes(x))
    ok(`${k} identical to a fresh schema.sql (${fresh[k].length})`, !missing.length && !extra.length, { missing: missing.slice(0, 3), extra: extra.slice(0, 3) })
  }
}

head('When something is wrong')
{
  const t = await makeDb('old', { storage: false }); await sample(t, { pattern: '.*@email[.]iimcal[.]ac[.]in' })
  const r = await t.migrate(); ok('no storage schema: skipped and reported, not an error', /skipped/.test(r[3].result), r[3])
  const u = await makeDb('old'); await sample(u); await u.root(`update app_config set email_pattern = '*@broken'`)
  const r2 = await u.migrate().catch((e) => [{ result: 'ERR ' + e.message }]); ok('a broken pattern already in place is reported, the rest still applies', /BROKEN/.test(r2[1]?.result), r2)
}
console.log(`\n${tally.pass} passed, ${tally.fail} failed`); process.exit(tally.fail ? 1 : 0)
