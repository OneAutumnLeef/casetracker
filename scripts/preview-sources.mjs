#!/usr/bin/env node
// Shows what the sync would take from InsideIIM and GradPartners right now:
// what each source keeps and what it drops, and why. Reads only those two
// sites (one request each); no database, no keys.
//
//   node scripts/preview-sources.mjs                  as of now
//   node scripts/preview-sources.mjs --as-of 2026-08-01   as if it were that day
//     (closed listings stay in the sites' lists, so this shows what a run on
//      that day would have kept)
//   node scripts/preview-sources.mjs --with-unstop    also reads Unstop's open
//     listings (about 20 requests) and marks rows the sync would skip because
//     Unstop already lists them
import { parseListPage, judgePage, LIST_URL as IIIM_URL, linkOf as iiimLink } from './lib/insideiim.mjs';
import { judgeList, LIST_URL as GP_URL, linkOf as gpLink } from './lib/gradpartners.mjs';
import { politeGet, planRow, pause } from './lib/sources.mjs';
import { fetchOpenListings, normalizeToRow } from './lib/unstop.mjs';
import { classify } from './lib/relevance.mjs';

const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
const asOf = arg('--as-of');
const now = asOf ? Date.parse(`${asOf}T12:00:00+05:30`) : Date.now();
if (!Number.isFinite(now)) { console.error('--as-of wants a date like 2026-08-01'); process.exit(1); }

const sources = [
  ['insideiim', IIIM_URL, async () => judgePage(parseListPage(await (await politeGet(IIIM_URL, 'text/html')).text()), now)],
  ['gradpartners', GP_URL, async () => judgeList(await (await politeGet(GP_URL, 'application/json')).json(), now)],
];

let pool = [];
if (process.argv.includes('--with-unstop')) {
  try {
    pool = (await fetchOpenListings()).filter((raw) => classify(raw)).map(normalizeToRow);
    console.log(`Unstop: ${pool.length} open competitions the sync keeps, used to spot duplicates\n`);
  } catch (e) { console.log(`Unstop not read: ${e?.message || e}\n`); }
}

const cut = (s, n) => { const t = String(s ?? ''); return (t.length > n ? `${t.slice(0, n - 1)}…` : t).padEnd(n); };
const day = (ms) => (Number.isFinite(ms) ? new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(ms)) : '?         ');

console.log(`As of ${asOf || 'now'} (${new Date(now).toISOString()})`);
for (const [source, url, load] of sources) {
  console.log(`\n══ ${source}  (GET ${url})`);
  let got;
  try { got = await load(); } catch (e) { console.log(`FAILED: ${e?.message || e}`); continue; }
  for (const w of got.warnings) console.log(`warning: ${w}`);
  console.log(`${got.seen} listings → ${got.kept.length} kept, ${got.dropped.length} dropped`);
  console.log(`\nKEPT`);
  for (const row of got.kept) {
    const plan = pool.length ? planRow(row, pool) : null;
    const twin = plan?.action === 'twin' ? `  (already on Unstop as ${plan.existing.id}: not added)` : '';
    console.log(`  ${row.deadline}  ${cut(row.name, 52)}  ${cut(row.organizer, 28)}  ${row.tags.includes('Flagship') ? 'flagship' : 'regular '}  ${row.external_link}${twin}`);
    console.log(`              ${row.id} · tags ${row.tags.join(', ')}${row.prize ? ` · prize ${row.prize}` : ''}${row.team_size_label ? ` · team ${row.team_size_label}` : ''}${row.register_count != null ? ` · ${row.register_count} registered` : ''}`);
  }
  if (!got.kept.length) console.log('  (none)');
  console.log(`\nDROPPED`);
  const order = (d) => (d.reason === 'closed' ? 1 : 0);
  for (const d of [...got.dropped].sort((a, b) => order(a) - order(b))) {
    const r = d.record;
    const closes = source === 'insideiim' ? day(Date.parse(r.registrationEnd)) : String(r.register_end_date || '').slice(0, 10);
    const link = source === 'insideiim' ? iiimLink(r) : gpLink(r);
    console.log(`  ${cut(d.reason, 32)}  ${closes}  ${cut(r.title, 52)}  ${cut(source === 'insideiim' ? r.organization?.name : r.organization, 28)}  ${link}`);
  }
  await pause(500);
}
