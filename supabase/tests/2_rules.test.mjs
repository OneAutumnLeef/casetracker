// Every attack from the audit, every normal action, and the new features,
// on a migrated "live" database.
import { makeDb, sample, ok, head, tally, uuid, D, OWNER, PRIYA, ARJUN, KIRAN, BAD, MEERA, STRANGER, NEW } from './harness.mjs'

const t = await makeDb('old', { strict: true })
await sample(t, { pattern: '.*@email[.]iimcal[.]ac[.]in' }); await t.migrate()
const { as, rpc, root, one } = t
const says = (r, text) => (r.error ?? r.message ?? '').includes(text)
const teamOf = (m, c = 'unstop_1') => one('select team_id from team_members where member_id = $1 and competition_id = $2', [m, c])
// a student whose account is linked to one of the sample people
const link = async (n, m) => { await root('update members set user_id = $1, claimed_at = now() where id = $2', [uuid(n), m]); return [n, `s${n}${D}`] }

head('Audit 1: one student against everyone')
{
  let r = await as(BAD, 'update competitions set archived = true'); ok('archive every competition: refused', says(r, 'Only an admin can archive'), r)
  r = await as(BAD, `update competitions set archived = true where id = 'unstop_1'`); ok('archive one competition: refused', says(r, 'Only an admin can archive'), r)
  r = await as(BAD, `update competitions set name = 'x'`); ok('rename every competition: refused', says(r, 'change more than 20'), r); console.log('        "' + r.error + '"')
  r = await as(BAD, 'delete from teams'); ok('delete every team: refused', says(r, 'Only people in this team or an admin can delete it'), r)
  r = await as(BAD, 'delete from interests'); ok('delete all interests: refused', says(r, 'change more than 20'), r)
  r = await as(BAD, `update members set name = 'x'`); ok('rename everyone: refused', says(r, 'change more than 20') || says(r, 'can edit this profile'), r)
  r = await as(BAD, `insert into members (id, name) values ('f1', 'a'), ('f2', 'b')`); ok('student importing a list: refused', says(r, 'Only an admin can import a list'), r)
  r = await as(BAD, `insert into sync_requests (url) select 'https://x.example/' || g from generate_series(1, 21) g`); ok('flooding the link queue: refused', says(r, 'change more than 20'), r)
  ok('nothing changed', (await one('select count(*)::int from teams')) === 4 && (await one('select count(*)::int from interests')) === 25 && (await one('select count(*)::int from competitions where archived')) === 0)
  r = await as(BAD, 'delete from competitions'); ok('delete competitions: none removed', r.n === 0, r)
  r = await as(BAD, 'truncate teams cascade'); ok('truncate: no permission', r.code === '42501', r)
  r = await as(BAD, `update teams set competition_id = 'unstop_2' where id = 'tA'`); ok('moving a team to another competition: no permission', r.code === '42501', r)
  r = await as(BAD, `update team_members set team_id = 'tB' where member_id = 'p1'`); ok('rewriting memberships directly: no permission', r.code === '42501', r)
}

head('Team size')
{
  const size = () => one(`select team_size from competitions where id = 'unstop_1'`)
  const before = await size(), biggest = await one(`select max(n)::int from (select count(*) n from team_members where competition_id = 'unstop_1' group by team_id) s`)
  await root(`update competitions set team_size = 5 where id = 'unstop_1'`)
  let r = await as(BAD, `update competitions set team_size = 1 where id = 'unstop_1'`); ok('shrinking teams others are in: refused', says(r, 'only an admin can make the team size smaller') && (await size()) === 5, r)
  r = await as(BAD, `update competitions set team_size = 6, name = name where id = 'unstop_1'`); ok('a bigger size: allowed', r.n === 1 && (await size()) === 6, r)
  r = await as(OWNER, `update competitions set team_size = 4 where id = 'unstop_1'`); ok('an admin can shrink it', r.n === 1 && (await size()) === 4, r)
  await root(`update competitions set team_size = 0 where id = 'unstop_1'`)
  r = await as(BAD, `update competitions set team_size = 1 where id = 'unstop_1'`); ok('a first limit of 1: refused', says(r, 'only an admin can make the team size smaller'), r)
  r = await as(BAD, `update competitions set team_size = $1 where id = 'unstop_1'`, [Math.max(4, biggest)]); ok('a first limit every team fits: allowed', r.n === 1, r)
  r = await as(BAD, `update competitions set description = 'still editable' where id = 'unstop_1'`); ok('other edits are untouched by this', r.n === 1, r)
  await root(`insert into competitions (id, name, team_size) values ('size_test', 'Size test', 4)`)
  r = await as(BAD, `update competitions set team_size = 2 where id = 'size_test'`); ok('no teams yet: any size', r.n === 1, r)
  await root(`delete from competitions where id = 'size_test'`); await root('update competitions set team_size = $1, description = \'\' where id = \'unstop_1\'', [before])
}

head('Audit 1: audit log')
{
  await as(BAD, `update members set name = 'Vandal was here' where id = 'p50'`)
  const r = await as(OWNER, `select * from audit_log where row_id = 'p50'`)
  ok('an admin sees who, what and the old value', r.rows?.[0]?.actor_email === 'bad26' + D && r.rows[0].old_row.name === 'Person 50' && r.rows[0].changed.join() === 'name', r)
  ok('students cannot read it', (await as(BAD, 'select * from audit_log')).n === 0)
  for (const [w, who] of [['student', BAD], ['admin', OWNER], ['service key', 'service']]) {
    ok(`${w} cannot edit or delete it`, (await as(who, 'delete from audit_log')).code === '42501' && (await as(who, `update audit_log set actor = null`)).code === '42501')
  }
  ok('student and admin cannot add to it', (await as(BAD, `insert into audit_log (action, table_name) values ('x', 'y')`)).code === '42501' && (await as(OWNER, `insert into audit_log (action, table_name) values ('x', 'y')`)).code === '42501')
  const n = await one('select count(*)::int from audit_log')
  await as('service', `update competitions set register_count = 5, views_count = 9, deadline = deadline + 1, status = 'ongoing', timeline = '[{"label":"x"}]' where id like 'unstop_%'`)
  ok('a routine bot refresh of 30 competitions adds 0 entries', (await one('select count(*)::int from audit_log')) === n)
  await as('service', `update competitions set name = 'Renamed by script' where id = 'unstop_30'`)
  ok('a bot change that is not routine is logged', (await one(`select count(*)::int from audit_log where row_id = 'unstop_30' and actor_role = 'service_role'`)) === 1)
  await as(BAD, `update members set name = name where id = 'p50'`)
  ok('saving without a change adds nothing', (await one(`select count(*)::int from audit_log where row_id = 'p50'`)) === 1)
  await as(KIRAN, `update competitions set description = repeat('x', 200000) where id = 'kirans'`); await as(KIRAN, `update competitions set description = '' where id = 'kirans'`)
  ok('a 200 KB row is logged in under 8 KB', (await one(`select max(octet_length(old_row::text)) from audit_log`)) <= 8000, await one(`select max(octet_length(old_row::text)) from audit_log`))
  await root(`insert into audit_log (at, action, table_name) select now() - interval '1 day' + g * interval '1 second', 'insert', 'filler' from generate_series(1, 25000) g`)
  await root(`insert into audit_log (at, action, table_name) values (now() - interval '181 days', 'old', 'filler')`)
  await root('select trim_audit_log()')
  ok('trimmed to the newest 20,000 and 180 days', (await one('select count(*)::int from audit_log')) === 20000 && (await one(`select count(*)::int from audit_log where action = 'old'`)) === 0, await one('select count(*)::int from audit_log'))
  const b = await as('service', `insert into audit_log (action, table_name) select 'insert', 'filler' from generate_series(1, 3000)`)
  for (let i = 0; i < 700; i++) await as(BAD, `update members set section = '${i % 2 ? 'D' : 'E'}' where id = 'p50'`)
  const size = await one('select count(*)::int from audit_log'); ok('it trims itself in normal use', size <= 20600, size)
  console.log(`        full log on disk: ${await one(`select pg_size_pretty(pg_total_relation_size('audit_log'))`)}`)
  await root(`delete from audit_log where table_name = 'filler'`)
}

