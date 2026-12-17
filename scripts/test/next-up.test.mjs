// node --test scripts/test     ("Next up" on My season, the usual steps, finding teammates)
// Everything is India time, so the tests pin "now" and also run as if the
// device were in California.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  nextUp, grouped, whenText, clock, istDay, istAt, firstSteps, usualSteps, nextDateFor, notRegistered, stillIn,
} from '../../src/nextUp.js';
import { cleanList, personFit, teamFit, rankBy, common } from '../../src/teammates.js';
import { daysUntil, formatDate, parseDay } from '../../src/utils.js';

// Wednesday 18 December 2026, 10:00 in India.
const NOW = Date.parse('2026-12-18T10:00:00+05:30');
const at = (s) => Date.parse(`${s}+05:30`);

const team = (id, memberIds, more = {}) => ({ name: id, memberIds, registered: false, stage: 'forming', round: 0, result: '', ...more });
const comp = (id, more = {}) => ({ id, name: `Comp ${id}`, deadline: '', timeline: [], interestedIds: [], teams: {}, status: 'open', ...more });

test('times read in India time, whatever the device zone', () => {
  const before = process.env.TZ;
  process.env.TZ = 'America/Los_Angeles';
  try {
    assert.equal(istDay(at('2026-12-18T23:30:00')), '2026-12-18');
    assert.equal(whenText(istAt('2026-12-18'), NOW), 'Today, 11:59 pm');
    assert.equal(whenText(istAt('2026-12-19'), NOW), 'Tomorrow, 11:59 pm');
    assert.equal(whenText(istAt('2026-12-21', '18:00'), NOW), 'Monday, 6 pm');
    assert.equal(whenText(istAt('2026-12-30', '09:30'), NOW), '30 Dec, 9:30 am');
    assert.equal(whenText(istAt('2026-12-24'), NOW, false), 'Thursday');
    assert.equal(whenText(istAt('2026-12-25'), NOW, false), '25 Dec');
    assert.equal(whenText(istAt('2026-12-17'), NOW), 'Yesterday, 11:59 pm');
    assert.equal(whenText(istAt('2026-12-15'), NOW), '3 days ago');
    assert.equal(clock(at('2026-12-18T00:05:00')), '12:05 am');
    assert.equal(clock(at('2026-12-18T12:00:00')), '12 pm');
  } finally { process.env.TZ = before; }
});

test('a date is the same day west of India (the calendar no longer shows a day early)', () => {
  const before = process.env.TZ;
  process.env.TZ = 'America/New_York';
  try {
    assert.equal(parseDay('2026-12-20').getDate(), 20);
    assert.match(formatDate('2026-12-20'), /^20 Dec/);
    const today = new Date();
    const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    assert.equal(daysUntil(iso), 0);
  } finally { process.env.TZ = before; }
});

test('invites to me and requests to my team come first, with Accept', () => {
  const c = comp('c1', { teams: { t1: team('Sharks', ['me', 'kiran']), t2: team('Owls', ['meera']) } });
  const items = nextUp({
    meId: 'me', now: NOW, competitions: [c], nameOf: (id) => ({ ravi: 'Ravi Rao' }[id]),
    requests: [
      { id: 'r1', teamId: 't1', memberId: 'ravi', direction: 'request', createdAt: '2026-12-17T09:00:00Z' },
      { id: 'r2', teamId: 't2', memberId: 'me', direction: 'invite', createdAt: '2026-12-18T03:00:00Z' },
      { id: 'r3', teamId: 't2', memberId: 'zoya', direction: 'request', createdAt: '2026-12-18T03:00:00Z' }, // not my team
    ],
  });
  assert.deepEqual(items.map((i) => i.title), ['Owls invited you', 'Ravi Rao asks to join Sharks']);
  assert.deepEqual(items.map((i) => i.action.type), ['accept-invite', 'accept-request']);
  assert.equal(items[0].when, 'Sent today');
  assert.equal(items[1].when, 'Asked yesterday');
  assert.ok(items.every((i) => i.group === 'today'));
});

