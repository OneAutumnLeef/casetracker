#!/usr/bin/env node
// Competition sync — the engine behind the GitHub Action (Supabase edition).
//
// Every run (hourly, at :11):
//   1. Drain the `sync_requests` queue (in-app "Add by link").
// Full runs only (the every-2-hours cron sets FORCE_FULL=1, or set it locally):
//   2. Bulk sync of every relevant open competition on Unstop (lib/relevance.mjs
//      picks them, company flagships included) — diff-aware: writes ONLY
//      rows whose volatile fields actually changed, so the bot doesn't spam
//      realtime events at every connected client.
//  2b. The same for two more sources, after Unstop so a competition listed on
//      both stays the Unstop row (it carries registration counts):
//        InsideIIM     one public page, insideiim.com/competitions (lib/insideiim.mjs)
//        GradPartners  one public list request, the one its site makes (lib/gradpartners.mjs)
//      lib/sources.mjs: each writes only rows of its own source; a competition
//      another source (or a person) already listed is left alone; rows people
//      edited or deleted are never touched. A source that fails is logged and
//      skipped; it never fails the run.
//   3. Auto-close synced comps whose deadline passed (Unstop, InsideIIM and
//      GradPartners rows; never one a person edited).
//   4. Archive: completed comps >30 days past deadline drop out of the
//      client's live query (archived = true).
//   4b. College tag: every competition a college runs gets it, however it got in
//      (never one a person took the tag off).
//   5. Queue GC: delete error'd sync_requests older than 7 days.
//   6. Calendar: deadlines.ics in the public `calendar` bucket, written only
//      when it changed. Nothing that goes wrong there fails the run.
//
// (The old ghost-member GC is gone: Postgres FK cascades make it impossible
// for a deleted member to linger in a team.)
import { openSupa, ok, fetchAllRows, daysAgoIso } from './lib/supa.mjs';
import {
  fetchOpenListings, fetchDetail, extractLookupKey, normalizeToRow, isUnstopInput, findExisting,
  indexExisting, upsertComp, fetchDedupeCandidates, isoToday, statusFor, endDateOf, fetchHandTagged,
} from './lib/unstop.mjs';
import { publishCalendar } from './lib/ics.mjs';
import { classify } from './lib/relevance.mjs';
import { tagColleges } from './lib/college.mjs';
import { fetchWebCompetition, upsertWebComp } from './lib/web.mjs';
import { fetchHandEdited, runSource, describeSummary } from './lib/sources.mjs';
import { fetchInsideiim } from './lib/insideiim.mjs';
import { fetchGradpartners } from './lib/gradpartners.mjs';

// The extra sources, in the order they run (after Unstop). Each row's id is
// "<source>_<the site's own id>".
const OTHER_SOURCES = [['insideiim', fetchInsideiim], ['gradpartners', fetchGradpartners]];

const supa = openSupa();
const isFullRun = process.env.FORCE_FULL === '1';