head('Audit 4: names')
{
  let r = await rpc(ARJUN, 'claim_profile', { p_member_id: 'priya' }); ok('Arjun cannot take Priya\'s imported name', r.reason === 'email-mismatch', r); console.log('        "' + r.message + '"')
  r = await rpc(PRIYA, 'claim_profile', { p_member_id: 'priya' }); ok('Priya can', r.ok, r)
  r = await rpc(ARJUN, 'claim_profile', { p_member_id: 'priya' }); ok('taken afterwards', r.reason === 'taken', r)
  r = await rpc(PRIYA, 'claim_profile', { p_member_id: 'p40' }); ok('switching to an open name works', r.ok, r)
  ok('...and her imported email is still on her own row', (await one(`select email from members where id = 'priya'`)) === 'priya26' + D)
  r = await rpc(PRIYA, 'claim_profile', { p_member_id: 'priya' }); ok('switching back works', r.ok && (await one(`select email from members where id = 'p40'`)) === null, r)
  await rpc(PRIYA, 'release_profile', { p_member_id: 'priya' }); ok('releasing keeps the imported email', (await one(`select email from members where id = 'priya'`)) === 'priya26' + D); await rpc(PRIYA, 'claim_profile', { p_member_id: 'priya' })
  r = await as(BAD, `insert into members (id, name, email) values ('fake', 'Aaa', 'arjun26${D}')`); ok('a student cannot plant an email', says(r, 'Only an admin can put an email'), r)
  r = await as(BAD, `update members set user_id = '${uuid(5)}' where id = 'arjun'`); ok('claims cannot be written directly', r.code === '42501', r)
  r = await rpc(ARJUN, 'set_member_email', { p_member_id: 'arjun', p_email: 'x@y.z' }); ok('only admins correct emails', says(r, 'Only an admin'), r)
  await rpc(OWNER, 'set_member_email', { p_member_id: 'p41', p_email: 'New26' + D }); r = await rpc(NEW, 'claim_profile', { p_member_id: 'p41' }); ok('an admin can reserve a name for an address', r.ok, r)
  r = await rpc(STRANGER, 'claim_profile', { p_member_id: 'p42' }); ok('an outside Gmail is blocked', r.reason === 'blocked', r)
}

head('Audit 5: settings that lock people out')
{
  let r = await as(OWNER, `update app_config set email_pattern = '*@iimcal.ac.in'`); ok('invalid pattern refused', says(r, 'not a valid regular expression'), r)
  r = await as(OWNER, `update app_config set email_pattern = 'iimcal.ac.in'`); ok('pattern that matches nobody refused', says(r, 'would lock out all'), r); console.log('        "' + r.error + '"')
  r = await as(OWNER, `update app_config set email_pattern = '.*@email[.]iimcal[.]ac[.]in', admin_emails = '{other@gmail.com}'`); ok('same pattern while handing over admin: allowed', r.n === 1, r); await root(`update app_config set admin_emails = '{owner@gmail.com}'`)
  r = await as(OWNER, `update app_config set email_pattern = '.*@email[.]iimcal[.]ac[.]in|.*@iimcal[.]ac[.]in', admin_emails = '{other@gmail.com}'`); ok('new pattern that shuts out the admin saving it: refused', says(r, 'would lock you out'), r)
  r = await as(OWNER, `update app_config set email_pattern = '.*@(email[.])?iimcal[.]ac[.]in'`); ok('a Gmail admin can save a correct institute pattern', r.n === 1, r)
  r = await as(OWNER, `update app_config set min_client_version = 33`); ok('version typo refused', says(r, 'one step at a time'), r); r = await as(OWNER, `update app_config set min_client_version = 4`); ok('one step up allowed', r.n === 1, r); await root('update app_config set min_client_version = 3')
  r = await as(OWNER, `update app_config set admin_emails = '{}'`); ok('removing the last admin refused', says(r, 'at least one admin'), r)
  r = await as(BAD, `update app_config set admin_emails = '{bad@x}'`); ok('students cannot change settings', r.n === 0, r)
}

head('Audit 7: moves never lose anyone')
{
  await rpc(OWNER, 'move_member_to_team', { p_comp: 'unstop_1', p_member: 'p9', p_target: 'tB' }) // tB now 3 of 3
  await as(OWNER, `update teams set lead_id = 'p1' where id = 'tA'`)
  let r = await rpc(OWNER, 'move_member_to_team', { p_comp: 'unstop_1', p_member: 'p1', p_target: 'tB' })
  ok('moving into a team that just filled: refused, old place and lead kept', r.reason === 'full' && (await teamOf('p1')) === 'tA' && (await one(`select lead_id from teams where id = 'tA'`)) === 'p1', r); console.log('        "' + r.message + '"')
  for (const [w, who] of [['student', BAD], ['admin', OWNER]]) {
    ok(`no direct way in or out of a team for a${w === 'admin' ? 'n' : ''} ${w}`, (await as(who, `insert into team_members (team_id, competition_id, member_id) values ('tA', 'unstop_1', 'p10')`)).code === '42501' && (await as(who, `delete from team_members where team_id = 'tA'`)).code === '42501')
  }
  await as(OWNER, `update teams set locked = true where id = 'tA'`)
  r = await rpc(OWNER, 'move_member_to_team', { p_comp: 'unstop_1', p_member: 'p10', p_target: 'tA' }); ok('into a locked team refused, admins too', r.reason === 'locked', r)
  r = await as(BAD, `update teams set locked = false where id = 'tA'`); ok('an outsider cannot unlock it', says(r, 'Only people in this team'), r)
  r = await rpc(OWNER, 'move_member_to_team', { p_comp: 'unstop_1', p_member: 'p1', p_target: '' }); ok('taking someone out of a locked team refused', r.reason === 'locked', r)
  r = await rpc(BAD, 'move_member_to_team', { p_comp: 'unstop_1', p_member: 'p20', p_target: 'nope' }); ok('unknown team', r.reason === 'missing', r)
  await as(OWNER, `update teams set locked = false where id = 'tA'`)
  r = await rpc(OWNER, 'move_member_to_team', { p_comp: 'unstop_1', p_member: 'p1', p_target: null }); ok('taking someone out works and clears the lead', r.ok && !(await teamOf('p1')) && (await one(`select lead_id from teams where id = 'tA'`)) === '', r)
  await rpc(OWNER, 'move_member_to_team', { p_comp: 'unstop_1', p_member: 'p1', p_target: 'tA' })
}

