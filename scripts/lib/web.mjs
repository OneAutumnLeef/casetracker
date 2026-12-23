// Generic "any link" → Supabase logic for the in-app "Add any link" button
// and scripts/add-link.mjs. The browser can't fetch cross-origin, so — like
// the Unstop flow — links are queued and processed here (in the GitHub Action
// or locally) with the service-role key.
//
// Two layers, in order of reliability:
//   1. Site adapters (ADAPTERS) — hand-written per-site extractors that hit a
//      site's own API. Rock-solid where they exist. insidekampus is the first.
//   2. Generic metadata parser — fetch the HTML and read schema.org JSON-LD
//      (Event) and OpenGraph tags. Works on server-rendered / SEO-friendly
//      pages; deliberately BAILS on client-rendered SPAs rather than saving a
//      site's generic homepage OG defaults as if they were the competition.
//
// Everything produced here is flagged `unconfirmed: true` — generic scraping
// is best-effort, so a human confirms/completes it via the app's edit form.
import { createHash } from 'node:crypto';
import { stripHtml, toIsoDate, isoToday, tagsFromTitle } from './unstop.mjs';
import { withCollege } from './college.mjs';

const UA = 'CaseTrackerSyncBot/3.0 (+https://github.com/)';

// Thrown for links we can't (or won't) parse — Google Forms, SPAs whose data
// isn't in the HTML, blocked/empty pages. Message is surfaced to the user.
export class UnsupportedLinkError extends Error {}

// ── Shared helpers ───────────────────────────────────
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./i, '').toLowerCase(); } catch { return ''; } };
const pathOf = (u) => { try { return new URL(u).pathname.replace(/\/+$/, '') || '/'; } catch { return ''; } };
const slugOf = (u) => { const s = pathOf(u).split('/').filter(Boolean); return s[s.length - 1] || ''; };

// Largest money amount in a blob of text/HTML → a display string in the same
// currency. Handles Indian grouping (₹5,00,000) and $/USD. Prizes are usually
// quoted as "1st place ₹X" — the headline figure is the max, not the sum.
export function extractPrize(text) {
  const s = String(text || '');
  let best = 0, cur = '₹';
  const scan = (re, symbol) => {
    for (const m of s.matchAll(re)) {
      const n = Number(String(m[1]).replace(/,/g, ''));
      if (Number.isFinite(n) && n > best) { best = n; cur = symbol; }
    }
  };
  scan(/₹\s?([\d,]+(?:\.\d+)?)/g, '₹');
  scan(/(?:INR|Rs\.?)\s?([\d,]+(?:\.\d+)?)/gi, '₹');
  scan(/\$\s?([\d,]+(?:\.\d+)?)/g, '$');
  scan(/USD\s?([\d,]+(?:\.\d+)?)/gi, '$');
  if (best <= 0) return '';
  return cur === '₹' ? `₹${best.toLocaleString('en-IN')}` : `$${best.toLocaleString('en-US')}`;
}

// Assemble a competitions-table row from extracted fields. Callers supply what
// they parsed; this fills defaults, derives status/team label/timeline.
function buildRow({ id, source, url, name, organizer = '', description = '', image = '',
  deadline = null, prize = '', teamMin = 0, teamMax = 0, eligibility = '', tags }) {
  const min = Number(teamMin) || 0;
  const max = Number(teamMax) || 0;
  return {
    id,
    source,
    name: name || 'Untitled competition',
    organizer,
    description: stripHtml(description).slice(0, 500),
    image_url: image || '',
    external_link: url,
    team_size_min: min,
    team_size: max,
    team_size_label: max ? (min && min !== max ? `${min}–${max}` : String(max)) : '',
    rounds: 0,
    deadline,
    prize: prize || '',
    reg_fee: '',
    eligibility: stripHtml(eligibility).slice(0, 300),
    tags: withCollege(tags?.length ? tags.slice(0, 4) : tagsFromTitle(name), organizer),
    status: deadline && deadline < isoToday() ? 'completed' : 'open',
    is_individual: max === 1,
    unconfirmed: true, // best-effort scrape — a human confirms via the edit form
    archived: false,
    timeline: deadline
      ? [{ label: 'Registration / submission deadline', date: deadline, time: '', type: 'deadline' }]
      : [],
  };
}

