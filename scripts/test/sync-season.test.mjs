// node --test scripts/test     The sync's PPI/PPO tag and the public calendar file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normalizeToRow, indexExisting, upsertComp, offersJob, JOB_TAG } from '../lib/unstop.mjs';
import { buildDeadlineCalendar, publishCalendar, sameCalendar, fold, escapeText, deadlineRows, CALENDAR_FILE } from '../lib/ics.mjs';

// Real listings from Unstop's public search, December 2026, cut down to the fields used.
const ppi = JSON.parse(readFileSync(new URL('./unstop-ppi.json', import.meta.url), 'utf8'));
const hero = ppi.find((x) => x.ppi).raw;
const fakeDb = () => { const calls = []; return { calls, from: () => ({ update: (p) => ({ eq: async (_, id) => { calls.push(['update', id, p]); return {}; } }), upsert: async (r) => { calls.push(['insert', r.id, r]); return {}; } }) }; };

// ── PPI/PPO ──────────────────────────────────────────
test('a prize with a pre-placement interview or offer gives the PPI/PPO tag', () => {
  for (const { ppi: expected, raw } of ppi) assert.equal(offersJob(raw), expected, raw.title);
  assert.ok(normalizeToRow(hero).tags.includes(JOB_TAG));
  assert.ok(!ppi.filter((x) => !x.ppi).some(({ raw }) => normalizeToRow(raw).tags.includes(JOB_TAG)));
  assert.equal(offersJob({ prizes: [{ pre_placement_opportunity: '1' }] }), true);
  assert.equal(offersJob({ prizes: null }), false);
  assert.equal(offersJob({}), false);
});

test('the sync adds PPI/PPO and Flagship to what people chose, and takes nothing away', async () => {
  const row = normalizeToRow(hero); // Flagship + PPI/PPO
  const existing = { ...structuredClone(row), id: 'unstop_1819181', tags: ['Strategy', 'Marketing', 'Auto', 'Case', 'Our own tag'] };
  const db = fakeDb();
  await upsertComp(db, indexExisting([existing]), row);
  assert.deepEqual(db.calls[0][2].tags, ['Flagship', 'Strategy', 'Marketing', 'Auto', 'Case', 'Our own tag', JOB_TAG]);
  // A second run changes nothing
  const again = fakeDb();
  await upsertComp(again, indexExisting([{ ...existing, tags: db.calls[0][2].tags }]), row);
  assert.equal(again.calls.length, 0);
});

test('once a person has edited the tags, the sync leaves them alone', async () => {
  const row = normalizeToRow(hero);
  const existing = { ...structuredClone(row), id: 'unstop_1819181', tags: ['Strategy'] }; // someone removed PPI/PPO
  const index = indexExisting([existing]);
  index.handTagged = new Set(['unstop_1819181']);
  const db = fakeDb();
  await upsertComp(db, index, row);
  assert.equal(db.calls.length, 0);
});

test('a new competition gets the tag when it is added', async () => {
  const db = fakeDb();
  await upsertComp(db, indexExisting([]), normalizeToRow(hero));
  assert.ok(db.calls[0][2].tags.includes(JOB_TAG) && db.calls[0][2].tags[0] === 'Flagship');
});