head('Audit 1 and 7: shuffle and auto-balance')
{
  const everyone = async () => (await root(`select member_id from team_members where competition_id = 'kirans'`)).map((x) => x.member_id).sort()
  let r; for (const [who, w] of [[BAD, 'a student'], [KIRAN, 'whoever added the competition']]) for (const p_clear_leads of [false, true]) {
    r = await rpc(who, 'apply_team_assignments', { p_comp: 'kirans', p_assignments: { tK: ['kiran', 'bad'] }, p_new_teams: [{ id: 'tZ', name: 'Z' }], p_clear_leads })
    ok(`${w} cannot ${p_clear_leads ? 'shuffle' : 'auto-balance'}`, says(r, 'Only an admin can auto-balance or shuffle') && (await everyone()).join() === 'p1' && !(await one(`select id from teams where id = 'tZ'`)), r)
  }
  r = await as('service', `select apply_team_assignments('kirans', '{"tK": ["p29"]}')`); ok('the service key can', !r.error && (await everyone()).join() === 'p1,p29', r); await rpc(OWNER, 'move_member_to_team', { p_comp: 'kirans', p_member: 'p29', p_target: '' })
  // the app loaded tK = [p1]; meanwhile p30 joined
  await rpc(OWNER, 'move_member_to_team', { p_comp: 'kirans', p_member: 'p30', p_target: 'tK' })
  r = await rpc(OWNER, 'apply_team_assignments', { p_comp: 'kirans', p_assignments: { tK: ['p1', 'p31', 'p32'] } })
  ok('auto-balance: the latecomer stays, seats are filled, size holds', !r.error && (await everyone()).join() === 'p1,p30,p31', [r, await everyone()])
  // shuffle planned for p1 p31 p32 p33 in two teams of 3; p30 is unknown to it
  r = await rpc(OWNER, 'apply_team_assignments', { p_comp: 'kirans', p_assignments: { tK: ['p33', 'p31', 'p32'], tN: ['p1', 'p34', 'p35'] }, p_new_teams: [{ id: 'tN', name: 'Team 2' }], p_clear_leads: true })
  const sizes = (await root(`select count(*)::int n from team_members where competition_id = 'kirans' group by team_id order by 1`)).map((x) => x.n)
  ok('shuffle: nobody dropped, latecomer included, overflow gets its own team', !r.error && (await everyone()).join() === 'p1,p30,p31,p32,p33,p34,p35' && Math.max(...sizes) <= 3, [r, await everyone(), sizes])
  await as(OWNER, `update teams set locked = true where id = 'tN'`); const lockedBefore = await root(`select member_id from team_members where team_id = 'tN' order by 1`)
  r = await rpc(OWNER, 'apply_team_assignments', { p_comp: 'kirans', p_assignments: { tN: ['p40'], tK: ['p31', 'p32', 'p33'] }, p_clear_leads: true })
  ok('a locked team is untouched', JSON.stringify(await root(`select member_id from team_members where team_id = 'tN' order by 1`)) === JSON.stringify(lockedBefore), r)
  r = await rpc(OWNER, 'apply_team_assignments', { p_comp: 'unstop_5', p_assignments: Object.fromEntries([...Array(15)].map((_, i) => [`s${i}`, [`p${i * 3 + 1}`, `p${i * 3 + 2}`, `p${i * 3 + 3}`]])), p_new_teams: [...Array(15)].map((_, i) => ({ id: `s${i}`, name: `Team ${i + 1}` })), p_clear_leads: true })
  ok('an admin can seat 45 people at once', !r.error && (await one(`select count(*)::int from team_members where competition_id = 'unstop_5'`)) === 45, r)
}

head('Ask first: joining')
{
  let r = await rpc([20, 's20' + D], 'join_team', { p_team_id: 'tC' }); ok('no name picked yet', r.reason === 'no-profile', r); console.log('        "' + r.message + '"')
  r = await rpc(MEERA, 'join_team', { p_team_id: 'tC' }); ok('a team with people in it: ask first', r.reason === 'ask-first' && !(await teamOf('meera', 'unstop_2')), r); console.log('        "' + r.message + '"')
  for (const [who, label] of [[OWNER, 'an admin'], [BAD, 'a rival']]) ok(`the same for ${label}`, (await rpc(who, 'join_team', { p_team_id: 'tC' })).reason === 'ask-first')
  r = await rpc(MEERA, 'request_to_join', { p_team_id: 'tC' }); r = await rpc(KIRAN, 'answer_team_request', { p_id: r.id, p_accept: true }); ok('accepted request: in', r.ok && (await teamOf('meera', 'unstop_2')) === 'tC', r)
  r = await rpc(MEERA, 'join_team', { p_team_id: 'tC' }); ok('joining your own team again is fine', r.ok && r.already, r)
  r = await as(BAD, `update teams set open_join = true where id = 'tC'`); ok('a rival cannot open the door', says(r, 'Only people in this team'), r)
  await as(KIRAN, `update teams set open_join = true where id = 'tC'`); r = await rpc(BAD, 'join_team', { p_team_id: 'tC' }); ok('open_join on: straight in', r.ok, r); await as(KIRAN, `update teams set open_join = false where id = 'tC'`); await rpc(BAD, 'leave_team', { p_team_id: 'tC' })
  await as(PRIYA, `insert into teams (id, competition_id, name) values ('e1', 'unstop_9', 'Empty'), ('e2', 'unstop_9', 'Left over')`)
  r = await rpc(BAD, 'request_to_join', { p_team_id: 'e1' }); ok('asking an empty team points to joining', r.reason === 'can-join', r); console.log('        "' + r.message + '"')
  r = await rpc(BAD, 'join_team', { p_team_id: 'e1' }); ok('an empty team: straight in', r.ok, r); for (const [who, w] of [[MEERA, 'the next person'], [PRIYA, 'whoever made the team too, now that others are in it']]) { r = await rpc(who, 'join_team', { p_team_id: 'e1' }); ok(`${w}: ask first`, r.reason === 'ask-first', r) }
  r = await rpc(MEERA, 'leave_team', { p_team_id: 'tB' }); const r2 = await rpc(MEERA, 'leave_team', { p_team_id: 'tB' }); ok('leaving works, twice is fine', r.ok && r2.ok && r2.already, [r, r2])
  await as(PRIYA, `insert into teams (id, competition_id, name) values ('e0', 'unstop_9', 'First')`); await rpc(PRIYA, 'join_team', { p_team_id: 'e0' }); r = await rpc(PRIYA, 'join_team', { p_team_id: 'e2' }); ok('your own second team: you are moved', r.ok && r.moved_from === 'First', r); await as(PRIYA, `insert into team_tasks (team_id, title) values ('e2', 'secret')`); await rpc(PRIYA, 'leave_team', { p_team_id: 'e2' })
  r = await rpc(PRIYA, 'join_team', { p_team_id: 'e2' }); ok('back into your own team when everything in it is yours', r.ok, r); await rpc(PRIYA, 'leave_team', { p_team_id: 'e2' })
  r = await rpc(MEERA, 'join_team', { p_team_id: 'e2' }); ok('an empty team that still holds private work is not open', r.reason === 'ask-first' && (await as(MEERA, 'select * from team_tasks')).n === 0, r); console.log('        "' + r.message + '"'); r = await rpc(MEERA, 'request_to_join', { p_team_id: 'e2' }); ok('...and asking says nobody can answer', r.reason === 'not-open', r); console.log('        "' + r.message + '"')
  await as(BAD, `update teams set locked = true where id = 'e1'`); r = await rpc(PRIYA, 'join_team', { p_team_id: 'e1' }); ok('a lock holds even for whoever made it', r.reason === 'locked', r); r = await rpc(BAD, 'leave_team', { p_team_id: 'e1' }); ok('leaving a locked team: unlock first', r.reason === 'locked', r)
  await as(PRIYA, `insert into teams (id, competition_id, name) values ('e3', 'unstop_9', 'Third')`); r = await rpc(BAD, 'join_team', { p_team_id: 'e3' }); ok('nor by joining another', r.reason === 'current-team-locked', r); await as(BAD, `update teams set locked = false where id = 'e1'`)
  r = await rpc(STRANGER, 'join_team', { p_team_id: 'tA' }); ok('outside Gmail is blocked', r.reason === 'blocked', r); r = await rpc(MEERA, 'join_team', { p_team_id: 'gone' }); ok('team gone', r.reason === 'missing', r)
  for (const f of [`place_member('unstop_1', 'bad', 'tB', 'agreed')`, `can_walk_in('tB')`]) ok(`internal ${f.split('(')[0]}() is not callable`, (await as(BAD, 'select ' + f)).code === '42501')
}

