// The College tag: every competition run by a college, whichever way it got in
// (Unstop, InsideIIM, GradPartners, a link, or typed in by hand).
//
// Decided from the organizer's name alone. A competition tagged Flagship (shown
// as Flagship/Corporate) is run by a company and never gets it.
import { COLLEGE, FLAGSHIP } from '../../src/tags.js';

const NAMES = /institut|colleg|universit|\bschool of\b|\b(business|management|law|b)[- ]?school\b|vidyapeeth|vishwavidyalaya|\bii[mt]s?\b|\bxlri\b|\biiit\b|\bnit\b|faculty of|department of (management|business|commerce|economics)|\bmica\b|great lakes|welingkar|narsee monjee|masters['’]? union/i;
// Short names people type. Capitals only: "ISB", not "isb" inside a word.
const SHORT = /\b(IIFT|FMS|MDI|NMIMS|SIBM|SCMHRD|SIIB|SPJIMR|JBIMS|NITIE|TISS|XIMB|XIM|IMT|IMI|ISB|IBS|SRCC|GLIM|TAPMI|WeSchool|BITS|MNIT|VNIT|BHU|DTU|NSUT|SSCBS)\b/;
// Professional bodies, ed-tech and the listing sites themselves.
const NOT = /\bcfa\b|chartered (accountant|financial)|cost accountant|company secretar|product school|inside ?iim|inside ?kampus/i;

export const isCollegeOrg = (organizer) => {
  const org = String(organizer || '');
  return !NOT.test(org) && (NAMES.test(org) || SHORT.test(org));
};

// The tags with College in front, or the same list when it doesn't apply.
export const withCollege = (tags, organizer) => (
  !tags.includes(COLLEGE) && !tags.includes(FLAGSHIP) && isCollegeOrg(organizer) ? [COLLEGE, ...tags] : tags
);

// Gives College to every row that should have it and doesn't: rows from before
// this tag existed, and ones people typed in. A row that a person took the tag
// off (the audit log keeps the row as it was before) is left as they set it, so
// when that log can't be read nothing is written this time.
export async function tagColleges(supa, fetchAllRows) {
  let removed;
  try {
    const edits = await fetchAllRows(() => supa.from('audit_log').select('id, row_id')
      .eq('table_name', 'competitions').not('actor', 'is', null)
      .contains('changed', ['tags']).contains('old_row', { tags: [COLLEGE] }).order('id'));
    removed = new Set(edits.map((r) => r.row_id));
  } catch (e) { return { tagged: 0, skipped: e?.message || String(e) }; }
  // Read fresh: the steps before this one may have changed tags.
  const rows = await fetchAllRows(() => supa.from('competitions').select('id, organizer, tags').order('id'));
  let tagged = 0, failed = 0;
  for (const r of rows) {
    const before = r.tags || [];
    const tags = withCollege(before, r.organizer);
    if (tags === before || removed.has(r.id)) continue;
    const { error } = await supa.from('competitions').update({ tags }).eq('id', r.id);
    if (error) failed++; else tagged++;
  }
  return { tagged, failed };
}