// ── Calendar file ────────────────────────────────────
const TODAY = '2026-12-18';
const rows = [
  { id: 'unstop_1', name: 'HUL L.I.M.E Season 18', organizer: 'Hindustan Unilever Limited (HUL)', deadline: '2026-12-20', tags: ['Flagship'], archived: false, external_link: 'https://unstop.com/competitions/crp-hul-lime-season-18-1' },
  { id: 'unstop_2', name: 'Café, Pitch; and \\ more\nnew line', organizer: 'L’Oréal', deadline: '2027-01-13', tags: ['Flagship', 'PPI/PPO'], archived: false, external_link: 'javascript:alert(1)' },
  { id: 'comp three', name: 'A very long competition name '.repeat(6), organizer: 'Somebody', deadline: '2026-12-01', tags: ['Flagship'], archived: false, external_link: '' },
  { id: 'not_flagship', name: 'Case Quest', organizer: 'IIM X', deadline: '2026-12-25', tags: ['Strategy'], archived: false },
  { id: 'archived', name: 'Old', organizer: 'Y', deadline: '2026-12-25', tags: ['Flagship'], archived: true },
  { id: 'long_gone', name: 'Last year', organizer: 'Z', deadline: '2026-10-01', tags: ['Flagship'], archived: false },
  { id: 'no_date', name: 'Undated', organizer: 'Z', deadline: null, tags: ['Flagship'], archived: false },
  // Fields that must never reach the file
  { id: 'unstop_9', name: 'Marico Over The Wall', organizer: 'Marico', deadline: '2026-12-30', tags: ['Flagship'], archived: false, teams: [{ name: 'Team Secret', members: ['Priya Sharma'] }], created_by: 'someone@email.iimcal.ac.in' },
];
const unfold = (ics) => ics.replace(/\r\n /g, '');

test('the calendar is valid: CRLF, folded lines, balanced blocks, all-day dates', () => {
  const ics = buildDeadlineCalendar(rows, { today: TODAY, stamp: new Date('2026-12-18T05:00:00Z') });
  assert.ok(ics.endsWith('\r\n'));
  assert.doesNotMatch(ics.replace(/\r\n/g, ''), /[\r\n]/, 'a bare CR or LF');
  for (const line of ics.split('\r\n').slice(0, -1)) assert.ok(Buffer.byteLength(line, 'utf8') <= 75, `too long: ${line}`);
  const lines = unfold(ics).split('\r\n').filter(Boolean);
  for (const l of lines) assert.match(l, /^[A-Z][A-Z0-9-]*(;[^:]+)?:/, l);
  for (const b of ['VCALENDAR', 'VEVENT', 'VTIMEZONE', 'STANDARD']) {
    assert.equal(lines.filter((l) => l === `BEGIN:${b}`).length, lines.filter((l) => l === `END:${b}`).length, b);
  }
  assert.equal(lines[0], 'BEGIN:VCALENDAR'); assert.equal(lines.at(-1), 'END:VCALENDAR');
  const events = unfold(ics).split('BEGIN:VEVENT').slice(1);
  assert.equal(events.length, 4);
  assert.match(events[0], /UID:deadline-comp-three@casetracker/); // a month back is kept
  const lime = events.find((e) => e.includes('unstop_1@'));
  assert.match(lime, /DTSTART;VALUE=DATE:20261220\r\nDTEND;VALUE=DATE:20261221\r\n/);
  assert.match(lime, /SUMMARY:Last day to register: HUL L\.I\.M\.E Season 18\r\n/);
  assert.match(lime, /DESCRIPTION:Hindustan Unilever Limited \(HUL\)\\nRegistration closes at the end of this day\\, India time\.\\nhttps:\/\/unstop\.com/);
  assert.match(lime, /URL:https:\/\/unstop\.com\/competitions\/crp-hul-lime-season-18-1\r\n/);
  assert.match(lime, /DTSTAMP:20261218T050000Z/);
});

test('text is escaped, unsafe links are left out, and nothing personal gets in', () => {
  const ics = unfold(buildDeadlineCalendar(rows, { today: TODAY }));
  assert.match(ics, /SUMMARY:Last day to register: Café\\, Pitch\\; and \\\\ more\\nnew line\r\n/);
  assert.doesNotMatch(ics, /javascript/i);
  assert.doesNotMatch(ics, /Team Secret|Priya|@email|Case Quest|Undated|Last year|UID:deadline-archived/);
  assert.equal(escapeText('a,b;c\\d\r\ne\u0007'), 'a\\,b\\;c\\\\d\\ne');
  // Folding never splits a character
  const folded = fold(`SUMMARY:${'é'.repeat(80)}`);
  assert.equal(unfold(folded), `SUMMARY:${'é'.repeat(80)}`);
  for (const l of folded.split('\r\n')) assert.ok(Buffer.byteLength(l, 'utf8') <= 75 && !l.includes('�'));
});