head('Ask first: moving other people')
{
  const mv = (who, m, to, comp = 'unstop_10') => rpc(who, 'move_member_to_team', { p_comp: comp, p_member: m, p_target: to })
  await as(KIRAN, `insert into teams (id, competition_id, name) values ('k1', 'unstop_10', 'Kites'), ('k2', 'unstop_10', 'Owls')`); await as(BAD, `insert into teams (id, competition_id, name) values ('b1', 'unstop_10', 'Bats')`)
  let r = await mv(KIRAN, 'p15', 'k1'); ok('add someone to a team you made', r.ok, r); r = await mv(BAD, 'bad', 'k1'); ok('dragging yourself into someone else\'s team: ask first', r.reason === 'ask-first', r)
  r = await mv(BAD, 'p16', 'k1'); ok('putting a third person in someone else\'s team: refused', r.reason === 'not-yours', r); console.log('        "' + r.message + '"')
  r = await mv(BAD, 'p15', 'b1'); ok('pulling someone out of another team into yours: refused, they stay', r.reason === 'not-yours' && (await teamOf('p15', 'unstop_10')) === 'k1', r); console.log('        "' + r.message + '"')
  r = await mv(BAD, 'p15', null); ok('taking someone out of another team: refused', r.reason === 'not-yours', r); r = await mv(BAD, 'bad', 'b1'); ok('into your own team', r.ok, r); r = await mv(BAD, 'p16', 'b1'); ok('add a free person to a team you are on', r.ok, r)
  r = await mv(BAD, 'priya', 'b1'); ok('also when they have an account', r.ok, r); r = await mv(BAD, 'p16', null); ok('take someone out of your own team', r.ok, r)
  r = await mv(PRIYA, 'priya', null); ok('take yourself out', r.ok, r); r = await mv(KIRAN, 'p15', 'k2'); ok('move someone between two teams you made', r.ok && r.moved_from === 'Kites', r)
  r = await mv(OWNER, 'p15', 'b1'); ok('an admin moves anyone', r.ok, r)
}

head('Whoever added the competition has no special say over its teams')
{
  await as(KIRAN, `insert into competitions (id, name, team_size) values ('org', 'Organised', 3)`)
  const people = async () => (await root(`select team_id || ':' || member_id as x from team_members where competition_id = 'org' order by 1`)).map((x) => x.x).join()
  const mv = (who, m, to) => rpc(who, 'move_member_to_team', { p_comp: 'org', p_member: m, p_target: to })
  // Bats: a rival's own team. Set-up: an empty team Kiran made for others; Meera took it.
  await as(BAD, `insert into teams (id, competition_id, name) values ('oB', 'org', 'Bats')`); await mv(BAD, 'bad', 'oB'); await as(BAD, `insert into team_tasks (team_id, title) values ('oB', 'secret')`); await as(BAD, `insert into team_links (team_id, label, url) values ('oB', 'Deck', 'https://x.example')`)
  await as(KIRAN, `insert into teams (id, competition_id, name) values ('oS', 'org', 'Set-up'), ('oT', 'org', 'Filled by an admin')`); let r = await rpc(MEERA, 'join_team', { p_team_id: 'oS' }); ok('a student takes an empty team somebody set up', r.ok, r)
  await rpc(PRIYA, 'request_to_join', { p_team_id: 'oB' }); await rpc(PRIYA, 'request_to_join', { p_team_id: 'oS' }); await rpc(OWNER, 'apply_team_assignments', { p_comp: 'org', p_assignments: { oT: ['p51'] } })
  const before = await people(); ok('the teams stand as expected', before === 'oB:bad,oS:meera,oT:p51', before)
  const asks = await root(`select id from team_requests where member_id = 'priya' and team_id in ('oB', 'oS') and status = 'pending'`)

  for (const [id, name, them] of [['oB', 'a rival team', 'bad'], ['oS', 'a team he set up and others took', 'meera'], ['oT', 'a team he set up and an admin filled', 'p51']]) {
    r = await rpc(KIRAN, 'join_team', { p_team_id: id }); ok(`${name}: cannot walk in`, r.reason === 'ask-first', r)
    r = await mv(KIRAN, 'kiran', id); ok(`${name}: cannot drag himself in`, r.reason === 'ask-first', r)
    r = await mv(KIRAN, 'p52', id); ok(`${name}: cannot put a friend in`, r.reason === 'not-yours', r)
    r = [await mv(KIRAN, them, ''), await mv(KIRAN, them, id === 'oB' ? 'oS' : 'oB')]; ok(`${name}: cannot take anyone out or swap them`, r.every((x) => x.reason === 'not-yours'), r)
    r = []; for (const set of ['open_join = true', 'locked = true', `stage = 'withdrawn'`, 'open_to_requests = false']) r.push(await as(KIRAN, `update teams set ${set} where id = '${id}'`)); ok(`${name}: cannot open, lock or withdraw it`, r.every((x) => says(x, 'Only people in this team or an admin')), r)
    r = await rpc(KIRAN, 'invite_to_team', { p_team_id: id, p_member_id: 'p52' }); ok(`${name}: cannot invite`, r.reason === 'not-on-team', r)
    r = await as(KIRAN, `delete from teams where id = '${id}'`); ok(`${name}: cannot delete it to start over`, says(r, 'Only people in this team or an admin'), r)
  }
  for (const p_clear_leads of [false, true]) { r = await rpc(KIRAN, 'apply_team_assignments', { p_comp: 'org', p_assignments: { oB: ['kiran'], oS: ['bad'], oT: ['meera'] }, p_clear_leads }); ok(`cannot ${p_clear_leads ? 'shuffle' : 'auto-balance'}`, says(r, 'Only an admin can auto-balance'), r) }
  r = [await as(KIRAN, 'select * from team_tasks'), await as(KIRAN, 'select * from team_links'), await as(KIRAN, `select * from team_requests where team_id in ('oB', 'oS', 'oT')`)]; ok('sees no tasks, links or requests', r.every((x) => x.n === 0), r)
  r = []; for (const a of asks) r.push(await rpc(KIRAN, 'answer_team_request', { p_id: a.id, p_accept: true })); ok('cannot answer requests', r.length === 2 && r.every((x) => x.reason === 'missing'), r)

  for (const size of [99, 0, 1]) { r = await as(KIRAN, `update competitions set team_size = ${size} where id = 'org'`); ok(`team size ${size}: no way in, nobody falls out`, (size === 1 ? says(r, 'only an admin can make the team size smaller') : r.n === 1) && (await rpc(KIRAN, 'join_team', { p_team_id: 'oB' })).ok === false && (await mv(KIRAN, 'kiran', 'oS')).ok === false && (await people()) === before, r) }
  await as(KIRAN, `update competitions set team_size = 3 where id = 'org'`)
  r = await as(KIRAN, `update teams set lead_id = 'kiran', name = 'Mine' where id = 'oB'`); ok('naming himself lead: refused, and gets him nothing', says(r, 'Only people in this team') && (await rpc(KIRAN, 'join_team', { p_team_id: 'oB' })).reason === 'ask-first' && (await as(KIRAN, 'select * from team_tasks')).n === 0, r)
  r = [await as(KIRAN, `insert into teams (id, competition_id, name) values ('oB', 'org', 'x') on conflict (id) do update set created_by = excluded.created_by`), await as(KIRAN, `insert into team_members (team_id, competition_id, member_id, added_by) values ('oS', 'org', 'kiran', '${uuid(4)}')`), await as(KIRAN, `update team_members set added_by = '${uuid(4)}'`)]; ok('cannot re-create a team over it, or rewrite who made it and who added whom', r.every((x) => x.code === '42501'), r)
  r = await as(KIRAN, `update competitions set id = 'org2' where id = 'org'`); ok('cannot move the competition out from under its teams', !!r.error, r)

  r = await as(KIRAN, `delete from competitions where id = 'org'`); ok('cannot delete the competition with other people\'s teams in it', says(r, 'Other people have teams in this competition') && (await people()) === before, r); console.log('        "' + r.error + '"')
  r = await as(KIRAN, `update competitions set archived = true where id = 'org'`); ok('cannot archive it', says(r, 'Only an admin can archive'), r)
  r = await as(BAD, `delete from competitions where id = 'org'`); ok('another student cannot delete it', r.n === 0 && (await people()) === before, r)
  await as(BAD, `update competitions set created_by = '${uuid(5)}' where id = 'org'`); ok('nor become the one who added it', (await one(`select created_by from competitions where id = 'org'`)) === uuid(4))
  ok('an admin archives and deletes it', (await as(OWNER, `update competitions set archived = true where id = 'org'`)).n === 1 && (await as(OWNER, `delete from competitions where id = 'org'`)).n === 1 && (await people()) === '')
  ok('teams from before the migration: their maker has no way in either', (await one(`select created_by from teams where id = 'tA'`)) === uuid(4) && (await rpc(KIRAN, 'join_team', { p_team_id: 'tA' })).reason === 'ask-first' && (await rpc(KIRAN, 'move_member_to_team', { p_comp: 'unstop_1', p_member: 'p1', p_target: '' })).reason === 'not-yours')
}

