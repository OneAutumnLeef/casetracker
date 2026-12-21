// InsideIIM's competitions, read from its public listing page.
//
// https://insideiim.com/competitions is a Next.js page. The server puts the
// first page of the list in the HTML as React Server Component data
// (self.__next_f.push([1, "…"]) chunks), under
//   initialData.getFilteredCompetitions = { total, page, lastPage, length, data: [...] }
// Only page 1 (20 records) is ever in the HTML: "?page=2" returns the same
// page, and the site fetches later pages in the browser from its GraphQL API,
// which robots.txt closes to bots (/api/, /graphql). So one request per run,
// and nothing else. The list is sorted "closing soon", so open competitions
// come first; a warning is logged if all 20 are open (more may be hidden).
//
// Record fields used: _id, slug, title, description (HTML), registrationEnd,
// noOfParticipants, rewards (HTML[]), externalLink, type, eligibility (HTML),
// status, teamSize {type STRICT|MAX|SOLO, size}, featuredImage, cardImage,
// organization {name}, categories [{slug}], campuses [{campus {name}}].
//   type        ONAPP: run on InsideIIM's own platform (insidekampus.com);
//               EXTERNAL: an InsideIIM landing page for an outside programme.
//   status      ACTIVE on every published record, open or closed, so it says
//               nothing about registration: registrationEnd does.
//   categories  only EXTERNAL records have them: "competitions" or e.g.
//               "mba-internship-prep" (bootcamps and pre-MBA programmes).
//   campuses    empty = open to all; otherwise only these campuses may enter
//               (Reckitt DARE has one record per campus).
// Long text fields may be "$<hex>" references to separate text chunks; they
// are resolved, and left empty if that fails.
import { stripHtml, JOB_TAG, toIsoDate } from './unstop.mjs';
import { extractPrize } from './web.mjs';
import { judgeListing } from './relevance.mjs';
import { buildSourceRow, politeGet, PPI_TEXT } from './sources.mjs';

export const SOURCE = 'insideiim';
export const LIST_URL = 'https://insideiim.com/competitions';

// ── RSC payload ──────────────────────────────────────
// The text the page streams to React, in order. Each push is a JS array
// literal that is also valid JSON; [1, "…"] ones carry the data.
export function flightOf(html) {
  let text = '';
  let n = 0;
  for (const m of String(html).matchAll(/self\.__next_f\.push\((\[[\s\S]*?\])\)\s*<\/script>/g)) {
    let arr;
    try { arr = JSON.parse(m[1]); } catch { continue; }
    if (arr[0] === 1 && typeof arr[1] === 'string') { text += arr[1]; n++; }
  }
  return { text, chunks: n };
}

// Text rows of the stream ("<hex id>:T<hex byte length>,<text>") by id, read
// in order because a text row has no line end.
export function textRows(flight) {
  const buf = Buffer.from(flight, 'utf8');
  const rows = new Map();
  let i = 0;
  while (i < buf.length) {
    let j = i;
    while (j < buf.length && /[0-9a-f]/.test(String.fromCharCode(buf[j]))) j++;
    if (j === i || buf[j] !== 0x3a /* : */) { // not a row start: skip to the next line
      const nl = buf.indexOf(0x0a, i);
      if (nl < 0) break;
      i = nl + 1;
      continue;
    }
    const id = buf.toString('latin1', i, j);
    if (buf[j + 1] === 0x54 /* T */) {
      const comma = buf.indexOf(0x2c, j + 2);
      const len = parseInt(buf.toString('latin1', j + 2, comma), 16);
      if (comma < 0 || !Number.isFinite(len)) break;
      rows.set(id, buf.toString('utf8', comma + 1, comma + 1 + len));
      i = comma + 1 + len;
    } else {
      const nl = buf.indexOf(0x0a, j);
      if (nl < 0) break;
      i = nl + 1;
    }
  }
  return rows;
}

// The JSON object that starts at `start`, read by matching braces outside strings.
function objectAt(text, start) {
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true;
    else if (c === '{' || c === '[') depth++;
    else if (c === '}' || c === ']') { depth--; if (depth === 0) return JSON.parse(text.slice(start, i + 1)); }
  }
  throw new Error('the list data is cut off');
}

