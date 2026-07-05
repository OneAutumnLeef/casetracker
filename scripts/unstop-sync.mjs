#!/usr/bin/env node
// Unstop sync — the engine behind the GitHub Action (Supabase edition).
//
// Every run (crons :11 and :41):
//   1. Drain the `sync_requests` queue (in-app "Add by link").
// Full runs only (the every-2-hours cron sets FORCE_FULL=1, or set it locally):
//   2. Bulk search sync of open case competitions — diff-aware: writes ONLY
//      rows whose volatile fields actually changed, so the bot doesn't spam
//      realtime events at every connected client.
//   3. Auto-close synced comps whose deadline passed.
//   4. Archive: completed comps >30 days past deadline drop out of the
//      client's live query (archived = true).
//   5. Queue GC: delete error'd sync_requests older than 7 days.
//
// (The old ghost-member GC is gone: Postgres FK cascades make it impossible
// for a deleted member to linger in a team.)
import { openSupa, ok, fetchAllRows, daysAgoIso } from './lib/supa.mjs';
import {
  fetchSearchPage, fetchDetail, extractLookupKey, normalizeToRow, isUnstopInput,
  indexExisting, upsertComp, fetchDedupeCandidates, isoToday, ALLOWED_SUBTYPES, MAX_PAGES,
} from './lib/unstop.mjs';
import { fetchWebCompetition, upsertWebComp } from './lib/web.mjs';

const supa = openSupa();
const isFullRun = process.env.FORCE_FULL === '1';

// ── 1. drain add-by-link queue ───────────────────────
let queued = 0;
let queueErr = 0;
{
  const reqs = ok(await supa.from('sync_requests').select('*').eq('status', 'pending'));
  for (const r of reqs) {
    try {
      // Route: Unstop links/ids go through the Unstop API; anything else
      // (insidekampus, generic web pages) through the generic web parser.
      let res;
      if (isUnstopInput(r.url)) {
        const row = normalizeToRow(await fetchDetail(extractLookupKey(r.url)));
        const index = indexExisting(await fetchDedupeCandidates(supa, row));
        res = await upsertComp(supa, index, row);
      } else {
        res = await upsertWebComp(supa, await fetchWebCompetition(r.url));
      }
      ok(await supa.from('sync_requests').delete().eq('id', r.id));
      queued++;
      console.log(`queue: ${res.action} ${res.name}`);
    } catch (e) {
      await supa.from('sync_requests').update({
        status: 'error', error: String(e?.message || e).slice(0, 300), processed_at: new Date().toISOString(),
      }).eq('id', r.id);
      queueErr++;
      console.log(`queue error (${r.url}): ${e?.message || e}`);
    }
  }
}

if (!isFullRun) {
  console.log(`Queue-only run done — queue:${queued} (${queueErr} err). Full syncs run on the every-2-hours cron (or FORCE_FULL=1).`);
  process.exit(0);
}

// ── 2. bulk search sync (diff-aware) ─────────────────
const existing = await fetchAllRows(() => supa.from('competitions')
  .select('id, unstop_id, name, external_link, deadline, status, prize, register_count, views_count, archived, source')
  .order('id'));
const index = indexExisting(existing);
const seen = new Set();
let added = 0, updated = 0, unchanged = 0;
let page = 1;
while (page <= MAX_PAGES) {
  const envelope = (await fetchSearchPage(page))?.data ?? {};
  const items = envelope.data ?? [];
  if (items.length === 0) break;
  for (const raw of items) {
    if (!ALLOWED_SUBTYPES.has(raw.subtype)) continue;
    const row = normalizeToRow(raw);
    seen.add(row.unstop_id);
    const res = await upsertComp(supa, index, row);
    if (res.action === 'added') added++;
    else if (res.action === 'updated') updated++;
    else unchanged++;
  }
  const lastPage = Number(envelope.last_page) || page;
  if (page >= lastPage) break;
  page++;
}

// ── 3. auto-close (unstop comps that dropped out of the open search) ──
const today = isoToday();
let closed = 0;
for (const r of existing) {
  if (r.archived || r.source !== 'unstop' || !r.unstop_id || seen.has(String(r.unstop_id))) continue;
  if (r.status !== 'completed' && r.deadline && r.deadline < today) {
    const { error } = await supa.from('competitions').update({ status: 'completed' }).eq('id', r.id);
    if (!error) closed++;
  }
}

// ── 4. archive old completed comps ───────────────────
const { data: archivedRows, error: archErr } = await supa.from('competitions')
  .update({ archived: true })
  .eq('archived', false)
  .lt('deadline', daysAgoIso(30))
  .select('id');
if (archErr) console.log(`archive skipped: ${archErr.message}`);
const archived = archivedRows?.length || 0;

// ── 5. queue error GC ────────────────────────────────
const { data: gcRows } = await supa.from('sync_requests')
  .delete()
  .eq('status', 'error')
  .lt('processed_at', new Date(Date.now() - 7 * 86400000).toISOString())
  .select('id');
const gcReqs = gcRows?.length || 0;

console.log(`Full sync done — queue:${queued} (${queueErr} err) · added:${added} · updated:${updated} · unchanged:${unchanged} · closed:${closed} · archived:${archived} · reqGC:${gcReqs}`);
process.exit(0);