head('A team you made is yours until somebody else gets in')
{
  await as(KIRAN, `insert into competitions (id, name, team_size) values ('own', 'Own', 4)`); await as(KIRAN, `insert into teams (id, competition_id, name) values ('w1', 'own', 'Kites'), ('w2', 'own', 'Owls')`)
  const mv = (who, m, to) => rpc(who, 'move_member_to_team', { p_comp: 'own', p_member: m, p_target: to })
  let r = [await mv(KIRAN, 'p53', 'w1'), await mv(KIRAN, 'p54', 'w1'), await mv(KIRAN, 'kiran', 'w1')]; ok('make a team, drag two friends in, then yourself', r.every((x) => x.ok), r)
  await as(KIRAN, `insert into team_tasks (team_id, title) values ('w1', 'mine')`); r = [await mv(KIRAN, 'kiran', ''), await mv(KIRAN, 'p54', ''), await mv(KIRAN, 'kiran', 'w1')]; ok('step out, take one out, step back in', r.every((x) => x.ok), r)
  r = await rpc(MEERA, 'request_to_join', { p_team_id: 'w1' }); r = await rpc(KIRAN, 'answer_team_request', { p_id: r.id, p_accept: true }); await as(MEERA, `insert into team_tasks (team_id, title) values ('w1', 'hers')`)
  await rpc(KIRAN, 'leave_team', { p_team_id: 'w1' }); r = [await rpc(KIRAN, 'join_team', { p_team_id: 'w1' }), await mv(KIRAN, 'p53', ''), await as(KIRAN, `delete from teams where id = 'w1'`)]; ok('once others have work in it, leaving means leaving', r[0].reason === 'ask-first' && r[1].reason === 'not-yours' && !!r[2].error, r)
  r = [await rpc(MEERA, 'leave_team', { p_team_id: 'w1' }), await rpc(KIRAN, 'join_team', { p_team_id: 'w1' })]; ok('...also after they have left, because their work is still there', r[1].reason === 'ask-first' && (await as(KIRAN, 'select * from team_tasks')).n === 0, r)
  r = [await mv(KIRAN, 'kiran', 'w2'), await mv(KIRAN, 'kiran', ''), await rpc(MEERA, 'join_team', { p_team_id: 'w2' }), await rpc(KIRAN, 'join_team', { p_team_id: 'w2' })]; ok('sitting in it first does not keep the door open', r[2].ok && r[3].reason === 'ask-first', r)
  r = await as(KIRAN, `delete from competitions where id = 'own'`); ok('that competition is now an admin\'s to delete', says(r, 'Other people have teams'), r); await as(OWNER, `delete from competitions where id = 'own'`)
  await as(KIRAN, `insert into competitions (id, name, team_size) values ('solo', 'Added twice', 4)`); await as(KIRAN, `insert into teams (id, competition_id, name) values ('y1', 'solo', 'A'), ('y2', 'solo', 'B')`); await rpc(KIRAN, 'join_team', { p_team_id: 'y1' })
  r = await as(KIRAN, `delete from competitions where id = 'solo'`); ok('with only your own teams in it, you can delete your competition', r.n === 1 && !(await one(`select id from teams where id = 'y1'`)), r)
}

head('Deleting teams, stages')
{
  let r = await as(BAD, `delete from teams where id = 'tC'`); ok('not a member: refused', says(r, 'can delete it'), r)
  r = await as(MEERA, `delete from teams where id = 'tC'`); ok('a member can delete', r.n === 1, r)
  ok('the log keeps the team and everyone who was in it', (await one(`select count(*)::int from audit_log where action = 'delete' and row_id in ('tC', 'tC|kiran', 'tC|meera')`)) === 3)
  await as(KIRAN, `insert into teams (id, competition_id, name) values ('tE', 'unstop_3', 'Empty')`); r = await as(KIRAN, `delete from teams where id = 'tE'`); ok('the creator can delete an empty team', r.n === 1, r)
  r = await as(OWNER, `delete from competitions where id = 'kirans'`); ok('an admin can delete a competition, teams and all', r.n === 1, r)
  await as(BAD, `insert into teams (id, competition_id, name) values ('tS', 'unstop_3', 'Stage')`); await rpc(BAD, 'move_member_to_team', { p_comp: 'unstop_3', p_member: 'meera', p_target: 'tS' })
  const st = async () => Object.values((await root(`select stage, registered from teams where id = 'tS'`))[0]).join()
  await as(MEERA, `update teams set registered = true where id = 'tS'`); ok('old app ticks Registered → stage registered', (await st()) === 'registered,true', await st())
  await as(MEERA, `update teams set stage = 'finals' where id = 'tS'`); r = await as(KIRAN, `update teams set registered = false where id = 'tS'`); ok('an outsider cannot untick a team', says(r, 'Only people in this team'), r); r = await as(MEERA, `update teams set registered = false where id = 'tS'`); ok('old app unticking a finalist is refused', says(r, 'past registration'), r)
  await as(MEERA, `update teams set stage = 'forming' where id = 'tS'`); ok('stage forming → not registered', (await st()) === 'forming,false', await st())
  await as(MEERA, `update teams set stage = 'won' where id = 'tS'`); ok('stage won → registered', (await st()) === 'won,true', await st()); await as(MEERA, `update teams set stage = 'withdrawn' where id = 'tS'`); ok('withdrawn leaves the flag alone', (await st()) === 'withdrawn,true', await st())
  r = await as(KIRAN, `update teams set stage = 'won' where id = 'tS'`); ok('an outsider cannot set the stage', says(r, 'Only people in this team'), r); r = await as(MEERA, `update teams set stage = 'champion' where id = 'tS'`); ok('unknown stage refused', r.code === '23514', r)
}

