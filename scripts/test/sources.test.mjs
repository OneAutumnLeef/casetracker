// node --test scripts/test     InsideIIM and GradPartners: reading, filtering, dedupe.
// Fixtures are the sites' real responses of 22 December 2026, cut down
// (insideiim-page.html: 9 of the 20 records; gradpartners-list.json: 12 of 61).
// Nothing was open for MBA students that day, so "now" is pinned earlier.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseListPage, judgePage } from '../lib/insideiim.mjs';
import { judgeList, closesAtOf, rowsOf } from '../lib/gradpartners.mjs';
import { judgeListing, HOME_CAMPUS } from '../lib/relevance.mjs';
import { sameCompetition, normalizedName, planRow, syncSourceRows, runSource, buildSourceRow } from '../lib/sources.mjs';

const html = readFileSync(new URL('./insideiim-page.html', import.meta.url), 'utf8');
const gp = JSON.parse(readFileSync(new URL('./gradpartners-list.json', import.meta.url), 'utf8'));
const ist = (s) => Date.parse(`${s}T12:00:00+05:30`);
const byName = (rows) => Object.fromEntries(rows.map((r) => [r.name, r]));
const reasons = (dropped) => Object.fromEntries(dropped.map((d) => [d.record.title, d.reason]));

// ── InsideIIM ────────────────────────────────────────
test('InsideIIM: the list comes out of the page data, split chunks and text references included', () => {
  const page = parseListPage(html);
  assert.equal(page.total, 98);
  assert.equal(page.lastPage, 5);
  assert.equal(page.records.length, 9);
  const cdsl = page.records.find((c) => c.slug === 'cdsl-reimagine-2026');
  assert.match(cdsl.description, /^\$[0-9a-f]+$/); // a reference on the page...
  assert.match(page.ref(cdsl.description), /CDSL Reimagine Ideathon/); // ...resolved
  assert.equal(page.ref('plain text'), 'plain text');
  assert.equal(page.ref('$ffff'), ''); // unknown reference: empty, not a crash
});

test('InsideIIM: a changed page fails with a clear message', () => {
  assert.throws(() => parseListPage('<html><body>maintenance</body></html>'), /no Next\.js data/);
  assert.throws(() => parseListPage('<script>self.__next_f.push([1,"0:{}\\n"])</script>'), /no getFilteredCompetitions/);
  const broken = html.replace(/\\"title\\":/g, '\\"name\\":');
  assert.throws(() => parseListPage(broken), /changed shape/);
});

test('InsideIIM: open B-school competitions are kept, with company ones as flagships', () => {
  const { seen, kept, dropped, warnings } = judgePage(parseListPage(html), ist('2026-07-01'));
  assert.equal(seen, 9);
  assert.deepEqual(warnings, []);
  assert.deepEqual(kept.map((r) => r.name).sort(), ['CDSL Reimagine 2026', 'Moves 2026', 'Reckitt DARE 2026 - IIM Calcutta', 'The Conglomerate Code']);
  assert.deepEqual(reasons(dropped), {
    "India's Most Employable MBA Graduate - 2027 | Season 13": 'an assessment, not a competition',
    'Cummins Redefine 2026': 'not open to IIM Calcutta',
    'Reckitt DARE 2026 - IIM Bangalore': 'not open to IIM Calcutta',
    'Colgate Inner Circle': 'closed',
    'RPG Ascent': 'closed',
  });
  const k = byName(kept);
  const reckitt = k['Reckitt DARE 2026 - IIM Calcutta'];
  assert.equal(reckitt.id, 'insideiim_6a22bd1a770d42ac290a554d');
  assert.equal(reckitt.source, 'insideiim');
  assert.equal(reckitt.unconfirmed, false);
  assert.equal(reckitt.external_link, 'https://insidekampus.com/competitions/reckitt-career-compass-2026-iim-calcutta');
  // Closes 15 July, 01:00 in India (19:30 UTC on the 14th).
  assert.equal(reckitt.deadline, '2026-07-15');
  assert.deepEqual(reckitt.timeline, [{ label: 'Registration closes', date: '2026-07-15', time: '01:00', type: 'deadline' }]);
  assert.equal(reckitt.tags[0], 'Flagship');
  assert.equal(reckitt.is_individual, true);
  assert.equal(reckitt.status, 'open');
  const axis = k['Moves 2026'];
  assert.equal(axis.organizer, 'Axis Bank');
  assert.ok(axis.tags.includes('Flagship') && axis.tags.includes('PPI/PPO'));
  assert.equal(axis.prize, '₹5,00,000');
  assert.equal(axis.team_size, 2);
  const cdsl = k['CDSL Reimagine 2026'];
  assert.equal(cdsl.deadline, '2026-10-31'); // 18:29 UTC = 23:59 in India
  assert.equal(cdsl.team_size_label, '1–4');
  assert.match(cdsl.description, /^The CDSL Reimagine Ideathon/);
  // Run by InsideIIM itself: kept for its case, not a flagship; a course
  // "valued at ₹17,700" is not a prize.
  const own = k['The Conglomerate Code'];
  assert.equal(own.tags.includes('Flagship'), false);
  assert.ok(own.tags.includes('Finance'));
  assert.equal(own.prize, '');
});

