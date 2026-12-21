// Decides which listings belong in CaseTracker: Unstop's with classify(), and
// InsideIIM's and GradPartners' with judgeListing() (further down).
//
// Unstop's own labels can't be trusted for this: corporate flagships (Flipkart
// WiRED, Tata Imagination Challenge, Reliance TUP, Marico Over The Wall, AmEx
// Campus Challenge...) are filed as "hiring_challenge", and almost none have
// "case" in the title. What is reliable:
//   • "crp-" at the start of the link slug → listed by a company
//   • organisation.tier === 1              → Unstop's own top-company/institute mark
//   • filters                              → who may enter
//   • workfunction                         → business areas
//
// classify(raw) → null (skip) or { flagship, tags }.

const SCHOOL = /institut|colleg|universit|school|academy|vidyapeeth|vishwavidyalaya|department|faculty|\bii[mt]\b|\bxlri\b|\biiit\b|\bnit\b/i;
// Regular (non-company) listings from these need no minimum registrations.
const TOP_SCHOOL = /indian institute of management|\biim\b|xavier school of management|\bxlri\b|indian school of business|\bisb\b|faculty of management studies|s\.?\s?p\.? ?jain institute of management|management development institute|indian institute of foreign trade|jamnalal bajaj|symbiosis (institute of business|centre for management)|narsee monjee|tata institute of social|institute of management technology|xavier institute of management|xim university|international management institute|t\. ?a\. ?pai|great lakes institute|\bmica\b|shri ram college of commerce|indian institute of technology/i;

const AREA_TAGS = [
  [/case study|strategy|business analysis|business strategy|management consulting/i, 'Strategy'],
  [/consult/i, 'Consulting'],
  [/marketing|brand|market research|sales|advertis/i, 'Marketing'],
  [/financ|invest|bank|valuation|equity|account/i, 'Finance'],
  [/product (management|marketing|strategy)/i, 'Product'],
  [/operation|supply chain|logistic|procurement/i, 'Operations'],
  [/human resource/i, 'HR'],
  [/analytics|data analysis/i, 'Analytics'],
  [/founder|business development|entrepreneur/i, 'Entrepreneurship'],
];
const TITLE_TAGS = [
  [/market|brand|\bad[- ]/i, 'Marketing'], [/financ|invest|stock|equity|valuation|m&a/i, 'Finance'],
  [/analytic|\bdata\b/i, 'Analytics'], [/product/i, 'Product'], [/operation|supply/i, 'Operations'],
  [/consult/i, 'Consulting'], [/strateg|boardroom|\bcase\b/i, 'Strategy'], [/\bhr\b|human resource/i, 'HR'],
  [/start-?up|pitch|venture|entrepre|\bb[- ]?plan|business plan/i, 'Entrepreneurship'], [/quiz/i, 'Quiz'],
];
const BUSINESS_TITLE = /\bcase\b|case[- ]?(study|comp|chall)|strateg|business|\bb[- ]?plan|consult|boardroom|product (manag|constr|alch|exp)|market|brand|financ|stock|invest|portfolio|valuation|m&a|merger|supply chain|operations|\bhr\b|entrepre|pitch|war ?room|managerial/i;
// Listings that borrow these labels but aren't competitions a team would enter.
const NOT_A_COMPETITION = /boot ?camp|summer school|internship|ambassador|volunteer|core committee|call for (paper|research|submission)|research papers?|position challenge|scholarship|placement (mock|aptitude)|mock test|webinar|masterclass|workshop|mentorship|co-?founder:/i;
const JOB_HIRING = /customer (service|support)|tele ?call|hiring (drive|challenge)|recruitment drive|sales (officer|executive|manager)/i;

const names = (list) => (Array.isArray(list) ? list.map((x) => x?.name).filter(Boolean) : []);

