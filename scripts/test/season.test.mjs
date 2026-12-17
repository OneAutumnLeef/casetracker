// node --test scripts/test     Series matching, usual dates, the season map,
// note checks and the weekly message, against the real src/data/seasonMap.json.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  normalize, matchSeries, seriesKeyFor, derivedKey, editionless, titleFromKey, SERIES_KEY,
  dayOfYear, fromDayOfYear, usual, usualDates, describeOpening, seasonMap, openingSoon,
  checkNote, checkAnnouncement, safeLink, weeklyMessage, resultForStage, istToday, addDays,
} from '../../src/season.js';
import { SERIES, seasonsFrom } from '../lib/season-series.mjs';
import { seedCompetitions } from '../../src/data/seedData.js';

const read = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));
const map = read('../../src/data/seasonMap.json');
const series = map.series;
const key = (name, organizer = '', externalLink = '') => matchSeries({ name, organizer, externalLink }, series)?.key ?? null;

// ── Text ─────────────────────────────────────────────
test('names are compared without case, accents, dots or apostrophes', () => {
  assert.equal(normalize('HUL L.I.M.E. Season 17'), 'hul lime season 17');
  assert.equal(normalize('L’Oréal Brandstorm'), 'loreal brandstorm');
  assert.equal(normalize('Mondelēz International'), 'mondelez international');
  assert.equal(normalize('GSK E³: Engaging'), 'gsk e3 engaging');
  assert.equal(normalize('Larsen & Toubro (L&T)'), 'larsen and toubro l and t');
  assert.equal(normalize("HDFC Life's Aspire 3.0"), 'hdfc life aspire 3 0');
  assert.equal(normalize('Accenture B-School Strategy Challenge'), 'accenture b school strategy challenge');
});