head('Profiles')
{
  let r = await as(MEERA, `update members set skills = '{Excel,"Deck design"}', themes = '{Marketing}', bio = 'Two finals so far' where id = 'meera'`); ok('edit your own skills, themes, bio', r.n === 1, r)
  r = await as(BAD, `update members set bio = 'rude' where id = 'meera'`); ok('not someone else\'s', says(r, 'only edit your own'), r); r = await as(OWNER, `update members set bio = 'fixed by admin' where id = 'meera'`); ok('an admin can', r.n === 1, r)
  r = await as(MEERA, `update members set bio = repeat('x', 201) where id = 'meera'`); ok('bio over 200 refused', r.error?.includes('members_bio'), r); r = await as(MEERA, `update members set skills = array(select 's' || g from generate_series(1, 21) g) where id = 'meera'`); ok('over 20 skills refused', r.error?.includes('members_skills'), r)
  r = await as(BAD, `update members set section = 'Z' where id = 'p50'`); ok('fixing the section of a name nobody has linked still works', r.n === 1, r)
  r = await as(BAD, `update members set name = 'Oops' where id = 'kiran'`); ok('editing a linked profile: refused', says(r, 'Only Kiran Das or an admin can edit this profile'), r)
  r = await as(KIRAN, `update members set section = 'B' , domain = 'Finance' where id = 'kiran'`); ok('editing your own: allowed', r.n === 1, r)
  r = await as(OWNER, `update members set domain = '' where id = 'kiran'`); ok('an admin can edit it too', r.n === 1, r)
}

head('Team links and tasks are private to the team')
{
  await as(KIRAN, `insert into teams (id, competition_id, name) values ('tP', 'unstop_4', 'Private')`); await rpc(MEERA, 'join_team', { p_team_id: 'tP' }) // empty, so straight in
  let r = await as(MEERA, `insert into team_links (team_id, label, url) values ('tP', 'Deck', 'https://docs.example/deck') returning *`); ok('a member adds a link, authorship stamped', r.rows?.[0]?.created_by === uuid(6), r)
  for (const u of ['javascript:alert(1)', 'data:text/html,x', 'ftp://x', 'https://a b']) { r = await as(MEERA, `insert into team_links (team_id, label, url) values ('tP', 'x', $1)`, [u]); ok(`link "${u}" refused`, r.error?.includes('team_links_url'), r) }
  for (let i = 0; i < 11; i++) await as(MEERA, `insert into team_links (team_id, label, url) values ('tP', 'L', 'https://x.example')`); r = await as(MEERA, `insert into team_links (team_id, label, url) values ('tP', 'L', 'https://x.example')`); ok('13th link refused', says(r, '12 links at most'), r)
  r = await as(MEERA, `insert into team_tasks (team_id, title, kind, due, assignee_id) values ('tP', 'Draft deck', 'submission', now(), 'meera') returning *`); const task = r.rows?.[0]; ok('a member adds a task', task?.created_by === uuid(6), r)
  for (const [who, w] of [[BAD, 'a rival'], [KIRAN, 'the creator who is not on the team'], [STRANGER, 'a stranger']]) {
    ok(`${w} sees no tasks or links`, (await as(who, 'select * from team_tasks')).n === 0 && (await as(who, 'select * from team_links')).n === 0)
    ok(`${w} cannot add, tick or delete`, (await as(who, `insert into team_tasks (team_id, title) values ('tP', 'x')`)).code === '42501' && (await as(who, 'update team_tasks set done = true')).n === 0 && (await as(who, 'delete from team_tasks')).n === 0)
  }
  ok('an admin sees both', (await as(OWNER, `select * from team_tasks where team_id = 'tP'`)).n === 1 && (await as(OWNER, 'select * from team_links')).n === 12)
  r = await as(MEERA, `update team_tasks set assignee_id = 'p1' where id = $1`, [task.id]); ok('assigning an outsider refused', says(r, 'someone in this team'), r)
  r = await as(MEERA, `update team_tasks set done = true where id = $1 returning done_by, done_at`, [task.id]); ok('done stamps who and when', r.rows?.[0]?.done_by === uuid(6) && r.rows[0].done_at, r); r = await as(MEERA, `update team_tasks set done = false where id = $1 returning done_by`, [task.id]); ok('undone clears it', r.rows?.[0]?.done_by === null, r)
  r = await as(MEERA, `update team_tasks set done_by = null`); ok('done_by is not writable', r.code === '42501', r)
  for (let i = 0; i < 5; i++) await as(MEERA, `insert into team_tasks (team_id, title) select 'tP', 'T' || g from generate_series(1, 20) g`); const many = await one(`select count(*)::int from team_tasks where team_id = 'tP'`); r = await as(MEERA, `insert into team_tasks (team_id, title) select 'tP', 'T' || g from generate_series(1, 19) g`); r = await as(MEERA, `insert into team_tasks (team_id, title) values ('tP', 'one more')`); ok('101st task refused', says(r, '100 tasks at most') && (await one(`select count(*)::int from team_tasks where team_id = 'tP'`)) === 100, [r, many])
  r = await as(MEERA, `insert into team_tasks (team_id, title) values ('tP', repeat('x', 161))`); ok('long title refused', !!r.error, r)
  await rpc(MEERA, 'leave_team', { p_team_id: 'tP' }); ok('leaving unassigns your tasks and hides them', (await one('select assignee_id from team_tasks where id = $1', [task.id])) === null && (await as(MEERA, 'select * from team_tasks')).n === 0)
}

