// Finding teammates: what people are good at (skills), what they like
// (themes), and why two of them might fit. Pure, so it can be tested.

export const SKILL_SUGGESTIONS = [
  'Finance', 'Strategy', 'Marketing', 'Operations', 'Analytics', 'Excel models',
  'Slides', 'Research', 'Product', 'Pitching', 'Writing', 'Tech',
];
export const THEME_SUGGESTIONS = [
  'FMCG', 'Consulting', 'Banking', 'Fintech', 'Retail', 'Healthcare',
  'Sustainability', 'Supply chain', 'Tech', 'Social impact', 'Media', 'Auto',
];
// The database's limits: 20 words of 40 characters (10 for "looking for").
export const LIST_MAX = 20;
export const LOOKING_MAX = 10;
export const WORD_MAX = 40;
export const BIO_MAX = 200;

const key = (s) => String(s || '').trim().replace(/\s+/g, ' ').toLowerCase();
// Trimmed, no repeats (whatever the capitals), at most `max` words.
export function cleanList(list, max = LIST_MAX) {
  const seen = new Set();
  const out = [];
  for (const raw of list || []) {
    const word = String(raw || '').trim().replace(/\s+/g, ' ').slice(0, WORD_MAX);
    if (!word || seen.has(key(word))) continue;
    seen.add(key(word));
    out.push(word);
  }
  return out.slice(0, max);
}
// The words of `a` that are also in `b`.
export const common = (a, b) => {
  const inB = new Set((b || []).map(key));
  return (a || []).filter((x) => inB.has(key(x)));
};
export const hasWord = (list, word) => (list || []).some((x) => key(x) === key(word));
// Inside a sentence: "They need finance", but "You both like FMCG".
const PLAIN = new Set([...SKILL_SUGGESTIONS, ...THEME_SUGGESTIONS].filter((w) => /^[A-Z][a-z ]+$/.test(w) && w !== 'Excel models').map(key));
export const inSentence = (w) => (PLAIN.has(key(w)) ? key(w) : w);

// Someone without a team, seen by a person whose team has a seat.
//   needs: what my team is looking for. myThemes: what I like.
export function personFit(person, { needs = [], myThemes = [] }) {
  const skills = common(person.skills, needs);
  const themes = common(person.themes, myThemes);
  const reasons = [
    ...skills.map((s) => `Your team needs ${inSentence(s)}`),
    ...themes.map((t) => `You both like ${inSentence(t)}`),
  ];
  return { score: skills.length * 2 + themes.length, reasons };
}
// A team with a seat, seen by someone who is looking.
//   teamThemes: what the people in it like.
export function teamFit(team, { mySkills = [], myThemes = [], teamThemes = [] }) {
  const skills = common(team.lookingFor, mySkills);
  const themes = common(teamThemes, myThemes);
  const reasons = [
    ...skills.map((s) => `They need ${inSentence(s)}`),
    ...themes.map((t) => `You both like ${inSentence(t)}`),
  ];
  return { score: skills.length * 2 + themes.length, reasons };
}
// Best fit first, then by name. → [{ item, score, reasons }]
export function rankBy(items, fit, nameOf = (x) => x.name || '') {
  return items.map((item) => ({ item, ...fit(item) }))
    .sort((a, b) => b.score - a.score || nameOf(a.item).localeCompare(nameOf(b.item)));
}
