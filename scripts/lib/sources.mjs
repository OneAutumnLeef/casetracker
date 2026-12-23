// What the extra competition sources (InsideIIM, GradPartners) share: polite
// fetching, the competitions row they produce, the cross-source dedupe and the
// diff-aware write. Unstop keeps its own code in lib/unstop.mjs and runs first.
//
// The rules, in order:
//   • A source only ever writes rows of its own `source`, keyed by its own id.
//   • The same competition already listed by another source (Unstop, the other
//     site, a hand-made row, an "Add any link" row) is left alone and nothing is
//     added. Unstop runs first, so its rows (with registration counts) win.
//   • A row a person has edited or deleted (the audit log, 180 days) is never
//     touched again: no update, no closing, no re-adding.
import { stripHtml, statusFor, isoToday, lastDay, JOB_TAG } from './unstop.mjs';
import { withCollege } from './college.mjs';

// ── HTTP ─────────────────────────────────────────────
export const UA = 'CaseTrackerSyncBot/3.0 (+https://github.com/)';
export const pause = (ms) => new Promise((r) => setTimeout(r, ms));

// GET with the bot's User-Agent, a timeout, and two retries with a pause.
export async function politeGet(url, accept, tries = 3) {
  for (let i = 1; ; i++) {
    try {
      const res = await fetch(url, { headers: { Accept: accept, 'User-Agent': UA }, signal: AbortSignal.timeout(25000), redirect: 'follow' });
      if (res.ok) return res;
      if (i === tries || res.status === 404 || res.status === 403) throw new Error(`${new URL(url).hostname} answered ${res.status} ${res.statusText}`);
    } catch (e) {
      if (i === tries || /answered (403|404)/.test(e?.message)) throw e;
    }
    await pause(2000 * i);
  }
}

// ── Row ──────────────────────────────────────────────
const IST_TIME = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
// A deadline at 23:59 needs no time; anything else is shown. Just after
// midnight counts as the day before (lastDay()), so it shows no time either.
const timeOf = (ms) => {
  if (!Number.isFinite(ms)) return '';
  const t = IST_TIME.format(new Date(ms));
  return t === '23:59' || t < '00:30' ? '' : t;
};
export const PPI_TEXT = /\bpp[io]s?\b|pre[- ]placement/i;

// A competitions row in the same shape lib/unstop.mjs normalizeToRow() writes.
// These come from the sites' own structured records, so they are confirmed.
export function buildSourceRow({
  id, source, name, organizer = '', description = '', image = '', link = '', closesAt,
  endsOn = null, prize = '', regFee = '', eligibility = '', teamMin = 0, teamMax = 0,
  tags = [], count = null, views = null, today = isoToday(),
}) {
  const deadline = Number.isFinite(closesAt) ? lastDay(new Date(closesAt).toISOString()) : null;
  const min = Number(teamMin) || 0;
  const max = Number(teamMax) || 0;
  const timeline = [
    ...(deadline ? [{ label: 'Registration closes', date: deadline, time: timeOf(closesAt), type: 'deadline' }] : []),
    ...(endsOn && deadline && endsOn > deadline ? [{ label: 'Competition ends', date: endsOn, time: '', type: 'event' }] : []),
  ];
  const row = {
    id,
    source,
    register_count: Number.isFinite(Number(count)) && count !== null ? Number(count) : null,
    views_count: Number.isFinite(Number(views)) && views !== null ? Number(views) : null,
    name: String(name || 'Untitled').trim().slice(0, 200),
    organizer: String(organizer || '').trim().slice(0, 200),
    description: stripHtml(description).slice(0, 500),
    image_url: image || '',
    external_link: link,
    team_size_min: min,
    team_size: max,
    team_size_label: max ? (min && min !== max ? `${min}–${max}` : String(max)) : '',
    rounds: 0,
    deadline,
    prize: prize || '',
    reg_fee: regFee || '',
    eligibility: stripHtml(eligibility).slice(0, 300),
    tags: withCollege(tags, organizer),
    is_individual: max === 1,
    unconfirmed: false,
    archived: false,
    timeline,
  };
  row.status = statusFor(row, today);
  return row;
}

