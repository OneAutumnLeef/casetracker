// The big competitions the season map follows, one line each.
//   key      the series key, shared with playbook notes. Never change one.
//   name     what the competition is called, company   who runs it
//   search   what to type into Unstop's search
//   title    what an Unstop listing's title must match to count as a season
//   aliases  words the company goes by, names  words of the competition's own name.
//            The app finds a competition's series with these (src/season.js):
//            both an alias and a name have to appear. The generator also
//            insists on an alias in the title or the organiser, which keeps out
//            college fests that borrow a name ("OutThink the Giants").
// Words are compared after src/season.js normalize(): lower case, no accents,
// "&" as "and", L.I.M.E. as "lime".
import { companyMatches, usual } from '../../src/season.js';
import { toIsoDate, lastDay } from './unstop.mjs';

const FIRST_YEAR = 2022;
const days = (a, b) => (Date.parse(b) - Date.parse(a)) / 86400000;

// Unstop listings → the seasons of one series, newest first. Pure, so it is tested.
export function seasonsFrom(listings, s) {
  const tracks = [...new Map(listings.map((l) => [l.id, l])).values()]
    .filter((x) => s.title.test(x.title || '') && !/ambassador|quiz (prelim|final)/i.test(x.title))
    // The company has to be named in the title or be the organiser.
    .filter((x) => companyMatches(s, `${x.title || ''} ${x.organisation?.name || ''}`))
    .map((x) => ({ x, opens: toIsoDate(x.regnRequirements?.start_regn_dt || x.start_date), closes: lastDay(x.regnRequirements?.end_regn_dt || x.end_date) }))
    .filter(({ opens, closes }) => opens && closes && closes >= opens && +opens.slice(0, 4) >= FIRST_YEAR && days(opens, closes) < 200)
    .sort((a, b) => a.opens.localeCompare(b.opens));
  // Tracks that open within five months of each other are one season, even across New Year.
  const seasons = [];
  for (const { x, opens, closes } of tracks) {
    let season = seasons.at(-1);
    if (!season || days(season.opens, opens) > 150) seasons.push(season = { year: +opens.slice(0, 4), opens, closes, registered: -1, tracks: 0, url: '' });
    if (closes > season.closes) season.closes = closes;
    season.tracks++;
    // Link, count and team size all come from the biggest track, so they belong together.
    if ((x.registerCount || 0) > season.registered) {
      season.registered = x.registerCount || 0;
      season.url = x.public_url ? `https://unstop.com/${String(x.public_url).replace(/^\/+/, '')}` : '';
      const max = Number(x.regnRequirements?.max_team_size) || 0, min = Number(x.regnRequirements?.min_team_size) || 0;
      season.team = max ? (min && min !== max ? `${min}-${max}` : String(max)) : undefined;
    }
  }
  return seasons.reverse();
}

// One series as it is written to src/data/seasonMap.json. Series without any
// season stay in, so the app still recognises them and their notes keep their key.
export function entryFor(s, seasons) {
  const recent = seasons.slice(0, 3);
  return {
    key: s.key, name: s.name, company: s.company, aliases: s.aliases, names: s.names,
    usualOpen: recent.length ? usual(recent.map((x) => x.opens)) : null,
    usualClose: recent.length ? usual(recent.map((x) => x.closes)) : null,
    seasons: seasons.slice(0, 5),
  };
}

const HUL = ['hul', 'hindustan unilever', 'unilever'];
const TATA = ['tata'];
const ASIAN = ['asian paints'];
const ACN = ['accenture'];
const ABG = ['aditya birla', 'abg'];

