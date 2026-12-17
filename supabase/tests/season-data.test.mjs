// The app's own season calls (src/supabase/season.js), unchanged, through
// supabase-js, against the real schema: playbook notes and announcements as a
// student, a rival, an admin and an account with no name picked, and on the
// old database that has none of it.
//   node supabase/tests/season-data.test.mjs
import http from 'node:http'
import { registerHooks } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createClient } from '@supabase/supabase-js'
import { makeDb, sample, ok, head, tally, uuid, D, REPO, OWNER, KIRAN, BAD } from './harness.mjs'

// src/ is written for Vite: give it a config.js that hands out the client of
// whoever is "signed in" below, and resolve imports without file endings.
const SRC = pathToFileURL(join(REPO, 'src')).href
const CONFIG = 'data:text/javascript,' + encodeURIComponent(`export const isConfigured = true;
export const supabase = new Proxy({}, { get(_, k) { const c = globalThis.__seasonClient; const v = c[k]; return typeof v === 'function' ? v.bind(c) : v; } });`)
registerHooks({
  resolve(spec, ctx, next) {
    if (ctx.parentURL?.startsWith(SRC) && spec === './config') return { url: CONFIG, shortCircuit: true }
    if (ctx.parentURL?.startsWith(SRC) && spec.startsWith('.') && !/\.\w+$/.test(spec)) return next(spec + '.js', ctx)
    return next(spec, ctx)
  },
})
const api = await import(pathToFileURL(join(REPO, 'src', 'supabase', 'season.js')).href)

