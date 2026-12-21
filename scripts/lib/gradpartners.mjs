// GradPartners' competitions, read from the same public list its own pages use.
//
// gradpartners.in is a Create React App: /competitions/mba and /e/<slug> have
// no data in their HTML. Those pages get it from
//   GET https://api.gradpartners.in/api/opportunity?type=opportunity
// with no login (its Authorization header is "Bearer null" for visitors). It
// returns every listing at once ({ status: 1, data: { count, rows } }, 61 in
// December 2026), and /competitions/mba filters that list in the browser. So
// this is one read-only request per run: no detail, user, registration or
// payment calls. The API host has no robots.txt; the site's allows /e/ and
// /competitions/.
//
// Row fields used: id, slug, title, organization, category ("opportunity";
// fests are separate), is_active, register_end_date (a date, read in India
// time) + register_end_time ("HH:mm", India time, as the site shows it),
// end_date (the competition's last day), min_team_size, max_team_size,
// opportunity_open_for (who may enter, free text), eligible_institutes
// ({ eligible_institutes: [{ name }] }: empty or null = open to all), gender,
// is_opportunity_paid, prize_heading, banner_image, logo_image,
// register_count, views. The public page of a listing is /e/<slug>.
import { toIsoDate, JOB_TAG } from './unstop.mjs';
import { extractPrize } from './web.mjs';
import { judgeListing } from './relevance.mjs';
import { buildSourceRow, politeGet, PPI_TEXT } from './sources.mjs';

export const SOURCE = 'gradpartners';
export const LIST_URL = 'https://api.gradpartners.in/api/opportunity?type=opportunity';

// Registration closes on register_end_date at register_end_time, India time
// (the site does the same: moment.tz(date, 'Asia/Kolkata') + that time).
export function closesAtOf(r) {
  const day = toIsoDate(r.register_end_date);
  if (!day) return NaN;
  const time = /^\d{1,2}:\d{2}$/.test(String(r.register_end_time || '')) ? String(r.register_end_time).padStart(5, '0') : '23:59';
  return Date.parse(`${day}T${time}:59+05:30`);
}

const institutes = (r) => {
  let e = r.eligible_institutes;
  if (typeof e === 'string') { try { e = JSON.parse(e); } catch { e = null; } }
  const list = Array.isArray(e) ? e : e?.eligible_institutes;
  return (Array.isArray(list) ? list : []).map((x) => (typeof x === 'string' ? x : x?.name)).filter(Boolean);
};

export function toListing(r) {
  return {
    title: r.title,
    organizer: r.organization || '',
    description: '', // not in the list
    audience: String(r.opportunity_open_for || ''),
    campuses: institutes(r),
    count: Number(r.register_count) || 0,
    closesAt: closesAtOf(r),
    category: r.category === 'opportunity' && Number(r.is_active) !== 0,
    isCase: true, // the site lists case competitions
  };
}

export const linkOf = (r) => `https://gradpartners.in/e/${r.slug || r.id}`;

export function normalizeGradpartners(r, hit, now = Date.now()) {
  const x = toListing(r);
  const women = r.gender === 'female' ? 'Women only. ' : r.gender === 'male' ? 'Men only. ' : '';
  const prizeText = String(r.prize_heading || '');
  return buildSourceRow({
    id: `${SOURCE}_${r.id}`,
    source: SOURCE,
    name: r.title,
    organizer: r.organization || r.company_title || '',
    image: r.banner_image || r.logo_image || '',
    link: linkOf(r),
    closesAt: x.closesAt,
    endsOn: /^\d{4}-\d{2}-\d{2}/.test(String(r.end_date || '')) ? String(r.end_date).slice(0, 10) : null,
    prize: extractPrize(prizeText),
    regFee: Number(r.is_opportunity_paid) === 1 ? 'Paid' : Number(r.is_opportunity_paid) === 0 ? 'Free' : '',
    eligibility: `${women}${x.audience}`,
    teamMin: r.min_team_size,
    teamMax: r.max_team_size,
    tags: [...hit.tags, ...(PPI_TEXT.test(prizeText) ? [JOB_TAG] : [])],
    count: r.register_count ?? null,
    views: r.views ?? null,
    today: toIsoDate(now),
  });
}

// Parses and checks the list response. Throws a clear error when the shape changed.
export function rowsOf(body) {
  const rows = body?.data?.rows;
  if (body?.status !== 1 || !Array.isArray(rows)) throw new Error('GradPartners list answered without data.rows: the API changed, update scripts/lib/gradpartners.mjs');
  const bad = rows.filter((r) => !r || typeof r.title !== 'string' || r.id == null || !('register_end_date' in r));
  if (bad.length) throw new Error(`GradPartners rows changed shape (${bad.length} of ${rows.length} lack id, title or register_end_date): update scripts/lib/gradpartners.mjs`);
  return rows;
}

// → { seen, kept: [rows], dropped: [{ record, reason }], warnings }
export function judgeList(body, now = Date.now()) {
  const rows = rowsOf(body);
  const kept = [], dropped = [], warnings = [];
  if (Number(body.data.count) > rows.length) warnings.push(`the list says ${body.data.count} listings but sent ${rows.length}; the rest are not read`);
  for (const r of rows) {
    const { hit, reason } = judgeListing(toListing(r), now);
    if (hit) kept.push(normalizeGradpartners(r, hit, now));
    else dropped.push({ record: r, reason });
  }
  return { seen: rows.length, kept, dropped, warnings };
}

export async function fetchGradpartners(now = Date.now()) {
  const res = await politeGet(LIST_URL, 'application/json');
  return judgeList(await res.json(), now);
}
