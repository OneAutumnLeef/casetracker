// Shared Unstop → Supabase logic for scripts/add-unstop.mjs (one link) and
// scripts/unstop-sync.mjs (bulk + queue). Runs locally and in GitHub Actions
// with the service-role key (see lib/supa.mjs).
import { isoDate } from './supa.mjs';

// ── Unstop HTTP ──────────────────────────────────────
const UA = 'CaseTrackerSyncBot/3.0 (+https://github.com/)';
const SEARCH = 'https://unstop.com/api/public/opportunity/search-result';
const DETAIL = 'https://unstop.com/api/public/competition';
export const PAGE_SIZE = 15;
export const MAX_PAGES = 50;
export const ALLOWED_SUBTYPES = new Set(['case_competition']);

export class InvalidUnstopLinkError extends Error {}

export async function fetchSearchPage(page) {
  const url = new URL(SEARCH);
  const params = {
    opportunity: 'competitions', searchTerm: 'case', oppstatus: 'open',
    usertype: 'students', domain: '1', sortBy: '', orderBy: '', filter_condition: '',
    page: String(page), per_page: String(PAGE_SIZE),
  };
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const res = await fetch(url, { headers: { Accept: 'application/json', 'User-Agent': UA } });
  if (!res.ok) throw new Error(`Unstop search failed: ${res.status} ${res.statusText}`);
  return res.json();
}

export async function fetchDetail(key) {
  const res = await fetch(`${DETAIL}/${encodeURIComponent(key)}?round_lang=1&getSaasFeatures=true`, {
    headers: { Accept: 'application/json', 'User-Agent': UA },
  });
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
export const toIsoDate = (v) => {
  if (!v) return null;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return null;
  return isoDate(d);
};
export const isoToday = () => isoDate(new Date());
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

// Returns a competitions-table row (snake_case), id = unstop_<id>.
export function normalizeToRow(raw) {
  const deadline = toIsoDate(raw.end_date || raw.regnRequirements?.end_regn_dt);
  const min = Number(raw.regnRequirements?.min_team_size) || 0;
  const max = Number(raw.regnRequirements?.max_team_size) || 0;
  const total = (raw.prizes || []).reduce((s, p) => s + (Number(p?.cash) || Number(p?.amount) || 0), 0);
  const fee = Number(raw.regnRequirements?.fees) || 0;
  return {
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
    rounds: Array.isArray(raw.rounds) ? raw.rounds.length : 0,
    deadline,
    prize: total > 0 ? `₹${total.toLocaleString('en-IN')}` : '',
    reg_fee: fee > 0 ? `₹${fee.toLocaleString('en-IN')}` : 'Free',
    eligibility: Array.isArray(raw.filters) ? raw.filters.map((f) => f?.name).filter(Boolean).join(', ') : '',
    tags: tagsFromTitle(raw.title),
    status: deadline && deadline < isoToday() ? 'completed' : 'open',
    is_individual: max === 1,
    unconfirmed: false,
    archived: false,
    timeline: deadline
      ? [{ label: 'Registration / submission deadline', date: deadline, time: '', type: 'deadline' }]
      : [],
  };
}

// ── Dedupe + diff-aware upsert ───────────────────────
export const VOLATILE = ['deadline', 'status', 'prize', 'register_count', 'views_count'];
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

// Index of already-tracked comps (seeded / manual / synced) for dedupe.
export function indexExisting(rows) {
  const byId = new Map();
  const byName = new Map();
  for (const r of rows) {
    const uid = r.unstop_id ? String(r.unstop_id) : linkId(r.external_link);
    if (uid && !byId.has(uid)) byId.set(uid, r);
    const nm = normName(r.name);
    if (nm && !byName.has(nm)) byName.set(nm, r);
  }
  return { byId, byName };
}
export const findExisting = (index, unstopId, name) =>
  index.byId.get(String(unstopId)) || index.byName.get(normName(name)) || null;

// Diff-aware volatile patch: null when nothing changed — keeps the bot from
// broadcasting no-op realtime events to every connected client.
function updatePatch(row, existing) {
  const patch = {};
  for (const f of VOLATILE) {
    if (row[f] === '' || row[f] == null) continue;
    if (existing[f] !== row[f]) patch[f] = row[f];
  }
  if (!existing.unstop_id) patch.unstop_id = row.unstop_id;
  if (existing.source !== 'unstop') patch.source = 'unstop';
  // Reopened comp that was archived away: pull it back into the live set.
  if (existing.archived === true && row.deadline && row.deadline >= isoToday()) patch.archived = false;
  return Object.keys(patch).length ? patch : null;
}

// Upsert one normalized row. Mutates `index` so repeats within one run dedupe.
// Returns { action: 'added'|'updated'|'unchanged', id, name }.
export async function upsertComp(supa, index, row) {
  const existing = findExisting(index, row.unstop_id, row.name);
  if (existing) {
    const patch = updatePatch(row, existing);
    if (!patch) return { action: 'unchanged', id: existing.id, name: existing.name || row.name };
    const { error } = await supa.from('competitions').update(patch).eq('id', existing.id);
    if (error) throw new Error(error.message);
    Object.assign(existing, patch);
    return { action: 'updated', id: existing.id, name: existing.name || row.name };
  }
  const { error } = await supa.from('competitions').upsert(row, { onConflict: 'id', ignoreDuplicates: false });
  if (error) throw new Error(error.message);
  index.byId.set(row.unstop_id, row);
  index.byName.set(normName(row.name), row);
  return { action: 'added', id: row.id, name: row.name };
}
