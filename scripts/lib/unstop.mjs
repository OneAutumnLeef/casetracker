// Shared Unstop → Supabase logic for scripts/add-unstop.mjs (one link) and
// scripts/unstop-sync.mjs (bulk + queue). Runs locally and in GitHub Actions
// with the service-role key (see lib/supa.mjs).
import { classify } from './relevance.mjs';
import { withCollege } from './college.mjs';

// ── Unstop HTTP ──────────────────────────────────────
const UA = 'CaseTrackerSyncBot/3.0 (+https://github.com/)';
const SEARCH = 'https://unstop.com/api/public/opportunity/search-result';
const DETAIL = 'https://unstop.com/api/public/competition';
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

export class InvalidUnstopLinkError extends Error {}

// One slow or failed response shouldn't cost a whole run.
async function getWithRetry(url, tries = 3) {
  for (let i = 1; ; i++) {
    try {
      const res = await fetch(url, { headers: { Accept: 'application/json', 'User-Agent': UA }, signal: AbortSignal.timeout(25000) });
      if (res.ok || res.status === 404 || i === tries) return res;
    } catch (e) { if (i === tries) throw e; }
    await pause(1500 * i);
  }
}

// Everything open on Unstop right now, deduped by id. Reads the full list
// rather than searching for a word, because names like "Over The Wall" or
// "Brandstorm" match no sensible search. Pages shift while we read, so two
// narrower lists are added to catch anything that slipped between pages.
export async function fetchOpenListings() {
  const found = new Map();
  for (const query of [{ opportunity: 'competitions' }, { opportunity: 'hiring-challenges' }, { opportunity: 'competitions', searchTerm: 'case' }]) {
    for (let page = 1; page <= 30; page++) {
      const url = new URL(SEARCH);
      for (const [k, v] of Object.entries({ oppstatus: 'open', per_page: 100, page, ...query })) url.searchParams.set(k, String(v));
      const res = await getWithRetry(url);
      if (!res.ok) throw new Error(`Unstop search failed: ${res.status} ${res.statusText}`);
      const envelope = (await res.json())?.data ?? {};
      for (const raw of envelope.data ?? []) if (raw?.id && !found.has(raw.id)) found.set(raw.id, raw);
      if (!envelope.data?.length || page >= (Number(envelope.last_page) || page)) break;
      await pause(300);
    }
  }
  // Normally 700+. Far fewer means Unstop changed something: stop loudly (the
  // failed Action emails the owner) instead of quietly syncing nothing.
  if (found.size < 100) throw new Error(`Unstop returned only ${found.size} open listings; its API has probably changed.`);
  return [...found.values()];
}

export async function fetchDetail(key) {
  const res = await getWithRetry(`${DETAIL}/${encodeURIComponent(key)}?round_lang=1&getSaasFeatures=true`);
  if (res.status === 404) throw new InvalidUnstopLinkError('Unstop could not find that opportunity.');
  if (!res.ok) throw new Error(`Unstop detail failed: ${res.status} ${res.statusText}`);
  const body = await res.json();
  const raw = body?.data?.competition;
  if (!raw) throw new Error('Unexpected Unstop response shape.');
  return raw;
}

// Full slug (…-<id>) or /o/<code> short link, or a bare numeric id.
export function extractLookupKey(input) {
  const s = String(input || '').trim();
  if (/^\d+$/.test(s)) return s;
  let url;
  try { url = new URL(s); } catch { throw new InvalidUnstopLinkError('That is not a valid URL or numeric id.'); }
  if (!/(^|\.)unstop\.com$/i.test(url.hostname)) throw new InvalidUnstopLinkError('Link is not an unstop.com URL.');
  const segs = url.pathname.split('/').filter(Boolean);
  if (segs[segs.length - 1] === 'amp') segs.pop();
  if (segs[0] === 'o' && segs[1]) return segs[1];
  const m = segs[segs.length - 1]?.match(/-(\d+)$/);
  if (!m) throw new InvalidUnstopLinkError('Could not find an opportunity id in that link.');
  return m[1];
}