export const SERIES = [
  { key: 'hul-lime', name: 'L.I.M.E.', company: 'Hindustan Unilever', search: 'HUL LIME', title: /\bhul l\.?i\.?m\.?e\b/i, aliases: HUL, names: ['lime'] },
  { key: 'hul-finace', name: 'FinAce', company: 'Hindustan Unilever', search: 'HUL FinAce', title: /hul finace/i, aliases: HUL, names: ['finace', 'fin ace'] },
  { key: 'hul-techtonic', name: 'TechTonic', company: 'Hindustan Unilever', search: 'HUL TechTonic', title: /hul techtonic/i, aliases: HUL, names: ['techtonic', 'tech tonic'] },
  { key: 'flipkart-wired', name: 'WiRED', company: 'Flipkart', search: 'Flipkart WiRED', title: /flipkart wired/i, aliases: ['flipkart'], names: ['wired'] },
  { key: 'flipkart-vidyarthini', name: 'Vidyarthini', company: 'Flipkart', search: 'Vidyarthini', title: /vidyarthini/i, aliases: ['flipkart'], names: ['vidyarthini'] },
  { key: 'tata-imagination', name: 'Tata Imagination Challenge', company: 'Tata Group', search: 'Tata Imagination', title: /tata imagination/i, aliases: TATA, names: ['imagination challenge'] },
  { key: 'tata-crucible', name: 'Tata Crucible Campus Quiz', company: 'Tata Group', search: 'Tata Crucible', title: /crucible campus/i, aliases: TATA, names: ['crucible campus'] },
  { key: 'tata-consumer', name: 'Grow Beyond Better', company: 'Tata Consumer Products', search: 'Grow Beyond Better', title: /grow beyond better/i, aliases: ['tata consumer'], names: ['grow beyond better'] },
  { key: 'reliance-tup', name: 'The Ultimate Pitch (T.U.P.)', company: 'Reliance Industries', search: 'Reliance TUP', title: /reliance t\.?u\.?p/i, aliases: ['reliance', 'ril'], names: ['tup', 'ultimate pitch'] },
  { key: 'marico-otw', name: 'Over The Wall', company: 'Marico', search: 'Over The Wall', title: /over the wall season/i, aliases: ['marico'], names: ['over the wall', 'otw'] },
  { key: 'amex-campus', name: 'Campus Challenge', company: 'American Express', search: 'American Express Campus', title: /strategy track.*american express campus|american express campus super/i, aliases: ['american express', 'amex'], names: ['campus challenge', 'campus super bowl'] },
  { key: 'asian-paints-cognoscenti', name: 'Cognoscenti', company: 'Asian Paints', search: 'Asian Paints', title: /cognoscenti/i, aliases: ASIAN, names: ['cognoscenti'] },
  { key: 'asian-paints-canvas', name: 'CANVAS', company: 'Asian Paints', search: 'Asian Paints', title: /asian paints canvas/i, aliases: ASIAN, names: ['canvas'] },
  { key: 'asian-paints-chain-reaction', name: 'Chain Reaction', company: 'Asian Paints', search: 'Asian Paints', title: /asian paints chain reaction/i, aliases: ASIAN, names: ['chain reaction'] },
  { key: 'asian-paints-conundrum', name: 'The Conundrum', company: 'Asian Paints', search: 'Asian Paints', title: /the conundrum/i, aliases: ASIAN, names: ['conundrum'] },
  { key: 'asian-paints-trailblazers', name: 'TrailBlazers', company: 'Asian Paints', search: 'Asian Paints', title: /asian paints trailblazers/i, aliases: ASIAN, names: ['trailblazers', 'trail blazers'] },
  { key: 'asian-paints-alchemy', name: 'Alchemy', company: 'Asian Paints', search: 'Asian Paints', title: /asian paints.{0,4}alchemy/i, aliases: ASIAN, names: ['alchemy'] },
  { key: 'airtel-icreate', name: 'iCreate', company: 'Airtel', search: 'Airtel iCreate', title: /airtel icreate/i, aliases: ['airtel'], names: ['icreate', 'i create'] },
  { key: 'accenture-bschool', name: 'B-School Challenge', company: 'Accenture', search: 'Accenture', title: /accenture b-school/i, aliases: ACN, names: ['b school', 'bschool'] },
  { key: 'accenture-strategy', name: 'Strategy Connect', company: 'Accenture', search: 'Accenture Strategy', title: /accenture strategy connect/i, aliases: ACN, names: ['strategy connect'] },
  { key: 'accenture-innovation', name: 'Innovation Challenge', company: 'Accenture', search: 'Accenture Innovation', title: /accenture innovation challenge/i, aliases: ACN, names: ['innovation challenge'] },
  { key: 'colgate-transcend', name: 'Transcend', company: 'Colgate-Palmolive', search: 'Colgate Transcend', title: /colgate transcend/i, aliases: ['colgate'], names: ['transcend'] },
  { key: 'mondelez-maestros', name: 'Maestros', company: 'Mondelēz', search: 'Mondelez', title: /mondel[eē]z maestros/i, aliases: ['mondelez'], names: ['maestros'] },
  { key: 'nestle-leaders', name: 'Leaders League', company: 'Nestlé', search: 'Nestle', title: /leaders league/i, aliases: ['nestle'], names: ['leaders league'] },
  { key: 'loreal-brandstorm', name: 'Brandstorm', company: "L'Oréal", search: 'Brandstorm', title: /l['’]or[eé]al brandstorm/i, aliases: ['loreal'], names: ['brandstorm'] },
  { key: 'loreal-sustainability', name: 'Sustainability Challenge', company: "L'Oréal", search: 'Loreal', title: /l['’]or[eé]al sustainability/i, aliases: ['loreal'], names: ['sustainability challenge'] },
  { key: 'ge-thinkaloud', name: 'ThinkAloud', company: 'GE HealthCare', search: 'GE HealthCare', title: /thinkaloud/i, aliases: ['ge healthcare', 'ge'], names: ['thinkaloud', 'think aloud'] },
  { key: 'hero-campus', name: 'Campus Challenge', company: 'Hero MotoCorp', search: 'Hero Campus Challenge', title: /hero campus challenge/i, aliases: ['hero motocorp', 'hero'], names: ['campus challenge'] },
  { key: 'tvs-epic', name: 'E.P.I.C.', company: 'TVS Credit', search: 'TVS Credit', title: /tvs credit e\.p\.i\.c/i, aliases: ['tvs credit'], names: ['epic'] },
  { key: 'hp-power-lab', name: 'HP Power Lab', company: 'Hindustan Petroleum', search: 'HP Power Lab', title: /hp power lab/i, aliases: ['hindustan petroleum', 'hpcl', 'hp'], names: ['power lab'] },
  { key: 'hdfc-life-aspire', name: 'Aspire', company: 'HDFC Life', search: 'HDFC', title: /hdfc life['’]?s aspire/i, aliases: ['hdfc life'], names: ['aspire'] },
  { key: 'abinbev-100', name: '100+ Challenge', company: 'AB InBev', search: 'ABInBev', title: /abinbev 100\+/i, aliases: ['ab inbev', 'abinbev', 'anheuser busch'], names: ['100 challenge'] },
  { key: 'infosys-ingenious', name: 'Ingenious', company: 'Infosys', search: 'Infosys', title: /infosys ingenious/i, aliases: ['infosys'], names: ['ingenious'] },
  { key: 'pidilite-bond', name: 'Bond with Pidilite', company: 'Pidilite', search: 'Pidilite', title: /bond with pidilite/i, aliases: ['pidilite'], names: ['bond with pidilite'] },
  { key: 'lt-outthink', name: 'OutThink', company: 'Larsen & Toubro', search: 'OutThink', title: /outthink/i, aliases: ['larsen and toubro', 'larsen', 'l and t', 'lnt'], names: ['outthink', 'out think'] },
  { key: 'jnj-imagivators', name: 'Imagivators', company: 'Johnson & Johnson', search: 'Johnson', title: /imagivators/i, aliases: ['johnson and johnson', 'johnson johnson', 'j and j', 'jnj'], names: ['imagivators'] },
  { key: 'gsk-e3', name: 'E³', company: 'GSK', search: 'GSK', title: /gsk e\^?3/i, aliases: ['gsk', 'glaxosmithkline'], names: ['e3'] },
  { key: 'novartis-nest', name: 'NEST', company: 'Novartis', search: 'Novartis', title: /^nest\b/i, aliases: ['novartis'], names: ['nest'] },
  { key: 'coca-cola-mantra', name: 'The Mantra Challenge', company: 'Coca-Cola', search: 'Coca Cola', title: /coca-cola mantra/i, aliases: ['coca cola'], names: ['mantra'] },
  { key: 'idfc-fame', name: 'FAME', company: 'IDFC FIRST Bank', search: 'FAME', title: /^fame \d.*innovation/i, aliases: ['idfc'], names: ['fame'] },
  { key: 'samsung-edge', name: 'E.D.G.E.', company: 'Samsung', search: 'Samsung', title: /samsung e\.d\.g\.e/i, aliases: ['samsung'], names: ['edge'] },
  { key: 'kenvue-leaders', name: 'Future Leader Identification', company: 'Kenvue', search: 'Kenvue', title: /kenvue future leader/i, aliases: ['kenvue'], names: ['future leader'] },
  { key: 'godrej-loud', name: 'LOUD', company: 'Godrej Industries', search: 'Godrej LOUD', title: /godrej loud/i, aliases: ['godrej'], names: ['loud'] },
  // Was /stratos/i, which took ISB's "Stratosphere" (2022) for this one.
  { key: 'abg-stratos', name: 'Stratos', company: 'Aditya Birla Group', search: 'Aditya Birla', title: /\bstratos\b/i, aliases: ABG, names: ['stratos'] },
  { key: 'abg-engenuity', name: 'Engenuity', company: 'Aditya Birla Group', search: 'Aditya Birla', title: /engenuity/i, aliases: ABG, names: ['engenuity'] },
  { key: 'sbi-ideationx', name: 'IdeationX', company: 'SBI Life', search: 'SBI Life', title: /ideationx/i, aliases: ['sbi life', 'sbi'], names: ['ideationx', 'ideation x'] },
  { key: 'amara-raja', name: 'Amp It Up', company: 'Amara Raja', search: 'Amara Raja', title: /^amp it up by amara raja$/i, aliases: ['amara raja'], names: ['amp it up'] },
  { key: 'eurogrip-torq', name: 'TORQ Challenge', company: 'TVS Eurogrip', search: 'Eurogrip', title: /eurogrip torq/i, aliases: ['eurogrip', 'tvs srichakra'], names: ['torq'] },
  { key: 'avendus-banking', name: 'Banking on Her', company: 'Avendus', search: 'Avendus', title: /banking on her/i, aliases: ['avendus'], names: ['banking on her'] },
];