test('InsideIIM: bootcamps and pre-MBA programmes are dropped', () => {
  const { dropped } = judgePage(parseListPage(html), ist('2026-05-01'));
  const r = reasons(dropped);
  assert.equal(r['Colgate Inner Circle'], 'not filed as a competition');
  assert.equal(r['RPG Ascent'], 'for MBA aspirants');
});

test('InsideIIM: a page that is all open says later pages may hold more', () => {
  const { warnings } = judgePage(parseListPage(html), ist('2026-01-01'));
  assert.match(warnings[0], /all 9 records on page 1 are open/);
});

// ── GradPartners ─────────────────────────────────────
test('GradPartners: MBA competitions are kept; other degrees, hiring and closed campuses are not', () => {
  const { seen, kept, dropped } = judgeList(gp, ist('2026-07-01'));
  assert.equal(seen, 12);
  assert.deepEqual(kept.map((r) => r.id).sort(), ['gradpartners_288', 'gradpartners_291', 'gradpartners_307', 'gradpartners_323', 'gradpartners_380']);
  assert.deepEqual(reasons(dropped), {
    "Destination Dr. Reddy's 3.0 | Pharma Track": 'not open to MBA students',
    'Godrej Capital Aarohi Early Careers | 2026': 'hiring, not a competition',
    'Program Manager Intern': 'closed',
    'NBC Idea Factory Season 11': 'not open to IIM Calcutta',
    'Summersault Challenge 3.0 | Sales Track (Finals)': 'not open to IIM Calcutta',
    'HCCB Learners Premier League Quiz 2021': 'closed',
    'Grad Strategy Challenge': 'closed',
  });
  const k = byName(kept);
  const drl = k["Destination Dr. Reddy's 3.0 | Management Track"];
  assert.equal(drl.source, 'gradpartners');
  assert.equal(drl.unconfirmed, false);
  assert.equal(drl.external_link, 'https://gradpartners.in/e/destination-dr-reddys-3-management-track-307');
  assert.equal(drl.deadline, '2026-08-20');
  assert.deepEqual(drl.timeline.map((e) => [e.label, e.date]), [['Registration closes', '2026-08-20'], ['Competition ends', '2026-09-30']]);
  assert.equal(drl.tags[0], 'Flagship');
  assert.equal(drl.reg_fee, 'Free');
  assert.equal(drl.register_count, 19768);
  assert.match(k['Banking on Her Season 3'].eligibility, /^Women only\. 2nd Year MBA/);
  const atom = k["ATOM CEO's Challenge Season 9 (1st Year Track)"];
  assert.equal(atom.deadline, '2026-07-23');
  assert.equal(atom.timeline[0].time, '08:00');
  assert.ok(k['Swiggy Food for Thought 2.0'].tags.includes('Flagship')); // open to UG and PG
});