// ── Site adapter: insidekampus (GraphQL) ─────────────
// insidekampus.com is a client-rendered SPA; the page HTML has no details.
// It fetches from its own GraphQL API — this is that same query, server-side.
const IK_QUERY = `query getCompetitionBySlug($slug: String!) {
  getCompetitionBySlug(slug: $slug) {
    _id title description slug registrationEnd timelines eligibility type rules
    teamSize { type size } rewards externalLink
    featuredImage { url } cardImage { url }
    organization { name companyUrl }
  }
}`;

async function fetchInsidekampus(url) {
  const slug = slugOf(url);
  if (!slug) throw new UnsupportedLinkError('That insidekampus link has no competition slug.');
  const res = await fetch('https://api.insidekampus.com/graphql', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': UA },
    body: JSON.stringify({ operationName: 'getCompetitionBySlug', query: IK_QUERY, variables: { slug } }),
  });
  if (!res.ok) throw new Error(`insidekampus API failed: ${res.status} ${res.statusText}`);
  const body = await res.json();
  const c = body?.data?.getCompetitionBySlug;
  if (!c) throw new UnsupportedLinkError('insidekampus could not find a competition at that link.');
  // rewards is an array of HTML blocks; timelines/eligibility are HTML strings.
  const rewardsText = (Array.isArray(c.rewards) ? c.rewards.join(' ') : String(c.rewards || ''));
  return buildRow({
    id: `ik_${c.slug || slug}`,
    source: 'insidekampus',
    url,
    name: c.title || slug,
    organizer: c.organization?.name || '',
    description: c.description || '',
    image: c.featuredImage?.url || c.cardImage?.url || '',
    deadline: toIsoDate(c.registrationEnd),
    prize: extractPrize(rewardsText),
    teamMin: c.teamSize?.size || 0,
    teamMax: c.teamSize?.size || 0,
    eligibility: c.eligibility || '',
  });
}

// Registry: hostname (sans www) → adapter. Add more as you reverse them.
const ADAPTERS = {
  'insidekampus.com': fetchInsidekampus,
};

// ── Generic metadata parser (JSON-LD + OpenGraph) ────
const decode = (s) => String(s || '')
  .replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
  .replace(/&quot;/gi, '"').replace(/&#0?39;|&apos;/gi, "'").replace(/&#x27;/gi, "'").replace(/&nbsp;/gi, ' ');

const metaContent = (html, prop) => {
  // Matches <meta property|name="prop" content="…"> in either attribute order.
  const re = new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]*content=["']([^"']*)["']`, 'i');
  const re2 = new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${prop}["']`, 'i');
  const m = html.match(re) || html.match(re2);
  return m ? decode(m[1]).trim() : '';
};

// Pull schema.org Event-like objects out of any JSON-LD blocks.
function jsonLdEvent(html) {
  for (const m of html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    let data;
    try { data = JSON.parse(m[1].trim()); } catch { continue; }
    const nodes = [];
    const walk = (n) => {
      if (Array.isArray(n)) n.forEach(walk);
      else if (n && typeof n === 'object') { nodes.push(n); if (n['@graph']) walk(n['@graph']); }
    };
    walk(data);
    const isEvent = (t) => {
      const s = Array.isArray(t) ? t.join(' ') : String(t || '');
      return /event|competition|contest|course|hackathon/i.test(s);
    };
    const ev = nodes.find((n) => isEvent(n['@type']));
    if (ev) return ev;
  }
  return null;
}