// True when the input is an Unstop link or bare opportunity id (→ unstop path);
// false routes to the generic web parser (scripts/lib/web.mjs).
export function isUnstopInput(input) {
  const s = String(input || '').trim();
  if (/^\d+$/.test(s)) return true;
  try { return /(^|\.)unstop\.com$/i.test(new URL(s).hostname); } catch { return false; }
}

// ── Normalize (canonical mapping → DB row) ───────────
const CDN = 'https://d8it4huxumps7.cloudfront.net';
export const stripHtml = (h) => String(h || '')
  .replace(/<[^>]*>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&')
  .replace(/&#?\w+;/g, ' ').replace(/\s+/g, ' ').trim();
// Calendar dates are Indian dates, wherever this runs (GitHub's machines are on UTC).
const IST = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' });
export const toIsoDate = (v) => {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : IST.format(d);
};
// "Closes 9 July, 00:00" means 8 July is the last day.
export const lastDay = (v) => {
  const d = v ? new Date(v) : null;
  return !d || Number.isNaN(d.getTime()) ? null : IST.format(new Date(d.getTime() - 30 * 60000));
};
export const isoToday = () => IST.format(new Date());
const absImg = (p) => { if (!p) return ''; const s = String(p); return /^https?:\/\//i.test(s) ? s : `${CDN}/${s.replace(/^\/+/, '')}`; };

// Infer theme tags from the title (Unstop's `filters` are eligibility, not themes).
const TAG_WORDS = [
  ['market', 'Marketing'], ['brand', 'Marketing'], ['financ', 'Finance'], ['invest', 'Finance'],
  ['stock', 'Finance'], ['analytic', 'Analytics'], ['data', 'Analytics'], ['product', 'Product'],
  ['operation', 'Operations'], ['supply', 'Operations'], ['consult', 'Consulting'], ['strateg', 'Strategy'],
];
export const tagsFromTitle = (title) => {
  const t = String(title || '').toLowerCase();
  const tags = [...new Set(TAG_WORDS.filter(([w]) => t.includes(w)).map(([, x]) => x))];
  return tags.length ? tags.slice(0, 4) : ['Strategy'];
};

// A win that can bring a pre-placement interview or offer. Unstop marks it per
// prize, as 0 or 1: prizes[].pre_placement_internship / pre_placement_opportunity
// (checked against the public listing, December 2026).
export const JOB_TAG = 'PPI/PPO';
export const offersJob = (raw) => (Array.isArray(raw?.prizes) ? raw.prizes : [])
  .some((p) => Number(p?.pre_placement_internship) > 0 || Number(p?.pre_placement_opportunity) > 0);

// The last date that matters: the competition's end if known, else its deadline.
// (Registration often closes months before a competition finishes.)
export const endDateOf = (row) => [row.deadline, ...(row.timeline || []).map((e) => e.date)].filter(Boolean).sort().pop() || null;
export const statusFor = (row, today = isoToday()) => {
  if (!row.deadline || row.deadline >= today) return 'open';
  return endDateOf(row) >= today ? 'ongoing' : 'completed';
};

// Returns a competitions-table row (snake_case), id = unstop_<id>.
// Accepts a search result or a detail record; only details carry round names.
export function normalizeToRow(raw) {
  const ends = lastDay(raw.end_date);
  const deadline = lastDay(raw.regnRequirements?.end_regn_dt) || ends;
  const min = Number(raw.regnRequirements?.min_team_size) || 0;
  const max = Number(raw.regnRequirements?.max_team_size) || 0;
  const total = (Array.isArray(raw.prizes) ? raw.prizes : []).reduce((s, p) => s + (Number(p?.cash) || Number(p?.amount) || 0), 0);
  const fee = Number(raw.regnRequirements?.fees) || 0;
  const rounds = (Array.isArray(raw.rounds) ? raw.rounds : [])
    .filter((r) => r && !r.is_hidden && !r.is_inactive)
    .map((r) => stripHtml(r.title || r.details?.[0]?.title).slice(0, 90))
    .filter((t) => t && !/duplicate|ignore|old round|\btest\b/i.test(t))
    .filter((t, i, all) => all.indexOf(t) === i)
    .slice(0, 8);
  const timeline = [
    ...(deadline ? [{ label: 'Registration closes', date: deadline, time: '', type: 'deadline' }] : []),
    ...rounds.map((label) => ({ label, type: /final/i.test(label) ? 'finale' : 'round' })),
    ...(ends && ends !== deadline ? [{ label: 'Competition ends', date: ends, time: '', type: 'event' }] : []),
  ];
  const row = {
    id: `unstop_${raw.id}`,
    unstop_id: String(raw.id),
    source: 'unstop',
    register_count: raw.registerCount ?? null,
    views_count: raw.viewsCount ?? null,
    name: raw.title || 'Untitled',
    organizer: raw.organisation?.name || '',
    description: stripHtml(raw.details).slice(0, 500),
    image_url: absImg(raw.banner_mobile?.image_url || raw.thumb || raw.organisation?.logoUrl2 || raw.organisation?.logoUrl),
    external_link: raw.public_url ? `https://unstop.com/${String(raw.public_url).replace(/^\/+/, '')}` : '',
    team_size_min: min,
    team_size: max,
    team_size_label: max ? (min && min !== max ? `${min}–${max}` : String(max)) : '',
    rounds: rounds.length,
    deadline,
    prize: total > 0 ? `₹${total.toLocaleString('en-IN')}` : '',
    reg_fee: fee > 0 ? `₹${fee.toLocaleString('en-IN')}` : 'Free',
    eligibility: Array.isArray(raw.filters) ? raw.filters.map((f) => f?.name).filter(Boolean).join(', ') : '',
    tags: withCollege([...(classify(raw)?.tags ?? tagsFromTitle(raw.title)), ...(offersJob(raw) ? [JOB_TAG] : [])], raw.organisation?.name),
    is_individual: max === 1,
    unconfirmed: false,
    archived: false,
    timeline,
  };
  row.status = statusFor(row);
  return row;
}

// ── Dedupe + diff-aware upsert ───────────────────────
export const VOLATILE = ['deadline', 'status', 'prize'];
// Counts creep up all day. Each write is pushed to every open tab, so only a
// real jump (10%, and at least 25) is worth sending on its own.
const countMoved = (now, before) => now != null && Math.abs(now - (before ?? 0)) >= Math.max(25, (before ?? 0) * 0.1);
const BOT_LABELS = new Set(['Registration / submission deadline', 'Registration closes', 'Competition ends']);
const linkId = (link) => String(link || '').match(/unstop\.com\/[^\s?#]*-(\d+)(?:[/?#]|$)/i)?.[1] || null;
const normName = (s) => String(s || '').trim().toLowerCase();

// Targeted dedupe lookup for one normalized row (queue drain / add-by-link):
// two small reads instead of the whole table. Name matching is
// case-insensitive to match indexExisting (ilike, with its wildcards escaped).
export async function fetchDedupeCandidates(supa, row) {
  const escaped = row.name.replace(/[\\%_]/g, (m) => '\\' + m);
  const [byId, byName] = await Promise.all([
    supa.from('competitions').select('*').eq('unstop_id', row.unstop_id),
    supa.from('competitions').select('*').ilike('name', escaped),
  ]);
  if (byId.error) throw new Error(byId.error.message);
  if (byName.error) throw new Error(byName.error.message);
  return [...byId.data, ...byName.data];
}

// Competitions whose tags a person has changed (the audit log keeps 180 days;
// the sync's own changes are not logged). Empty when there is no audit log yet.
export async function fetchHandTagged(supa) {
  const ids = new Set();
  try {
    for (let from = 0; ; from += 1000) {
      const { data, error } = await supa.from('audit_log').select('id, row_id')
        .eq('table_name', 'competitions').not('actor', 'is', null).contains('changed', ['tags'])
        .order('id').range(from, from + 999);
      if (error) throw error;
      data.forEach((r) => ids.add(r.row_id));
      if (data.length < 1000) break;
    }
  } catch (e) { console.log(`tag edits not checked: ${e?.message || e}`); }
  return ids;
}

// Index of already-tracked comps (seeded / manual / synced) for dedupe.
export function indexExisting(rows) {
  const byId = new Map();
  const byName = new Map();
  for (const r of rows) {
    const uid = r.unstop_id ? String(r.unstop_id) : linkId(r.external_link);
    if (uid && !byId.has(uid)) byId.set(uid, r);
    // Names only identify rows that have no Unstop id (typed in by hand): two
    // colleges can each run a "Case Quest", and those must stay separate.
    const nm = normName(r.name);
    if (nm && !uid && !byName.has(nm)) byName.set(nm, r);
  }
  return { byId, byName };
}
export const findExisting = (index, unstopId, name) =>
  index.byId.get(String(unstopId)) || index.byName.get(normName(name)) || null;

// Diff-aware volatile patch: null when nothing changed — keeps the bot from
// broadcasting no-op realtime events to every connected client.
function updatePatch(row, existing, handTagged) {
  const patch = {};
  for (const f of VOLATILE) {
    if (row[f] === '' || row[f] == null) continue;
    if (existing[f] !== row[f]) patch[f] = row[f];
  }
  // Dates we wrote ourselves may be corrected; a timeline someone edited is left alone.
  const ours = (existing.timeline || []).every((e) => BOT_LABELS.has(e.label) || (!e.date && ['round', 'finale'].includes(e.type)));
  if (existing.timeline && ours) {
    const dated = (t) => JSON.stringify(t.filter((e) => e.date).map((e) => [e.label, e.date]));
    const keepRounds = row.timeline.some((e) => !e.date) ? row.timeline
      : [...row.timeline.filter((e) => e.type === 'deadline'), ...existing.timeline.filter((e) => !e.date), ...row.timeline.filter((e) => e.type !== 'deadline')];
    if (dated(keepRounds) !== dated(existing.timeline)) patch.timeline = keepRounds;
  }
  // Tags are people's too. The sync only adds Flagship (in front) and PPI/PPO (at
  // the end), never drops or reorders one, and once a person has edited a
  // competition's tags it leaves them alone, so a tag someone removed stays removed.
  if (existing.tags && !handTagged?.has(existing.id)) {
    const add = ['Flagship', JOB_TAG].filter((t) => row.tags.includes(t) && !existing.tags.includes(t));
    if (add.length) patch.tags = [...add.filter((t) => t === 'Flagship'), ...existing.tags, ...add.filter((t) => t !== 'Flagship')];
  }
  if (!existing.unstop_id) patch.unstop_id = row.unstop_id;
  if (existing.source !== 'unstop') patch.source = 'unstop';
  // Reopened comp that was archived away: pull it back into the live set.
  if (existing.archived === true && row.deadline && row.deadline >= isoToday()) patch.archived = false;
  if (Object.keys(patch).length || countMoved(row.register_count, existing.register_count)) {
    if (row.register_count != null) patch.register_count = row.register_count;
    if (row.views_count != null) patch.views_count = row.views_count;
  }
  return Object.keys(patch).length ? patch : null;
}

// Upsert one normalized row. Mutates `index` so repeats within one run dedupe.
// Returns { action: 'added'|'updated'|'unchanged', id, name }.
export async function upsertComp(supa, index, row) {
  const existing = findExisting(index, row.unstop_id, row.name);
  if (existing) {
    const patch = updatePatch(row, existing, index.handTagged);
    if (!patch) return { action: 'unchanged', id: existing.id, name: existing.name || row.name };
    const { error } = await supa.from('competitions').update(patch).eq('id', existing.id);
    if (error) throw new Error(error.message);
    Object.assign(existing, patch);
    return { action: 'updated', id: existing.id, name: existing.name || row.name };
  }
  const { error } = await supa.from('competitions').upsert(row, { onConflict: 'id', ignoreDuplicates: false });
  if (error) throw new Error(error.message);
  index.byId.set(row.unstop_id, row);
  return { action: 'added', id: row.id, name: row.name };
}