head('Requests and invites')
{
  const RAVI = await link(21, 'p21'), SARA = await link(22, 'p22'), TOM = await link(23, 'p23'), UMA = await link(24, 'p24'), VIK = await link(25, 'p25')
  await as(RAVI, `insert into teams (id, competition_id, name) values ('r1', 'unstop_6', 'Reds'), ('r2', 'unstop_6', 'Blues')`); await rpc(RAVI, 'join_team', { p_team_id: 'r1' }); await rpc(SARA, 'join_team', { p_team_id: 'r2' })
  let r = await rpc(TOM, 'request_to_join', { p_team_id: 'r1', p_message: ' I do decks ' }); const q1 = r.id; ok('ask to join', r.ok && q1, r); r = await rpc(TOM, 'request_to_join', { p_team_id: 'r1' }); ok('asking twice keeps one', r.already && r.id === q1, r)
  ok('visible to the team and the asker only', (await as(RAVI, 'select * from team_requests')).n === 1 && (await as(TOM, 'select * from team_requests')).n === 1 && (await as(SARA, 'select * from team_requests')).n === 0 && (await as(OWNER, 'select * from team_requests')).n === 0)
  ok('nobody writes the table directly', (await as(TOM, `update team_requests set status = 'accepted'`)).code === '42501' && (await as(TOM, `insert into team_requests (team_id, member_id, direction) values ('r1', 'p23', 'request')`)).code === '42501')
  r = await rpc(TOM, 'answer_team_request', { p_id: q1, p_accept: true }); ok('you cannot accept your own request', r.reason === 'not-yours', r); r = await rpc(SARA, 'answer_team_request', { p_id: q1, p_accept: true }); ok('another team cannot even see it', r.reason === 'missing', r)
  r = await rpc(RAVI, 'invite_to_team', { p_team_id: 'r1', p_member_id: 'p23' }); ok('inviting someone who already asked points to the request', r.reason === 'already-asked' && r.id === q1, r)
  await rpc(TOM, 'request_to_join', { p_team_id: 'r2' }); r = await rpc(SARA, 'invite_to_team', { p_team_id: 'r2', p_member_id: 'p24', p_message: 'Join us' }); const inv = r.id; ok('invite', r.ok, r); r = await rpc(UMA, 'request_to_join', { p_team_id: 'r2' }); ok('asking a team that invited you points to the invite', r.reason === 'already-invited' && r.id === inv, r)
  r = await rpc(TOM, 'invite_to_team', { p_team_id: 'r1', p_member_id: 'p25' }); ok('outsiders cannot invite', r.reason === 'not-on-team', r)
  r = await rpc(RAVI, 'answer_team_request', { p_id: q1, p_accept: true }); ok('the team accepts and Tom is in', r.ok && r.status === 'accepted' && (await teamOf('p23', 'unstop_6')) === 'r1', r); r = await rpc(RAVI, 'answer_team_request', { p_id: q1, p_accept: true }); ok('accepting twice is fine', r.ok && r.already, r)
  ok('his other request for that competition is cancelled', (await one(`select status from team_requests where member_id = 'p23' and team_id = 'r2'`)) === 'cancelled')
  r = await rpc(SARA, 'answer_team_request', { p_id: inv, p_accept: true }); ok('the team cannot accept its own invite', r.reason === 'not-yours', r); r = await rpc(UMA, 'answer_team_request', { p_id: inv, p_accept: true }); ok('the invited person accepts', r.ok && (await teamOf('p24', 'unstop_6')) === 'r2', r)
  r = await rpc(VIK, 'request_to_join', { p_team_id: 'r1' }); const q2 = r.id; await rpc(RAVI, 'move_member_to_team', { p_comp: 'unstop_6', p_member: 'bad', p_target: 'r1' }); r = await rpc(RAVI, 'answer_team_request', { p_id: q2, p_accept: true }); ok('accepting when the team has filled: refused, still pending', r.reason === 'full' && (await one('select status from team_requests where id = $1', [q2])) === 'pending', r)
  r = await rpc(VIK, 'request_to_join', { p_team_id: 'r1', p_message: 'x'.repeat(201) }); ok('long message refused', r.reason === 'too-long', r); r = await rpc(VIK, 'cancel_team_request', { p_id: q2 }); ok('cancel your own', r.ok, r); r = await rpc(RAVI, 'answer_team_request', { p_id: q2, p_accept: false }); ok('answering a cancelled one', r.reason === 'closed', r); console.log('        "' + r.message + '"')
  await as(SARA, `update teams set open_to_requests = false where id = 'r2'`); r = await rpc(VIK, 'request_to_join', { p_team_id: 'r2' }); ok('a team can switch requests off', r.reason === 'not-open', r)
  for (let i = 0; i < 12; i++) await as(RAVI, `insert into teams (id, competition_id, name) values ('m${i}', 'unstop_7', 'M${i}')`); for (let i = 0; i < 12; i++) await rpc(RAVI, 'move_member_to_team', { p_comp: 'unstop_7', p_member: 'p' + (46 + i), p_target: 'm' + i }); const rs = []; for (let i = 0; i < 12; i++) rs.push(await rpc(VIK, 'request_to_join', { p_team_id: 'm' + i })); ok('11th open request refused', rs.filter((x) => x.ok).length === 10 && rs[10].reason === 'too-many', rs[10])
  await rpc(RAVI, 'join_team', { p_team_id: 'm0' }); const iv = []; for (let i = 30; i < 52; i++) iv.push(await rpc(RAVI, 'invite_to_team', { p_team_id: 'm0', p_member_id: 'p' + (i < 50 ? i - 29 : i - 24) })); ok('21st open invite refused', iv.filter((x) => x.ok).length === 20 && iv[20].reason === 'too-many', iv[20])
  const loop = await one('select count(*)::int from team_requests'); for (let i = 0; i < 5; i++) { const x = await rpc(VIK, 'request_to_join', { p_team_id: 'm1' }); await rpc(VIK, 'cancel_team_request', { p_id: x.id }) } ok('asking and cancelling in a loop does not pile up rows', (await one('select count(*)::int from team_requests')) === loop)
}

head('Playbook and announcements')
{
  let r = await as(MEERA, `insert into playbook_notes (series_key, competition_id, season_year, kind, body, result, link) values ('HUL-LIME', 'unstop_8', 2026, 'tip', 'Start with the shopper', 'National finalist', 'https://x.example') returning *`); const note = r.rows?.[0]; ok('post a note: name filled in, key lower-cased', note?.author_name === 'Meera Iyer' && note.author_member_id === 'meera' && note.series_key === 'hul-lime', r)
  r = await as([20, 's20' + D], `insert into playbook_notes (series_key, body) values ('x', 'y')`); ok('without a name picked: refused', says(r, 'Pick your name'), r); r = await as(MEERA, `insert into playbook_notes (series_key, body, author_name) values ('x', 'y', 'Famous Senior') returning author_name`); ok('a student cannot post as someone else', r.rows?.[0]?.author_name === 'Meera Iyer', r)
  r = await as(OWNER, `insert into playbook_notes (series_key, body, author_name) values ('hul-lime', 'From a senior', 'Asha (2024-26)') returning author_name, author_member_id`); ok('an admin can post a senior\'s advice', r.rows?.[0]?.author_name === 'Asha (2024-26)' && r.rows[0].author_member_id === null, r)
  ok('everyone reads', (await as(BAD, 'select * from playbook_notes')).n === 3 && (await as(STRANGER, 'select * from playbook_notes')).n === 0)
  ok('others cannot edit or delete it', (await as(BAD, `update playbook_notes set body = 'x'`)).n === 0 && (await as(BAD, 'delete from playbook_notes')).n === 0); ok('the author edits it', (await as(MEERA, `update playbook_notes set body = 'Edited' where id = $1`, [note.id])).n === 1)
  r = await as(MEERA, `insert into playbook_notes (series_key, body, link) values ('x', 'y', 'javascript:alert(1)')`); ok('unsafe link refused', !!r.error, r)
  await as(OWNER, `delete from competitions where id = 'unstop_8'`); await as(OWNER, `delete from members where id = 'meera'`); r = (await root('select author_name, author_member_id, competition_id from playbook_notes where id = $1', [note.id]))[0]; ok('the note outlives the competition and the author', r?.author_name === 'Meera Iyer' && r.author_member_id === null && r.competition_id === null, r)
  ok('an admin can delete any note', (await as(OWNER, 'delete from playbook_notes where id = $1', [note.id])).n === 1)
  r = await as(BAD, `insert into announcements (body) values ('hi')`); ok('students cannot announce', r.code === '42501', r); await as(OWNER, `insert into announcements (body, link, expires_at) values ('Briefing at 6', '', now() + interval '1 day'), ('Old news', '', now() - interval '1 day')`)
  ok('everyone reads current ones, admins also the expired', (await as(BAD, 'select * from announcements')).n === 1 && (await as(OWNER, 'select * from announcements')).n === 2 && (await as(STRANGER, 'select * from announcements')).n === 0)
}

head('Batches')
{
  let r = await rpc(BAD, 'start_new_batch', { p_batch: '2027-29' }); ok('students cannot', says(r, 'Only an admin'), r); const people = await one('select count(*)::int from members')
  r = await rpc(OWNER, 'start_new_batch', { p_batch: '2027-29' }); ok('finished archived, running and undated kept', r.ok && r.archived === 1 && r.undated_left === 1 && (await one(`select string_agg(id, ',') from competitions where archived`)) === 'old_done', r); console.log('        ' + JSON.stringify(r))
  r = await rpc(OWNER, 'start_new_batch', { p_batch: '2027-29' }); ok('twice is fine', r.ok && r.already, r); ok('nobody removed or moved', (await one('select count(*)::int from members')) === people && (await one(`select count(*)::int from members where batch <> ''`)) === 0)
  r = await as(OWNER, `insert into members (id, name, email, section) select 'n' || g, case when g <= 2 then 'Person 1' else 'Junior ' || g end, 'n' || g || '${D}', 'A' from generate_series(1, 500) g`); ok('an admin imports 500, same names as old people included', r.n === 500, r)
  ok('they get the new batch and reserved emails', (await one(`select count(*)::int from members where batch = '2027-29' and email_imported`)) === 500)
  r = await as([30, 'n7' + D], `insert into members (id, name) values ('self', 'Added Myself') returning batch`); ok('someone adding themselves gets it too', r.rows?.[0]?.batch === '2027-29', r); r = await as(BAD, `update members set batch = '2027-29' where id = 'bad'`); ok('students cannot change batch', says(r, 'Only an admin can move'), r); r = await as(OWNER, `update members set batch = '2027-29' where id = 'bad'`); ok('an admin can', r.n === 1, r)
}