test('GradPartners: the site\'s own listing is kept as a regular one; small quizzes are dropped', () => {
  const row = (id, more) => ({ ...gp.data.rows.find((r) => r.id === id), register_end_date: '2026-09-01T00:00:00.000Z', ...more });
  const { kept, dropped } = judgeList({ status: 1, data: { count: 3, rows: [
    row(97),
    row(17),
    row(17, { id: 9001, title: 'Big Business Quiz 2026', organization: 'Tata Group', opportunity_open_for: 'all', register_count: 500 }),
  ] } }, ist('2026-07-01'));
  assert.deepEqual(kept.map((r) => [r.name, r.tags.includes('Flagship')]), [['Grad Strategy Challenge', false]]);
  assert.deepEqual(dropped.map((d) => d.reason), ['not open to MBA students', 'a quiz']);
});

test('GradPartners: registration closes on the India date at the given time', () => {
  const before = process.env.TZ;
  process.env.TZ = 'America/Los_Angeles';
  try {
    const close = (date, time) => buildSourceRow({ id: 'x', source: 'gradpartners', name: 'X', closesAt: closesAtOf({ register_end_date: date, register_end_time: time }) }).deadline;
    assert.equal(close('2026-12-07T00:00:00.000Z', '23:59'), '2026-12-07');
    assert.equal(close('2026-12-06T18:30:00.000Z', '23:59'), '2026-12-07'); // stored as India midnight
    assert.equal(close('2026-12-07T00:00:00.000Z', '00:00'), '2026-12-06'); // midnight: the day before
    assert.equal(close('2026-12-07T00:00:00.000Z', null), '2026-12-07');
    assert.equal(close(null, '23:59'), null);
  } finally { process.env.TZ = before; }
});

test('GradPartners: a changed answer fails with a clear message', () => {
  assert.throws(() => rowsOf({ status: 0, message: 'error' }), /without data\.rows/);
  assert.throws(() => rowsOf({ status: 1, data: { rows: [{ name: 'x' }] } }), /changed shape/);
  const { warnings } = judgeList({ status: 1, data: { count: 80, rows: gp.data.rows } }, ist('2026-07-01'));
  assert.match(warnings[0], /says 80 listings but sent 12/);
});

test('only IIM Calcutta counts as our campus', () => {
  for (const name of ['Indian Institute of Management, Calcutta (IIM)', 'Indian Institute of Management (IIM), Calcutta', 'IIM Calcutta', 'IIM-C', 'IIM Calcutta (Joka)']) assert.ok(HOME_CAMPUS.test(name), name);
  for (const name of ['Jadavpur University (JU), Kolkata', 'Indian Institute of Management, Bangalore (IIM)', 'IISWBM Kolkata', 'IIFT Kolkata Centre']) assert.ok(!HOME_CAMPUS.test(name), name);
  const open = { title: 'Some Case Challenge', organizer: 'Acme Corp', closesAt: ist('2026-09-01'), audience: 'MBA students' };
  assert.equal(judgeListing({ ...open, campuses: [] }, ist('2026-07-01')).reason, 'kept');
  assert.equal(judgeListing({ ...open, campuses: ['IIM Lucknow'] }, ist('2026-07-01')).reason, 'not open to IIM Calcutta');
});

// ── Dedupe ───────────────────────────────────────────
const unstopRow = (name, organizer, deadline, more = {}) => ({ id: `unstop_${name.length}${deadline}`, source: 'unstop', name, organizer, deadline, external_link: 'https://unstop.com/x', archived: false, tags: [], timeline: [], ...more });
const ours = (name, organizer, deadline, more = {}) => ({ id: `gradpartners_${name.length}`, source: 'gradpartners', name, organizer, deadline, external_link: `https://gradpartners.in/e/${name.length}`, tags: ['Flagship'], timeline: [{ label: 'Registration closes', date: deadline, time: '', type: 'deadline' }], status: 'open', prize: '', register_count: 100, views_count: 1000, ...more });

test('names lose years, editions, tracks words and filler', () => {
  assert.equal(normalizedName('Summersault Challenge 3.0 | Sales Track (Finals)'), 'summersault challenge sales finals');
  assert.equal(normalizedName("Bajaj Finserv ATOM CEO's Challenge Season 8"), 'bajaj finserv atom ceo challenge');
  assert.equal(normalizedName('HUL L.I.M.E. Season XVII 2026'), 'hul lime');
});

