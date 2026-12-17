// node --test scripts/test     (real Unstop listings, saved December 2026)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { classify } from '../lib/relevance.mjs';
import { normalizeToRow, indexExisting, findExisting, upsertComp, statusFor, lastDay } from '../lib/unstop.mjs';

const listings = JSON.parse(readFileSync(new URL('./unstop-listings.json', import.meta.url), 'utf8'));
for (const { expect, raw } of listings) {
  test(`${expect}: ${raw.title}`, () => {
    const hit = classify(raw);
    assert.equal(hit ? (hit.flagship ? 'flagship' : 'regular') : 'skip', expect);
    if (hit) assert.equal(hit.tags.includes('Flagship'), hit.flagship);
  });
}
const marico = listings.find((l) => /Over The Wall/.test(l.raw.title)).raw;

test('the deadline is when registration closes, not when the competition ends', () => {
  const row = normalizeToRow(marico);
  assert.equal(row.deadline, '2026-08-13');
  assert.deepEqual(row.timeline.map((e) => [e.label, e.date]), [['Registration closes', '2026-08-13'], ['Competition ends', '2027-01-25']]);
});
test('midnight deadlines count as the day before, in Indian time', () => {
  assert.equal(lastDay('2026-07-09T00:00:09+05:30'), '2026-07-08');
  assert.equal(lastDay('2026-12-18T23:59:57+05:30'), '2026-12-18');
  assert.equal(lastDay(null), null);
});
test('status follows the dates: open, then ongoing, then completed', () => {
  const row = normalizeToRow(marico);
  assert.deepEqual(['2026-08-13', '2026-08-14', '2027-01-25', '2027-01-26'].map((d) => statusFor(row, d)), ['open', 'ongoing', 'ongoing', 'completed']);
});

const fakeDb = () => { const calls = []; return { calls, from: () => ({ update: (p) => ({ eq: async (_, id) => { calls.push(['update', id, p]); return {}; } }), upsert: async (r) => { calls.push(['insert', r.id]); return {}; } }) }; };
test('two competitions with the same name stay separate', async () => {
  const db = fakeDb(), a = normalizeToRow({ ...marico, id: 1, title: 'Case Quest' }), b = normalizeToRow({ ...marico, id: 2, title: 'Case Quest' });
  const index = indexExisting([a]);
  assert.equal((await upsertComp(db, index, b)).action, 'added');
  assert.deepEqual(db.calls, [['insert', 'unstop_2']]);
});
test('a hand-typed entry is adopted, not duplicated', () => {
  const index = indexExisting([{ id: 'manual', name: 'marico over the wall season 14 ', external_link: '' }]);
  assert.equal(findExisting(index, '99', 'Marico Over The Wall Season 14').id, 'manual');
});
test('a second run writes nothing', async () => {
  const db = fakeDb(), row = normalizeToRow(marico);
  const detailed = { ...row, timeline: [row.timeline[0], { label: 'Grand Finale', type: 'finale' }, row.timeline[1]] };
  assert.equal((await upsertComp(db, indexExisting([structuredClone(detailed)]), row)).action, 'unchanged');
  assert.equal(db.calls.length, 0);
});
test('small count changes are not broadcast, big ones are', async () => {
  const row = normalizeToRow({ ...marico, registerCount: 1000 });
  let db = fakeDb(); await upsertComp(db, indexExisting([structuredClone(row)]), { ...row, register_count: 1060, views_count: 9 });
  assert.equal(db.calls.length, 0);
  db = fakeDb(); await upsertComp(db, indexExisting([structuredClone(row)]), { ...row, register_count: 1200 });
  assert.deepEqual(db.calls[0][2], { register_count: 1200 });
});
test('old rows get the right deadline, keep round names, and edited timelines are left alone', async () => {
  const row = normalizeToRow(marico);
  const old = { ...row, deadline: '2027-01-25', tags: ['Strategy'], timeline: [{ label: 'Registration / submission deadline', date: '2027-01-25', time: '', type: 'deadline' }, { label: 'Grand Finale', type: 'finale' }] };
  let db = fakeDb(); await upsertComp(db, indexExisting([structuredClone(old)]), row);
  const patch = db.calls[0][2];
  assert.equal(patch.deadline, '2026-08-13');
  assert.deepEqual(patch.timeline.map((e) => e.label), ['Registration closes', 'Grand Finale', 'Competition ends']);
  assert.equal(patch.tags[0], 'Flagship');
  db = fakeDb(); await upsertComp(db, indexExisting([{ ...old, timeline: [{ label: 'Our mock round', date: '2026-08-10', type: 'event' }] }]), row);
  assert.equal(db.calls[0][2].timeline, undefined);
});
