#!/usr/bin/env node
// Full Unstop sync — the engine behind the GitHub Action. Three passes:
//   1. Drain the `syncRequests` queue (in-app "Add by link" writes to it).
//   2. Bulk search sync of open case competitions.
//   3. Auto-close synced comps whose deadline passed and dropped out of search.
// Uses the Firebase web SDK + open rules — no service account, no Blaze.
import {
  collection, getDocs, query, where, updateDoc, deleteDoc, serverTimestamp,
} from 'firebase/firestore';
import {
  getDb, terminate, fetchSearchPage, fetchDetail, extractLookupKey, normalize,
  indexExisting, upsert, isNotFound, isoToday, ALLOWED_SUBTYPES, MAX_PAGES,
} from './lib/unstop.mjs';

const db = getDb();

// One snapshot up front — powers dedupe (passes 1 & 2) and auto-close (pass 3).
const snap = await getDocs(collection(db, 'competitions'));
const index = indexExisting(snap.docs);
const seen = new Set();

// ── 1. drain add-by-link queue ───────────────────────
let queued = 0;
let queueErr = 0;
try {
  const reqs = await getDocs(query(collection(db, 'syncRequests'), where('status', '==', 'pending')));
  for (const r of reqs.docs) {
    const url = r.data().url;
    try {
      const ndoc = normalize(await fetchDetail(extractLookupKey(url)));
      const res = await upsert(db, index, ndoc);
      seen.add(ndoc.unstopId);
      await deleteDoc(r.ref); // processed → remove from queue
      queued++;
      console.log(`queue: ${res.action} ${ndoc.name}`);
    } catch (e) {
      await updateDoc(r.ref, { status: 'error', error: String(e?.message || e).slice(0, 300), processedAt: serverTimestamp() });
      queueErr++;
      console.log(`queue error (${url}): ${e?.message || e}`);
    }
  }
} catch (e) {
  console.log(`queue skipped: ${e?.message || e}`);
}

// ── 2. bulk search sync ──────────────────────────────
let added = 0;
let updated = 0;
let page = 1;
while (page <= MAX_PAGES) {
  const envelope = (await fetchSearchPage(page))?.data ?? {};
  const items = envelope.data ?? [];
  if (items.length === 0) break;
  for (const raw of items) {
    if (!ALLOWED_SUBTYPES.has(raw.subtype)) continue;
    const ndoc = normalize(raw);
    seen.add(ndoc.unstopId);
    const res = await upsert(db, index, ndoc);
    if (res.action === 'added') added++; else updated++;
  }
  const lastPage = Number(envelope.last_page) || page;
  if (page >= lastPage) break;
  page++;
}

// ── 3. auto-close (from the start-of-run snapshot) ───
const today = isoToday();
let closed = 0;
await Promise.all(snap.docs.map(async (d) => {
  const data = d.data();
  const uid = data.unstopId ? String(data.unstopId) : null;
  if (data.source !== 'unstop' || !uid || seen.has(uid)) return;
  if (data.status !== 'completed' && data.deadline && data.deadline < today) {
    try { await updateDoc(d.ref, { status: 'completed' }); closed++; }
    catch (e) { if (!isNotFound(e)) throw e; } // deleted mid-run → ignore
  }
}));

console.log(`Sync done — queue:${queued} (${queueErr} err) · added:${added} · updated:${updated} · closed:${closed}`);
await terminate(db);
process.exit(0);
