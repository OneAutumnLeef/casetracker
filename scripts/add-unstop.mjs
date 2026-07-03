#!/usr/bin/env node
// Add (or refresh) ONE Unstop competition from a pasted link — the instant,
// no-deploy version of the app's "Add by link". Writes to the shared Firestore
// using the app's open rules.
//
//   node scripts/add-unstop.mjs https://unstop.com/competitions/...-1708973
//   node scripts/add-unstop.mjs 1708973
import { collection, getDocs } from 'firebase/firestore';
import {
  getDb, terminate, extractLookupKey, fetchDetail, normalize, indexExisting, upsert, InvalidUnstopLinkError,
} from './lib/unstop.mjs';

const input = process.argv[2];
if (!input) { console.error('Usage: node scripts/add-unstop.mjs <unstop url or id>'); process.exit(1); }

try {
  const key = extractLookupKey(input);
  console.log(`Fetching Unstop opportunity ${key}…`);
  const ndoc = normalize(await fetchDetail(key));
  console.log(`→ ${ndoc.name} · ${ndoc.organizer} · deadline ${ndoc.deadline || 'TBA'} · team ${ndoc.teamSizeLabel || '?'} · ${ndoc.prize || 'prize TBA'}`);

  const db = getDb();
  const snap = await getDocs(collection(db, 'competitions'));
  const r = await upsert(db, indexExisting(snap.docs), ndoc);
  console.log(r.action === 'added'
    ? `✓ Added as ${r.id} — it's live for everyone now.`
    : `✓ Already tracked (${r.id}) — refreshed deadline/status/prize.`);
  await terminate(db);
  process.exit(0);
} catch (e) {
  console.error(`✗ ${e instanceof InvalidUnstopLinkError ? e.message : (e?.message || e)}`);
  process.exit(1);
}