// A PostgREST stand-in that runs each request as the account in its token.
function serveAs(t) {
  const q = (s) => '"' + String(s).replace(/"/g, '') + '"'
  const RESERVED = new Set(['select', 'order', 'limit', 'offset', 'columns', 'on_conflict'])
  const OPS = { eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=' }
  const server = http.createServer((req, res) => {
    let body = ''
    req.on('data', (d) => { body += d }).on('end', async () => {
      const send = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)) }
      try {
        const u = new URL(req.url, 'http://x')
        const tb = u.pathname.replace('/rest/v1/', '')
        const claims = JSON.parse(Buffer.from((req.headers.authorization || '').split('.')[1] || 'e30', 'base64url').toString())
        const who = claims.role === 'service_role' ? 'service' : [claims.n, claims.email]
        const params = [], where = []
        for (const [k, v] of u.searchParams) {
          if (RESERVED.has(k)) continue
          const [op, ...rest] = v.split('.'), val = rest.join('.')
          if (op === 'is' && val === 'null') where.push(`${q(k)} is null`)
          else if (OPS[op]) { params.push(val); where.push(`${q(k)} ${OPS[op]} $${params.length}`) }
          else throw new Error(`stand-in cannot filter ${k}=${v}`)
        }
        const cond = where.length ? ` where ${where.join(' and ')}` : ''
        const cols = (u.searchParams.get('select') || '*').split(',').map((c) => (c === '*' ? '*' : q(c))).join(', ')
        const order = (u.searchParams.get('order') || '').split(',').filter(Boolean).map((o) => { const [c, dir] = o.split('.'); return `${q(c)} ${dir === 'desc' ? 'desc' : 'asc'}` }).join(', ')
        const page = `${order ? ` order by ${order}` : ''}${u.searchParams.has('limit') ? ` limit ${+u.searchParams.get('limit')}` : ''}${u.searchParams.has('offset') ? ` offset ${+u.searchParams.get('offset')}` : ''}`
        // A data-changing step has to be the top of the statement, so it goes first.
        const agg = (from) => `select coalesce(jsonb_agg(to_jsonb(y)), '[]') j from (select ${cols} from ${from}) y`
        let sql
        if (req.method === 'GET') sql = `select coalesce(jsonb_agg(to_jsonb(y)), '[]') j from (select ${cols} from public.${q(tb)}${cond}${page}) y`
        else if (req.method === 'DELETE') sql = `with x as (delete from public.${q(tb)}${cond} returning *) ${agg('x')}`
        else {
          const rows = [].concat(JSON.parse(body)), keys = [...new Set(rows.flatMap(Object.keys))].map(q)
          params.push(JSON.stringify(req.method === 'PATCH' ? rows[0] : rows))
          const p = `$${params.length}`
          sql = req.method === 'PATCH'
            ? `with x as (update public.${q(tb)} t set ${keys.map((k) => `${k} = r.${k}`).join(', ')} from jsonb_populate_record(null::public.${q(tb)}, ${p}) r${cond.replace(/"(\w+)" /g, 't."$1" ')} returning t.*) ${agg('x')}`
            : `with x as (insert into public.${q(tb)} (${keys}) select ${keys} from jsonb_populate_recordset(null::public.${q(tb)}, ${p}) returning *) ${agg('x')}`
        }
        const r = await t.as(who, sql, params)
        if (r.error) return send(r.code === '42501' ? 403 : r.code === '42P01' ? 404 : r.code === '23505' ? 409 : 400, { code: r.code, message: r.error, details: null, hint: null })
        send(req.method === 'POST' ? 201 : 200, r.rows[0].j)
      } catch (e) { send(500, { message: 'stand-in: ' + e.message }) }
    })
  })
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok(server)))
}
const token = (claims) => ['e30', Buffer.from(JSON.stringify(claims)).toString('base64url'), 'x'].join('.')
let base
const signIn = (who) => {
  globalThis.__seasonClient = createClient(base, 'anon-key', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token({ n: who[0], email: who[1], role: 'authenticated', sub: uuid(who[0]) })}` } },
  })
}
const fails = async (p) => { try { await p; return null } catch (e) { return e } }
const PRIYA = [2, 'priya26' + D], ARJUN = [3, 'arjun26' + D]

// ── New database ─────────────────────────────────────
const t = await makeDb('old', { strict: true })
await sample(t, { pattern: '.*@email[.]iimcal[.]ac[.]in' }); await t.migrate()
await t.root(`update members set user_id = $1, claimed_at = now() where id = 'priya'`, [uuid(2)])
await t.root(`update members set user_id = $1, claimed_at = now() where id = 'arjun'`, [uuid(3)])
const server = await serveAs(t); base = `http://127.0.0.1:${server.address().port}`
const lime = { seriesKey: 'hul-lime', competitionId: 'unstop_8', seasonYear: 2025, result: 'National finalist', kind: 'tip', body: '  Start with the shopper, not the brand.  ', link: 'https://drive.google.com/x' }

head('Playbook notes')
signIn(PRIYA)
let note = await api.addNote(lime)
ok('a student posts a note: her own name, trimmed text', note.authorName === 'Priya Sharma' && note.authorMemberId === 'priya' && note.body === 'Start with the shopper, not the brand.' && note.seasonYear === 2025 && note.competitionId === 'unstop_8', note)
const posed = await api.addNote({ ...lime, kind: 'format', body: 'Three rounds.', authorName: 'Famous Senior' })
ok('she cannot post under someone else\'s name', posed.authorName === 'Priya Sharma', posed)
let e = await fails(api.addNote({ ...lime, link: 'javascript:alert(1)' }))
ok('an unsafe link is refused before anything is sent', e?.plain && /http/.test(api.seasonErrorText(e)), e?.message)
e = await fails(api.addNote({ ...lime, body: 'x'.repeat(2001) }))
ok('too long: refused with the limit', /2,000/.test(api.seasonErrorText(e)), e?.message)

signIn(KIRAN)
const lost = await t.root(`select user_id from members where id = 'kiran'`)
await t.root(`update members set user_id = null where id = 'kiran'`)
e = await fails(api.addNote(lime))
ok('no name picked yet: the contract\'s sentence', api.seasonErrorText(e) === 'Pick your name from the roster first, then post.', [e?.code, e?.message])
await t.root(`update members set user_id = $1 where id = 'kiran'`, [lost[0].user_id])

signIn(OWNER)
const senior = await api.addNote({ ...lime, seasonYear: 2024, kind: 'experience', body: 'We lost in the final, here is why.', authorName: 'Asha (2024-26)', link: '' })
ok('an admin posts a senior\'s advice under that name', senior.authorName === 'Asha (2024-26)' && senior.authorMemberId === '', senior)
await api.addNote({ ...lime, seriesKey: 'marico-otw', competitionId: '', body: 'Read the brief twice.' })

signIn(ARJUN)
const notes = await api.fetchNotes('hul-lime')
ok('everyone reads them, newest season first', notes.length === 3 && notes.map((n) => n.seasonYear).join() === '2025,2025,2024' && notes.every((n) => n.seriesKey === 'hul-lime'), notes.map((n) => n.seasonYear))
const counts = await api.fetchNoteCounts()
ok('counts per competition', counts.get('hul-lime') === 3 && counts.get('marico-otw') === 1 && counts.size === 2, [...counts])
e = await fails(api.updateNote(note.id, { ...lime, body: 'Vandalised' }))
ok('a rival cannot edit it: told so, nothing changed', e?.plain && /not yours/.test(e.message) && (await t.one('select body from playbook_notes where id = $1', [note.id])) === 'Start with the shopper, not the brand.', e?.message)
e = await fails(api.deleteNote(note.id))
ok('...or delete it', e?.plain && /not yours/.test(e.message) && (await t.one('select count(*)::int from playbook_notes where id = $1', [note.id])) === 1, e?.message)
ok('ownership for the buttons', !api.ownsNote(note, { me: { id: 'arjun' }, user: { uid: uuid(3) } }) && api.ownsNote(note, { me: { id: 'priya' }, user: { uid: uuid(2) } }))

signIn(PRIYA)
note = await api.updateNote(note.id, { ...lime, body: 'Start with the shopper.', result: 'Won', seasonYear: 2026 })
ok('the author edits it', note.body === 'Start with the shopper.' && note.result === 'Won' && note.seasonYear === 2026 && note.authorName === 'Priya Sharma', note)
await api.deleteNote(posed.id)
ok('and deletes her own', (await t.one('select count(*)::int from playbook_notes where id = $1', [posed.id])) === 0)
signIn(OWNER)
await api.deleteNote(senior.id)
ok('an admin deletes any note', (await t.one('select count(*)::int from playbook_notes where id = $1', [senior.id])) === 0)
signIn(['9', 'stranger@gmail.com'])
ok('an outsider reads nothing', (await api.fetchNotes('hul-lime')).length === 0)

head('Announcements')
signIn(PRIYA)
e = await fails(api.addAnnouncement({ body: 'Free pizza', days: 7 }))
ok('a student cannot announce', api.seasonErrorText(e) === 'You don’t have permission to do that. Ask an admin for help.', [e?.code, e?.message])
signIn(OWNER)
const before = Date.now()
const ann = await api.addAnnouncement({ body: ' HUL LIME briefing at 6 pm, Auditorium 2 ', link: 'https://x.example/brief', days: 3 })
const hours = (Date.parse(ann.expiresAt) - before) / 3600000
ok('an admin announces, shown for 3 days', ann.body === 'HUL LIME briefing at 6 pm, Auditorium 2' && hours > 71.9 && hours < 72.1, [ann, hours])
e = await fails(api.addAnnouncement({ body: 'x', link: 'javascript:alert(1)', days: 3 }))
ok('unsafe link refused', e?.plain, e?.message)
await t.root(`insert into announcements (body, expires_at) values ('Old news', now() - interval '1 hour')`)
ok('the admin sees the current one, not the expired one', (await api.fetchAnnouncements({ fresh: true })).map((a) => a.body).join() === ann.body)
signIn(PRIYA)
const seen = await api.fetchAnnouncements({ fresh: true })
ok('students see it too', seen.length === 1 && seen[0].link === 'https://x.example/brief', seen)
e = await fails(api.deleteAnnouncement(ann.id))
ok('a student cannot delete it', e?.plain && (await t.one('select count(*)::int from announcements where id = $1', [ann.id])) === 1, e?.message)
signIn(OWNER)
await api.deleteAnnouncement(ann.id)
ok('an admin deletes it', (await api.fetchAnnouncements({ fresh: true })).length === 0)

head('Calendar address')
ok('the public address of the file, without a request', api.calendarFileUrl() === `${base}/storage/v1/object/public/calendar/deadlines.ics`, api.calendarFileUrl())
server.close()

head('Old database (before December 2026)')
{
  const old = await makeDb('old'); await sample(old)
  const s = await serveAs(old); base = `http://127.0.0.1:${s.address().port}`
  signIn(KIRAN)
  const e1 = await fails(api.fetchNotes('hul-lime')), e2 = await fails(api.fetchAnnouncements({ fresh: true }))
  ok('no tables: a plain sentence, never database text', api.seasonErrorText(e1) === 'The database needs an update before this works. Please tell an admin.' && api.seasonErrorText(e2) === api.seasonErrorText(e1), [e1?.code, e2?.code])
  s.close()
}
console.log(`\n${tally.pass} passed, ${tally.fail} failed`); process.exit(tally.fail ? 1 : 0)
