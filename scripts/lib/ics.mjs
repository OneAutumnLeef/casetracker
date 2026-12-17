// The calendar anyone can subscribe to: registration deadlines of the flagship
// competitions, written by the sync to the public `calendar` bucket as
// deadlines.ics. Competition facts only: never a person, a team or an email.
//
// RFC 5545: CRLF line ends, lines folded at 75 bytes, text escaped, one stable
// UID per competition, all-day dates (the deadline is already an India date).

export const CALENDAR_BUCKET = 'calendar';
export const CALENDAR_FILE = 'deadlines.ics';
// A deadline stays in people's calendars for a month after it passes, instead
// of vanishing the day after.
export const KEEP_DAYS = 30;

const isIso = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
const addDays = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const compact = (iso) => iso.replace(/-/g, '');

// TEXT values: backslash, semicolon, comma and line breaks escaped; other
// control characters dropped.
export const escapeText = (s) => String(s ?? '')
  .replace(/\r\n?/g, '\n')
  .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '')
  .replace(/[\\;,]/g, (m) => `\\${m}`)
  .replace(/\n/g, '\\n');

// Lines longer than 75 bytes go on as CRLF + one space, never inside a character.
export function fold(line) {
  const out = [];
  let cur = '', bytes = 0;
  for (const ch of line) {
    const n = Buffer.byteLength(ch, 'utf8');
    if (bytes + n > (out.length ? 74 : 75)) { out.push(cur); cur = ''; bytes = 0; }
    cur += ch; bytes += n;
  }
  out.push(cur);
  return out.join('\r\n ');
}

const webLink = (url) => {
  const s = String(url || '').trim();
  if (!/^https?:\/\/[^\s"<>\\]+$/i.test(s) || s.length > 500) return '';
  try { return ['http:', 'https:'].includes(new URL(s).protocol) ? s : ''; } catch { return ''; }
};
const uidOf = (id) => `deadline-${String(id).replace(/[^A-Za-z0-9_.-]/g, '-')}@casetracker`;

// Which competitions go in: flagships, not archived, deadline from a month ago on.
export function deadlineRows(rows, today) {
  const from = addDays(today, -KEEP_DAYS);
  return rows
    .filter((r) => !r.archived && (r.tags || []).includes('Flagship') && isIso(r.deadline) && r.deadline >= from)
    .sort((a, b) => a.deadline.localeCompare(b.deadline) || String(a.id).localeCompare(String(b.id)));
}

// rows: competitions as the database has them (id, name, organizer, deadline,
// tags, archived, external_link). `stamp` is when this file was made.
export function buildDeadlineCalendar(rows, { today, stamp = new Date() }) {
  const dtstamp = stamp.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//CaseTracker//Competition deadlines//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'X-WR-CALNAME:Case competition deadlines',
    `X-WR-CALDESC:${escapeText('Last days to register for the big case competitions, from CaseTracker. Updated every two hours.')}`,
    'X-WR-TIMEZONE:Asia/Kolkata', 'REFRESH-INTERVAL;VALUE=DURATION:PT6H', 'X-PUBLISHED-TTL:PT6H',
    // India time, also so the file is never without a component.
    'BEGIN:VTIMEZONE', 'TZID:Asia/Kolkata', 'BEGIN:STANDARD', 'DTSTART:19700101T000000', 'TZOFFSETFROM:+0530', 'TZOFFSETTO:+0530', 'TZNAME:IST', 'END:STANDARD', 'END:VTIMEZONE',
  ];
  for (const r of deadlineRows(rows, today)) {
    const link = webLink(r.external_link);
    const description = [r.organizer, 'Registration closes at the end of this day, India time.', link].filter(Boolean).join('\n');
    lines.push(
      'BEGIN:VEVENT',
      `UID:${uidOf(r.id)}`,
      `DTSTAMP:${dtstamp}`,
      `DTSTART;VALUE=DATE:${compact(r.deadline)}`,
      `DTEND;VALUE=DATE:${compact(addDays(r.deadline, 1))}`,
      `SUMMARY:${escapeText(`Last day to register: ${String(r.name || 'Competition').trim()}`)}`,
      `DESCRIPTION:${escapeText(description)}`,
      ...(link ? [`URL:${link}`] : []),
      'TRANSP:TRANSPARENT',
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}

// Same calendar, whenever it was made: compares everything but DTSTAMP.
const withoutStamps = (ics) => String(ics || '').replace(/\r\n /g, '').split('\r\n').filter((l) => !l.startsWith('DTSTAMP:')).join('\r\n');
export const sameCalendar = (a, b) => withoutStamps(a) === withoutStamps(b);

const within = (promise, ms) => {
  let timer;
  return Promise.race([promise, new Promise((_, no) => { timer = setTimeout(() => no(new Error(`no answer in ${ms / 1000} s`)), ms); })])
    .finally(() => clearTimeout(timer));
};

// Writes deadlines.ics when its content changed. Never throws: a missing bucket
// (the old database has none) or any storage trouble only skips the calendar.
// → { action: 'written' | 'unchanged' | 'skipped', events, reason }
export async function publishCalendar(supa, rows, { today, stamp = new Date(), timeoutMs = 30000 } = {}) {
  try {
    const body = buildDeadlineCalendar(rows, { today, stamp });
    const events = (body.match(/\r\nBEGIN:VEVENT\r\n/g) || []).length;
    const bucket = supa.storage.from(CALENDAR_BUCKET);
    let current = null;
    try {
      const { data, error } = await within(bucket.download(CALENDAR_FILE), timeoutMs);
      if (!error && data) current = await data.text();
    } catch { /* not there yet, or unreadable: write it */ }
    if (current !== null && sameCalendar(current, body)) return { action: 'unchanged', events };
    const { error } = await within(bucket.upload(CALENDAR_FILE, Buffer.from(body, 'utf8'), {
      upsert: true, contentType: 'text/calendar; charset=utf-8', cacheControl: '3600',
    }), timeoutMs);
    if (error) return { action: 'skipped', events, reason: error.message || String(error) };
    return { action: 'written', events };
  } catch (e) {
    return { action: 'skipped', events: 0, reason: e?.message || String(e) };
  }
}
