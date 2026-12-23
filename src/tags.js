// The two tags that say who runs a competition. Used by the app and the sync.
//
// The company one is stored as "Flagship" and shown as "Flagship/Corporate".
// Sorting, the calendar file and phones still on an older version all look for
// the stored word, so only what people read has the longer name.
export const FLAGSHIP = 'Flagship';
export const COLLEGE = 'College';

export const tagLabel = (t) => (t === FLAGSHIP ? 'Flagship/Corporate' : t);

// What someone typed in the tags box, "a, b, c", as stored tags: either name of
// the company tag works, in any case, and nothing is kept twice.
export function parseTags(text) {
  const seen = new Set();
  return String(text || '').split(',').map((t) => t.trim()).filter(Boolean)
    .map((t) => (/^(flagship|corporate|(flagship\s*\/\s*corporate))$/i.test(t) ? FLAGSHIP : /^college$/i.test(t) ? COLLEGE : t))
    .filter((t) => !seen.has(t.toLowerCase()) && seen.add(t.toLowerCase()));
}
