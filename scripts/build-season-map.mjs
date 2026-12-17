#!/usr/bin/env node
// When does each big competition usually open? Builds src/data/seasonMap.json
// from Unstop's own past listings. Run it once a year, or after adding a line
// to SERIES:   node scripts/build-season-map.mjs     (no keys needed)
import { readFileSync, writeFileSync } from 'node:fs';
import { lastDay } from './lib/unstop.mjs';

// key, name, company, what to search for, what the title must match
const SERIES = [
  ['hul-lime', 'L.I.M.E.', 'Hindustan Unilever', 'HUL LIME', /\bhul l\.?i\.?m\.?e\b/i],
  ['hul-finace', 'FinAce', 'Hindustan Unilever', 'HUL FinAce', /hul finace/i],
  ['hul-techtonic', 'TechTonic', 'Hindustan Unilever', 'HUL TechTonic', /hul techtonic/i],
  ['flipkart-wired', 'WiRED', 'Flipkart', 'Flipkart WiRED', /flipkart wired/i],
  ['flipkart-vidyarthini', 'Vidyarthini', 'Flipkart', 'Vidyarthini', /vidyarthini/i],
  ['tata-imagination', 'Tata Imagination Challenge', 'Tata Group', 'Tata Imagination', /tata imagination/i],
  ['tata-crucible', 'Tata Crucible Campus Quiz', 'Tata Group', 'Tata Crucible', /crucible campus/i],
  ['tata-consumer', 'Grow Beyond Better', 'Tata Consumer Products', 'Grow Beyond Better', /grow beyond better/i],
  ['reliance-tup', 'The Ultimate Pitch (T.U.P.)', 'Reliance Industries', 'Reliance TUP', /reliance t\.?u\.?p/i],
  ['marico-otw', 'Over The Wall', 'Marico', 'Over The Wall', /over the wall season/i],
  ['amex-campus', 'Campus Challenge', 'American Express', 'American Express Campus', /strategy track.*american express campus|american express campus super/i],
  ['asian-paints-cognoscenti', 'Cognoscenti', 'Asian Paints', 'Asian Paints', /cognoscenti/i],
  ['asian-paints-canvas', 'CANVAS', 'Asian Paints', 'Asian Paints', /asian paints canvas/i],
  ['asian-paints-chain-reaction', 'Chain Reaction', 'Asian Paints', 'Asian Paints', /asian paints chain reaction/i],
  ['asian-paints-conundrum', 'The Conundrum', 'Asian Paints', 'Asian Paints', /the conundrum/i],
  ['asian-paints-trailblazers', 'TrailBlazers', 'Asian Paints', 'Asian Paints', /asian paints trailblazers/i],
  ['asian-paints-alchemy', 'Alchemy', 'Asian Paints', 'Asian Paints', /asian paints.{0,4}alchemy/i],
  ['airtel-icreate', 'iCreate', 'Airtel', 'Airtel iCreate', /airtel icreate/i],
  ['accenture-bschool', 'B-School Challenge', 'Accenture', 'Accenture', /accenture b-school/i],
  ['accenture-strategy', 'Strategy Connect', 'Accenture', 'Accenture Strategy', /accenture strategy connect/i],
  ['accenture-innovation', 'Innovation Challenge', 'Accenture', 'Accenture Innovation', /accenture innovation challenge/i],
  ['colgate-transcend', 'Transcend', 'Colgate-Palmolive', 'Colgate Transcend', /colgate transcend/i],
  ['mondelez-maestros', 'Maestros', 'Mondelēz', 'Mondelez', /mondel[eē]z maestros/i],
  ['nestle-leaders', 'Leaders League', 'Nestlé', 'Nestle', /leaders league/i],
  ['loreal-brandstorm', 'Brandstorm', "L'Oréal", 'Brandstorm', /l['’]or[eé]al brandstorm/i],
  ['loreal-sustainability', 'Sustainability Challenge', "L'Oréal", 'Loreal', /l['’]or[eé]al sustainability/i],
  ['ge-thinkaloud', 'ThinkAloud', 'GE HealthCare', 'GE HealthCare', /thinkaloud/i],
  ['hero-campus', 'Campus Challenge', 'Hero MotoCorp', 'Hero Campus Challenge', /hero campus challenge/i],
  ['tvs-epic', 'E.P.I.C.', 'TVS Credit', 'TVS Credit', /tvs credit e\.p\.i\.c/i],
  ['hp-power-lab', 'HP Power Lab', 'Hindustan Petroleum', 'HP Power Lab', /hp power lab/i],
  ['hdfc-life-aspire', 'Aspire', 'HDFC Life', 'HDFC', /hdfc life['’]?s aspire/i],
  ['abinbev-100', '100+ Challenge', 'AB InBev', 'ABInBev', /abinbev 100\+/i],
  ['infosys-ingenious', 'Ingenious', 'Infosys', 'Infosys', /infosys ingenious/i],
  ['pidilite-bond', 'Bond with Pidilite', 'Pidilite', 'Pidilite', /bond with pidilite/i],
  ['lt-outthink', 'OutThink', 'Larsen & Toubro', 'OutThink', /outthink/i],
  ['jnj-imagivators', 'Imagivators', 'Johnson & Johnson', 'Johnson', /imagivators/i],
  ['gsk-e3', 'E³', 'GSK', 'GSK', /gsk e\^?3/i],
  ['novartis-nest', 'NEST', 'Novartis', 'Novartis', /^nest\b/i],
  ['coca-cola-mantra', 'The Mantra Challenge', 'Coca-Cola', 'Coca Cola', /coca-cola mantra/i],
  ['idfc-fame', 'FAME', 'IDFC FIRST Bank', 'FAME', /^fame \d.*innovation/i],
  ['samsung-edge', 'E.D.G.E.', 'Samsung', 'Samsung', /samsung e\.d\.g\.e/i],
  ['kenvue-leaders', 'Future Leader Identification', 'Kenvue', 'Kenvue', /kenvue future leader/i],
  ['godrej-loud', 'LOUD', 'Godrej Industries', 'Godrej LOUD', /godrej loud/i],
  ['abg-stratos', 'Stratos', 'Aditya Birla Group', 'Aditya Birla', /stratos/i],
  ['abg-engenuity', 'Engenuity', 'Aditya Birla Group', 'Aditya Birla', /engenuity/i],
  ['sbi-ideationx', 'IdeationX', 'SBI Life', 'SBI Life', /ideationx/i],
  ['amara-raja', 'Amp It Up', 'Amara Raja', 'Amara Raja', /^amp it up by amara raja$/i],
  ['eurogrip-torq', 'TORQ Challenge', 'TVS Eurogrip', 'Eurogrip', /eurogrip torq/i],
  ['avendus-banking', 'Banking on Her', 'Avendus', 'Avendus', /banking on her/i],
];
const FIRST_YEAR = 2022;

const saved = process.argv[2]; // optional: a saved JSON array of listings to add
const search = async (term) => {
  const found = [];
  for (const status of ['expired', 'open', '']) {
    const url = new URL('https://unstop.com/api/public/opportunity/search-result');
    for (const [k, v] of Object.entries({ opportunity: 'competitions', oppstatus: status, searchTerm: term, per_page: 100, page: 1 })) url.searchParams.set(k, String(v));
    for (let i = 0; i < 3; i++) {
      const res = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(25000) }).catch(() => null);
      if (res?.ok) { found.push(...((await res.json())?.data?.data ?? [])); break; }
      await new Promise((r) => setTimeout(r, 1500 * (i + 1)));
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return found;
};

const dayOfYear = (iso) => Math.round((Date.parse(`2001-${iso.slice(5)}`) - Date.parse('2001-01-01')) / 86400000);
const monthDay = (n) => new Date(Date.parse('2001-01-01') + n * 86400000).toISOString().slice(5, 10);
// Middle of the recent dates, done on a circle so December and January average to New Year, not July.
const usual = (dates) => {
  const a = dates.map((d) => (dayOfYear(d) / 365) * 2 * Math.PI);
  const at = Math.atan2(a.reduce((s, x) => s + Math.sin(x), 0), a.reduce((s, x) => s + Math.cos(x), 0));
  return monthDay(Math.round((((at / (2 * Math.PI)) + 1) % 1) * 365) % 365);
};

const extra = saved ? JSON.parse(readFileSync(saved, 'utf8')) : [];
const days = (a, b) => (Date.parse(b) - Date.parse(a)) / 86400000;
const out = [];
for (const [key, name, company, term, match] of SERIES) {
  const listings = [...new Map([...extra, ...await search(`${company} ${term}`), ...await search(term)].map((l) => [l.id, l])).values()]
    .filter((x) => match.test(x.title || '') && !/ambassador|quiz (prelim|final)/i.test(x.title))
    .map((x) => ({ x, opens: (x.regnRequirements?.start_regn_dt || x.start_date || '').slice(0, 10), closes: lastDay(x.regnRequirements?.end_regn_dt || x.end_date) }))
    .filter(({ opens, closes }) => opens && closes && closes >= opens && +opens.slice(0, 4) >= FIRST_YEAR && days(opens, closes) < 200)
    .sort((a, b) => a.opens.localeCompare(b.opens));
  // Tracks that open within five months of each other are one season, even across New Year.
  const seasons = [];
  for (const { x, opens, closes } of listings) {
    let s = seasons.at(-1);
    if (!s || days(s.opens, opens) > 150) seasons.push(s = { year: +opens.slice(0, 4), opens, closes, registered: 0, tracks: 0, url: '' });
    if (closes > s.closes) s.closes = closes;
    if ((x.registerCount || 0) >= s.registered) { s.registered = x.registerCount || 0; s.url = x.public_url ? `https://unstop.com/${x.public_url}` : s.url; }
    s.tracks++;
    const max = Number(x.regnRequirements?.max_team_size) || 0, min = Number(x.regnRequirements?.min_team_size) || 0;
    if (max) s.team = min && min !== max ? `${min}-${max}` : String(max);
  }
  seasons.reverse();
  if (!seasons.length) { console.log(`nothing found for ${key}`); continue; }
  const recent = seasons.slice(0, 3);
  out.push({ key, name, company, usualOpen: usual(recent.map((s) => s.opens)), usualClose: usual(recent.map((s) => s.closes)), seasons: seasons.slice(0, 5) });
}
out.sort((a, b) => a.usualOpen.localeCompare(b.usualOpen));
writeFileSync(new URL('../src/data/seasonMap.json', import.meta.url), JSON.stringify({ source: 'unstop.com past listings', built: new Date().toISOString().slice(0, 10), series: out }, null, 1) + '\n');
console.log(`${out.length} competitions, ${out.reduce((n, s) => n + s.seasons.length, 0)} seasons`);
for (const s of out) console.log(`${s.usualOpen} to ${s.usualClose}  ${(s.company + ' ' + s.name).padEnd(46)} ${s.seasons.map((y) => `${y.year}: ${y.opens.slice(5)}>${y.closes.slice(5)}`).join('  ')}`);
