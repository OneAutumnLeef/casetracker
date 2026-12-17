import { supabase, isConfigured } from './config';
import { errorText } from './services';
import { checkNote, checkAnnouncement, expiresAfter } from '../season';

// Every database call of the season features: playbook notes, announcements and
// the calendar file. Fetched when a page opens, never live (SCALING.md). Rules
// and messages: supabase/CONTRACT.md. Without a database (demo mode) notes and
// announcements stay on this device.

export const seasonErrorText = (e, fallback) => errorText(e, fallback);

const toError = (res) => Object.assign(new Error(res.error?.message || 'Request failed'), {
  code: String(res.error?.code || ''), status: res.status || res.error?.status || 0,
});
const plain = (message) => Object.assign(new Error(message), { plain: true });
const rowsOf = (res) => { if (res.error) throw toError(res); return res.data || []; };
// An update or delete the rules refuse touches no rows and is not an error.
const firstOr = (rows, message) => { if (!rows.length) throw plain(message); return rows[0]; };

// ── Demo store (no database) ─────────────────────────
const local = {
  read(key) { try { return JSON.parse(localStorage.getItem(key) || '[]'); } catch { return []; } },
  write(key, v) { localStorage.setItem(key, JSON.stringify(v)); },
};
const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

// ── Playbook notes ───────────────────────────────────
const NOTE_COLS = 'id, series_key, competition_id, author_member_id, author_name, season_year, result, kind, body, link, created_by, created_at, updated_at';
const noteFromRow = (r) => ({
  id: r.id, seriesKey: r.series_key, competitionId: r.competition_id || '', authorMemberId: r.author_member_id || '',
  authorName: r.author_name || '', seasonYear: r.season_year, result: r.result || '', kind: r.kind, body: r.body,
  link: r.link || '', createdBy: r.created_by || '', createdAt: r.created_at, updatedAt: r.updated_at,
});
const noteToRow = (n) => ({
  series_key: n.seriesKey, competition_id: n.competitionId || null, season_year: Number(n.seasonYear),
  result: String(n.result || '').trim(), kind: n.kind, body: String(n.body || '').trim(), link: String(n.link || '').trim(),
});
const newestFirst = (a, b) => b.season_year - a.season_year || String(b.created_at).localeCompare(String(a.created_at));

// All notes about one competition, newest season first.
export async function fetchNotes(seriesKey) {
  if (!isConfigured) return local.read('ct_season_notes').filter((r) => r.series_key === seriesKey).sort(newestFirst).map(noteFromRow);
  const res = await supabase.from('playbook_notes').select(NOTE_COLS).eq('series_key', seriesKey)
    .order('season_year', { ascending: false }).order('created_at', { ascending: false }).limit(500);
  return rowsOf(res).map(noteFromRow);
}

// How many notes each competition has: series key → count. Keys only, so it stays small.
export async function fetchNoteCounts() {
  const count = (keys) => keys.reduce((m, k) => m.set(k, (m.get(k) || 0) + 1), new Map());
  if (!isConfigured) return count(local.read('ct_season_notes').map((r) => r.series_key));
  const keys = [];
  for (let from = 0; ; from += 1000) {
    const rows = rowsOf(await supabase.from('playbook_notes').select('series_key').order('id').range(from, from + 999));
    keys.push(...rows.map((r) => r.series_key));
    if (rows.length < 1000) return count(keys);
  }
}

// note: { seriesKey, competitionId, seasonYear, result, kind, body, link, authorName }.
// authorName only counts for admins posting a senior's advice; for everyone else
// the database fills in their own name. `me` names the author in demo mode.
export async function addNote(note, { me } = {}) {
  const problem = checkNote(note);
  if (problem) throw plain(problem);
  const row = noteToRow(note);
  const senior = String(note.authorName || '').trim();
  if (!isConfigured) {
    const saved = { ...row, id: newId(), author_member_id: senior ? null : me?.id || null, author_name: senior || me?.name || 'You', created_by: 'demo', created_at: new Date().toISOString() };
    local.write('ct_season_notes', [...local.read('ct_season_notes'), saved]);
    return noteFromRow(saved);
  }
  const res = await supabase.from('playbook_notes').insert(senior ? { ...row, author_name: senior } : row).select(NOTE_COLS);
  return noteFromRow(firstOr(rowsOf(res), 'The note was not saved. Please try again.'));
}

