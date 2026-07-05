#!/usr/bin/env node
// Add (or refresh) ONE Unstop competition from a pasted link — the instant
// version of the app's "Add by link". Needs SUPABASE_SERVICE_ROLE_KEY.
//
//   node scripts/add-unstop.mjs https://unstop.com/competitions/...-1708973
//   node scripts/add-unstop.mjs 1708973
import { openSupa } from './lib/supa.mjs';
import {
  extractLookupKey, fetchDetail, normalizeToRow, indexExisting, upsertComp, fetchDedupeCandidates, InvalidUnstopLinkError,
} from './lib/unstop.mjs';

const input = process.argv[2];
if (!input) { console.error('Usage: node scripts/add-unstop.mjs <unstop url or id>'); process.exit(1); }

try {
  const key = extractLookupKey(input);
  console.log(`Fetching Unstop opportunity ${key}…`);
  const row = normalizeToRow(await fetchDetail(key));
  console.log(`→ ${row.name} · ${row.organizer} · deadline ${row.deadline || 'TBA'} · team ${row.team_size_label || '?'} · ${row.prize || 'prize TBA'}`);

  const supa = openSupa();
  const r = await upsertComp(supa, indexExisting(await fetchDedupeCandidates(supa, row)), row);
  console.log(r.action === 'added'
    ? `✓ Added as ${r.id} — it's live for everyone now.`
    : r.action === 'updated'
      ? `✓ Already tracked (${r.id}) — refreshed deadline/status/prize.`
      : `✓ Already tracked (${r.id}) — nothing changed.`);
  process.exit(0);
} catch (e) {
  console.error(`✗ ${e instanceof InvalidUnstopLinkError ? e.message : (e?.message || e)}`);
  process.exit(1);
}