head('What the app does today still works')
{
  let r = await as(KIRAN, `insert into competitions (id, name, team_size, archived, timeline, tags) values ('c_new', 'New', 4, false, '[]', '{Finance}') returning *`); ok('add a competition', r.rows?.[0]?.created_by === uuid(4), r); r = await as(BAD, `update competitions set prize = '1L', deadline = null where id = 'c_new'`); ok('edit a competition', r.n === 1, r)
  r = await as(KIRAN, `insert into competitions (id, name, seed_key, archived) select 'seed_' || g, 'S' || g, 'k' || g, false from generate_series(1, 14) g on conflict (seed_key) do nothing`); ok('the app adding its 14 seed competitions', r.n === 14, r)
  r = await as(BAD, `insert into teams (id, competition_id, name) values ('c_t', 'c_new', 'Mine') returning *`); ok('make a team', r.rows?.[0]?.created_by === uuid(5), r); r = await as(KIRAN, `update teams set name = 'Better' where id = 'c_t'`); ok('an outsider cannot rename it', says(r, 'Only people in this team'), r); r = await as(BAD, `update teams set name = 'Better', notes = 'n', round = 1, result = 'qualified', lead_id = '' where id = 'c_t'`); ok('rename, notes, round, result', r.n === 1, r)
  r = await as(KIRAN, `insert into interests (competition_id, member_id) values ('c_new', 'p3') on conflict (competition_id, member_id) do nothing`); ok('mark a friend interested', r.n === 1, r); r = await as(KIRAN, `insert into interests (competition_id, member_id) values ('c_new', 'p3') on conflict (competition_id, member_id) do nothing`); ok('again: no error', !r.error, r); r = await as(KIRAN, `delete from interests where competition_id = 'c_new' and member_id = 'p3'`); ok('unmark', r.n === 1, r)
  r = await as(KIRAN, `insert into members (id, name, gender, background, domain, section, color) values ('m_x', 'Friend', 'female', 'engineering', 'General', 'A', '') returning *`); ok('add one person', r.n === 1, r); r = await as(KIRAN, `insert into sync_requests (url) values ('https://unstop.com/x-1')`); ok('queue a link', r.n === 1, r)
  await as('service', `update sync_requests set status = 'error', error = 'could not read' where url like '%x-1'`); ok('whoever queued it, and admins, can see it failed; others cannot', (await as(KIRAN, 'select * from sync_requests')).n === 1 && (await as(OWNER, 'select * from sync_requests')).n === 1 && (await as(BAD, 'select * from sync_requests')).n === 0)
  await as(OWNER, `update app_config set banned = array['${uuid(5)}'::uuid]`); r = await as(BAD, `update competitions set prize = 'x' where id = 'c_new'`); ok('a banned account reads and writes nothing', r.n === 0 && (await as(BAD, 'select * from members')).n === 0 && (await rpc(BAD, 'join_team', { p_team_id: 'c_t' })).reason === 'blocked', r); await as(OWNER, `update app_config set banned = '{}'`)
  r = await rpc(OWNER, 'merge_members', { p_loser: 'p21', p_keeper: 'p22' }); ok('merge duplicates, with requests, notes and tasks around', !r.error && (await one(`select count(*)::int from members where id = 'p21'`)) === 0, r); r = await rpc(KIRAN, 'merge_members', { p_loser: 'p23', p_keeper: 'p24' }); ok('students cannot merge', says(r, 'Only an admin'), r)
  r = await as('service', `insert into competitions (id, name, unstop_id, source) values ('unstop_900', 'Bot', '900', 'unstop') on conflict (id) do update set name = excluded.name`); ok('the sync bot adds a competition', !r.error, r)
  r = await as('service', `insert into storage.objects (bucket_id, name) values ('calendar', 'deadlines.ics')`); ok('the sync bot uploads the calendar', !r.error, r); r = await as(OWNER, `insert into storage.objects (bucket_id, name) values ('calendar', 'x.ics')`); ok('no client can, admins included', r.code === '42501', r)
}
head('Board activity: the app loads only competitions whose board changed')
{
  const at = (c) => one('select changed_at::text from board_activity where competition_id = $1', [c])
  const tick = () => root('select pg_sleep(0.002)')
  let a1 = await at('unstop_1'), a2 = await at('unstop_2'); await tick()
  await as(KIRAN, `insert into interests (competition_id, member_id) values ('unstop_1', 'kiran')`)
  ok('marking interest moves that competition', (await at('unstop_1')) > (a1 || ''), [a1, await at('unstop_1')])
  ok('and no other', (await at('unstop_2')) === a2, [a2, await at('unstop_2')])
  a1 = await at('unstop_1'); await tick()
  await as(KIRAN, `delete from interests where competition_id = 'unstop_1' and member_id = 'kiran'`)
  ok('removing it moves it too', (await at('unstop_1')) > a1)
  const team = (await root('select t.id, t.competition_id c from teams t where exists (select 1 from team_members where team_id = t.id) order by t.id limit 1'))[0]
  let was = await at(team.c); await tick()
  let r = await as(OWNER, `update teams set notes = 'board' where id = $1`, [team.id])
  ok('a team change moves its competition', r.n === 1 && (await at(team.c)) > (was || ''), r)
  was = await at(team.c); await tick()
  const seat = (await root('delete from team_members where team_id = $1 returning *', [team.id]))[0]
  ok('someone leaving moves it', !!seat && (await at(team.c)) > was, seat)
  was = await at(team.c); await tick()
  await root('insert into team_members (team_id, member_id) values ($1, $2)', [seat.team_id, seat.member_id])
  ok('someone joining moves it', (await at(team.c)) > was)
  a1 = await at('unstop_1'); await tick()
  await root(`do $$ begin update teams set notes = 'one' where competition_id = 'unstop_1'; update teams set notes = 'two' where competition_id = 'unstop_1'; end $$`)
  ok('one save that changes many rows: one row, moved once', (await one(`select count(*)::int from board_activity where competition_id = 'unstop_1'`)) === 1 && (await at('unstop_1')) > a1)
  r = await as(KIRAN, 'select * from board_activity'); ok('a student can read it', r.n > 0, r)
  r = await as(STRANGER, 'select * from board_activity'); ok('an outsider reads nothing', r.n === 0, r)
  for (const [what, q] of [['add', `insert into board_activity (competition_id) values ('x')`], ['change', `update board_activity set changed_at = now()`], ['delete', 'delete from board_activity']]) {
    r = await as(OWNER, q); ok(`nobody can ${what} rows by hand, admins included`, r.code === '42501', r)
  }
  ok('it is not sent live to anyone', (await one(`select count(*)::int from pg_publication_tables where tablename = 'board_activity'`)) === 0)
  ok('deletions can be filtered live: whole old rows on teams, places, interests and tasks', (await one(`select string_agg(relname || '=' || relreplident::text, ',' order by relname) from pg_class where relname in ('teams', 'team_members', 'interests', 'team_tasks') and relnamespace = 'public'::regnamespace`)) === 'interests=f,team_members=f,team_tasks=f,teams=f')
}
console.log(`\n${tally.pass} passed, ${tally.fail} failed`); process.exit(tally.fail ? 1 : 0)