test('registration deadlines show until the team is registered', () => {
  const marked = comp('m', { deadline: '2026-12-20', interestedIds: ['me'] });
  const forming = comp('f', { deadline: '2026-12-19', teams: { t: team('Lions', ['me']) } });
  const done = comp('d', { deadline: '2026-12-19', teams: { t2: team('Bears', ['me'], { registered: true, stage: 'registered' }) } });
  const other = comp('o', { deadline: '2026-12-19' }); // nothing to do with me
  const oldDb = comp('x', { deadline: '2026-12-22', teams: { t3: { name: 'Old', memberIds: ['me'], registered: true } } });
  const items = nextUp({ meId: 'me', now: NOW, competitions: [marked, forming, done, other, oldDb] });
  assert.deepEqual(items.map((i) => [i.title, i.when, i.action.label]), [
    ['Register Lions', 'Tomorrow, 11:59 pm', 'Mark registered'],
    ['Find a team and register', 'Sunday, 11:59 pm', 'Open'],
  ]);
  assert.deepEqual(items.map((i) => i.group), ['week', 'week']);
});

test('overdue things stay on top for 3 days, then drop off', () => {
  const items = nextUp({
    meId: 'me', now: NOW,
    competitions: [
      comp('a', { deadline: '2026-12-15', interestedIds: ['me'] }), // 3 days late: kept
      comp('b', { deadline: '2026-12-14', interestedIds: ['me'] }), // 4 days late: gone
      comp('c', { deadline: '2026-12-18', interestedIds: ['me'] }),
    ],
    requests: [],
  });
  assert.deepEqual(items.map((i) => [i.compId, i.overdue, i.when]), [['a', true, '3 days ago'], ['c', false, 'Today, 11:59 pm']]);
});

test('tasks: mine, then nobody’s; other people’s stay out', () => {
  const c = comp('c', { teams: { t: team('Sharks', ['me', 'kiran']), u: team('Owls', ['zoya']) } });
  const tasks = [
    { id: 1, teamId: 't', title: 'Split the case', kind: 'task', due: '2026-12-19T18:29:00Z', assigneeId: '' },
    { id: 2, teamId: 't', title: 'First draft', kind: 'task', due: '2026-12-19T18:29:00Z', assigneeId: 'me' },
    { id: 3, teamId: 't', title: 'Kiran’s part', kind: 'task', due: '2026-12-19T10:00:00Z', assigneeId: 'kiran' },
    { id: 4, teamId: 't', title: 'Old and done', kind: 'task', due: '2026-12-17T10:00:00Z', assigneeId: 'me', done: true },
    { id: 5, teamId: 'u', title: 'Another team', kind: 'task', due: '2026-12-18T10:00:00Z', assigneeId: '' },
    { id: 6, teamId: 't', title: 'Some day', kind: 'meeting', due: '', assigneeId: '' },
  ];
  const items = nextUp({ meId: 'me', now: NOW, competitions: [c], tasks });
  assert.deepEqual(items.map((i) => i.title), ['First draft', 'Split the case', 'Some day']);
  assert.equal(items[0].when, 'Tomorrow, 11:59 pm');
  assert.equal(items[2].when, 'No date');
  assert.equal(items[2].group, 'later');
  assert.equal(items[0].action.type, 'task-done');
});

test('rounds come from the timeline while the team is still in', () => {
  const timeline = [
    { label: 'Registration', date: '2026-12-10', type: 'registration' },
    { label: 'Round 1 quiz', date: '2026-12-17', type: 'round' }, // over
    { label: 'Round 2 deck', date: '2026-12-21', time: '17:00', type: 'submission' },
    { label: 'Finale', date: '2027-01-10', type: 'finale' },
  ];
  const still = comp('s', { deadline: '2026-12-10', timeline, teams: { t: team('In', ['me'], { registered: true, stage: 'in_rounds' }) } });
  const out = comp('o', { deadline: '2026-12-10', timeline, teams: { u: team('Out', ['me'], { registered: true, stage: 'out' }) } });
  const items = nextUp({ meId: 'me', now: NOW, competitions: [still, out] });
  assert.deepEqual(items.map((i) => [i.title, i.when, i.group]), [
    ['Round 2 deck', 'Monday, 5 pm', 'week'],
    ['Finale', '10 Jan', 'later'],
  ]);
  assert.ok(items.every((i) => i.compId === 's' && i.action.type === 'open-team'));
});

test('finished competitions need nothing', () => {
  const c = comp('c', { deadline: '2026-12-19', interestedIds: ['me'], status: 'completed' });
  const a = comp('a', { deadline: '2026-12-19', interestedIds: ['me'], archived: true });
  assert.deepEqual(nextUp({ meId: 'me', now: NOW, competitions: [c, a] }), []);
});

test('grouped under Today, This week, Later, cut at the limit', () => {
  const comps = Array.from({ length: 12 }, (_, i) => comp(`c${i}`, { deadline: `2026-12-${String(18 + i).padStart(2, '0')}`, interestedIds: ['me'] }));
  const items = nextUp({ meId: 'me', now: NOW, competitions: comps });
  assert.equal(items.length, 12);
  const g = grouped(items, 8);
  assert.deepEqual(g.map((x) => [x.title, x.items.length]), [['Today', 1], ['This week', 6], ['Later', 1]]);
});

