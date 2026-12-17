#!/usr/bin/env node
// Shows what the sync would pick from Unstop right now. Reads only Unstop:
// no database, no keys.   node scripts/preview-unstop.mjs [--skipped]
import { fetchOpenListings, normalizeToRow } from './lib/unstop.mjs';
import { classify } from './lib/relevance.mjs';

const all = await fetchOpenListings();
const rows = all.map((raw) => ({ raw, hit: classify(raw), row: normalizeToRow(raw) }));
const line = ({ row }) => `${String(row.register_count ?? 0).padStart(7)}  closes ${row.deadline ?? '?'}  ${row.name.slice(0, 58).padEnd(58)}  ${row.organizer.slice(0, 30).padEnd(30)}  ${row.tags.join(', ')}`;
const byReg = (a, b) => (b.row.register_count || 0) - (a.row.register_count || 0);
const flagship = rows.filter((r) => r.hit?.flagship).sort(byReg);
const regular = rows.filter((r) => r.hit && !r.hit.flagship).sort(byReg);
console.log(`${all.length} open on Unstop → ${flagship.length} flagship + ${regular.length} regular\n\nFLAGSHIP\n${flagship.map(line).join('\n')}\n\nREGULAR\n${regular.map(line).join('\n')}`);
if (process.argv.includes('--skipped')) console.log(`\nBIGGEST SKIPPED\n${rows.filter((r) => !r.hit && r.raw.type !== 'hackathons').sort(byReg).slice(0, 40).map(line).join('\n')}`);