test('the same competition on two sites is recognised', () => {
  const pairs = [
    [ours('Summersault Challenge 3.0 | Sales Track (Finals)', 'Godrej Properties Limited', '2026-11-25'), unstopRow('Godrej Properties Summersault Challenge 3.0', 'Godrej Properties', '2026-11-27')],
    [ours('Moves 2026', 'Axis Bank', '2026-07-10'), unstopRow('Axis Bank MOVES 2026', 'Axis Bank Limited', '2026-07-10')],
    [ours("Destination Dr. Reddy's 3.0 | Management Track", "Dr. Reddy's Laboratories Limited", '2026-08-20'), unstopRow("Destination Dr. Reddy's 3.0", "Dr. Reddy's", '2026-08-18')],
    [ours('Reckitt DARE 2026 - IIM Calcutta', 'Reckitt', '2026-07-15'), { id: 'hand1', source: '', name: 'Reckitt DARE', organizer: '', deadline: '2026-07-14', archived: false }],
    [ours('Cipla Ascend Season 4', 'Cipla Limited', '2026-08-07'), { id: 'hand2', source: '', name: 'cipla ascend season 4', organizer: 'Cipla', deadline: null, archived: false }],
  ];
  for (const [a, b] of pairs) assert.ok(sameCompetition(a, b), `${a.name} ~ ${b.name}`);
});

test('different competitions stay apart', () => {
  const pairs = [
    // Last season
    [ours('Cipla Ascend Season 4', 'Cipla Limited', '2026-08-07'), unstopRow('Cipla Ascend Season 3', 'Cipla Limited', '2025-08-08')],
    // Two colleges, one name
    [ours('Case Quest 2026', 'IIM Bangalore', '2026-09-01'), unstopRow('Case Quest 2026', 'IIM Lucknow', '2026-09-01')],
    // Two tracks of one competition
    [ours("Destination Dr. Reddy's 3.0 | Management Track", "Dr. Reddy's", '2026-08-20'), unstopRow("Destination Dr. Reddy's 3.0 | Engineering Track", "Dr. Reddy's", '2026-08-20')],
    // Only generic words in common
    [ours('Case Challenge 2026', 'Reckitt', '2026-07-15'), unstopRow('Reckitt DARE Case Challenge', 'Reckitt', '2026-07-15')],
    // Same company, other competition
    [ours('Tata Imagination Challenge', 'Tata Group', '2026-10-01'), unstopRow('Tata Crucible Campus Quiz', 'Tata Group', '2026-10-01')],
    // No date, and archived
    [ours('Cipla Ascend Season 4', 'Cipla Limited', '2026-08-07'), { id: 'old', source: '', name: 'Cipla Ascend', organizer: 'Cipla', deadline: null, archived: true }],
  ];
  for (const [a, b] of pairs) assert.ok(!sameCompetition(a, b), `${a.name} !~ ${b.name}`);
});

const fakeDb = () => {
  const calls = [];
  return {
    calls,
    from: () => ({
      update: (p) => ({ eq: (k1, v1) => ({ eq: async (k2, v2) => { calls.push(['update', v1, p, `${k2}=${v2}`]); return {}; } }) }),
      upsert: async (r, opts) => { calls.push(['insert', r.id, opts]); return {}; },
    }),
  };
};

test('a competition another source already lists is left alone, and nothing is added', async () => {
  const row = ours('Moves 2026', 'Axis Bank', '2026-07-10', { source: 'insideiim', id: 'insideiim_1' });
  const unstop = unstopRow('Axis Bank MOVES 2026', 'Axis Bank Limited', '2026-07-11');
  const ik = { id: 'ik_cdsl', source: 'insidekampus', name: 'Reimagine', organizer: '', deadline: null, external_link: 'https://insidekampus.com/competitions/cdsl-reimagine-2026/' };
  const cdsl = ours('CDSL Reimagine 2026', 'CDSL', '2026-10-31', { source: 'insideiim', id: 'insideiim_2', external_link: 'https://insidekampus.com/competitions/cdsl-reimagine-2026' });
  assert.equal(planRow(row, [unstop]).action, 'twin');
  assert.equal(planRow(cdsl, [ik]).action, 'twin'); // same page, added through "Add any link"
  const db = fakeDb();
  const counts = await syncSourceRows(db, 'insideiim', [row, cdsl], [unstop, ik], new Set());
  assert.equal(counts.twins, 2);
  assert.deepEqual(db.calls, []);
});

