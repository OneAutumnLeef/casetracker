// The real scripts/unstop-sync.mjs, run as GitHub runs it (FORCE_FULL=1),
// against the test database on both schemas, with Unstop answered from saved
// listings and storage that is missing, broken or working. Proves the calendar
// never fails the sync, is written only when it changed, and that PPI/PPO lands.
//   node supabase/tests/season-sync.test.mjs
import http from 'node:http'
import { spawn } from 'node:child_process'
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { makeDb, sample, ok, head, tally, REPO, KIRAN } from './harness.mjs'
import { serve } from './rest-server.mjs'

// Over 100 open listings, as Unstop has: the saved ones (the PPI ones first,
// as they carry the prizes), then copies without prizes.
const fixture = (f) => JSON.parse(readFileSync(join(REPO, 'scripts', 'test', f), 'utf8')).map((x) => x.raw)
const saved = [...fixture('unstop-ppi.json'), ...fixture('unstop-listings.json')]
const listings = [...saved]
for (let i = 0; listings.length < 110; i++) { const r = saved[i % saved.length]; listings.push({ ...r, id: 90000000 + i, title: `${r.title} (copy ${i})`, prizes: [] }) }
const dir = mkdtempSync(join(tmpdir(), 'season-sync-'))
const listingsFile = join(dir, 'listings.json'); writeFileSync(listingsFile, JSON.stringify(listings))

// Loaded before the sync: Unstop from the file above, and no other host but this machine.
const PRELOAD = 'data:text/javascript,' + encodeURIComponent(`
import { readFileSync } from 'node:fs';
const listings = JSON.parse(readFileSync(process.env.SEASON_TEST_LISTINGS, 'utf8'));
const real = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.hostname === 'unstop.com') {
    if (url.pathname.endsWith('/search-result')) {
      const first = url.searchParams.get('opportunity') === 'competitions' && !url.searchParams.get('searchTerm') && url.searchParams.get('page') === '1';
      return Response.json({ data: { data: first ? listings : [], last_page: 1 } });
    }
    return new Response('{}', { status: 404 });
  }
  if (!['127.0.0.1', 'localhost'].includes(url.hostname)) throw new Error('blocked in test: ' + url.hostname);
  return real(input, init);
};`)

// Storage in front of the REST stand-in: 'missing' (no bucket), 'broken' or 'ok'.
function front(restPort) {
  const state = { mode: 'missing', file: null, uploads: 0 }
  const server = http.createServer((req, res) => {
    const chunks = []
    req.on('data', (d) => chunks.push(d)).on('end', async () => {
      const send = (code, body, type = 'application/json') => { res.writeHead(code, { 'content-type': type }); res.end(typeof body === 'string' ? body : JSON.stringify(body)) }
      if (req.url.startsWith('/storage/v1/')) {
        if (state.mode === 'missing') return send(400, { statusCode: '404', error: 'Bucket not found', message: 'Bucket not found' })
        if (state.mode === 'broken') return send(500, { statusCode: '500', error: 'internal', message: 'storage is down' })
        if (!req.url.includes('/object/calendar/deadlines.ics')) return send(400, { statusCode: '404', error: 'not_found', message: 'Object not found' })
        if (req.method === 'GET') return state.file === null ? send(400, { statusCode: '404', error: 'not_found', message: 'Object not found' }) : send(200, state.file, 'text/calendar')
        state.file = Buffer.concat(chunks).toString('utf8'); state.uploads++; state.type = req.headers['content-type']
        return send(200, { Key: 'calendar/deadlines.ics' })
      }
      const r = await fetch(`http://127.0.0.1:${restPort}${req.url}`, { method: req.method, headers: { 'content-type': 'application/json', prefer: req.headers.prefer || '' }, body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks) })
      res.writeHead(r.status, { 'content-type': 'application/json' }); res.end(Buffer.from(await r.arrayBuffer()))
    })
  })
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok({ server, state, url: `http://127.0.0.1:${server.address().port}` })))
}

const runSync = (url) => new Promise((done) => {
  const child = spawn(process.execPath, ['--import', PRELOAD, 'scripts/unstop-sync.mjs'], {
    cwd: REPO,
    env: { ...process.env, SUPABASE_URL: url, VITE_SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: 'test-service-key', FORCE_FULL: '1', SEASON_TEST_LISTINGS: listingsFile },
  })
  let out = ''
  child.stdout.on('data', (d) => { out += d }); child.stderr.on('data', (d) => { out += d })
  child.on('close', (code) => done({ code, out }))
})
const line = (out, re) => out.split('\n').find((l) => re.test(l)) || ''

async function on(t) {
  const rest = await serve(t, 0); const restPort = rest.address().port
  const f = await front(restPort)
  return { f, close: () => { f.server.close(); rest.close() } }
}

