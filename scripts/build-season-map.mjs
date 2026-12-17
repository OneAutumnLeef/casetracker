#!/usr/bin/env node
// When does each big competition usually open? Builds src/data/seasonMap.json
// from Unstop's own past listings. Run it once a year, or after adding a line
// to scripts/lib/season-series.mjs:   node scripts/build-season-map.mjs     (no keys needed)
// Then read the printed table: every row should be one company's own competition.
import { readFileSync, writeFileSync } from 'node:fs';
import { SERIES, seasonsFrom, entryFor } from './lib/season-series.mjs';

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

const extra = saved ? JSON.parse(readFileSync(saved, 'utf8')) : [];
const out = [];
for (const s of SERIES) {
  const seasons = seasonsFrom([...extra, ...await search(`${s.company} ${s.search}`), ...await search(s.search)], s);
  if (!seasons.length) console.log(`nothing found for ${s.key} (kept, without dates)`);
  out.push(entryFor(s, seasons));
}
out.sort((a, b) => (a.usualOpen || '99').localeCompare(b.usualOpen || '99') || a.key.localeCompare(b.key));
writeFileSync(new URL('../src/data/seasonMap.json', import.meta.url), JSON.stringify({ source: 'unstop.com past listings', built: new Date().toISOString().slice(0, 10), series: out }, null, 1) + '\n');
console.log(`${out.length} competitions, ${out.reduce((n, s) => n + s.seasons.length, 0)} seasons`);
for (const s of out) console.log(`${s.usualOpen || '  -  '} to ${s.usualClose || '  -  '}  ${(s.company + ' ' + s.name).padEnd(46)} ${s.seasons.map((y) => `${y.year}: ${y.opens.slice(5)}>${y.closes.slice(5)}`).join('  ')}`);
