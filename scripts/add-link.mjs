#!/usr/bin/env node
// Add (or refresh) ONE competition from any pasted link — the instant version
// of the app's "Add any link". Routes Unstop links through the Unstop API and
// everything else (insidekampus, generic web pages) through the web parser.
// Needs SUPABASE_SERVICE_ROLE_KEY. Also the target of the workflow's manual
// "Run workflow" URL input.
//
//   node scripts/add-link.mjs https://insidekampus.com/competition/axis-moves-2026
//   node scripts/add-link.mjs https://unstop.com/competitions/...-1708973
import { openSupa } from './lib/supa.mjs';
import {
  isUnstopInput, extractLookupKey, fetchDetail, normalizeToRow,
  indexExisting, upsertComp, fetchDedupeCandidates, InvalidUnstopLinkError,
} from './lib/unstop.mjs';
import { fetchWebCompetition, upsertWebComp, UnsupportedLinkError } from './lib/web.mjs';

const input = process.argv[2];
if (!input) { console.error('Usage: node scripts/add-link.mjs <competition url>'); process.exit(1); }

try {
  const supa = openSupa();
  let res, row;
  if (isUnstopInput(input)) {
    console.log(`Fetching Unstop opportunity ${extractLookupKey(input)}…`);
    row = normalizeToRow(await fetchDetail(extractLookupKey(input)));
    res = await upsertComp(supa, indexExisting(await fetchDedupeCandidates(supa, row)), row);
  } else {
    console.log(`Parsing ${input}…`);
    row = await fetchWebCompetition(input);
    res = await upsertWebComp(supa, row);
  }
  console.log(`→ ${row.name} · ${row.organizer || 'organizer TBA'} · deadline ${row.deadline || 'TBA'} · team ${row.team_size_label || '?'} · ${row.prize || 'prize TBA'}`);
  console.log(res.action === 'added'
    ? `✓ Added as ${res.id} — it's live for everyone now${row.unconfirmed ? ' (flagged unconfirmed — confirm details in the app).' : '.'}`
    : res.action === 'updated'
      ? `✓ Already tracked (${res.id}) — refreshed deadline/status/prize.`
      : `✓ Already tracked (${res.id}) — nothing changed.`);
  process.exit(0);
} catch (e) {
  const friendly = e instanceof InvalidUnstopLinkError || e instanceof UnsupportedLinkError;
  console.error(`✗ ${friendly ? e.message : (e?.message || e)}`);
  process.exit(1);
}