// ── Same competition, another source? ────────────────
// "Godrej Properties Summersault Challenge 3.0" (Unstop) and "Summersault
// Challenge 3.0 | Sales Track (Finals)" (GradPartners) are one competition;
// "Case Quest 2026" by two colleges, or last year's season, are not.
const words = (text) => String(text ?? '')
  .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase()
  .replace(/['’‘`´]s\b/g, '')
  .replace(/['’‘`´]/g, '')
  .replace(/&/g, ' and ')
  .replace(/\b[a-z](?:\.[a-z])+\b\.?/g, (m) => m.replace(/\./g, '')) // L.I.M.E. → lime
  .replace(/[^a-z0-9]+/g, ' ')
  .split(' ')
  .filter(Boolean);
const EDITION = new Set(['season', 'edition', 'chapter', 'version', 'vol', 'volume', 'track', 'the', 'a', 'an', 'of', 'and', 'by', 'for', 'in', 'at', 'presents', 'presented', 'powered']);
const ROMAN = /^(?=[ivx])x{0,3}(ix|iv|v?i{0,3})$/;
// Words of a company name that say nothing about which company it is.
// Schools too: every IIM shares 'iim', so 'calcutta' is what tells them apart.
const ORG_FILLER = new Set(['iim', 'iit', 'nit', 'iiit', 'institute', 'management', 'school', 'business', 'college', 'university', 'faculty', 'studies', 'department', 'club', 'cell', 'society', 'committee', 'limited', 'ltd', 'pvt', 'private', 'india', 'indian', 'group', 'company', 'co', 'corporation', 'corp', 'inc', 'llp', 'plc', 'technologies', 'technology', 'tech', 'solutions', 'services', 'industries', 'laboratories', 'labs', 'the', 'of', 'and', 'dr', 'mr', 'ms', 'global', 'international', 'enterprises', 'holdings', 'ventures', 'consumer', 'products', 'bank', 'capital', 'finance', 'financial']);
// Words too common in competition names to tell two of them apart.
const GENERIC = new Set(['case', 'competition', 'challenge', 'contest', 'quiz', 'business', 'strategy', 'finance', 'marketing', 'innovation', 'ideathon', 'hackathon', 'league', 'championship', 'summit', 'fest', 'round', 'national', 'campus', 'school', 'mba', 'management', 'student', 'students', 'awards', 'award', 'program', 'programme', 'series', 'cup', 'open', 'india', 'annual', 'year', 'first', 'second', 'final', 'finals', 'online']);

// A name's words without years, edition numbers ("3.0", "Season 11", "8th
// edition", "2k26", "IV") or filler.
export function nameWords(name) {
  const t = words(name);
  return t.filter((w, i) => {
    if (/^\d+$/.test(w) || /^\d+(st|nd|rd|th)$/.test(w) || /^\d+k\d+$/.test(w) || /^[sv]\d+$/.test(w)) return false;
    if (EDITION.has(w)) return false;
    if (ROMAN.test(w) && (i === t.length - 1 || ['season', 'edition', 'chapter'].includes(t[i - 1]))) return false;
    return true;
  });
}
const orgWords = (org) => words(org).filter((w) => w.length > 1 && !ORG_FILLER.has(w) && !/^\d+$/.test(w));
export const normalizedName = (name) => nameWords(name).join(' ');

const sameOrganizer = (a, b) => {
  const oa = orgWords(a.organizer), ob = orgWords(b.organizer);
  const na = new Set(words(a.name)), nb = new Set(words(b.name));
  return oa.some((w) => ob.includes(w)) || oa.some((w) => nb.has(w)) || ob.some((w) => na.has(w));
};
const DAYS = (x, y) => Math.abs(Date.parse(`${x}T00:00:00Z`) - Date.parse(`${y}T00:00:00Z`)) / 86400000;
export const TWIN_DAYS = 5;

// Is `existing` the competition `row` describes? Organizer, name and dates must
// all agree; any doubt keeps them apart (a second row beats a lost one).
export function sameCompetition(row, existing) {
  if (!row?.name || !existing?.name) return false;
  if (!sameOrganizer(row, existing)) return false;
  // The organizer's own words are dropped from both names: "Axis Bank MOVES
  // 2026" and "Moves 2026" by Axis Bank are both "moves".
  const org = new Set([...orgWords(row.organizer), ...orgWords(existing.organizer)]);
  const a = nameWords(row.name).filter((w) => !org.has(w));
  const b = nameWords(existing.name).filter((w) => !org.has(w));
  const sa = new Set(a), sb = new Set(b);
  const equal = sa.size === sb.size && [...sa].every((w) => sb.has(w));
  const [small, big] = sa.size <= sb.size ? [sa, sb] : [sb, sa];
  // One name may add a track or campus ("| Management Track", "- IIM
  // Calcutta"), if what they share names the competition, not just "case
  // challenge".
  const within = small.size > 0 && [...small].every((w) => big.has(w)) && [...small].some((w) => w.length >= 4 && !GENERIC.has(w));
  if (!equal && !within) return false;
  if (row.deadline && existing.deadline) return DAYS(row.deadline, existing.deadline) <= TWIN_DAYS;
  // Typed in without a date: only an exact name on a live row counts.
  return equal && sa.size > 0 && !existing.archived;
}

const cleanLink = (u) => {
  try {
    const x = new URL(String(u || '').trim());
    return `${x.hostname.replace(/^www\./i, '').toLowerCase()}${x.pathname.replace(/\/+$/, '')}`.toLowerCase();
  } catch { return ''; }
};

// ── Plan (pure, tested) ──────────────────────────────
// Diff-aware patch for a row this source wrote earlier: null when nothing
// changed. Like lib/unstop.mjs, counts are only sent on a real jump, a timeline
// is only replaced while it is the bot's own, and tags only gain Flagship/PPI.
const BOT_LABELS = new Set(['Registration closes', 'Competition ends', 'Registration / submission deadline']);
const countMoved = (now, before) => now != null && Math.abs(now - (before ?? 0)) >= Math.max(25, (before ?? 0) * 0.1);
export function sourcePatch(row, existing) {
  const patch = {};
  for (const f of ['deadline', 'status', 'prize']) {
    if (row[f] === '' || row[f] == null) continue;
    if (existing[f] !== row[f]) patch[f] = row[f];
  }
  const ours = (existing.timeline || []).every((e) => BOT_LABELS.has(e.label));
  const dated = (t) => JSON.stringify((t || []).map((e) => [e.label, e.date, e.time || '']));
  if (ours && dated(row.timeline) !== dated(existing.timeline)) patch.timeline = row.timeline;
  if (existing.tags) {
    const add = ['Flagship', JOB_TAG].filter((t) => row.tags.includes(t) && !existing.tags.includes(t));
    if (add.length) patch.tags = [...add.filter((t) => t === 'Flagship'), ...existing.tags, ...add.filter((t) => t !== 'Flagship')];
  }
  if (existing.archived === true && row.deadline && row.deadline >= isoToday()) patch.archived = false;
  const counts = countMoved(row.register_count, existing.register_count) || countMoved(row.views_count, existing.views_count);
  if (Object.keys(patch).length || counts) {
    if (row.register_count != null) patch.register_count = row.register_count;
    if (row.views_count != null) patch.views_count = row.views_count;
  }
  return Object.keys(patch).length ? patch : null;
}

// What to do with one row of `source`, given every competition already in the
// database (`pool`) and the ids people have edited or deleted (`handEdited`).
// → { action: 'add' | 'update' | 'unchanged' | 'twin' | 'protected', existing?, patch? }
export function planRow(row, pool, handEdited = new Set()) {
  if (handEdited.has(row.id)) return { action: 'protected', existing: pool.find((r) => r.id === row.id) || null };
  const own = pool.find((r) => r.id === row.id);
  if (own) {
    // Same id, other source (only if someone changed it): not ours to write.
    if (own.source !== row.source) return { action: 'twin', existing: own };
    const patch = sourcePatch(row, own);
    return patch ? { action: 'update', existing: own, patch } : { action: 'unchanged', existing: own };
  }
  const link = cleanLink(row.external_link);
  const twin = pool.find((r) => r.source !== row.source && ((link && cleanLink(r.external_link) === link) || sameCompetition(row, r)));
  if (twin) return { action: 'twin', existing: twin };
  return { action: 'add' };
}

// ── Write ────────────────────────────────────────────
// Competitions people edited or deleted, among ids starting with `prefixes`
// (the audit log keeps 180 days; the bot's own changes have no actor). Empty
// when there is no audit log (databases from before December 2026).
export async function fetchHandEdited(supa, prefixes) {
  const ids = new Set();
  try {
    for (const prefix of prefixes) {
      for (let from = 0; ; from += 1000) {
        const { data, error } = await supa.from('audit_log').select('id, row_id')
          .eq('table_name', 'competitions').not('actor', 'is', null).like('row_id', `${prefix}%`)
          .order('id').range(from, from + 999);
        if (error) throw error;
        data.forEach((r) => ids.add(r.row_id));
        if (data.length < 1000) break;
      }
    }
  } catch (e) { console.log(`hand edits not checked: ${e?.message || e}`); }
  return ids;
}

// Writes one source's rows. `pool` is every competition row (it gains the rows
// added here, so the next source sees them). Never throws: a failed write is
// logged and counted, and the run goes on.
export async function syncSourceRows(supa, source, rows, pool, handEdited) {
  const counts = { added: 0, updated: 0, unchanged: 0, twins: 0, protected: 0, errors: 0 };
  for (const row of rows) {
    const plan = planRow(row, pool, handEdited);
    try {
      if (plan.action === 'add') {
        // DO NOTHING on a clash: a row with this id is never overwritten.
        const { error } = await supa.from('competitions').upsert(row, { onConflict: 'id', ignoreDuplicates: true });
        if (error) throw new Error(error.message);
        pool.push(row);
        counts.added++;
        console.log(`${source}: added ${row.name} (${row.organizer}), closes ${row.deadline}`);
      } else if (plan.action === 'update') {
        const { error } = await supa.from('competitions').update(plan.patch).eq('id', plan.existing.id).eq('source', source);
        if (error) throw new Error(error.message);
        Object.assign(plan.existing, plan.patch);
        counts.updated++;
      } else if (plan.action === 'twin') {
        counts.twins++;
        console.log(`${source}: ${row.name} is already listed as ${plan.existing.id} (${plan.existing.source || 'added by hand'})`);
      } else counts[plan.action === 'protected' ? 'protected' : 'unchanged']++;
      // Our row, and since then another source listed it too: tell the admin.
      if (plan.action === 'update' || plan.action === 'unchanged') {
        const other = pool.find((r) => r.source !== source && r.id !== row.id && sameCompetition(row, r));
        if (other) console.log(`${source}: note: ${row.id} and ${other.id} look like the same competition`);
      }
    } catch (e) {
      counts.errors++;
      console.log(`${source}: could not save ${row.name}: ${e?.message || e}`);
    }
  }
  return counts;
}

// Fetch → filter → write for one source, inside a fence: whatever goes wrong
// is logged and counted, never thrown, so the other sources and the workflow
// carry on. `fetchRows()` → { seen, kept: [rows], dropped, warnings }.
export async function runSource(supa, source, fetchRows, pool, handEdited) {
  const summary = { seen: 0, kept: 0, added: 0, updated: 0, unchanged: 0, twins: 0, protected: 0, errors: 0 };
  try {
    const got = await fetchRows();
    for (const w of got.warnings || []) console.log(`${source}: warning: ${w}`);
    summary.seen = got.seen;
    summary.kept = got.kept.length;
    Object.assign(summary, await syncSourceRows(supa, source, got.kept, pool, handEdited), { seen: got.seen, kept: got.kept.length });
  } catch (e) {
    summary.errors++;
    console.error(`${source}: sync failed: ${e?.message || e}`);
  }
  return summary;
}

export const describeSummary = (source, s) =>
  `${source}: ${s.seen} seen, ${s.kept} kept, ${s.added} added, ${s.updated} updated, ${s.twins} already listed, ${s.protected} edited by hand, ${s.errors} errors`;