// ── 1. drain add-by-link queue ───────────────────────
let queued = 0;
let queueErr = 0;
{
  const reqs = ok(await supa.from('sync_requests').select('*').eq('status', 'pending'));
  const handTagged = reqs.length ? await fetchHandTagged(supa) : new Set();
  for (const r of reqs) {
    try {
      // Route: Unstop links/ids go through the Unstop API; anything else
      // (insidekampus, generic web pages) through the generic web parser.
      let res;
      if (isUnstopInput(r.url)) {
        const row = normalizeToRow(await fetchDetail(extractLookupKey(r.url)));
        const index = indexExisting(await fetchDedupeCandidates(supa, row));
        index.handTagged = handTagged;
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

// ── 2. bulk sync (diff-aware) ────────────────────────
// Reads every open listing and keeps the ones lib/relevance.mjs picks.
const existing = await fetchAllRows(() => supa.from('competitions')
  .select('id, unstop_id, name, organizer, external_link, deadline, status, prize, register_count, views_count, archived, source, timeline, tags')
  .order('id'));
const index = indexExisting(existing);
index.handTagged = await fetchHandTagged(supa); // their tags are left as people set them
let added = 0, updated = 0, unchanged = 0, flagships = 0;
const addedRows = []; // the other sources dedupe against these too
let syncError = null;
try {
  const picked = (await fetchOpenListings()).map((raw) => ({ raw, hit: classify(raw) })).filter((x) => x.hit);
  flagships = picked.filter((x) => x.hit.flagship).length;
  console.log(`picked ${picked.length} open competitions, ${flagships} flagship`);
  for (const { raw } of picked) {
    let row = normalizeToRow(raw);
    if (!findExisting(index, row.unstop_id, row.name)) {
      // New: the detail record adds round names. Fall back to the list data.
      try {
        const detail = normalizeToRow(await fetchDetail(row.unstop_id));
        row = { ...row, rounds: detail.rounds, timeline: detail.timeline, description: detail.description || row.description };
      } catch (e) { console.log(`details skipped for ${row.name}: ${e?.message || e}`); }
    }
    const res = await upsertComp(supa, index, row);
    if (res.action === 'added') { added++; addedRows.push(row); console.log(`added ${row.name} (${row.organizer})`); }
    else if (res.action === 'updated') updated++;
    else unchanged++;
  }
} catch (e) { syncError = e; } // housekeeping below still runs; the job fails at the end

// ── 2b. InsideIIM, GradPartners ──────────────────────
// Runs even if Unstop failed. runSource() never throws.
const handEdited = await fetchHandEdited(supa, OTHER_SOURCES.map(([source]) => `${source}_`));
const pool = [...existing, ...addedRows];
const sourceLines = [];
for (const [source, fetchRows] of OTHER_SOURCES) {
  const summary = await runSource(supa, source, () => fetchRows(), pool, handEdited);
  sourceLines.push(describeSummary(source, summary));
  console.log(sourceLines.at(-1));
}

// ── 3. status + 4. archive, by date ──────────────────
// Registration closed → ongoing; competition over → completed; 30 days after
// that → archived, which drops it from the client's live query.
const today = isoToday();
const cutoff = daysAgoIso(30);
let closed = 0, archived = 0;
// Anyone can edit the dates, so a wrong one could make a live competition
// vanish for everybody. Whatever a person re-dated in the last 14 days stays.
const redated = new Set();
try {
  const since = new Date(Date.now() - 14 * 86400000).toISOString();
  for (const column of ['deadline', 'timeline']) {
    const edits = await fetchAllRows(() => supa.from('audit_log').select('id, row_id')
      .eq('table_name', 'competitions').not('actor', 'is', null).contains('changed', [column])
      .gte('at', since).order('id'));
    for (const r of edits) redated.add(r.row_id);
  }
} catch (e) { console.log(`date edits not checked: ${e?.message || e}`); } // no audit log before the December migration
let kept = 0;
for (const r of existing) {
  if (r.archived) continue;
  const end = endDateOf(r);
  const patch = {};
  const closable = r.source === 'unstop' || (OTHER_SOURCES.some(([s]) => s === r.source) && !handEdited.has(r.id));
  if (closable && r.status !== 'completed' && r.deadline && r.deadline < today) {
    const status = statusFor(r, today);
    if (status !== r.status) patch.status = status;
  }
  if (end && end < cutoff) { if (redated.has(r.id)) kept++; else patch.archived = true; }
  if (!Object.keys(patch).length) continue;
  const { error } = await supa.from('competitions').update(patch).eq('id', r.id);
  if (error) { console.log(`housekeeping skipped ${r.id}: ${error.message}`); continue; }
  if (patch.status === 'completed') closed++;
  if (patch.archived) archived++;
}

// ── 4b. College tag ──────────────────────────────────
let college;
try {
  const res = await tagColleges(supa, fetchAllRows);
  college = res.skipped ? `skipped (${res.skipped})` : `${res.tagged} tagged${res.failed ? `, ${res.failed} failed` : ''}`;
} catch (e) { college = `skipped (${e?.message || e})`; } // the next full run tries again
console.log(`college tag: ${college}`);

// ── 5. queue error GC ────────────────────────────────
const { data: gcRows } = await supa.from('sync_requests')
  .delete()
  .eq('status', 'error')
  .lt('processed_at', new Date(Date.now() - 7 * 86400000).toISOString())
  .select('id');
const gcReqs = gcRows?.length || 0;

// ── 6. calendar file ─────────────────────────────────
// Read fresh, after the changes above. A missing bucket (the old database) or
// any storage trouble is logged and skipped; the run goes on.
let calendar;
try {
  const rows = await fetchAllRows(() => supa.from('competitions')
    .select('id, name, organizer, deadline, tags, archived, external_link').eq('archived', false).order('id'));
  const res = await publishCalendar(supa, rows, { today });
  calendar = res.action === 'skipped' ? `skipped (${res.reason})` : `${res.action}, ${res.events} deadlines`;
} catch (e) { calendar = `skipped (${e?.message || e})`; }
console.log(`calendar: ${calendar}`);

console.log(`Full sync done — queue:${queued} (${queueErr} err) · unstop added:${added} · updated:${updated} · unchanged:${unchanged} · ${sourceLines.join(' · ')} · closed:${closed} · archived:${archived} · kept after a date edit:${kept} · reqGC:${gcReqs} · calendar: ${calendar}`);
if (syncError) {
  console.error(`Unstop sync failed: ${syncError?.message || syncError}`);
  process.exit(1);
}
process.exit(0);
