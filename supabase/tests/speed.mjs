// Not a test: how long the migration and a page load take at batch size.
//   node supabase/tests/speed.mjs
// The embedded Postgres runs in WebAssembly on one thread, so a real server is
// usually faster. Compare before with after rather than reading the times as exact.
import { readFileSync } from 'node:fs'
import { makeDb, uuid, D, MIGRATION } from './harness.mjs'

const fill = async (t, perTeam = 4, teams = 400) => {
  await t.users(500)
  await t.root(`insert into app_config (admin_emails, email_pattern) values ('{owner@gmail.com}', '.*@email[.]iimcal[.]ac[.]in')`)
  await t.root(`insert into members (id, name, email, user_id) select 'mem_' || g, 'Person ' || g, 'p' || g || '${D}', case when g <= 300 then ('00000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid end from generate_series(1, 500) g`)
  await t.root(`insert into competitions (id, name, team_size, deadline, description) select 'unstop_' || g, 'C' || g, 4, current_date + g, repeat('words ', 80) from generate_series(1, 150) g`)
  await t.root(`insert into teams (id, competition_id, name, registered) select 'team_' || n, 'unstop_' || (n % 60 + 1), 'T' || n, n % 2 = 0 from generate_series(1, ${teams}) n`)
  await t.root(`insert into team_members (team_id, competition_id, member_id) select 'team_' || n, 'unstop_' || (n % 60 + 1), 'mem_' || (((n - 1) / 60 * ${perTeam} + k - 1) % 500 + 1) from generate_series(1, ${teams}) n, generate_series(1, ${perTeam}) k on conflict do nothing`)
  await t.root(`insert into interests (competition_id, member_id) select 'unstop_' || c, 'mem_' || m from generate_series(1, 150) c, generate_series(1, 25) m`)
  await t.db.exec('reset role; analyze; set role sb_owner')
}
const before = await makeDb('old'), after = await makeDb('old'); await fill(before); await fill(after)
console.log('data:', (await after.root(`select (select count(*) from members) people, (select count(*) from competitions) competitions, (select count(*) from teams) teams, (select count(*) from team_members) memberships, (select count(*) from interests) interests`))[0])
for (const run of ['first', 'second']) { const s = performance.now(); await after.migrate(); console.log(`migration, ${run} run: ${((performance.now() - s) / 1000).toFixed(2)} s`) }
console.log(`script size: ${(readFileSync(MIGRATION).length / 1024).toFixed(0)} KB\n`)

const me = [7, 'p7' + D], ids = [...Array(150)].map((_, i) => `'unstop_${i + 1}'`).join(',')
const load = ['select * from members order by id', 'select * from competitions where archived = false order by id', `select * from teams where competition_id in (${ids}) order by id`,
  `select * from team_members where competition_id in (${ids}) order by team_id, member_id`, `select * from interests where competition_id in (${ids}) order by competition_id, member_id`]
for (const [name, t] of [['before', before], ['after', after]]) {
  for (const q of load) await t.as(me, q)
  const s = performance.now(); for (let i = 0; i < 5; i++) for (const q of load) { const r = await t.as(me, q); if (r.error) throw new Error(r.error) }
  console.log(`queries behind one page load, ${name}: ${((performance.now() - s) / 5).toFixed(0)} ms`)
}
process.exit(0)