test('rows of the same source are not twins: each track is added', async () => {
  const a = ours("Destination Dr. Reddy's 3.0 | Management Track", "Dr. Reddy's", '2026-08-20', { id: 'gradpartners_307' });
  const b = ours("Destination Dr. Reddy's 3.0", "Dr. Reddy's", '2026-08-20', { id: 'gradpartners_999' });
  const pool = [a];
  assert.equal(planRow(b, pool).action, 'add');
  const db = fakeDb();
  await syncSourceRows(db, 'gradpartners', [b], pool, new Set());
  assert.deepEqual(db.calls, [['insert', 'gradpartners_999', { onConflict: 'id', ignoreDuplicates: true }]]);
  assert.equal(pool.length, 2); // the next source sees it
});

test('a row the source wrote is updated only where it changed, and a second run writes nothing', async () => {
  const before = ours('ITC Emerging Managers Awards Season 3', 'ITC Limited', '2026-08-17', { id: 'gradpartners_323' });
  const now = { ...structuredClone(before), deadline: '2026-08-24', timeline: [{ label: 'Registration closes', date: '2026-08-24', time: '', type: 'deadline' }], register_count: 110, views_count: 1010 };
  const pool = [structuredClone(before)];
  const db = fakeDb();
  const counts = await syncSourceRows(db, 'gradpartners', [now], pool, new Set());
  assert.equal(counts.updated, 1);
  const [, id, patch, guard] = db.calls[0];
  assert.equal(id, 'gradpartners_323');
  assert.equal(guard, 'source=gradpartners'); // never another source's row
  assert.equal(patch.deadline, '2026-08-24');
  assert.equal(patch.timeline[0].date, '2026-08-24');
  assert.equal(patch.register_count, 110); // sent along with a real change
  const again = fakeDb();
  await syncSourceRows(again, 'gradpartners', [now], pool, new Set());
  assert.deepEqual(again.calls, []);
  // Small count changes alone are not sent
  const jitter = fakeDb();
  await syncSourceRows(jitter, 'gradpartners', [{ ...now, register_count: 115, views_count: 1030 }], pool, new Set());
  assert.deepEqual(jitter.calls, []);
});

test('rows people edited or deleted are never touched, and a person\'s timeline stays', async () => {
  const row = ours('ITC Emerging Managers Awards Season 3', 'ITC Limited', '2026-08-24', { id: 'gradpartners_323' });
  const db = fakeDb();
  const counts = await syncSourceRows(db, 'gradpartners', [row, { ...row, id: 'gradpartners_deleted' }],
    [{ ...row, deadline: '2026-08-17' }], new Set(['gradpartners_323', 'gradpartners_deleted']));
  assert.equal(counts.protected, 2);
  assert.deepEqual(db.calls, []);
  // Same id under another source (someone changed it): not ours.
  assert.equal(planRow(row, [{ ...row, source: '' }]).action, 'twin');
  // A timeline a person wrote is kept; tags only gain Flagship, in front.
  const theirs = { ...row, deadline: '2026-08-17', tags: ['Strategy'], timeline: [{ label: 'Prelims', date: '2026-08-10', type: 'round' }] };
  const plan = planRow(row, [theirs]);
  assert.equal(plan.patch.timeline, undefined);
  assert.deepEqual(plan.patch.tags, ['Flagship', 'Strategy']);
});

test('a source that fails is counted, logged and does not stop the run', async () => {
  const summary = await runSource(fakeDb(), 'insideiim', async () => { throw new Error('insideiim.com answered 503'); }, [], new Set());
  assert.equal(summary.errors, 1);
  assert.equal(summary.added, 0);
});