head('New database')
{
  const t = await makeDb('old'); await sample(t); await t.migrate()
  const { f, close } = await on(t)
  let r = await runSync(f.url)
  ok('no calendar bucket: the sync still finishes and says why', r.code === 0 && /calendar: skipped \(.*Bucket not found/.test(r.out) && /Full sync done/.test(r.out), [r.code, line(r.out, /calendar|failed|Error/)])
  const hero = await t.root(`select tags from competitions where id = 'unstop_1819181'`)
  ok('the Hero listing got PPI/PPO, after Flagship', hero[0]?.tags?.[0] === 'Flagship' && hero[0].tags.includes('PPI/PPO'), hero)
  const plain = await t.root(`select count(*)::int n from competitions where 'PPI/PPO' = any(tags) and id <> 'unstop_1819181'`)
  ok('and nothing else did', plain[0].n === 0, plain)
  const edit = await t.as(KIRAN, `update competitions set tags = array['Strategy'] where id = 'unstop_1819181'`)
  r = await runSync(f.url)
  const after = await t.root(`select tags from competitions where id = 'unstop_1819181'`)
  ok('a student takes the tags off: the next sync leaves them off', !edit.error && edit.n === 1 && r.code === 0 && after[0].tags.join() === 'Strategy', [edit.error, after])

  // The College tag: on college listings and on rows typed in by hand, never beside Flagship.
  const both = await t.root(`select count(*)::int n from competitions where 'College' = any(tags) and 'Flagship' = any(tags)`)
  const tagged = await t.root(`select organizer, tags from competitions where 'College' = any(tags) and id like 'unstop_%'`)
  ok('college listings come in with College, company ones without', tagged.length > 0 && both[0].n === 0 && tagged.every((c) => c.tags[0] === 'College') && !tagged.some((c) => /Hero|Tata Group/.test(c.organizer)), [tagged.length, both])
  await t.root(`update competitions set organizer = 'IIM Calcutta', tags = array['Finance'] where id = 'kirans'`)
  r = await runSync(f.url)
  let typed = await t.root(`select tags from competitions where id = 'kirans'`)
  ok('one typed in by hand gets it on the next full run', /college tag: 1 tagged/.test(r.out) && typed[0].tags.join() === 'College,Finance', [line(r.out, /college tag/), typed])
  const off = await t.as(KIRAN, `update competitions set tags = array['Finance'] where id = 'kirans'`)
  r = await runSync(f.url)
  typed = await t.root(`select tags from competitions where id = 'kirans'`)
  ok('a student takes College off: it stays off', !off.error && off.n === 1 && /college tag: 0 tagged/.test(r.out) && typed[0].tags.join() === 'Finance', [off.error, line(r.out, /college tag/), typed])

  f.state.mode = 'ok'
  r = await runSync(f.url)
  const ics = f.state.file || ''
  ok('with the bucket: written', r.code === 0 && /calendar: written, \d+ deadlines/.test(r.out) && f.state.uploads === 1 && /^text\/calendar/.test(f.state.type || ''), [r.code, line(r.out, /calendar/)])
  ok('a valid calendar of flagship deadlines (not the Hero any more)', ics.startsWith('BEGIN:VCALENDAR\r\n') && ics.endsWith('END:VCALENDAR\r\n') && !ics.includes('UID:deadline-unstop_1819181@casetracker') && /UID:deadline-unstop_\d+@casetracker/.test(ics) && !/\n(?<!\r\n)/.test(ics.replace(/\r\n/g, '')), ics.slice(0, 200))
  r = await runSync(f.url)
  ok('next run, nothing changed: not written again', r.code === 0 && /calendar: unchanged/.test(r.out) && f.state.uploads === 1, line(r.out, /calendar/))
  await t.as('service', `update competitions set tags = array['Flagship'] where id = 'kirans'`) // not from Unstop, so the sync leaves it
  await t.root(`update competitions set deadline = current_date + 5 where id = 'kirans'`)
  r = await runSync(f.url)
  ok('a flagship gets a date: written again', /calendar: written/.test(r.out) && f.state.uploads === 2 && f.state.file.includes('UID:deadline-kirans@casetracker'), line(r.out, /calendar/))

  f.state.mode = 'broken'
  r = await runSync(f.url)
  ok('storage down: the sync still finishes', r.code === 0 && /calendar: skipped/.test(r.out) && /Full sync done/.test(r.out), [r.code, line(r.out, /calendar/)])
  close()
}

head('Old database (no bucket, no audit log)')
{
  const t = await makeDb('old', { storage: false }); await sample(t)
  const { f, close } = await on(t)
  const r = await runSync(f.url)
  ok('the sync finishes; tags and calendar are skipped politely', r.code === 0 && /tag edits not checked/.test(r.out) && /college tag: skipped/.test(r.out) && /calendar: skipped/.test(r.out) && /Full sync done/.test(r.out), [r.code, r.out.split('\n').filter((l) => /calendar|tag edits|failed|Error/.test(l))])
  const hero = await t.root(`select tags from competitions where id = 'unstop_1819181'`)
  ok('PPI/PPO lands there too', hero[0]?.tags?.includes('PPI/PPO'), hero)
  close()
}
rmSync(dir, { recursive: true, force: true })
console.log(`\n${tally.pass} passed, ${tally.fail} failed`); process.exit(tally.fail ? 1 : 0)