export function classify(raw) {
  const title = String(raw.title || '');
  const org = String(raw.organisation?.name || '');
  const slug = String(raw.public_url || '');
  const areas = names(raw.workfunction);
  const audience = names(raw.filters);
  const registered = Number(raw.registerCount) || 0;
  const tier = raw.organisation?.tier;

  if (!['competitions', 'quizzes'].includes(raw.type)) return null; // hackathons, workshops, fests
  if (raw.subtype === 'events' || raw.subtype === 'online_coding_challenge') return null;
  if (NOT_A_COMPETITION.test(title) || !/[a-z]{3}/i.test(title)) return null;
  // Adverts and evergreen pages park themselves years ahead.
  const closes = new Date(raw.regnRequirements?.end_regn_dt || raw.end_date || 0).getTime();
  if (closes > Date.now() + 300 * 86400000) return null;
  // Open to MBA students? No filter at all means open to everyone.
  if (audience.length && !audience.some((f) => ['All', 'Management', 'Postgraduate', 'MBA Students'].includes(f))) return null;

  const isCase = raw.subtype === 'case_competition' || areas.includes('Case Study Competitions');
  const businessArea = areas.some((a) => AREA_TAGS.some(([re]) => re.test(a)));
  const company = /(^|\/)crp-/.test(slug) && !SCHOOL.test(org);

  if (JOB_HIRING.test(title) && !isCase) return null;

  let flagship = false;
  if (company) {
    const big = tier === 1 || registered >= 2000;
    const challenge = isCase || businessArea || ['hiring_challenge', 'innovation_challenge'].includes(raw.subtype)
      || (raw.subtype === 'general_competition' && tier === 1);
    if (raw.type === 'quizzes') flagship = tier === 1 || registered >= 10000;
    else if (challenge) flagship = big || ['case_competition', 'hiring_challenge'].includes(raw.subtype);
    if (!flagship && !(raw.type === 'competitions' && (isCase || businessArea))) return null;
  } else {
    if (raw.type !== 'competitions') return null;
    const top = TOP_SCHOOL.test(org), named = BUSINESS_TITLE.test(title);
    const business = isCase ? (businessArea || named) : top ? named : (businessArea && named);
    if (!business) return null;
    // Keep tiny college-fest events out until people actually register.
    if (!top && registered < 75) return null;
  }

  const tags = new Set();
  for (const a of areas) for (const [re, tag] of AREA_TAGS) if (re.test(a)) tags.add(tag);
  for (const [re, tag] of TITLE_TAGS) if (re.test(title)) tags.add(tag);
  if (raw.type === 'quizzes') tags.add('Quiz');
  if (!tags.size) tags.add(isCase ? 'Strategy' : 'General');
  return { flagship, tags: [...(flagship ? ['Flagship'] : []), ...[...tags].slice(0, 3)] };
}

// ── Other sites (InsideIIM, GradPartners) ────────────
// They carry none of Unstop's labels (tier, subtype, work functions), so the
// same ideas are applied to plain text. Each source turns its record into a
// listing first (scripts/lib/insideiim.mjs, scripts/lib/gradpartners.mjs):
//   { title, organizer, description, audience, campuses[], count, closesAt (ms),
//     category (false: the site files it as something else), isCase }
// Both sites already pick MBA and corporate competitions, so the rules mostly
// remove what is closed, not open to IIM Calcutta, or not a competition.

// CaseTracker's own campus. A listing that names the campuses it is open to
// must name this one.
export const HOME_CAMPUS = /\b(iim|indian institute of management)\b[^;]{0,40}\bcalcutta\b|\bcalcutta\b[^;]{0,20}\(iim\)|\biim[\s-]?c\b|\bjoka\b/i;
// The site itself runs some listings (InsideIIM's own contests, GradPartners'
// "Grad Strategy Challenge"): not a company.
const PLATFORM = /^(inside ?iim|inside ?kampus|grad ?partners|unstop)\b/i;
const ASSESSMENT = /most employable|most promising|employability|aptitude|\bassessment\b|mock (test|interview|gd)|test series/i;
const HIRING = /early careers?|recruitment|campus hiring|hiring|trainee program|\bintern(ship)?s?\b|walk-?in|\bjob\b/i;
const TECH = /hackathon|coding|robot|\bctf\b|programming|\bcode[- ]?(a-?thon|sprint|jam|fest|war)/i;
// For people who have not started their MBA yet.
const PRE_MBA = /aspirant|\b(cat|xat|gmat|snap|nmat)\b\s*(20\d\d|scores?|percentile)|interview calls|final[- ]admit|incoming (mba )?(students?|batch)|before (b-?school|their mba|campus)/i;
const MBA_OK = /\bmba\b|pgdm|\bpgp\b|post\s*-?\s*grad|\bpg\b|management|b-?schools?\b|business school|any (discipline|stream|programme|program|degree|course)|all (programmes|programs|streams|disciplines|degrees|courses)|open to all|everyone|anyone/i;
const NOT_MBA = /b\.?\s?tech|m\.?\s?tech|engineering|\bb\.?\s?e\b|pharma|under\s*-?\s*grad|\bug\b|working professionals?|school students|class (9|10|11|12)|diploma|programming|data science|\bbca\b|\bmca\b|b\.?\s?sc\b|b\.?\s?com\b|\bllb\b|\blaw\b|mbbs|medical/i;
const CASE_TEXT = /case (study|competition|challenge|comp)|business (case|plan|simulation|challenge)|strateg|consult/i;
const DAY = 86400000;

