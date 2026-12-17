// The real backup.mjs and restore-backup.mjs, run as separate processes against
// fake servers: backup → wipe → restore, into the same and into a new project.
// They run from a copy of scripts/ inside node_modules/.cache, where no .env
// sits beside them, so they cannot reach the live project.
import { execFile } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, rmSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { makeDb, sample, ok, head, tally, uuid, D, REPO, OWNER, PRIYA, KIRAN, MEERA, BAD } from './harness.mjs'
import { serve } from './rest-server.mjs'

const BOX = join(REPO, 'node_modules', '.cache', 'casetracker-db-tests')
rmSync(BOX, { recursive: true, force: true }); mkdirSync(BOX, { recursive: true }); cpSync(join(REPO, 'scripts'), join(BOX, 'scripts'), { recursive: true })
if (existsSync(join(BOX, '.env'))) throw new Error('no .env allowed here')
const run = (port, script, args) => new Promise((done) => execFile(process.execPath, [join(BOX, 'scripts', script), ...args], {
  cwd: BOX, env: { ...process.env, SUPABASE_URL: `http://127.0.0.1:${port}`, VITE_SUPABASE_URL: `http://127.0.0.1:${port}`, SUPABASE_SERVICE_ROLE_KEY: 'test', BACKUP_KEY: 'test passphrase' },
}, (e, out, err) => done({ code: e?.code ?? 0, out: (out + err).trim() })))
const show = (r) => console.log(r.out.split('\n').map((l) => '        ' + l).join('\n'))

const TABLES = { members: 'id', competitions: 'id', teams: 'id', team_members: 'team_id, member_id', interests: 'competition_id, member_id', team_links: 'id', team_tasks: 'id',
  team_requests: 'id', playbook_notes: 'id', announcements: 'id', app_config: 'id', sync_requests: 'id' }
// everything, except "last updated", which a write has to change
const state = async (t, drop = {}) => { const o = {}; for (const [tb, by] of Object.entries(TABLES)) o[tb] = (await t.root(`select to_jsonb(x) - array['updated_at', 'updated_by']${(drop[tb] || []).map((c) => ` - '${c}'`).join('')} j from ${tb} x order by ${by}`)).map((r) => JSON.stringify(r.j)); return o }
const compare = (name, a, b) => { for (const k of Object.keys(a)) { const m = a[k].filter((x) => !b[k].includes(x)), e = b[k].filter((x) => !a[k].includes(x)); ok(`${name}: ${k} (${a[k].length} rows)`, !m.length && !e.length, { missing: m.slice(0, 1), extra: e.slice(0, 1) }) } }

const t = await makeDb('old'); await sample(t, { pattern: '.*@email[.]iimcal[.]ac[.]in' })
const server = await serve(t, 4571, [...Array(40)].map((_, i) => uuid(i + 1)))

head('Before the migration has been pasted in')
let r = await run(4571, 'backup.mjs', [join(BOX, 'old.enc')]); show(r); ok('the new backup script still works on the old database', r.code === 0 && r.out.includes('Encrypted backup'), r)

await t.migrate(); server.close(); const server2 = await serve(t, 4572, [...Array(40)].map((_, i) => uuid(i + 1)))
// a season in full swing
await t.rpc(PRIYA, 'claim_profile', { p_member_id: 'priya' }); await t.rpc(OWNER, 'start_new_batch', { p_batch: '2026-28' })
await t.as(MEERA, `insert into team_links (team_id, label, url) values ('tB', 'Deck', 'https://x.example/d')`)
await t.as(MEERA, `insert into team_tasks (team_id, title, kind, due, assignee_id, done) values ('tB', 'Deck v1', 'submission', now(), 'meera', true), ('tB', 'Rehearse', 'meeting', null, null, false)`)
await t.rpc(PRIYA, 'request_to_join', { p_team_id: 'tB', p_message: 'Finance' }); await t.rpc(MEERA, 'invite_to_team', { p_team_id: 'tB', p_member_id: 'bad' })
await t.as(MEERA, `update teams set stage = 'won', looking_for = '{Excel}', lead_id = 'meera' where id = 'tB'`); await t.as(MEERA, `update members set skills = '{Excel}', bio = 'hi' where id = 'meera'`)
await t.as(MEERA, `insert into playbook_notes (series_key, competition_id, body) values ('comp-one', 'unstop_1', 'Know the judge')`); await t.as(OWNER, `insert into announcements (body) values ('Hello')`)
await t.as(KIRAN, `insert into sync_requests (url) values ('https://unstop.com/x-2')`)
await t.root(`insert into interests (competition_id, member_id) select 'unstop_' || c, 'p' || m from generate_series(2, 29) c, generate_series(1, 45) m`) // more than one 1000-row page
const good = await state(t), log = await t.one('select count(*)::int from audit_log')