// html → { total, page, lastPage, records, text(ref) }. Throws a clear error
// when the page no longer looks the way this code expects.
export function parseListPage(html) {
  const { text, chunks } = flightOf(html);
  if (!chunks) throw new Error('InsideIIM page has no Next.js data (self.__next_f) any more: the site changed, update scripts/lib/insideiim.mjs');
  const key = '"getFilteredCompetitions":';
  let list = null;
  for (let at = text.indexOf(key); at >= 0 && !list; at = text.indexOf(key, at + 1)) {
    const start = text.indexOf('{', at + key.length);
    if (start < 0 || start > at + key.length + 2) continue;
    try {
      const o = objectAt(text, start);
      if (Array.isArray(o?.data)) list = o;
    } catch { /* try the next one */ }
  }
  if (!list) throw new Error('InsideIIM page has no getFilteredCompetitions list any more: the site changed, update scripts/lib/insideiim.mjs');
  const bad = list.data.filter((c) => !c || typeof c.title !== 'string' || !(c.slug || c._id) || !('registrationEnd' in c));
  if (bad.length) throw new Error(`InsideIIM records changed shape (${bad.length} of ${list.data.length} lack title, slug or registrationEnd): update scripts/lib/insideiim.mjs`);
  let rows = null;
  const ref = (v) => {
    if (typeof v !== 'string' || !/^\$[0-9a-f]+$/.test(v)) return v ?? '';
    rows ??= textRows(text);
    return rows.get(v.slice(1)) ?? '';
  };
  return { total: Number(list.total) || list.data.length, page: Number(list.page) || 1, lastPage: Number(list.lastPage) || 1, records: list.data, ref };
}

// ── Record → listing (for the filter) and row ────────
// Where the site itself sends people: the outside page for EXTERNAL records,
// else the competition on insidekampus.com (InsideIIM's competition platform).
export const linkOf = (c) => (String(c.externalLink || '').trim() || `https://insidekampus.com/competitions/${c.slug}`);
const campusNames = (c) => (Array.isArray(c.campuses) ? c.campuses : []).map((x) => x?.campus?.name || x?.name || '').filter(Boolean);
const closesAtOf = (c) => { const t = Date.parse(c.registrationEnd); return Number.isFinite(t) ? t : NaN; };

export function toListing(c, ref = (v) => v ?? '') {
  const cats = (Array.isArray(c.categories) ? c.categories : []).map((x) => String(x?.slug || x?.name || '').toLowerCase()).filter(Boolean);
  return {
    title: c.title,
    organizer: c.organization?.name || '',
    description: stripHtml(ref(c.description)),
    audience: stripHtml(ref(c.eligibility)),
    campuses: campusNames(c),
    count: Number(c.noOfParticipants) || 0,
    closesAt: closesAtOf(c),
    // EXTERNAL records are filed under a category; only "competitions" counts.
    category: cats.length ? cats.some((s) => /competition/.test(s)) : undefined,
    rewards: stripHtml((Array.isArray(c.rewards) ? c.rewards : [c.rewards]).map(ref).join(' ')),
  };
}

const TEAM = (t) => {
  const size = Number(t?.size) || 0;
  if (String(t?.type).toUpperCase() === 'SOLO') return [1, 1];
  if (String(t?.type).toUpperCase() === 'MAX') return [size ? 1 : 0, size];
  return [size, size]; // STRICT
};

export function normalizeInsideiim(c, hit, ref = (v) => v ?? '', now = Date.now()) {
  const x = toListing(c, ref);
  const [teamMin, teamMax] = TEAM(c.teamSize);
  const campuses = x.campuses;
  return buildSourceRow({
    id: `${SOURCE}_${c._id || c.slug}`,
    source: SOURCE,
    name: c.title,
    organizer: x.organizer,
    description: x.description,
    image: c.featuredImage?.url || c.cardImage?.url || c.organization?.featuredImage || '',
    link: linkOf(c),
    closesAt: x.closesAt,
    // Only money called a prize: "a course valued at ₹17,700" is not one.
    prize: /prize|cash|pool/i.test(x.rewards) ? extractPrize(x.rewards) : '',
    eligibility: [campuses.length ? `Only ${campuses.length === 1 ? campuses[0] : `${campuses.length} campuses incl. IIM Calcutta`}.` : '', x.audience].filter(Boolean).join(' '),
    teamMin,
    teamMax,
    tags: [...hit.tags, ...(PPI_TEXT.test(x.rewards) ? [JOB_TAG] : [])],
    count: c.noOfParticipants ?? null,
    today: toIsoDate(now),
  });
}

// Every record on the page, judged. → { seen, kept: [rows], dropped: [{ record, reason }], warnings }
export function judgePage(page, now = Date.now()) {
  const kept = [], dropped = [], warnings = [];
  for (const c of page.records) {
    const { hit, reason } = judgeListing(toListing(c, page.ref), now);
    if (hit) kept.push(normalizeInsideiim(c, hit, page.ref, now));
    else dropped.push({ record: c, reason });
  }
  const open = page.records.filter((c) => closesAtOf(c) > now).length;
  if (page.records.length && open === page.records.length && page.lastPage > 1) {
    warnings.push(`all ${open} records on page 1 are open; ${page.total - open} more are only reachable through InsideIIM's API, which this bot does not use`);
  }
  return { seen: page.records.length, kept, dropped, warnings };
}

export async function fetchInsideiim(now = Date.now()) {
  const res = await politeGet(LIST_URL, 'text/html,application/xhtml+xml');
  return judgePage(parseListPage(await res.text()), now);
}