// ── The season data itself ───────────────────────────
test('every series in the map has matching words and sane seasons', () => {
  const urls = new Set();
  for (const s of series) {
    assert.ok(SERIES_KEY.test(s.key) && s.key.length <= 80, s.key);
    assert.ok(s.aliases?.length && s.names?.length, `${s.key} has no matching words`);
    assert.doesNotMatch(`${s.name} ${s.company}`, /Ã|â€|�|&amp;|&#/, `${s.key} has broken characters`);
    for (const y of s.seasons) {
      assert.match(y.opens, /^\d{4}-\d{2}-\d{2}$/); assert.match(y.closes, /^\d{4}-\d{2}-\d{2}$/);
      assert.ok(y.closes >= y.opens, `${s.key} ${y.year} closes before it opens`);
      assert.ok((Date.parse(y.closes) - Date.parse(y.opens)) / 86400000 < 200, `${s.key} ${y.year} is open for over 200 days`);
      assert.equal(y.year, +y.opens.slice(0, 4));
      assert.ok(y.opens <= map.built, `${s.key} ${y.year} opens after the map was built`);
      assert.match(y.url, /^https:\/\/unstop\.com\//);
      assert.ok(!urls.has(y.url), `${y.url} is in two series`); urls.add(y.url);
    }
  }
  assert.deepEqual(series.map((s) => s.key).sort(), SERIES.map((s) => s.key).sort());
});

test('each series finds itself by its company and name', () => {
  for (const s of series) assert.equal(key(`${s.company} ${s.name}`), s.key, `${s.company} ${s.name}`);
});

test('every past season on Unstop links back to its own series', () => {
  // The address of a listing carries its title and organiser.
  const ownTitle = (url) => url.split('/').pop().replace(/-\d+$/, '').replace(/^crp-/, '').replace(/-/g, ' ');
  // Filed under Brandstorm by its title, but its address names no Brandstorm.
  const exceptions = new Set(['https://unstop.com/competitions/crp-my-fragrance-code-loreal-1613878']);
  for (const s of series) for (const y of s.seasons) {
    if (exceptions.has(y.url)) continue;
    assert.equal(key(ownTitle(y.url), '', y.url), s.key, y.url);
  }
});

test('the wrong-company seasons found in December 2026 stay out', () => {
  const s = (k) => series.find((x) => x.key === k);
  assert.equal(s('abg-stratos').seasons.length, 0);
  assert.ok(!s('lt-outthink').seasons.some((y) => /sliet/.test(y.url)));
  const sliet = { id: 1, title: 'Virtual Strategy: OutThink the Giants | Techfest25', organisation: { name: 'Sant Longowal Institute of Engineering and Technology (SLIET)' }, regnRequirements: { start_regn_dt: '2025-08-10T00:00:00+05:30', end_regn_dt: '2025-09-17T23:59:00+05:30' }, registerCount: 92 };
  const isb = { id: 2, title: 'Stratosphere - Flagship Strategy Case Challenge | Advaita 2022', organisation: { name: 'Indian School of Business (ISB)' }, regnRequirements: { start_regn_dt: '2022-10-05T00:00:00+05:30', end_regn_dt: '2022-10-08T23:59:00+05:30' } };
  const lt = { id: 3, title: 'OutThink 2026', organisation: { name: 'Larsen & Toubro Limited (L&T)' }, regnRequirements: { start_regn_dt: '2026-01-19T10:00:00+05:30', end_regn_dt: '2026-04-22T23:59:00+05:30' } };
  assert.deepEqual(seasonsFrom([sliet, lt], SERIES.find((x) => x.key === 'lt-outthink')).map((y) => y.year), [2026]);
  assert.deepEqual(seasonsFrom([isb], SERIES.find((x) => x.key === 'abg-stratos')), []);
});

test('a season takes its link, count and team size from its biggest track', () => {
  const t = (id, title, reg, max, opens) => ({ id, title, registerCount: reg, public_url: `competitions/x-${id}`, organisation: { name: 'Asian Paints' }, regnRequirements: { start_regn_dt: `${opens}T10:00:00+05:30`, end_regn_dt: '2026-08-30T23:59:00+05:30', min_team_size: 1, max_team_size: max } });
  const [season] = seasonsFrom([t(1, 'Asian Paints CANVAS 2026', 3000, 3, '2026-08-01'), t(2, 'Asian Paints CANVAS 2026 Design track', 40, 1, '2026-08-05')], SERIES.find((x) => x.key === 'asian-paints-canvas'));
  assert.deepEqual([season.tracks, season.registered, season.team, season.url], [2, 3000, '1-3', 'https://unstop.com/competitions/x-1']);
});

// ── Matching what students and the sync add ──────────
test('real listings open on Unstop today find the right series, and the rest none', () => {
  const expected = {
    'Flipkart WiRED 8.0 - Business Track': 'flipkart-wired', 'Tata Imagination Challenge 2026': 'tata-imagination',
    'Reliance T.U.P XII': 'reliance-tup', 'Marico Over The Wall Season 14': 'marico-otw',
    'Strategy Track - The American Express Campus Challenge 2026': 'amex-campus', 'Asian Paints Alchemy 2026': 'asian-paints-alchemy',
    'Airtel iCreate 2026 - 1st Year B-School Track': 'airtel-icreate', 'HUL FinAce Season 10': 'hul-finace',
    'Amp it Up by Amara Raja': 'amara-raja', 'Mondelez Maestros 2023': 'mondelez-maestros', 'Aditya Birla Group Stratos 2026': 'abg-stratos',
    "L'Oréal Brandstorm 2027": 'loreal-brandstorm', 'IdeationX 3.0': 'sbi-ideationx', 'GE HealthCare ThinkAloud 2026': 'ge-thinkaloud',
    'Hero Campus Challenge Season 11 | B-Track': 'hero-campus', 'Hero Campus Challenge Season 11 | D-Track': 'hero-campus',
    'Hero Campus Challenge Season 11 | E-Track': 'hero-campus', 'Tata Crucible Campus Quiz 2026': 'tata-crucible',
  };
  const listings = [
    ...read('./unstop-listings.json').map(({ raw }) => ({ title: raw.title, org: raw.organisation?.name || '' })),
    ...read('./unstop-open-titles.json'),
  ];
  assert.ok(listings.length > 120);
  for (const { title, org } of listings) assert.equal(key(title, org), expected[title] ?? null, `${title} | ${org}`);
});

test('years, seasons and spellings do not matter', () => {
  for (const [name, organizer] of [
    ["HUL LIME '26", ''], ['HUL L.I.M.E. Season XVIII', 'Hindustan Unilever Limited (HUL)'], ['L.I.M.E 2027', 'Hindustan Unilever'],
    ['Hindustan Unilever LIME', ''], ['hul lime season 19', ''],
  ]) assert.equal(key(name, organizer), 'hul-lime', name);
  assert.equal(key('Over The Wall S15', 'Marico Limited'), 'marico-otw');
  assert.equal(key('Marico OTW 2027', ''), 'marico-otw');
  assert.equal(key('Mondelez Maestros 2027', 'Mondelēz International'), 'mondelez-maestros');
  assert.equal(key('GSK E³ 2026', ''), 'gsk-e3');
  assert.equal(key("L'Oreal Brandstorm 2028", ''), 'loreal-brandstorm');
  assert.equal(key('Nestlé Leaders League Genesis 2026', 'Nestlé'), 'nestle-leaders');
  assert.equal(key('E.P.I.C. 9.0 IT Challenge', 'TVS Credit'), 'tvs-epic');
  assert.equal(key('OutThink 2027', 'Larsen & Toubro Limited (L&T)'), 'lt-outthink');
  assert.equal(key("HDFC Life's Aspire 4.0", ''), 'hdfc-life-aspire');
  assert.equal(key('AmEx Product Track', 'American Express Campus Challenge 2026 · AmEx India CoE'), 'amex-campus');
  assert.equal(key('The Coca-Cola Mantra Challenge 2026', 'Coca-Cola India and Southwest Asia'), 'coca-cola-mantra');
  assert.equal(key('Season 11', '', 'https://unstop.com/competitions/crp-hero-campus-challenge-season-11-hero-motocorp-limited-1847518'), 'hero-campus');
});

test('near misses get no series', () => {
  // Same company, other competition
  assert.equal(key('Accenture Strategy Connect Season 5', 'Accenture'), 'accenture-strategy');
  assert.equal(key('Accenture B-School Strategy Challenge Season 9', 'Accenture'), 'accenture-bschool');
  assert.equal(key('Accenture Innovation Challenge 2026', 'Accenture'), 'accenture-innovation');
  assert.equal(key('Accenture Song Case Challenge', 'Accenture'), null);
  assert.equal(key('Accenture Strategy Case Competition', 'Accenture'), null);
  assert.equal(key('Accenture Customer Service Representative Hiring Challenge', 'Accenture'), null);
  assert.equal(key('Accenture Innovation Challenge for B-School students', 'Accenture'), null); // two series: none
  assert.equal(key('Tata Crucible Business Quiz', 'Tata Group'), null);
  assert.equal(key('Tata Steel Case Challenge', 'Tata Steel'), null);
  assert.equal(key('Grow Beyond Better 2027', 'Tata Consumer Products'), 'tata-consumer');
  assert.equal(key('Tata Imagination Challenge', 'Tata Consumer Products'), 'tata-imagination');
  assert.equal(key('HUL Sublime Case Challenge', 'Hindustan Unilever'), null);
  assert.equal(key('Unilever Future Leaders League', 'Unilever'), null);
  assert.equal(key('Flipkart GRiD 7.0', 'Flipkart'), null);
  assert.equal(key('Asian Paints Case Challenge', 'Asian Paints'), null);
  // Same name, other company
  assert.equal(key('Trailblazers 9.0', 'Lal Bahadur Shastri Institute of Management'), null);
  assert.equal(key('The Conundrum 2026', 'XLRI Jamshedpur'), null);
  assert.equal(key('Campus Challenge 2026', ''), null);
  assert.equal(key('Stratosphere - Flagship Strategy Case Challenge', 'Indian School of Business (ISB)'), null);
  assert.equal(key('Virtual Strategy: OutThink the Giants', 'SLIET'), null);
  assert.equal(key('NEST Case Competition', 'IIM Indore'), null);
  assert.equal(key('Aspire 2026', 'IIM Kozhikode'), null);
  assert.equal(key('Edge 2026', 'NMIMS'), null);
  assert.equal(key('', ''), null);
});

test('a competition without a known series keeps its key from one year to the next', () => {
  const a = derivedKey({ id: 'x1', name: "Trilytics '26", organizer: 'PGDBA Conclave, IIM Calcutta' });
  const b = derivedKey({ id: 'x2', name: 'Trilytics 2027', organizer: 'PGDBA Conclave, IIM Calcutta' });
  assert.equal(a, b);
  assert.match(a, /^trilytics-[a-z0-9]+$/);
  assert.equal(titleFromKey(a), 'Trilytics');
  assert.equal(editionless('CaseVerse 2.0'), 'caseverse');
  assert.equal(editionless('Joka Bulls Season IV'), 'joka bulls');
  assert.equal(editionless('Consult Club 10th Edition 2k26'), 'consult club');
  // Two colleges' "Case Quest" are not the same competition
  assert.notEqual(derivedKey({ id: 'a', name: 'Case Quest 2026', organizer: 'IIM Bangalore' }), derivedKey({ id: 'b', name: 'Case Quest 2026', organizer: 'IIM Lucknow' }));
  // Without an organiser nothing tells them apart, so each listing keeps its own
  assert.notEqual(derivedKey({ id: 'a', name: 'Case Quest' }), derivedKey({ id: 'b', name: 'Case Quest' }));
  assert.equal(seriesKeyFor({ id: 'z', name: 'HUL LIME 2026', organizer: 'HUL' }, series), 'hul-lime');
  for (const c of seedCompetitions) {
    const k = seriesKeyFor({ ...c, id: c.id }, series);
    assert.ok(SERIES_KEY.test(k) && k.length <= 80, `${c.name} → ${k}`);
  }
  assert.ok(derivedKey({ id: 'q', name: 'A'.repeat(300), organizer: 'B' }).length <= 80);
  assert.match(derivedKey({ id: 'q', name: '!!!', organizer: '' }), /^competition-[a-z0-9]+$/);
});

// ── Usual dates ──────────────────────────────────────
test('days of the year, leap day and New Year', () => {
  assert.equal(dayOfYear('01-01'), 0); assert.equal(dayOfYear('2024-02-29'), dayOfYear('02-28')); assert.equal(dayOfYear('12-31'), 364);
  assert.equal(fromDayOfYear(dayOfYear('08-20')), '08-20');
  assert.equal(usual(['2024-12-30', '2026-01-03']), '01-01');
  assert.equal(usual(['2025-08-10', '2024-08-20', '2023-08-30']), '08-20');
});

test('the usual opening says how many seasons it rests on, and when it varies', () => {
  const u = (k) => usualDates(series.find((x) => x.key === k));
  assert.equal(describeOpening(u('hul-lime')), 'Usually opens around 4 August (3 seasons)');
  assert.equal(describeOpening(u('marico-otw')), 'Usually opens around 7 August (last 3 seasons)');
  assert.equal(describeOpening(u('tata-consumer')), 'Has opened between 27 November and 10 February (3 seasons)');
  assert.equal(describeOpening(u('amara-raja')), 'Opened 9 November 2026 (only 1 season on record)');
  assert.equal(u('abg-stratos'), null);
  assert.equal(describeOpening(null), '');
  for (const s of series) assert.doesNotMatch(describeOpening(usualDates(s)), /—|NaN|undefined/);
});

// ── Season map ───────────────────────────────────────
test('the season map runs June to May and holds every series with dates once', () => {
  const months = seasonMap(series, [], '2026-12-18');
  assert.deepEqual(months.map((m) => m.month), [5, 6, 7, 8, 9, 10, 11, 0, 1, 2, 3, 4]);
  const placed = months.flatMap((m) => m.entries.map((e) => e.series.key));
  assert.deepEqual(placed.sort(), series.filter((s) => s.seasons.length).map((s) => s.key).sort());
  // A series whose dates move about sits where it opened last, not at an average nobody saw.
  const consumer = months.find((m) => m.entries.some((e) => e.series.key === 'tata-consumer'));
  assert.equal(consumer.month, 1);
  assert.equal(months.find((m) => m.month === 7).entries.some((e) => e.series.key === 'hul-lime'), true);
});

test('a listing open now is linked, and opening soon looks 45 days ahead', () => {
  const comps = [
    { id: 'unstop_9', name: 'HUL L.I.M.E Season 18', organizer: 'Hindustan Unilever Limited (HUL)', deadline: '2026-08-20', status: 'open' },
    { id: 'old', name: 'HUL LIME Season 17', organizer: 'HUL', deadline: '2025-09-15', status: 'completed' },
    { id: 'gone', name: 'Marico Over The Wall Season 15', organizer: 'Marico', deadline: '2026-08-30', status: 'open', archived: true },
  ];
  const aug = seasonMap(series, comps, '2026-08-01').find((m) => m.month === 7);
  assert.equal(aug.entries.find((e) => e.series.key === 'hul-lime').open.id, 'unstop_9');
  assert.equal(aug.entries.find((e) => e.series.key === 'marico-otw').open, null);
  const soon = openingSoon(series, comps, '2026-07-01');
  assert.equal(soon[0].series.key, 'hul-lime'); // open now comes first
  assert.ok(soon.some((x) => x.series.key === 'accenture-bschool' && x.inDays === 10));
  assert.ok(soon.every((x) => x.open || x.inDays <= 45));
  assert.ok(!soon.some((x) => x.series.key === 'loreal-brandstorm'));
});

// ── Notes and announcements ──────────────────────────
test('only web links, and the limits of the database', () => {
  assert.equal(safeLink('javascript:alert(1)'), '');
  assert.equal(safeLink('JaVaScRiPt:alert(1)'), '');
  assert.equal(safeLink('data:text/html,hi'), '');
  assert.equal(safeLink('https://x y.com'), '');
  assert.equal(safeLink('ftp://files.example.com'), '');
  assert.equal(safeLink(' https://drive.google.com/x?a=1 '), 'https://drive.google.com/x?a=1');
  assert.equal(safeLink('HTTP://EXAMPLE.COM'), 'HTTP://EXAMPLE.COM');
  const ok = { seriesKey: 'hul-lime', kind: 'tip', seasonYear: 2026, body: 'Start with the shopper.', link: '' };
  assert.equal(checkNote(ok), '');
  assert.match(checkNote({ ...ok, body: '   ' }), /Write the note/);
  assert.match(checkNote({ ...ok, body: 'x'.repeat(2001) }), /2,000/);
  assert.match(checkNote({ ...ok, link: 'javascript:alert(1)' }), /http/);
  assert.match(checkNote({ ...ok, seriesKey: 'HUL LIME' }), /Pick the competition/);
  assert.match(checkNote({ ...ok, kind: 'gossip' }), /kind/);
  assert.match(checkNote({ ...ok, seasonYear: 1999 }), /year/);
  assert.match(checkNote({ ...ok, result: 'x'.repeat(61) }), /60/);
  assert.equal(checkAnnouncement({ body: 'Briefing at 6 in the auditorium', link: 'https://x.example', days: 7 }), '');
  assert.match(checkAnnouncement({ body: 'x'.repeat(401), days: 7 }), /400/);
  assert.match(checkAnnouncement({ body: 'Hi', days: 0 }), /1 to 60/);
  assert.equal(resultForStage('runner_up'), 'Runner-up');
  assert.equal(resultForStage('forming'), '');
});

// ── Weekly message ───────────────────────────────────
test('this week\'s message lists what closes in 7 days and what was just added', () => {
  const today = '2026-08-03';
  const at = (iso) => `${iso}T06:00:00Z`;
  const comps = [
    { id: 'a', name: 'HUL L.I.M.E Season 18', organizer: 'Hindustan Unilever Limited (HUL)', deadline: '2026-08-05', status: 'open', tags: ['Flagship'], createdAt: at('2026-07-01') },
    { id: 'b', name: 'Case Quest', organizer: 'IIM Bangalore', deadline: '2026-08-10', status: 'open', tags: [], createdAt: at('2026-07-20') },
    { id: 'c', name: 'Over The Wall Season 15', organizer: 'Marico', deadline: '2026-08-30', status: 'open', tags: ['Flagship'], createdAt: at('2026-08-02') },
    { id: 'd', name: 'Closed one', organizer: 'X', deadline: '2026-08-04', status: 'completed', createdAt: at('2026-08-01') },
    { id: 'e', name: 'Old archived', organizer: 'Y', deadline: '2026-08-06', status: 'open', archived: true, createdAt: at('2026-08-01') },
    { id: 'f', name: 'Today only', organizer: 'Z', deadline: today, status: 'open', createdAt: at('2026-06-01') },
  ];
  const msg = weeklyMessage(comps, { today, linkFor: (c) => `https://app.example/competition/${c.id}`, appLink: 'https://app.example/' });
  assert.match(msg, /^\*CaseTracker this week\* \(Mon 3 Aug to Mon 10 Aug\)/);
  const [closing, added] = msg.split('*Just added*');
  assert.deepEqual([...closing.matchAll(/^- (.+?)( \(|:)/gm)].map((m) => m[1]), ['Today only', 'HUL L.I.M.E Season 18', 'Case Quest']);
  assert.match(closing, /Today only \(Z\): register by today/);
  assert.match(closing, /HUL L.I.M.E Season 18 \(Hindustan Unilever Limited\): register by Wed 5 Aug\n {2}https:\/\/app.example\/competition\/a/);
  assert.match(added, /Over The Wall Season 15 \(Marico\): register by Sun 30 Aug/);
  assert.doesNotMatch(msg, /Closed one|Old archived|—/);
  assert.match(msg, /Find a team: https:\/\/app.example\/$/);
  const many = Array.from({ length: 14 }, (_, i) => ({ id: `m${i}`, name: `Comp ${i}`, deadline: addDays(today, 2), status: 'open' }));
  assert.match(weeklyMessage(many, { today }), /\.\.\.and 4 more on CaseTracker/);
  assert.match(weeklyMessage([], { today }), /Nothing closes this week\.[\s\S]*Nothing new this week\./);
});

test('India dates, whatever the machine clock says', () => {
  assert.equal(istToday(new Date('2026-08-03T19:00:00Z')), '2026-08-04');
  assert.equal(istToday(new Date('2026-08-03T18:00:00Z')), '2026-08-03');
});
