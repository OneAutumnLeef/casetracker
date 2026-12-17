// Decides which Unstop listings belong in CaseTracker.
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