// → { hit: { flagship, tags } | null, reason } — reason says why it was dropped
// (or 'kept'), for the preview. `now` is a timestamp.
export function judgeListing(x, now = Date.now()) {
  const title = String(x.title || '').trim();
  const org = String(x.organizer || '').trim();
  const description = String(x.description || '');
  const audience = String(x.audience || '');
  const drop = (reason) => ({ hit: null, reason });

  if (!/[a-z]{3}/i.test(title)) return drop('no title');
  if (!Number.isFinite(x.closesAt)) return drop('no closing date');
  if (x.closesAt <= now) return drop('closed');
  // Adverts and evergreen pages park themselves years ahead (as on Unstop).
  if (x.closesAt > now + 300 * DAY) return drop('closes more than 300 days ahead');
  if (x.category === false) return drop('not filed as a competition');
  // The name without its track: "Summersault 3.0 | Sales Track (Internships)"
  // is a case competition whose winners get internships, not an internship.
  const base = title.split(/\s+\|\s+/)[0].replace(/\([^)]*\)/g, ' ');
  if (NOT_A_COMPETITION.test(base)) return drop('not a competition');
  if (ASSESSMENT.test(base)) return drop('an assessment, not a competition');
  if (HIRING.test(base) || JOB_HIRING.test(base)) return drop('hiring, not a competition');
  if (TECH.test(base)) return drop('a tech event');
  if (PRE_MBA.test(audience)) return drop('for MBA aspirants');
  const campuses = (x.campuses || []).filter(Boolean);
  if (campuses.length && !campuses.some((c) => HOME_CAMPUS.test(c))) return drop('not open to IIM Calcutta');
  if (audience && !MBA_OK.test(audience) && NOT_MBA.test(audience)) return drop('not open to MBA students');

  const company = Boolean(org) && !SCHOOL.test(org) && !PLATFORM.test(org);
  const count = Number(x.count) || 0;
  let flagship;
  if (/quiz/i.test(title)) {
    // Unstop keeps only the biggest company quizzes; same here.
    if (!(company && count >= 10000)) return drop('a quiz');
    flagship = true;
  } else if (company) {
    // These sites list corporate challenges run for B-schools: Unstop's
    // company case and hiring challenges, which are all flagships there.
    flagship = true;
  } else {
    if (!BUSINESS_TITLE.test(title) && !CASE_TEXT.test(description)) return drop('not a business competition');
    flagship = false;
  }

  const tags = new Set();
  for (const [re, tag] of TITLE_TAGS) if (re.test(title)) tags.add(tag);
  // Else the business areas the opening of the description names (as Unstop's work functions).
  if (!tags.size) for (const [re, tag] of AREA_TAGS) if (re.test(description.slice(0, 300))) tags.add(tag);
  if (!tags.size) tags.add(x.isCase || CASE_TEXT.test(`${title} ${description}`) ? 'Strategy' : 'General');
  return { hit: { flagship, tags: [...(flagship ? ['Flagship'] : []), ...[...tags].slice(0, 3)] }, reason: 'kept' };
}
export const classifyListing = (x, now) => judgeListing(x, now).hit;