test('first steps tick off as they happen', () => {
  const me = { id: 'me', skills: [], themes: [] };
  assert.deepEqual(firstSteps({ me, competitions: [] }).map((s) => s.done), [false, false, false]);
  const c = comp('c', { interestedIds: ['me'], teams: { t: team('T', ['me']) } });
  assert.deepEqual(firstSteps({ me: { ...me, skills: ['Finance'] }, competitions: [c] }).map((s) => s.done), [true, true, true]);
});

test('the usual steps count back from the deadline, never into the past', () => {
  const c = comp('c', { deadline: '2026-12-30' });
  const steps = usualSteps({ comp: c, team: team('T', ['me']), now: NOW });
  assert.deepEqual(steps.map((s) => [s.title, istDay(Date.parse(s.due))]), [
    ['Register the team', '2026-12-20'],
    ['Read last year’s tips', '2026-12-21'],
    ['Split the case', '2026-12-23'],
    ['First draft', '2026-12-26'],
    ['Final check', '2026-12-29'],
    ['Submit', '2026-12-30'],
  ]);
  assert.equal(steps[5].kind, 'submission');
  // Close to the deadline: the early steps land on today.
  const soon = usualSteps({ comp: comp('s', { deadline: '2026-12-21' }), team: team('T', ['me']), now: NOW });
  assert.deepEqual(soon.map((s) => istDay(Date.parse(s.due))), ['2026-12-18', '2026-12-18', '2026-12-18', '2026-12-18', '2026-12-20', '2026-12-21']);
  // A later submission date: work counts back from it; registering still by the deadline.
  const sub = comp('x', { deadline: '2026-12-22', timeline: [{ label: 'Deck', date: '2027-01-10', type: 'submission' }] });
  const s2 = usualSteps({ comp: sub, team: team('T', ['me'], { registered: true, stage: 'registered' }), now: NOW });
  assert.equal(s2.length, 5, 'a registered team skips "Register"');
  assert.equal(istDay(Date.parse(s2[s2.length - 1].due)), '2027-01-10');
  const r = usualSteps({ comp: sub, team: team('T', ['me']), now: NOW });
  assert.equal(istDay(Date.parse(r[0].due)), '2026-12-22');
  // No date known: the steps, without dates.
  assert.ok(usualSteps({ comp: comp('n'), team: null, now: NOW }).every((s) => s.due === ''));
});

test('next date of a team, and what counts as registered or still in', () => {
  const c = comp('c', { deadline: '2026-12-24', timeline: [{ label: 'Round 1', date: '2026-12-28', type: 'round' }] });
  assert.equal(nextDateFor(c, team('T', ['me']), NOW).label, 'Registration closes');
  assert.equal(nextDateFor(c, team('T', ['me'], { stage: 'registered', registered: true }), NOW).label, 'Round 1');
  assert.equal(nextDateFor(c, team('T', ['me'], { stage: 'won', registered: true }), NOW), null);
  assert.equal(notRegistered({ registered: false }), true); // old database
  assert.equal(stillIn({ registered: true, result: 'eliminated' }), false);
  assert.equal(stillIn({ stage: 'finals' }), true);
});

test('teammates: cleaned lists, best fit first, and why', () => {
  assert.deepEqual(cleanList([' Finance ', 'finance', 'FMCG', '', 'x'.repeat(50)]), ['Finance', 'FMCG', 'x'.repeat(40)]);
  assert.deepEqual(common(['Finance', 'FMCG'], ['fmcg']), ['FMCG']);
  const people = [
    { name: 'Asha', skills: ['Slides'], themes: [] },
    { name: 'Bina', skills: ['Finance'], themes: ['FMCG'] },
    { name: 'Chetan', skills: [], themes: ['fmcg'] },
  ];
  const ranked = rankBy(people, (p) => personFit(p, { needs: ['finance'], myThemes: ['FMCG'] }));
  assert.deepEqual(ranked.map((r) => r.item.name), ['Bina', 'Chetan', 'Asha']);
  assert.deepEqual(ranked[0].reasons, ['Your team needs finance', 'You both like FMCG']);
  const fit = teamFit({ lookingFor: ['Finance', 'Slides'] }, { mySkills: ['finance'], myThemes: ['Retail'], teamThemes: ['Retail'] });
  assert.deepEqual(fit.reasons, ['They need finance', 'You both like retail']);
});
