// node --test scripts/test     Flagship/Corporate and College.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { COLLEGE, FLAGSHIP, parseTags, tagLabel } from '../../src/tags.js';
import { isCollegeOrg, tagColleges, withCollege } from '../lib/college.mjs';
import { normalizeToRow } from '../lib/unstop.mjs';
import { buildSourceRow } from '../lib/sources.mjs';

test('the company tag keeps its stored word and reads Flagship/Corporate', () => {
  assert.equal(FLAGSHIP, 'Flagship');
  assert.equal(tagLabel('Flagship'), 'Flagship/Corporate');
  assert.equal(tagLabel(COLLEGE), 'College');
  assert.equal(tagLabel('Strategy'), 'Strategy');
});

test('the tags box takes either name of the company tag, and keeps nothing twice', () => {
  assert.deepEqual(parseTags('Flagship/Corporate, Strategy'), ['Flagship', 'Strategy']);
  assert.deepEqual(parseTags(' corporate , flagship / corporate, college, College, finance, Finance,, '), ['Flagship', 'College', 'finance']);
  assert.deepEqual(parseTags(''), []);
  // What the edit form shows goes back in unchanged.
  const stored = ['Flagship', 'Marketing', 'PPI/PPO'];
  assert.deepEqual(parseTags(stored.map(tagLabel).join(', ')), stored);
});

// Organizers of real listings, December 2026, and names people type by hand.
test('colleges are told apart from companies by the organizer', () => {
  for (const org of [
    'Indian Institute of Management (IIM), Rohtak', 'IIM Raipur', 'Finance & Investments Club, IIM Calcutta',
    'Indian Institute of Technology, Banaras Hindu University (IIT - BHU)', 'Xavier School of Management (XLRI), Jamshedpur',
    'Management Development Institute (MDI), Gurgaon', 'Faculty Of Business Administration (GLSBBA), GLS University',
    'Jai Hind College, Mumbai, Maharashtra', 'Vijaybhoomi University', 'Symbiosis Artificial Intelligence Institute',
    'Great Lakes Institute of Management (GLIM), Chennai', 'Centre for Teaching with Artificial Intelligence - IIM Ranchi',
    'ISB Hyderabad', 'FMS Delhi', 'SPJIMR', 'NMIMS Mumbai', 'Masters’ Union', 'Department of Management Studies, IIT Delhi',
  ]) assert.equal(isCollegeOrg(org), true, org);
  for (const org of [
    'Tata Group', 'EY', 'SBI Life', 'Hero MotoCorp Limited', 'L’Oréal', 'LOreal Paris x EntrepreNaari x Aspire For Her',
    'Hindustan Unilever Limited (HUL)', 'Bajaj Finserv', 'American Express', 'Capgemini', 'Reckitt', 'Dr. Reddy’s Laboratories',
    'Generally Critical', 'InteractUp', 'Mentor Sprints', 'Monumentum (by C4E)', 'Skilled Sapiens', 'Surrogate Entrepreneur',
    'Valuation Master Class Boot Camp', 'WealthNest', 'Whiral', 'InsideIIM', 'Inside IIM', 'GradPartners', 'CFA Institute', 'Listed on Unstop', '', null,
  ]) assert.equal(isCollegeOrg(org), false, String(org));
});

test('College goes in front, once, and never beside Flagship', () => {
  assert.deepEqual(withCollege(['Strategy'], 'IIM Indore'), ['College', 'Strategy']);
  assert.deepEqual(withCollege(['Strategy', 'College'], 'IIM Indore'), ['Strategy', 'College']);
  assert.deepEqual(withCollege(['Flagship', 'Strategy'], 'IIM Indore'), ['Flagship', 'Strategy']);
  assert.deepEqual(withCollege(['Strategy'], 'WealthNest'), ['Strategy']);
});

test('new listings from every source come in with the tag', () => {
  const listings = JSON.parse(readFileSync(new URL('./unstop-ppi.json', import.meta.url), 'utf8')).map((x) => normalizeToRow(x.raw));
  for (const r of listings) assert.equal(r.tags.includes(COLLEGE), isCollegeOrg(r.organizer) && !r.tags.includes(FLAGSHIP), `${r.name} (${r.organizer})`);
  const row = (organizer) => buildSourceRow({ id: 'x', source: 'insideiim', name: 'Case', organizer, tags: ['Strategy'], closesAt: Date.now() + 9e8 });
  assert.deepEqual(row('IIM Lucknow').tags, ['College', 'Strategy']);
  assert.deepEqual(row('Axis Bank').tags, ['Strategy']);
});

// ── The sweep over what is already in the app ────────
function fakeDb(rows, audit = []) {
  const writes = [];
  const query = (table) => {
    const filters = [];
    const q = {
      select: () => q, order: () => q, not: (c, op, v) => { filters.push((r) => r[c] !== v); return q; },
      eq: (c, v) => { filters.push((r) => r[c] === v); return q; },
      contains: (c, v) => { filters.push((r) => (Array.isArray(v) ? v.every((x) => r[c]?.includes(x)) : v.tags.every((x) => r[c]?.tags?.includes(x)))); return q; },
      update: (p) => ({ eq: async (_, id) => { writes.push([id, p]); Object.assign(rows.find((r) => r.id === id), p); return {}; } }),
      all: () => { if (table === 'audit_log' && audit === null) throw new Error('no audit log'); return (table === 'audit_log' ? audit : rows).filter((r) => filters.every((f) => f(r))); },
    };
    return q;
  };
  return { writes, from: query };
}
const fetchAll = async (make) => structuredClone(make().all());

test('the sweep tags every college competition once, and touches nothing else', async () => {
  const rows = [
    { id: 'a', organizer: 'IIM Rohtak', tags: ['Strategy'] },
    { id: 'typed', organizer: 'ISB', tags: null }, // typed in by hand, no tags
    { id: 'co', organizer: 'Tata Group', tags: ['Flagship', 'Quiz'] },
    { id: 'small', organizer: 'WealthNest', tags: ['Strategy'] },
    { id: 'done', organizer: 'XLRI', tags: ['College', 'HR'] },
  ];
  const db = fakeDb(rows);
  assert.deepEqual(await tagColleges(db, fetchAll), { tagged: 2, failed: 0 });
  assert.deepEqual(db.writes, [['a', { tags: ['College', 'Strategy'] }], ['typed', { tags: ['College'] }]]);
  assert.deepEqual(await tagColleges(db, fetchAll), { tagged: 0, failed: 0 });
});

test('a College tag that a person took off stays off; older tag edits don’t count', async () => {
  const rows = [
    { id: 'off', organizer: 'IIM Rohtak', tags: ['Strategy'] },
    { id: 'older', organizer: 'IIM Indore', tags: ['Finance'] },
  ];
  const audit = [
    { id: 1, table_name: 'competitions', row_id: 'off', actor: 'u1', changed: ['tags'], old_row: { tags: ['College', 'Strategy'] } },
    { id: 2, table_name: 'competitions', row_id: 'older', actor: 'u1', changed: ['tags'], old_row: { tags: ['Strategy'] } },
  ];
  const db = fakeDb(rows, audit);
  assert.equal((await tagColleges(db, fetchAll)).tagged, 1);
  assert.deepEqual(db.writes, [['older', { tags: ['College', 'Finance'] }]]);
});

test('when the audit log can’t be read, nothing is written', async () => {
  const db = fakeDb([{ id: 'a', organizer: 'IIM Rohtak', tags: [] }], null);
  assert.deepEqual(await tagColleges(db, fetchAll), { tagged: 0, skipped: 'no audit log' });
  assert.equal(db.writes.length, 0);
});