async function fetchGeneric(url) {
  let res;
  try {
    res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml' }, redirect: 'follow' });
  } catch (e) {
    throw new UnsupportedLinkError(`Couldn't reach that page (${e?.message || e}).`);
  }
  if (res.status === 404) throw new UnsupportedLinkError('That page returned 404 — check the link.');
  if (res.status === 403 || res.status === 401) throw new UnsupportedLinkError('That site blocked automated access — add this one manually.');
  if (!res.ok) throw new UnsupportedLinkError(`That page returned ${res.status} — add this one manually.`);
  const html = await res.text();

  const ld = jsonLdEvent(html);
  const ogTitle = metaContent(html, 'og:title');
  const ogDesc = metaContent(html, 'og:description');
  const ogImage = metaContent(html, 'og:image');
  const ogUrl = metaContent(html, 'og:url');
  const ogSite = metaContent(html, 'og:site_name');
  const titleTag = decode((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '').trim());
  // Plain-text length of the <body> — a rendered page has real content; an
  // empty SPA shell has almost none. Used as the tie-breaker below.
  const bodyText = html.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

  // Decide whether we actually parsed THIS competition vs. a site-wide default.
  // JSON-LD Event is authoritative. Otherwise trust OpenGraph only when its
  // og:url points at this same page (SPAs emit a root-level og:url) AND the
  // page has real server-rendered body content.
  const ogMatchesPage = ogUrl ? pathOf(ogUrl) === pathOf(url) : false;
  const usableOg = ogTitle && (ogMatchesPage || bodyText.length > 2500) && ogTitle !== ogSite;

  if (!ld && !usableOg) {
    throw new UnsupportedLinkError(
      'That page renders its content with JavaScript (or exposes no metadata), so a server-side fetch sees nothing to parse. Add this one manually via "Add competition".');
  }

  const name = (ld?.name && String(ld.name)) || ogTitle || titleTag;
  const description = (ld?.description && String(ld.description)) || ogDesc;
  const image = (typeof ld?.image === 'string' && ld.image) || ld?.image?.url || ogImage;
  const organizer = (ld?.organizer?.name) || (typeof ld?.organizer === 'string' ? ld.organizer : '') || ogSite;
  const deadline = toIsoDate(ld?.endDate || ld?.startDate);
  const prizeSrc = [ld?.offers?.price, description, bodyText.slice(0, 4000)].filter(Boolean).join(' ');

  return buildRow({
    id: `web_${createHash('sha1').update(hostOf(url) + pathOf(url)).digest('hex').slice(0, 12)}`,
    source: 'web',
    url,
    name,
    organizer,
    description,
    image,
    deadline,
    prize: extractPrize(prizeSrc),
  });
}

// ── Public entry: URL → normalized competitions row ──
export async function fetchWebCompetition(url) {
  const s = String(url || '').trim();
  let host;
  try { host = new URL(s).hostname.replace(/^www\./i, '').toLowerCase(); }
  catch { throw new UnsupportedLinkError('That is not a valid URL.'); }
  if (/(^|\.)unstop\.com$/i.test(host)) throw new UnsupportedLinkError('That is an Unstop link — use "Add by link" instead.');
  if (/(^|\.)(docs\.google\.com|forms\.gle|google\.com)$/i.test(host) && /forms|\/forms\//i.test(s)) {
    throw new UnsupportedLinkError('Google Forms have no competition details to read — add this one manually.');
  }
  const adapter = ADAPTERS[host];
  return adapter ? adapter(s) : fetchGeneric(s);
}

// ── Dedupe + volatile upsert (web rows) ──────────────
const VOLATILE = ['deadline', 'status', 'prize'];
const normName = (x) => String(x || '').trim().toLowerCase();

// Upsert one web/adapter row. Dedupes against its own id, its external link,
// and (case-insensitively) its name — so re-adding the same comp, or one
// already tracked from Unstop, refreshes instead of duplicating.
// Returns { action: 'added'|'updated'|'unchanged', id, name }.
export async function upsertWebComp(supa, row) {
  const escName = row.name.replace(/[\\%_]/g, (m) => '\\' + m);
  const [byId, byLink, byName] = await Promise.all([
    supa.from('competitions').select('*').eq('id', row.id),
    row.external_link ? supa.from('competitions').select('*').eq('external_link', row.external_link) : { data: [] },
    supa.from('competitions').select('*').ilike('name', escName),
  ]);
  for (const r of [byId, byLink, byName]) if (r?.error) throw new Error(r.error.message);
  const existing = (byId.data?.[0]) || (byLink.data?.[0])
    || (byName.data || []).find((r) => normName(r.name) === normName(row.name)) || null;

  if (existing) {
    const patch = {};
    for (const f of VOLATILE) {
      if (row[f] === '' || row[f] == null) continue;
      if (existing[f] !== row[f]) patch[f] = row[f];
    }
    if (!Object.keys(patch).length) return { action: 'unchanged', id: existing.id, name: existing.name || row.name };
    const { error } = await supa.from('competitions').update(patch).eq('id', existing.id);
    if (error) throw new Error(error.message);
    return { action: 'updated', id: existing.id, name: existing.name || row.name };
  }

  const { error } = await supa.from('competitions').upsert(row, { onConflict: 'id', ignoreDuplicates: false });
  if (error) throw new Error(error.message);
  return { action: 'added', id: row.id, name: row.name };
}