export async function updateNote(id, note) {
  const problem = checkNote(note);
  if (problem) throw plain(problem);
  const row = noteToRow(note);
  const gone = 'That note could not be changed. It may have been deleted, or it is not yours.';
  if (!isConfigured) {
    const all = local.read('ct_season_notes');
    const i = all.findIndex((r) => r.id === id);
    if (i < 0) throw plain(gone);
    all[i] = { ...all[i], ...row, updated_at: new Date().toISOString() };
    local.write('ct_season_notes', all);
    return noteFromRow(all[i]);
  }
  const res = await supabase.from('playbook_notes').update(row).eq('id', id).select(NOTE_COLS);
  return noteFromRow(firstOr(rowsOf(res), gone));
}

export async function deleteNote(id) {
  const gone = 'That note could not be deleted. It may be gone already, or it is not yours.';
  if (!isConfigured) {
    const all = local.read('ct_season_notes');
    if (!all.some((r) => r.id === id)) throw plain(gone);
    local.write('ct_season_notes', all.filter((r) => r.id !== id));
    return;
  }
  firstOr(rowsOf(await supabase.from('playbook_notes').delete().eq('id', id).select('id')), gone);
}

// May this person change this note? (The database decides; this only hides buttons.)
export const ownsNote = (note, { me, user } = {}) =>
  !!note && ((!!me?.id && note.authorMemberId === me.id) || (!!user?.uid && note.createdBy === user.uid) || (user?.isDemo && note.createdBy === 'demo'));

// ── Announcements ────────────────────────────────────
const ANN_COLS = 'id, body, link, expires_at, created_at';
const annFromRow = (r) => ({ id: r.id, body: r.body, link: r.link || '', expiresAt: r.expires_at, createdAt: r.created_at });
let annCache = null; // { at, promise }: one fetch serves every banner for a few minutes
const ANN_FRESH_MS = 3 * 60000;

// The current ones, newest first. Admins can read expired ones too; they are left out here.
export function fetchAnnouncements({ fresh = false } = {}) {
  if (!fresh && annCache && Date.now() - annCache.at < ANN_FRESH_MS) return annCache.promise;
  const now = new Date().toISOString();
  const promise = (async () => {
    if (!isConfigured) return local.read('ct_season_announcements').filter((r) => r.expires_at > now).sort((a, b) => b.created_at.localeCompare(a.created_at)).map(annFromRow);
    const res = await supabase.from('announcements').select(ANN_COLS).gt('expires_at', now).order('created_at', { ascending: false }).limit(10);
    return rowsOf(res).map(annFromRow);
  })();
  annCache = { at: Date.now(), promise };
  promise.catch(() => { if (annCache?.promise === promise) annCache = null; }); // a failure is not kept
  return promise;
}

// Admins only (the database refuses anyone else). days: how long it shows, 1 to 60.
export async function addAnnouncement({ body, link = '', days = 7 }) {
  const problem = checkAnnouncement({ body, link, days });
  if (problem) throw plain(problem);
  const row = { body: String(body).trim(), link: String(link || '').trim(), expires_at: expiresAfter(days) };
  annCache = null;
  if (!isConfigured) {
    const saved = { ...row, id: newId(), created_at: new Date().toISOString() };
    local.write('ct_season_announcements', [...local.read('ct_season_announcements'), saved]);
    return annFromRow(saved);
  }
  return annFromRow(firstOr(rowsOf(await supabase.from('announcements').insert(row).select(ANN_COLS)), 'The announcement was not saved. Please try again.'));
}

export async function deleteAnnouncement(id) {
  annCache = null;
  const gone = 'That announcement could not be deleted. It may be gone already.';
  if (!isConfigured) {
    const all = local.read('ct_season_announcements');
    if (!all.some((r) => r.id === id)) throw plain(gone);
    local.write('ct_season_announcements', all.filter((r) => r.id !== id));
    return;
  }
  firstOr(rowsOf(await supabase.from('announcements').delete().eq('id', id).select('id')), gone);
}

// Hidden on this device once dismissed.
const DISMISSED = 'ct_dismissed_announcements';
export const dismissedAnnouncements = () => new Set(local.read(DISMISSED));
export function dismissAnnouncement(id) {
  try { local.write(DISMISSED, [...dismissedAnnouncements(), id].slice(-50)); } catch { /* private mode: hidden until reload */ }
}

// ── Calendar file ────────────────────────────────────
// The public address of deadlines.ics, written by the sync. '' without a database.
export function calendarFileUrl() {
  if (!isConfigured) return '';
  try { return supabase.storage.from('calendar').getPublicUrl('deadlines.ics').data?.publicUrl || ''; } catch { return ''; }
}
// Is the file there yet? true, false, or null when that could not be checked.
export async function calendarFileReady(url) {
  if (!url) return false;
  try {
    const res = await fetch(url, { method: 'HEAD', cache: 'no-store' });
    return res.ok ? true : res.status === 404 || res.status === 400 ? false : null;
  } catch { return null; }
}
