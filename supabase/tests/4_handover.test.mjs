// The SQL printed in HANDOVER.md, the second batch, what a rival can see, and
// the exact requests the app's own code makes through supabase-js.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { makeDb, sample, ok, head, tally, uuid, D, REPO, MIGRATION, OWNER, KIRAN, BAD, MEERA } from './harness.mjs'
const t = await makeDb('old'); await sample(t, { pattern: '.*@email[.]iimcal[.]ac[.]in' }); await t.migrate()
const sql = [...readFileSync(join(REPO, 'HANDOVER.md'), 'utf8').replace(/\r/g, '').matchAll(/```sql\n([\s\S]*?)```/g)].map((m) => m[1].replace('an-admin@address', 'owner@gmail.com').replace('the-actor-id', uuid(5)))
const run = (s) => t.db.exec('set role sb_owner; ' + s).then((r) => r, (e) => ({ error: e.message }))

head('HANDOVER.md'); ok('it has 4 SQL snippets', sql.length === 4, sql.length)
await t.rpc(OWNER, 'set_member_email', { p_member_id: 'p1', p_email: 'p1' + D }); let r = await run(sql[0]); const open = r.at?.(-1)?.rows?.map((x) => x.name) ?? []
ok('the roster check lists unlinked names without an email, and only those', open.length === 59 && !open.includes('Arjun Rao') && !open.includes('Person 1') && open.includes('Person 2') && !open.includes('Meera Iyer'), [open.length, r.error])
r = await t.rpc(BAD, 'claim_profile', { p_member_id: 'p1' }); ok('why it matters: a name with an email is safe', r.reason === 'email-mismatch', r)
await t.as(MEERA, `insert into team_tasks (team_id, title) values ('tB', 'plan')`); await t.rpc(BAD, 'claim_profile', { p_member_id: 'p3' }); ok('...and one without comes with its seat and the team\'s tasks', (await t.as(BAD, 'select title from team_tasks')).n === 1)
await t.rpc(BAD, 'claim_profile', { p_member_id: 'bad' }); await t.root('delete from team_tasks')
r = await run(sql[1]); ok('starting a batch from the SQL editor', !r.error && (await t.one('select current_batch from app_config')) === '2027-29', r)
ok('the first call leaves unlabelled people alone (the app names them)', (await t.one(`select count(*)::int from members where batch = ''`)) === 66)
r = await t.rpc(OWNER, 'start_new_batch', { p_batch: '2028-30' }); ok('moving on labels leftovers with the batch that is ending', r.labelled === 66 && (await t.one(`select count(*)::int from members where batch = '2027-29'`)) === 66, r)
r = await run(sql[2]); ok('banning by actor id', !r.error && (await t.as(BAD, 'select * from members')).n === 0, r); await t.root(`update app_config set banned = '{}'`)
await t.root(`update app_config set min_client_version = 99`); r = await run(sql[3]); ok('getting back in after a lock-out', !r.error && (await t.one('select min_client_version from app_config')) === 3, r)

head('A rival and a team\'s private work')
await t.as(MEERA, `insert into team_tasks (team_id, title) values ('tB', 'secret plan')`)
ok('outside the team: nothing', (await t.as(BAD, 'select * from team_tasks')).n === 0)
ok('a free seat does not let a rival in: no join, no drag, no insert', (await t.rpc(BAD, 'join_team', { p_team_id: 'tB' })).reason === 'ask-first' && (await t.rpc(BAD, 'move_member_to_team', { p_comp: 'unstop_1', p_member: 'bad', p_target: 'tB' })).reason === 'ask-first' && !!(await t.as(BAD, `insert into team_members (team_id, competition_id, member_id) values ('tB', 'unstop_1', 'bad')`)).error && (await t.as(BAD, 'select * from team_tasks')).n === 0)
await t.as(MEERA, `update teams set locked = true where id = 'tB'`)
ok('locked: cannot join, unlock, be dragged in or insert himself', (await t.rpc(BAD, 'join_team', { p_team_id: 'tB' })).reason === 'locked' && !!(await t.as(BAD, `update teams set locked = false where id = 'tB'`)).error && (await t.rpc(BAD, 'move_member_to_team', { p_comp: 'unstop_1', p_member: 'bad', p_target: 'tB' })).reason === 'locked' && !!(await t.as(BAD, `insert into team_members (team_id, competition_id, member_id) values ('tB', 'unstop_1', 'bad')`)).error && (await t.as(BAD, 'select * from team_tasks')).n === 0)

head('All or nothing')
{
  const u = await makeDb('old'); await sample(u, { pattern: '.*@email[.]iimcal[.]ac[.]in' })
  const broken = readFileSync(MIGRATION, 'utf8').replace("notify pgrst, 'reload schema';", "select 1 / 0;")
  const e = await u.db.exec('set role sb_owner; ' + broken).catch((x) => x.message); await u.db.exec('rollback').catch(() => {})
  ok('an error at the very end leaves the old database exactly as it was', String(e).includes('division') && (await u.one(`select count(*)::int from information_schema.columns where table_name = 'members' and column_name = 'batch'`)) === 0 && (await u.one(`select count(*)::int from pg_policies where policyname = 'teams_all'`)) === 1 && (await u.one('select count(*)::int from members')) === 66, e)
}
console.log(`\n${tally.pass} passed, ${tally.fail} failed`); process.exit(tally.fail ? 1 : 0)