head('Backup, then a full restore into the same project after everything was wiped')
r = await run(4572, 'backup.mjs', [join(BOX, 'new.enc')]); show(r); ok('backup', r.code === 0, r)
ok('the file is encrypted: no name or address readable in it', !/Priya|iimcal/.test(readFileSync(join(BOX, 'new.enc'), 'latin1')))
await t.root('delete from competitions'); await t.root('delete from members'); await t.root('delete from playbook_notes'); await t.root('delete from announcements'); await t.root('delete from sync_requests')
await t.root('alter table audit_log disable trigger user'); await t.root('truncate audit_log')
r = await run(4572, 'restore-backup.mjs', [join(BOX, 'new.enc'), '--all', '--dry-run']); ok('dry run writes nothing', r.code === 0 && (await t.one('select count(*)::int from members')) === 0, r)
r = await run(4572, 'restore-backup.mjs', [join(BOX, 'new.enc'), '--all']); show(r); ok('restore reports success', r.code === 0 && r.out.includes('Restore complete'), r)
compare('back exactly', good, await state(t)); ok('audit log back', (await t.one(`select count(*)::int from audit_log where actor_role <> 'service_role'`)) === log, log)
r = await run(4572, 'restore-backup.mjs', [join(BOX, 'new.enc'), '--all']); ok('running it again changes nothing', r.code === 0 && !/[1-9]\d* (missing|different)/.test(r.out), r); compare('still the same', good, await state(t))

head('Into a brand-new project (schema.sql, none of the old accounts)')
const n = await makeDb('new', { strict: true }); const server3 = await serve(n, 4573, [])
r = await run(4573, 'restore-backup.mjs', [join(BOX, 'new.enc'), '--all']); show(r); ok('restore reports success', r.code === 0, r)
const CL = { members: ['user_id', 'claimed_at', 'email_imported'] }; compare('back, account links aside', await state(t, CL), await state(n, CL))
await n.users(40); await n.db.exec('reset role'); await n.db.query(`insert into auth.users values ('${uuid(77)}', 'x')`); await n.db.exec('set role sb_owner')
r = await n.rpc([77, 'meera26' + D], 'claim_profile', { p_member_id: 'meera' }); ok('a returning student links again with the same address', r.ok, r); r = await n.rpc(BAD, 'claim_profile', { p_member_id: 'priya' }); ok('nobody else can take the name meanwhile', r.reason === 'email-mismatch', r)
ok('...and she edits her old note', (await n.as([77, 'meera26' + D], `update playbook_notes set body = 'Still mine'`)).n === 1)

head('One vandalised competition')
await t.as(OWNER, `update competitions set name = 'RUINED' where id = 'unstop_1'`); await t.as(OWNER, `delete from teams where id = 'tA'`); await t.as(MEERA, `update team_tasks set title = 'lol'`); await t.as(OWNER, `insert into teams (id, competition_id, name) values ('junk', 'unstop_1', 'Junk')`)
await t.as(MEERA, `insert into playbook_notes (series_key, competition_id, body) values ('comp-one', 'unstop_1', 'Written after the backup')`); const other = await t.one(`select count(*)::int from team_members where competition_id <> 'unstop_1'`)
r = await run(4572, 'restore-backup.mjs', [join(BOX, 'new.enc'), '--comp', 'unstop_1']); show(r); ok('restore reports success', r.code === 0, r)
const s2 = await state(t); for (const k of ['competitions', 'teams', 'team_members', 'interests', 'team_links', 'team_tasks', 'team_requests']) ok(`${k} as before`, JSON.stringify([...s2[k]].sort()) === JSON.stringify([...good[k]].sort()))
ok('notes about it, newer ones too, are still filed under it', (await t.one(`select count(*)::int from playbook_notes where competition_id = 'unstop_1'`)) === 2); ok('other competitions untouched', (await t.one(`select count(*)::int from team_members where competition_id <> 'unstop_1'`)) === other)

head('Roster vandalised; live account links must not move')
await t.root(`update members set name = 'x' where id = 'kiran'`); await t.root(`update members set email = null, email_imported = false where id = 'arjun'`); await t.as(OWNER, `delete from members where id = 'p7'`); await t.rpc(MEERA, 'release_profile', { p_member_id: 'meera' }); await t.rpc(MEERA, 'claim_profile', { p_member_id: 'p8' })
r = await run(4572, 'restore-backup.mjs', [join(BOX, 'new.enc'), '--roster']); show(r); ok('restore reports success', r.code === 0, r)
ok('names corrected, the missing person back, the erased email back and reserved', (await t.one(`select name from members where id = 'kiran'`)) === 'Kiran Das' && (await t.one(`select count(*)::int from members where id = 'p7'`)) === 1 && (await t.one(`select email || email_imported from members where id = 'arjun'`)) === `arjun26${D}true`)
ok('Meera keeps the name she is linked to now', (await t.one(`select id from members where user_id = '${uuid(6)}'`)) === 'p8')

head('People who changed team since the backup, and an old-format backup')
await t.rpc(BAD, 'move_member_to_team', { p_comp: 'unstop_1', p_member: 'p2', p_target: 'tB' }); r = await run(4572, 'restore-backup.mjs', [join(BOX, 'new.enc'), '--all']); ok('--all puts them back instead of failing half-way', r.code === 0 && (await t.one(`select team_id from team_members where member_id = 'p2' and competition_id = 'unstop_1'`)) === 'tA', r)
const o = await makeDb('new'); const server4 = await serve(o, 4574, []); r = await run(4574, 'restore-backup.mjs', [join(BOX, 'old.enc'), '--all']); show(r)
ok('a backup from before the migration restores into the new schema', r.code === 0 && (await o.one('select count(*)::int from team_members')) === 6 && (await o.one('select count(*)::int from members')) === 66 && (await o.one(`select stage from teams where id = 'tC'`)) === 'registered', r)
for (const s of [server2, server3, server4]) s.close()
rmSync(BOX, { recursive: true, force: true })
console.log(`\n${tally.pass} passed, ${tally.fail} failed`); process.exit(tally.fail ? 1 : 0)