test('the same deadlines give the same file, apart from when it was made', () => {
  const a = buildDeadlineCalendar(rows, { today: TODAY, stamp: new Date('2026-12-18T05:00:00Z') });
  const b = buildDeadlineCalendar([...rows].reverse(), { today: TODAY, stamp: new Date('2026-12-18T07:00:00Z') });
  assert.notEqual(a, b);
  assert.ok(sameCalendar(a, b));
  const moved = rows.map((r) => (r.id === 'unstop_1' ? { ...r, deadline: '2026-12-22' } : r));
  assert.ok(!sameCalendar(a, buildDeadlineCalendar(moved, { today: TODAY })));
  // Same UID when the date moves, so calendars update the event instead of adding one
  assert.match(unfold(buildDeadlineCalendar(moved, { today: TODAY })), /UID:deadline-unstop_1@casetracker\r\nDTSTAMP:\d{8}T\d{6}Z\r\nDTSTART;VALUE=DATE:20261222/);
  assert.equal(deadlineRows([], TODAY).length, 0);
  assert.match(buildDeadlineCalendar([], { today: TODAY }), /BEGIN:VTIMEZONE/); // still a valid file
});

// ── Publishing never breaks the sync ─────────────────
const storage = ({ stored = null, download, upload } = {}) => {
  const calls = [];
  return {
    calls,
    storage: { from: (bucket) => ({
      download: download || (async (name) => { calls.push(['download', bucket, name]); return stored === null ? { data: null, error: { message: 'Object not found' } } : { data: new Blob([stored]), error: null }; }),
      upload: upload || (async (name, body, opts) => { calls.push(['upload', bucket, name, opts]); stored = body.toString('utf8'); return { data: {}, error: null }; }),
    }) },
    get stored() { return stored; },
  };
};

test('the file is written the first time, and only again when something changed', async () => {
  const s = storage();
  let r = await publishCalendar(s, rows, { today: TODAY, stamp: new Date('2026-12-18T05:00:00Z') });
  assert.deepEqual([r.action, r.events], ['written', 4]);
  assert.deepEqual(s.calls.at(-1).slice(0, 3), ['upload', 'calendar', CALENDAR_FILE]);
  assert.equal(s.calls.at(-1)[3].upsert, true);
  assert.match(s.calls.at(-1)[3].contentType, /^text\/calendar/);
  r = await publishCalendar(s, rows, { today: TODAY, stamp: new Date('2026-12-18T07:00:00Z') });
  assert.equal(r.action, 'unchanged');
  assert.equal(s.calls.filter((c) => c[0] === 'upload').length, 1);
  r = await publishCalendar(s, rows.slice(1), { today: TODAY });
  assert.equal(r.action, 'written');
});

test('no bucket, an error, an exception or no answer: skipped, never thrown', async () => {
  const missing = storage({ upload: async () => ({ data: null, error: { message: 'Bucket not found' } }) });
  assert.deepEqual(await publishCalendar(missing, rows, { today: TODAY }), { action: 'skipped', events: 4, reason: 'Bucket not found' });
  const throws = storage({ download: async () => { throw new Error('socket hang up'); }, upload: async () => { throw new Error('socket hang up'); } });
  assert.equal((await publishCalendar(throws, rows, { today: TODAY })).action, 'skipped');
  const hangs = storage({ download: () => new Promise(() => {}), upload: () => new Promise(() => {}) });
  const r = await publishCalendar(hangs, rows, { today: TODAY, timeoutMs: 50 });
  assert.deepEqual([r.action, r.reason], ['skipped', 'no answer in 0.05 s']);
  assert.equal((await publishCalendar({}, rows, { today: TODAY })).action, 'skipped'); // a client without storage
});
