// Pure logic for the season features: playbook series, usual dates, the season
// map, note checks and the weekly message. No React, no database, no browser:
// the pages, scripts/build-season-map.mjs and the tests all use it.
//
// Dates are India dates ('YYYY-MM-DD'), whatever the machine's time zone is.

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
// The season runs June to May. Month numbers are 0-based, as in Date.
export const SEASON_MONTHS = [5, 6, 7, 8, 9, 10, 11, 0, 1, 2, 3, 4];
export const monthName = (m) => MONTHS[m] || '';

const IST = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' });
export const istToday = (now = new Date()) => IST.format(now);
export const addDays = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
const isIso = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));

// ── Text ─────────────────────────────────────────────
// "HUL L.I.M.E Season 17", "L’Oréal", "Mondelēz", "GSK E³" and "Larsen & Toubro"
// become "hul lime season 17", "loreal", "mondelez", "gsk e3", "larsen and toubro".
export function normalize(text) {
  return String(text ?? '')
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/['’‘`´]s\b/g, '') // HDFC Life's → hdfc life
    .replace(/['’‘`´]/g, '')
    .replace(/&/g, ' and ')
    .replace(/\b[a-z](?:\.[a-z])+\b\.?/g, (m) => m.replace(/\./g, '')) // L.I.M.E. → lime
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}
const padded = (text) => ` ${text} `;
const hasPhrase = (text, phrases) => (phrases || []).some((p) => p && padded(text).includes(padded(normalize(p))));

// ── Which series is this competition? ────────────────
// A series is one competition across its seasons ('hul-lime'). The known ones
// come from src/data/seasonMap.json, each with the words its company goes by
// (aliases) and the words of its own name (names). Both have to appear in the
// competition's name, organizer or Unstop link. Two hits, or none, give null:
// no match is better than a wrong one.
const unstopSlug = (link) => {
  try {
    const u = new URL(String(link || ''));
    return /(^|\.)unstop\.com$/i.test(u.hostname) ? u.pathname.replace(/[-/]+/g, ' ') : '';
  } catch { return ''; }
};
export const competitionText = (comp) => normalize([comp?.name, comp?.organizer, unstopSlug(comp?.externalLink)].join(' '));

export function matchSeries(comp, series = []) {
  const text = competitionText(comp);
  if (!text) return null;
  const hits = series.filter((s) => hasPhrase(text, s.aliases) && hasPhrase(text, s.names));
  return hits.length === 1 ? hits[0] : null;
}
// The generator uses the same company check on Unstop's own titles.
export const companyMatches = (s, text) => hasPhrase(normalize(text), s.aliases);

// A competition with no known series still gets a key that next year's edition
// of it will share: its name without years and edition numbers, plus a short
// fingerprint of the organizer, so two colleges' "Case Quest" stay apart.
const EDITION_WORDS = new Set(['season', 'edition', 'chapter', 'version', 'vol', 'volume']);
const ROMAN = /^(?=[ivx])x{0,3}(ix|iv|v?i{0,3})$/;
export function editionless(name) {
  const tokens = normalize(name).split(' ').filter(Boolean);
  return tokens.filter((t, i) => {
    if (/^\d+$/.test(t) || /^\d+(st|nd|rd|th)$/.test(t) || /^\d+k\d+$/.test(t) || /^[sv]\d+$/.test(t)) return false;
    if (EDITION_WORDS.has(t)) return false;
    if (ROMAN.test(t) && (i === tokens.length - 1 || EDITION_WORDS.has(tokens[i - 1]))) return false;
    return true;
  }).join(' ');
}
// FNV-1a, so the same organizer gives the same fingerprint on every device.
const fingerprint = (s) => {
  let h = 0x811c9dc5;
  for (const ch of String(s)) { h ^= ch.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(36);
};
export const SERIES_KEY = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export function derivedKey(comp) {
  const base = editionless(comp?.name).split(' ').filter(Boolean).join('-').slice(0, 64).replace(/-+$/, '') || 'competition';
  const org = normalize(comp?.organizer);
  // No organizer: nothing tells two same-named competitions apart, so the key
  // belongs to this one listing only.
  return `${base}-${fingerprint(org || `listing ${comp?.id || ''}`)}`;
}
export const seriesKeyFor = (comp, series = []) => matchSeries(comp, series)?.key || derivedKey(comp);

export const isKnownSeries = (key, series = []) => series.some((s) => s.key === key);
// "joka-bulls-1x8k2p" → "Joka Bulls" (the fingerprint is dropped).
export function titleFromKey(key) {
  const parts = String(key || '').split('-');
  if (parts.length > 1) parts.pop();
  return parts.map((p) => (p ? p[0].toUpperCase() + p.slice(1) : p)).join(' ');
}

// ── Usual dates ──────────────────────────────────────
const CUM = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
const LEN = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
// 'MM-DD' or 'YYYY-MM-DD' → day of a 365-day year (29 February counts as the 28th).
export const dayOfYear = (s) => {
  const [m, d] = String(s).slice(-5).split('-').map(Number);
  return CUM[m - 1] + Math.min(d, LEN[m - 1]) - 1;
};
export const fromDayOfYear = (n) => {
  const day = ((Math.round(n) % 365) + 365) % 365;
  let m = 11;
  while (CUM[m] > day) m--;
  return `${String(m + 1).padStart(2, '0')}-${String(day - CUM[m] + 1).padStart(2, '0')}`;
};
const circ = (a, b) => { const d = Math.abs(a - b) % 365; return Math.min(d, 365 - d); };
// Middle of some dates, on a circle, so late December and early January average
// to New Year and not to July.
export function usual(dates) {
  const a = dates.map((d) => (dayOfYear(d) / 365) * 2 * Math.PI);
  const at = Math.atan2(a.reduce((s, x) => s + Math.sin(x), 0), a.reduce((s, x) => s + Math.cos(x), 0));
  return fromDayOfYear((((at / (2 * Math.PI)) + 1) % 1) * 365);
}
// The shortest stretch of the year that holds every date: [from, to] as day numbers.
function coveringArc(days) {
  const s = [...days].sort((x, y) => x - y);
  let gap = -1, at = 0;
  s.forEach((d, i) => { const g = ((s[(i + 1) % s.length] - d) + 365) % 365 || (s.length === 1 ? 365 : 0); if (g > gap) { gap = g; at = i; } });
  return [s[(at + 1) % s.length], s[at]];
}

// More than three weeks either side of the middle, and "usually" would be a guess.
const VARIES_AFTER = 21;
// From a series' recorded seasons: when it usually opens, based on how many.
export function usualDates(series, recentCount = 3) {
  const seasons = (series?.seasons || [])
    .filter((x) => isIso(x.opens) && isIso(x.closes) && x.closes >= x.opens)
    .sort((a, b) => b.opens.localeCompare(a.opens));
  if (!seasons.length) return null;
  const recent = seasons.slice(0, recentCount);
  const open = usual(recent.map((x) => x.opens));
  const close = usual(recent.map((x) => x.closes));
  const spread = Math.max(...recent.map((x) => circ(dayOfYear(x.opens), dayOfYear(open))));
  const [from, to] = coveringArc(recent.map((x) => dayOfYear(x.opens)));
  const varies = recent.length > 1 && spread > VARIES_AFTER;
  return {
    open, close, spread, varies,
    based: recent.length, known: seasons.length,
    range: [fromDayOfYear(from), fromDayOfYear(to)],
    last: recent[0],
    // Where it sits in the year: the usual date, or where it opened last when that moves about.
    anchor: varies ? recent[0].opens.slice(5) : open,
  };
}

// "20 August"
export const dayMonth = (s) => { const [m, d] = String(s).slice(-5).split('-').map(Number); return `${d} ${MONTHS[m - 1]}`; };
const seasonsWord = (u) => (u.known > u.based ? `last ${u.based} seasons` : `${u.based} season${u.based === 1 ? '' : 's'}`);
// One honest line. Never a date on its own: always how many seasons it rests on.
export function describeOpening(u) {
  if (!u) return '';
  if (u.based === 1) return `Opened ${dayMonth(u.last.opens)} ${u.last.opens.slice(0, 4)} (only 1 season on record)`;
  if (u.varies) return `Has opened between ${dayMonth(u.range[0])} and ${dayMonth(u.range[1])} (${seasonsWord(u)})`;
  return `Usually opens around ${dayMonth(u.open)} (${seasonsWord(u)})`;
}

// ── Season map ───────────────────────────────────────
const isOpen = (c, today) => !c.archived && c.status !== 'completed' && !!c.deadline && c.deadline >= today;
// compId → series key, for the competitions that belong to a known series.
export function seriesIndex(competitions = [], series = []) {
  const out = new Map();
  for (const c of competitions) { const s = matchSeries(c, series); if (s) out.set(c.id, s.key); }
  return out;
}
// The live listing of a series that is open now, closing soonest first.
export function openListing(key, competitions = [], index, today = istToday()) {
  return competitions
    .filter((c) => index.get(c.id) === key && isOpen(c, today))
    .sort((a, b) => a.deadline.localeCompare(b.deadline))[0] || null;
}

// Every known series with dates, placed in its month, June to May.
// → [{ month, entries: [{ series, usual, line, open }] }]
export function seasonMap(series = [], competitions = [], today = istToday()) {
  const index = seriesIndex(competitions, series);
  const months = SEASON_MONTHS.map((month) => ({ month, entries: [] }));
  for (const s of series) {
    const u = usualDates(s);
    if (!u) continue;
    const m = Number(u.anchor.slice(0, 2)) - 1;
    months.find((x) => x.month === m).entries.push({ series: s, usual: u, line: describeOpening(u), open: openListing(s.key, competitions, index, today) });
  }
  for (const x of months) x.entries.sort((a, b) => a.usual.anchor.localeCompare(b.usual.anchor) || a.series.company.localeCompare(b.series.company));
  return months;
}

// What usually opens in the next `days` days (for "Opening soon" on My season).
// Series that are open right now come first, with their listing.
export function openingSoon(series = [], competitions = [], today = istToday(), days = 45) {
  const index = seriesIndex(competitions, series);
  const t = dayOfYear(today);
  const out = [];
  for (const s of series) {
    const u = usualDates(s);
    if (!u) continue;
    const open = openListing(s.key, competitions, index, today);
    const inDays = ((dayOfYear(u.anchor) - t) + 365) % 365;
    if (open || inDays <= days) out.push({ series: s, usual: u, line: describeOpening(u), open, inDays: open ? 0 : inDays });
  }
  return out.sort((a, b) => (!!b.open - !!a.open) || a.inDays - b.inDays);
}

// ── Playbook notes ───────────────────────────────────
export const NOTE_KINDS = [
  { value: 'tip', label: 'Tip', hint: 'What worked, what to avoid' },
  { value: 'format', label: 'Format', hint: 'Rounds, deliverables, how it is judged' },
  { value: 'experience', label: 'Experience', hint: 'How it went for your team' },
  { value: 'resource', label: 'Resource', hint: 'A deck, a video, something to read' },
];
export const kindLabel = (k) => NOTE_KINDS.find((x) => x.value === k)?.label || 'Note';
export const RESULT_SUGGESTIONS = ['Won', 'Runner-up', 'Podium', 'National finalist', 'Campus winner', 'Out in round 1', 'Out in round 2', 'Did not submit'];
// The team stage, as the result a note is filled in with.
export const resultForStage = (stage) => ({
  won: 'Won', runner_up: 'Runner-up', podium: 'Podium', finals: 'Finalist', out: 'Out', withdrawn: 'Withdrew',
}[stage] || '');

// Only web addresses, typed by students, may become a link.
export function safeLink(url) {
  const s = String(url || '').trim();
  if (!/^https?:\/\/\S+$/i.test(s) || s.length > 500) return '';
  try { const u = new URL(s); return ['http:', 'https:'].includes(u.protocol) ? s : ''; } catch { return ''; }
}
const linkProblem = (link) => (String(link || '').trim() && !safeLink(link)
  ? 'Links have to start with http:// or https://, without spaces.' : '');

// The same limits as the database, said before anything is sent. '' when fine.
export function checkNote(n) {
  const body = String(n.body || '').trim();
  if (!SERIES_KEY.test(String(n.seriesKey || '')) || String(n.seriesKey).length > 80) return 'Pick the competition this note is about.';
  if (!NOTE_KINDS.some((k) => k.value === n.kind)) return 'Pick what kind of note this is.';
  const year = Number(n.seasonYear);
  if (!Number.isInteger(year) || year < 2000 || year > 2100) return 'Pick the year you took part.';
  if (!body) return 'Write the note first.';
  if (body.length > 2000) return `Keep the note under 2,000 characters (it has ${body.length.toLocaleString('en-IN')}).`;
  if (String(n.result || '').trim().length > 60) return 'Keep the result under 60 characters.';
  if (String(n.authorName || '').trim().length > 120) return 'Keep the name under 120 characters.';
  return linkProblem(n.link);
}

export function checkAnnouncement(a) {
  const body = String(a.body || '').trim();
  if (!body) return 'Write the announcement first.';
  if (body.length > 400) return `Keep it under 400 characters (it has ${body.length}).`;
  const days = Number(a.days);
  if (!Number.isInteger(days) || days < 1 || days > 60) return 'Show it for 1 to 60 days.';
  return linkProblem(a.link);
}
export const expiresAfter = (days, now = new Date()) => new Date(now.getTime() + Number(days) * 86400000).toISOString();

// ── This week's message (WhatsApp) ───────────────────
const shortDate = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const LIST_MAX = 10;
// What closes in the next 7 days and what was added in the last 7, with links.
// `linkFor(comp)` gives the address of a competition's page in the app.
export function weeklyMessage(competitions = [], { today = istToday(), linkFor = () => '', appLink = '' } = {}) {
  const live = competitions.filter((c) => !c.archived && c.status !== 'completed');
  const flagFirst = (a, b) => ((b.tags || []).includes('Flagship') - (a.tags || []).includes('Flagship'));
  const weekEnd = addDays(today, 7);
  const closing = live.filter((c) => c.deadline && c.deadline >= today && c.deadline <= weekEnd)
    .sort((a, b) => a.deadline.localeCompare(b.deadline) || flagFirst(a, b) || (a.name || '').localeCompare(b.name || ''));
  const weekAgo = addDays(today, -7);
  const added = live.filter((c) => {
    const made = c.createdAt ? istToday(new Date(c.createdAt)) : '';
    return made && made > weekAgo && (!c.deadline || c.deadline > weekEnd);
  }).sort((a, b) => flagFirst(a, b) || (a.deadline || '9999').localeCompare(b.deadline || '9999'));

  const line = (c, when) => {
    const org = c.organizer && !normalize(c.name).includes(normalize(c.organizer)) ? ` (${c.organizer.split(/[·|,(]/)[0].trim()})` : '';
    const link = linkFor(c);
    return `- ${c.name}${org}: ${when}${link ? `\n  ${link}` : ''}`;
  };
  const section = (title, items, when, none) => {
    const shown = items.slice(0, LIST_MAX).map((c) => line(c, when(c)));
    if (items.length > LIST_MAX) shown.push(`...and ${items.length - LIST_MAX} more on CaseTracker`);
    return [`*${title}*`, ...(shown.length ? shown : [none])].join('\n');
  };
  return [
    `*CaseTracker this week* (${shortDate(today)} to ${shortDate(weekEnd)})`,
    section('Closing in the next 7 days', closing, (c) => (c.deadline === today ? 'register by today' : `register by ${shortDate(c.deadline)}`), 'Nothing closes this week.'),
    section('Just added', added, (c) => (c.deadline ? `register by ${shortDate(c.deadline)}` : 'no date yet'), 'Nothing new this week.'),
    ...(appLink ? [`Find a team: ${appLink}`] : []),
  ].join('\n\n');
}

// Days left until an India date, from today (negative once it is past).
export const daysFromToday = (iso, today = istToday()) => (isIso(iso) ? daysBetween(today, iso) : null);
