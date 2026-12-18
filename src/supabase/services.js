import { supabase, isConfigured } from './config';
import { seedCompetitions } from '../data/seedData';

// Bump when a deploy REQUIRES every client to reload (schema changes).
// Admins raise app_config.min_client_version to force stale tabs to update.
export const APP_VERSION = 4;

// ─────────────────────────────────────────────────────
// Supabase data model (see supabase/schema.sql):
//   members, competitions, teams, team_members, interests — relational, RLS'd
//   app_config — singleton row
//
// This module keeps the exact API + shapes the pages already use (camelCase
// comps carrying a `teams` map with memberIds arrays), reconstructed from a
// small client cache fed by one realtime channel. Postgres does the hard
// parts: FK cascades (no ghost members), unique (competition_id, member_id)
// (one team per person per comp), RPCs for the multi-row atomic ops.
// ─────────────────────────────────────────────────────

export const isDemoMode = () => !isConfigured;
export const demoUser = { uid: 'demo', displayName: 'Demo user', email: 'demo@this-device', isDemo: true };

// ── Status (what App tells the user about the connection) ──
//   problem: null | 'blocked' (the account may not read the data)
//   load:    'loading' | 'ok' | 'failed' (did the last load work?)
//   busy:    a load is running right now
//   live:    false once the realtime connection has been gone for a while
// Being offline is handled by navigator.onLine in App.
let status = { mode: isConfigured ? 'live' : 'demo', problem: null, load: isConfigured ? 'loading' : 'ok', busy: false, live: true };
const statusListeners = new Set();
export function subscribeStatus(cb) {
  statusListeners.add(cb);
  cb(status);
  return () => statusListeners.delete(cb);
}
const setStatus = (patch) => {
  if (Object.keys(patch).every((k) => status[k] === patch[k])) return;
  status = { ...status, ...patch };
  statusListeners.forEach((cb) => cb(status));
};

// ── Errors ───────────────────────────────────────────
// supabase-js returns errors instead of throwing them. Turn them into real
// Errors that carry the database code and HTTP status, so errorText() can
// explain them and callers can tell "not migrated yet" from "failed".
const toError = (res) => Object.assign(new Error(res.error?.message || 'Request failed'), {
  code: String(res.error?.code || ''), status: res.status || res.error?.status || 0,
});
const throwIfError = (res) => { if (res.error) throw toError(res); return res.data; };
const rpc = async (name, args) => {
  const res = await supabase.rpc(name, args);
  if (res.error) throw Object.assign(toError(res), { fromRpc: true });
  return res.data;
};
// A message written by us, safe to show word for word.
const plainError = (message) => Object.assign(new Error(message), { plain: true });
// An update or delete that RLS refuses is not an error in Postgres: it just
// touches no rows. Ask for the rows back and say so when there are none.
const mustSave = (rows) => {
  if (!rows || (Array.isArray(rows) && !rows.length)) throw plainError('Nothing was saved. You may not have permission, or it was deleted.');
  return Array.isArray(rows) ? rows[0] : rows;
};
const isBlocked = (e) => e.code === '42501' || e.code === 'PGRST301' || e.status === 401 || e.status === 403;
// Function, column or table that this database does not have (migration not run yet).
const isMissing = (e) => ['PGRST202', 'PGRST204', 'PGRST205', '42883', '42703', '42P01'].includes(e.code);
const isOffline = (e) => !e.code && (e.status === 0 || /failed to fetch|networkerror|load failed|fetch failed|timeout|abort/i.test(e.message));

// One plain sentence for any failed save. Messages raised on purpose by our
// database functions are shown as they are.
export function errorText(e, fallback = 'That didn’t save. Please try again.') {
  if (!e) return fallback;
  const msg = String(e.message || '').trim();
  if (e.plain) return msg;
  if (msg === 'offline' || isOffline(e)) return 'Can’t reach CaseTracker right now. Check your internet and try again.';
  if (/row-level security|permission denied/i.test(msg)) return 'You don’t have permission to do that. Ask an admin for help.';
  if (['PGRST301', 'PGRST303'].includes(e.code) || (e.status === 401 && e.code !== 'P0001')) return 'Your sign-in has run out. Reload the page and sign in again.';
  if (isMissing(e)) return 'The database needs an update before this works. Please tell an admin.';
  if (e.code === '23505') return 'That is already on the list.';
  if (msg && (/^(P0|42501)/.test(e.code) || (e.fromRpc && /^(22|23514|28|55)/.test(e.code)))) return msg;
  if (e.status === 429 || e.status >= 500) return 'CaseTracker is busy right now. Please try again in a minute.';
  return fallback;
}

const genId = (prefix) => `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
export const newTeamId = () => genId('team');
// A form makes its id once, so trying again after a lost answer can't add the
// same thing twice.
export const newId = (kind) => genId(kind);
// Insert with a known id. If the first try did arrive and only the answer was
// lost, the row is already there: that counts as saved.
async function insertOnce(table, rows) {
  const res = await supabase.from(table).insert(rows).select();
  if (res.error?.code !== '23505') return res;
  const again = await supabase.from(table).select('*').in('id', rows.map((r) => r.id));
  return again.data?.length === rows.length ? again : res;
}
const clean = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

// ── Row ↔ app-shape mapping ──────────────────────────
const rowToMember = (r) => clean({
  id: r.id, name: r.name, gender: r.gender, background: r.background, domain: r.domain,
  section: r.section || '', color: r.color || '', email: r.email || undefined,
  uid: r.user_id || undefined, claimedAt: r.claimed_at || undefined, createdAt: r.created_at,
  batch: r.batch || '', // '' (or no such column yet) counts as the current batch
  emailImported: !!r.email_imported, // the name is reserved for that address
  // What they are good at and care about, written by the person (new database only).
  skills: r.skills || [], themes: r.themes || [], bio: r.bio || '',
});
const memberToRow = (m) => clean({
  name: m.name, gender: m.gender, background: m.background, domain: m.domain,
  section: m.section, color: m.color, email: m.email ? String(m.email).toLowerCase() : m.email,
  batch: m.batch || undefined,
});

const rowToTeam = (r) => ({
  name: r.name, registered: r.registered, round: r.round, result: r.result,
  locked: r.locked, leadId: r.lead_id || '', notes: r.notes || '', createdAt: r.created_at,
  createdBy: r.created_by || '', // '' when unknown (older teams, or no such column yet)
  // true: anyone can join. false: people ask first. undefined: a database that
  // doesn't know about asking yet, where everyone joins directly.
  openJoin: r.open_join, openToRequests: r.open_to_requests !== false,
  // undefined on the old database, which has no stages: the app then shows
  // "Registered" alone.
  stage: r.stage, lookingFor: r.looking_for || [], updatedAt: r.updated_at,
});
const teamPatchToRow = (p) => clean({
  name: p.name, registered: p.registered, round: p.round, result: p.result,
  locked: p.locked, lead_id: p.leadId, notes: p.notes, open_join: p.openJoin,
  stage: p.stage, looking_for: p.lookingFor, open_to_requests: p.openToRequests,
});
const rowToRequest = (r) => ({
  id: r.id, teamId: r.team_id, memberId: r.member_id, direction: r.direction, message: r.message || '', createdAt: r.created_at,
});
const rowToTask = (r) => ({
  id: r.id, teamId: r.team_id, title: r.title, kind: r.kind || 'task', due: r.due || '',
  assigneeId: r.assignee_id || '', done: !!r.done, doneAt: r.done_at || '', createdAt: r.created_at, updatedAt: r.updated_at || '',
});
const taskToRow = (t) => clean({
  title: t.title, kind: t.kind, due: t.due === '' ? null : t.due,
  assignee_id: t.assigneeId === '' ? null : t.assigneeId, done: t.done,
});
const rowToLink = (r) => ({ id: r.id, teamId: r.team_id, label: r.label, url: r.url, createdAt: r.created_at });

const compToRow = (c) => clean({
  name: c.name, organizer: c.organizer, description: c.description,
  problem_statement: c.problemStatement, format: c.format, image_url: c.imageUrl,
  external_link: c.externalLink, team_size_min: c.teamSizeMin, team_size: c.teamSize,
  team_size_label: c.teamSizeLabel, rounds: c.rounds, deadline: c.deadline === '' ? null : c.deadline,
  prize: c.prize, reg_fee: c.regFee, eligibility: c.eligibility, tags: c.tags,
  status: c.status, is_individual: c.isIndividual, unconfirmed: c.unconfirmed,
  timeline: c.timeline, archived: c.archived, unstop_id: c.unstopId, source: c.source,
  seed_key: c.seedKey, register_count: c.registerCount, views_count: c.viewsCount,
});
const rowToComp = (r) => ({
  id: r.id, name: r.name, organizer: r.organizer, description: r.description,
  problemStatement: r.problem_statement, format: r.format, imageUrl: r.image_url,
  externalLink: r.external_link, teamSizeMin: r.team_size_min, teamSize: r.team_size,
  teamSizeLabel: r.team_size_label, rounds: r.rounds, deadline: r.deadline || '',
  prize: r.prize, regFee: r.reg_fee, eligibility: r.eligibility, tags: r.tags || [],
  status: r.status, isIndividual: r.is_individual, unconfirmed: r.unconfirmed,
  timeline: r.timeline || [], archived: r.archived, unstopId: r.unstop_id || undefined,
  source: r.source || undefined, seedKey: r.seed_key || undefined,
  registerCount: r.register_count, viewsCount: r.views_count,
  createdBy: r.created_by || '', createdAt: r.created_at,
  teams: {}, interestedIds: [],
});
const rowToConfig = (r) => (r ? {
  adminEmails: r.admin_emails || [], emailPattern: r.email_pattern || '',
  banned: r.banned || [], dismissedSeedKeys: r.dismissed_seed_keys || [],
  minClientVersion: r.min_client_version || 0, migratedAt: r.migrated_at || null,
  currentBatch: r.current_batch || '',
  upgraded: 'current_batch' in r, // the December 2026 database update is installed
} : null);

// ── Local (demo-only) store — unchanged from v2 ──────
const LS = {
  read(key, fallback) {
    try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : fallback; }
    catch { return fallback; }
  },
  write(key, value) { localStorage.setItem(key, JSON.stringify(value)); },
};
const demo = {
  listeners: { roster: new Set(), comps: new Set(), config: new Set(), requests: new Set() },
  roster() { return LS.read('ct2_roster', {}); },
  comps() {
    const existing = LS.read('ct2_comps', null);
    if (existing) {
      return existing.map((c) => ({
        ...c, teams: Object.fromEntries(Object.entries(c.teams || {}).map(([id, t]) => [id, {
          openJoin: false, createdBy: '', stage: t.registered ? 'registered' : 'forming', lookingFor: [], openToRequests: true, ...t,
        }])),
      }));
    }
    const seeded = seedCompetitions.map(({ id, ...c }) => ({
      ...c, id: `seed_${c.seedKey}`, archived: false, teams: {}, interestedIds: [], createdAt: new Date().toISOString(),
    }));
    LS.write('ct2_comps', seeded);
    return seeded;
  },
  config() {
    return { currentBatch: '', upgraded: true, ...LS.read('ct2_config', { adminEmails: ['demo@this-device'], banned: [], dismissedSeedKeys: [] }) };
  },
  saveRoster(r) { LS.write('ct2_roster', r); demo.listeners.roster.forEach((cb) => cb(r)); },
  saveComps(c) { LS.write('ct2_comps', c); demo.listeners.comps.forEach((cb) => cb(c)); },
  saveConfig(c) { LS.write('ct2_config', c); demo.listeners.config.forEach((cb) => cb(demo.config())); },
  requests() { return LS.read('ct2_requests', []); }, // pending only
  saveRequests(r) { LS.write('ct2_requests', r); demo.listeners.requests.forEach((cb) => cb(r)); },
  sub(kind, cb, snapshot) {
    demo.listeners[kind].add(cb);
    cb(snapshot());
    return () => demo.listeners[kind].delete(cb);
  },
  patchComp(compId, fn) {
    const comps = demo.comps().map((c) => (c.id === compId ? fn({ ...c, teams: { ...(c.teams || {}) } }) : c));
    demo.saveComps(comps);
  },
};
const demoRosterArray = (r) =>
  Object.entries(r).map(([id, m]) => ({ id, ...m })).sort((a, b) => (a.name || '').localeCompare(b.name || ''));

// ── Live cache + realtime engine ─────────────────────
const cache = {
  members: new Map(),   // id → row
  comps: new Map(),     // id → row (live/non-archived only)
  teams: new Map(),     // id → row
  tm: new Map(),        // `${team_id}|${member_id}` → row
  interests: new Map(), // `${competition_id}|${member_id}` → row
  requests: new Map(),  // id → row (pending only; the database shows you only your own and your teams')
  config: undefined,
};
// Asking to join, batches and the rest came with one database update. Its
// settings row tells whether it is there, so nothing has to be tried and fail.
const upgraded = () => !!cache.config && 'current_batch' in cache.config;
const listeners = { roster: new Set(), comps: new Set(), config: new Set(), requests: new Set() };
let engineUsers = 0;
let emitTimer = null;
let loaded = false; // first refetchAll done — before that, don't serve empty caches

const byCreatedDesc = (a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''));

function shapeMembers() {
  return [...cache.members.values()].map(rowToMember)
    .sort((a, b) => (a.name || '').localeCompare(b.name || ''));
}
function shapeComps(compRows) {
  const teamsByComp = new Map();
  for (const t of cache.teams.values()) {
    if (!teamsByComp.has(t.competition_id)) teamsByComp.set(t.competition_id, []);
    teamsByComp.get(t.competition_id).push(t);
  }
  const membersByTeam = new Map();
  for (const tm of cache.tm.values()) {
    if (!membersByTeam.has(tm.team_id)) membersByTeam.set(tm.team_id, []);
    membersByTeam.get(tm.team_id).push(tm);
  }
  const interestsByComp = new Map();
  for (const i of cache.interests.values()) {
    if (!interestsByComp.has(i.competition_id)) interestsByComp.set(i.competition_id, []);
    interestsByComp.get(i.competition_id).push(i.member_id);
  }
  return compRows.map((row) => {
    const comp = rowToComp(row);
    comp.interestedIds = interestsByComp.get(row.id) || [];
    for (const t of teamsByComp.get(row.id) || []) {
      const tms = (membersByTeam.get(t.id) || [])
        .sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')));
      comp.teams[t.id] = { ...rowToTeam(t), memberIds: tms.map((tm) => tm.member_id) };
    }
    return comp;
  }).sort(byCreatedDesc);
}
const shapeRequests = () => [...cache.requests.values()].map(rowToRequest)
  .sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
function emit() {
  clearTimeout(emitTimer);
  if (!loaded) return; // empty caches would look like an empty app
  emitTimer = setTimeout(() => {
    const members = shapeMembers();
    const comps = shapeComps([...cache.comps.values()]);
    const config = rowToConfig(cache.config ?? null);
    listeners.roster.forEach((cb) => cb(members));
    listeners.comps.forEach((cb) => cb(comps));
    listeners.config.forEach((cb) => cb(cache.config === undefined ? undefined : config));
    const requests = shapeRequests();
    listeners.requests.forEach((cb) => cb(requests));
  }, 40); // coalesce realtime bursts into one render
}

// PostgREST caps a select at 1000 rows — team_members alone can exceed that
// at batch scale, so every bulk read pages.
// The signal ends a load that hangs. The library's own retries are off here:
// they wait fixed times, so every open tab would come back at the same moment.
async function fetchAll(build, signal) {
  const PAGE = 1000;
  const out = [];
  for (let from = 0; ; from += PAGE) {
    let q = build().range(from, from + PAGE - 1);
    if (signal) q = q.abortSignal(signal).retry(false);
    const rows = throwIfError(await q);
    out.push(...rows);
    if (rows.length < PAGE) return out;
  }
}

// Large id lists are chunked — .in() puts every id in the GET query string,
// and an unbounded archive would eventually overflow URL limits.
async function fetchAllIn(table, ids, orderCols, signal, cols = '*') {
  const CHUNK = 150;
  const out = [];
  for (let i = 0; i < ids.length; i += CHUNK) {
    const slice = ids.slice(i, i + CHUNK);
    out.push(...await fetchAll(() => {
      let q = supabase.from(table).select(cols).in('competition_id', slice);
      orderCols.forEach((c) => { q = q.order(c); });
      return q;
    }, signal));
  }
  return out;
}

// Nice to have: the page works without it, so a failure is not a failed load.
const fetchRequests = async (signal) => {
  let q = supabase.from('team_requests').select('*').eq('status', 'pending');
  if (signal) q = q.abortSignal(signal).retry(false);
  const { data } = await q;
  return data || null;
};
async function loadRequests() {
  if (!upgraded()) return;
  hold();
  try {
    const rows = await fetchRequests();
    if (rows) cache.requests = new Map(rows.map((r) => [r.id, r]));
  } finally { release(); }
}
let requestsTimer = null;
const requestsSoon = () => { clearTimeout(requestsTimer); requestsTimer = setTimeout(() => loadRequests().catch(() => {}), 600); };

// Only the columns the app uses: these two tables are most of the board.
const TM_COLS = 'team_id,member_id,competition_id,created_at';
const INT_COLS = 'competition_id,member_id';
const fetchBoardOf = (ids, signal) => Promise.all([
  fetchAllIn('teams', ids, ['id'], signal),
  fetchAllIn('team_members', ids, ['team_id', 'member_id'], signal, TM_COLS),
  fetchAllIn('interests', ids, ['competition_id', 'member_id'], signal, INT_COLS),
]);

async function refetchAll(signal) {
  hold();
  try {
    const [memRows, compRows, cfg] = await Promise.all([
      fetchAll(() => supabase.from('members').select('*').order('id'), signal),
      fetchAll(() => supabase.from('competitions').select('*').eq('archived', false).order('id'), signal),
      supabase.from('app_config').select('*').abortSignal(signal).retry(false).maybeSingle().then(throwIfError),
    ]);
    const compIds = compRows.map((c) => c.id);
    const isNew = !!cfg && 'current_batch' in cfg;
    // Where each competition's board stood, read before the board itself, so
    // a change saved in between is caught by the next "what changed" check.
    const versions = isNew && !deltaOff
      ? await fetchAllIn('board_activity', compIds, ['competition_id'], signal, 'competition_id,changed_at').catch((e) => { if (isMissing(e)) deltaOff = true; else throw e; return null; })
      : null;
    const [[teams, tms, ints], reqs] = await Promise.all([fetchBoardOf(compIds, signal), isNew ? fetchRequests(signal) : []]);
    if (signal.aborted) throw new Error('timeout');
    cache.members = new Map(memRows.map((r) => [r.id, r]));
    cache.comps = new Map(compRows.map((r) => [r.id, r]));
    cache.teams = new Map(teams.map((r) => [r.id, r]));
    cache.tm = new Map(tms.map((r) => [`${r.team_id}|${r.member_id}`, r]));
    cache.interests = new Map(ints.map((r) => [`${r.competition_id}|${r.member_id}`, r]));
    if (reqs) cache.requests = new Map(reqs.map((r) => [r.id, r]));
    cache.config = cfg || null;
    boardSeen = new Map((versions || []).map((v) => [v.competition_id, v.changed_at]));
    marks = versions ? {
      members: newest(memRows, 'updated_at'), comps: newest(compRows, 'updated_at'), board: newest(versions, 'changed_at'),
    } : null;
    loaded = true;
    // Row security hides everything from an account it does not accept, so a
    // load that "works" but brings back nothing at all means no access.
    setStatus({ problem: !cfg && !memRows.length && !compRows.length ? 'blocked' : null });
  } finally {
    release();
  }
}

// ── Loading only what changed (new database) ────────
// Opening the app, coming back to it and reconnecting used to load the whole
// board (about 160 KB at 500 people and 150 competitions). On the new database
// the app keeps what it has, also on this device between visits, and asks for
// what changed since: people and competitions by their change time, and the
// board of each competition whose board_activity time moved. Deletions are
// caught by counting (people, competitions) and by reloading a changed
// competition's board whole (teams, places, interests).
const MARGIN = 120000; // also re-read the two minutes before, for saves still in flight then
let marks = null; // newest change times seen, as the database wrote them
let boardSeen = new Map(); // competition id → the board_activity time its board was loaded at
let deltaOff = false; // no board_activity table after all: always load everything
const canDelta = () => loaded && !!marks && upgraded() && !deltaOff;
const newest = (rows, col, was = null) => rows.reduce((m, r) => (r[col] && (!m || stamp(r[col]) > stamp(m)) ? r[col] : m), was);
const since = (mark) => new Date(mark ? Date.parse(String(mark).replace(/\.\d+/, '')) - MARGIN : 0).toISOString();
const withSignal = (q, signal) => (signal ? q.abortSignal(signal).retry(false) : q);
const countOf = (res) => { throwIfError(res); return typeof res.count === 'number' ? res.count : null; };

function dropBoard(ids) {
  const set = new Set(ids);
  for (const map of [cache.teams, cache.tm, cache.interests]) for (const [k, r] of map) if (set.has(r.competition_id)) map.delete(k);
  ids.forEach((id) => boardSeen.delete(id));
}
// Reload the boards of these competitions whole. versions: [{ competition_id, changed_at }]
async function loadBoards(ids, versions, signal) {
  ids = [...new Set(ids)].filter((id) => cache.comps.has(id));
  if (!ids.length) return;
  const [teams, tms, ints] = await fetchBoardOf(ids, signal);
  if (signal?.aborted) throw new Error('timeout');
  dropBoard(ids);
  teams.forEach((r) => cache.teams.set(r.id, r));
  tms.forEach((r) => cache.tm.set(`${r.team_id}|${r.member_id}`, r));
  ints.forEach((r) => cache.interests.set(`${r.competition_id}|${r.member_id}`, r));
  for (const v of versions) if (ids.includes(v.competition_id)) boardSeen.set(v.competition_id, v.changed_at);
}
// Rows the count says are missing or extra: compare ids, then fetch what is missing.
async function reconcile(table, map, count, signal, archivedToo = true) {
  if (count === null || map.size === count) return { gone: [], added: [] };
  const ids = await fetchAll(() => { let q = supabase.from(table).select('id').order('id'); if (!archivedToo) q = q.eq('archived', false); return q; }, signal);
  const there = new Set(ids.map((r) => r.id));
  const gone = [...map.keys()].filter((id) => !there.has(id));
  gone.forEach((id) => map.delete(id));
  const missing = [...there].filter((id) => !map.has(id));
  for (let i = 0; i < missing.length; i += 150) {
    const rows = throwIfError(await withSignal(supabase.from(table).select('*').in('id', missing.slice(i, i + 150)), signal));
    rows.forEach((r) => map.set(r.id, r));
  }
  return { gone, added: missing };
}

async function refreshChanged(signal) {
  hold();
  try {
    const [memRows, memCount, compRows, compCount, versions, cfg, reqs] = await Promise.all([
      fetchAll(() => supabase.from('members').select('*').gte('updated_at', since(marks.members)).order('id'), signal),
      withSignal(supabase.from('members').select('id', { count: 'exact', head: true }), signal).then(countOf),
      fetchAll(() => supabase.from('competitions').select('*').gte('updated_at', since(marks.comps)).order('id'), signal),
      withSignal(supabase.from('competitions').select('id', { count: 'exact', head: true }).eq('archived', false), signal).then(countOf),
      fetchAll(() => supabase.from('board_activity').select('competition_id,changed_at').gte('changed_at', since(marks.board)).order('competition_id'), signal),
      withSignal(supabase.from('app_config').select('*').maybeSingle(), signal).then(throwIfError),
      fetchRequests(signal),
    ]);
    if (signal?.aborted) throw new Error('timeout');
    // No settings row: this account may not read any more (banned, or the
    // email pattern changed). The full load says so; the copy goes.
    if (!cfg) {
      marks = null;
      try { localStorage.removeItem(BOARD_CACHE_KEY); } catch { /* no storage */ }
      await refetchAll(signal);
      return;
    }
    memRows.forEach((r) => cache.members.set(r.id, r));
    await reconcile('members', cache.members, memCount, signal);
    const need = [];
    for (const r of compRows) {
      if (r.archived) { if (cache.comps.delete(r.id)) dropBoard([r.id]); continue; }
      if (!cache.comps.has(r.id)) need.push(r.id); // new, or back from the archive
      cache.comps.set(r.id, r);
    }
    const fixed = await reconcile('competitions', cache.comps, compCount, signal, false);
    dropBoard(fixed.gone);
    need.push(...fixed.added);
    for (const v of versions) if (cache.comps.has(v.competition_id) && boardSeen.get(v.competition_id) !== v.changed_at) need.push(v.competition_id);
    await loadBoards(need, versions, signal);
    if (reqs) cache.requests = new Map(reqs.map((r) => [r.id, r]));
    cache.config = cfg || null;
    marks = {
      members: newest(memRows, 'updated_at', marks.members),
      comps: newest(compRows, 'updated_at', marks.comps),
      board: newest(versions, 'changed_at', marks.board),
    };
  } finally {
    release();
  }
}

// Bring the competitions now on screen up to date, if their board moved.
async function freshen(ids) {
  if (!canDelta()) return;
  ids = [...new Set(ids)].filter((id) => cache.comps.has(id));
  if (!ids.length) return;
  hold();
  try {
    const versions = throwIfError(await supabase.from('board_activity').select('competition_id,changed_at').in('competition_id', ids));
    await loadBoards(versions.filter((v) => boardSeen.get(v.competition_id) !== v.changed_at).map((v) => v.competition_id), versions);
  } catch { /* the next open or reconnect catches up */ } finally { release(); }
}

// ── A copy on this device ────────────────────────────
// So opening the app again loads only what changed. Per account, dropped on
// sign-out and after ten days.
const KEEP_DAYS = 10;
const BOARD_CACHE_KEY = 'casetracker-board';
let forgetOnSignOut = () => {
  forgetOnSignOut = () => {};
  supabase.auth.onAuthStateChange((event) => {
    if (event === 'SIGNED_OUT') { try { localStorage.removeItem(BOARD_CACHE_KEY); } catch { /* no storage */ } }
  });
};
const CACHE_VERSION = `${APP_VERSION}.1`;
let hydrating = null;
let saveTimer = null;
const myUid = () => supabase.auth.getSession().then(({ data }) => data.session?.user?.id || null, () => null);
async function hydrate() {
  try {
    const raw = localStorage.getItem(BOARD_CACHE_KEY);
    if (!raw || loaded) return;
    const saved = JSON.parse(raw);
    const uid = await myUid();
    if (loaded) return;
    if (!uid || saved.user !== uid || saved.v !== CACHE_VERSION || Date.now() - saved.at > KEEP_DAYS * 864e5) {
      localStorage.removeItem(BOARD_CACHE_KEY);
      return;
    }
    cache.members = new Map(saved.members.map((r) => [r.id, r]));
    cache.comps = new Map(saved.comps.map((r) => [r.id, r]));
    cache.teams = new Map(saved.teams.map((r) => [r.id, r]));
    cache.tm = new Map(saved.tm.map((r) => [`${r.team_id}|${r.member_id}`, r]));
    cache.interests = new Map(saved.interests.map((r) => [`${r.competition_id}|${r.member_id}`, r]));
    cache.config = saved.config;
    marks = saved.marks;
    boardSeen = new Map(saved.boardSeen);
    loaded = true;
    emit();
  } catch { /* a bad copy: load everything */ }
}
function saveSoon() {
  if (saveTimer || !canDelta()) return;
  saveTimer = setTimeout(async () => {
    saveTimer = null;
    const uid = await myUid();
    if (!uid || !canDelta()) return;
    try {
      const body = JSON.stringify({
        v: CACHE_VERSION, user: uid, at: Date.now(), marks, boardSeen: [...boardSeen], config: cache.config,
        members: [...cache.members.values()], comps: [...cache.comps.values()],
        teams: [...cache.teams.values()], tm: [...cache.tm.values()], interests: [...cache.interests.values()],
      });
      if (body.length > 3500000) localStorage.removeItem(BOARD_CACHE_KEY); // too big for the browser's space; load it each time
      else localStorage.setItem(BOARD_CACHE_KEY, body);
    } catch { try { localStorage.removeItem(BOARD_CACHE_KEY); } catch { /* no storage */ } }
  }, 3000);
}

const teamsMissing = new Set(); // competitions back from the archive whose teams are not loaded yet
const tableHandlers = {
  members: (e) => applyRow(cache.members, e, (r) => r.id),
  competitions: (e) => {
    // live cache holds only non-archived comps
    if (e.eventType === 'DELETE') { cache.comps.delete(e.old.id); return; }
    if (isStale(cache.comps.get(e.new.id), e)) return;
    if (e.new.archived) { cache.comps.delete(e.new.id); return; }
    // Back from the archive: its teams were never loaded.
    const back = e.eventType === 'UPDATE' && !e.local && !cache.comps.has(e.new.id);
    cache.comps.set(e.new.id, e.new);
    if (back) {
      // Everyone gets it at once, so spread the reloads out; whoever opens
      // the page first loads it straight away (loadTeamsIfMissing).
      teamsMissing.add(e.new.id);
      setTimeout(() => { if (teamsMissing.has(e.new.id) && cache.comps.has(e.new.id)) refreshCompetition(e.new.id).catch(() => {}); }, random(300, 4000));
    }
  },
  teams: (e) => applyRow(cache.teams, e, (r) => r.id),
  team_members: (e) => {
    applyRow(cache.tm, e, (r) => (r.team_id && r.member_id ? `${r.team_id}|${r.member_id}` : null));
    // Someone put me in a team (they accepted my request, or an admin): its
    // requests are mine to see now.
    if (e.eventType === 'INSERT' && !e.local) {
      const uid = cache.members.get(e.new.member_id)?.user_id;
      if (uid) supabase.auth.getSession().then(({ data }) => { if (data.session?.user?.id === uid) requestsSoon(); }, () => {});
    }
  },
  interests: (e) => applyRow(cache.interests, e, (r) => (r.competition_id && r.member_id ? `${r.competition_id}|${r.member_id}` : null)),
  app_config: (e) => { if (e.eventType !== 'DELETE') cache.config = e.new; },
  team_requests: (e) => {
    if (e.eventType !== 'DELETE' && e.new.status === 'pending') cache.requests.set(e.new.id, e.new);
    else cache.requests.delete((e.eventType === 'DELETE' ? e.old : e.new).id);
    // Accepted: someone joined a team, maybe me into a team I don't watch yet.
    if (e.eventType === 'UPDATE' && e.new.status === 'accepted' && !e.local) {
      const comp = cache.teams.get(e.new.team_id)?.competition_id;
      if (comp) setTimeout(() => freshen([comp]), random(500, 2000));
    }
  },
};
const BOARD_TABLES = ['members', 'competitions', 'teams', 'team_members', 'interests', 'app_config'];

// Change times as one sortable number, to the microsecond: realtime and the
// API both send '2026-12-18T10:00:00.123456+00:00'.
const stamp = (s) => {
  if (!s) return null;
  const ms = Date.parse(String(s).replace(/\.\d+/, ''));
  if (Number.isNaN(ms)) return null;
  const frac = (String(s).match(/\.(\d+)/) || [])[1] || '';
  return ms * 1000 + Number(frac.slice(0, 6).padEnd(6, '0'));
};
// An answer that arrives after a newer version of the same row (the late reply
// to my own save, after a teammate's change came in live) must not undo it.
const isStale = (cached, e) => {
  if (e.eventType !== 'UPDATE' || !cached) return false;
  const was = stamp(cached.updated_at), now = stamp(e.new?.updated_at);
  return was !== null && now !== null && now < was;
};
// Rows deleted a moment ago, so the late answer to a save can't bring them back.
const gone = new Map(); // key → when
const GONE_FOR = 120000;
function applyRow(map, e, keyOf) {
  if (e.eventType === 'DELETE') {
    const k = keyOf(e.old || {});
    if (k) { map.delete(k); gone.set(k, Date.now()); }
    if (gone.size > 500) for (const [key, at] of gone) if (Date.now() - at > GONE_FOR) gone.delete(key);
    return;
  }
  if (e.fresh) gone.delete(keyOf(e.new));
  else if (e.local && e.new.updated_at && Date.now() - (gone.get(keyOf(e.new)) || 0) < GONE_FOR) return;
  if (isStale(map.get(keyOf(e.new)), e)) return;
  // A key-changing UPDATE (e.g. merge_members repointing team_members pks)
  // must evict the old key or a ghost row lingers in every client's cache.
  if (e.eventType === 'UPDATE') {
    const oldKey = keyOf(e.old || {});
    const newKey = keyOf(e.new);
    if (oldKey && newKey && oldKey !== newKey) map.delete(oldKey);
  }
  const k = keyOf(e.new);
  if (k) map.set(k, e.new);
}

// Events that land while a fetch is in flight are applied at once AND kept, to
// be replayed onto the fresh maps. Otherwise a change committed between the
// SELECT snapshots and the map swap would be lost until the next event.
let holds = 0;
let pendingEvents = [];
const hold = () => { holds++; };
const release = () => {
  holds = Math.max(0, holds - 1);
  if (holds) return;
  const replay = pendingEvents;
  pendingEvents = [];
  replay.forEach(([table, payload]) => tableHandlers[table](payload));
  emit();
};
function handleEvent(table, payload) {
  if (holds) pendingEvents.push([table, payload]);
  tableHandlers[table](payload);
  emit();
}
// Our own saves go through the same door, so the screen is right straight away
// even when the realtime connection is down. The echo from realtime is harmless.
// fresh: a row we just created (it may reuse the id of one deleted a moment ago).
const localPut = (table, row, fresh = false) => { if (row) handleEvent(table, { eventType: 'UPDATE', new: row, old: {}, local: true, fresh }); };
const localDrop = (table, row) => handleEvent(table, { eventType: 'DELETE', old: row, local: true });

// ── Loading, with retries ────────────────────────────
// One load at a time. A failed load tries again by itself after a growing,
// random wait, so 150 open tabs don't all come back at the same moment.
const LOAD_TIMEOUT = 45000;
const random = (min, max) => min + Math.random() * (max - min);
let inFlight = null;
let loadTimer = null;
let failures = 0;
let lastLoadAt = 0;

function scheduleLoad(ms) {
  clearTimeout(loadTimer);
  loadTimer = setTimeout(load, ms);
}
function load() {
  clearTimeout(loadTimer);
  if (inFlight) return inFlight.done;
  const job = { abort: new AbortController() };
  const timeout = setTimeout(() => job.abort.abort(), LOAD_TIMEOUT);
  inFlight = job;
  lastLoadAt = Date.now();
  setStatus({ busy: true });
  job.done = Promise.resolve(hydrating)
    .then(() => (canDelta() ? refreshChanged(job.abort.signal) : refetchAll(job.abort.signal)))
    .then(() => null, (e) => e).then((error) => {
    clearTimeout(timeout);
    if (inFlight !== job) return; // the engine stopped meanwhile
    inFlight = null;
    if (error && isMissing(error) && canDelta()) deltaOff = true; // no board_activity: load everything from now on
    if (!error) {
      failures = 0;
      setStatus({ load: 'ok', busy: false });
      if (channel && channelIsFull && canDelta()) { closeChannel(); openChannel(); } // the board is live per page now
      openRequestChannel();
      rewatch();
      saveSoon();
    } else {
      setStatus({ load: 'failed', busy: false, ...(isBlocked(error) ? { problem: 'blocked' } : {}) });
      scheduleLoad(Math.min(60000, 4000 * 2 ** failures++) * random(0.5, 1.5));
    }
  });
  return job.done;
}
// Everyone loses and regains the connection together, so catch up at a random
// moment, and not again within 20 seconds of the last load.
const catchUp = () => scheduleLoad(Math.max(random(2000, 12000), status.load === 'ok' ? lastLoadAt + 20000 - Date.now() : 0));

// The "Try again" button.
export function retryLoad() {
  if (isDemoMode() || !channel) return Promise.resolve();
  failures = 0;
  return load();
}
// The browser says the network is back.
export function networkBack() {
  if (channel && (status.load === 'failed' || dropped)) scheduleLoad(random(300, 4000));
}

// ── Realtime connection ──────────────────────────────
// supabase-js reconnects by itself and reports every failed try, so nothing
// here may restart its timers on each report.
const JOIN_WAIT = 1500; // how long the first load waits for the live connection
let channel = null;
let channelNo = 0;
let dropped = false;
let joined = false;
let restarts = 0;
let dropTimers = [];

let channelIsFull = false;
function openChannel() {
  // A fresh name each time: an old channel that is still closing must not be reused.
  const ch = supabase.channel(`casetracker-db-${++channelNo}`);
  channel = ch;
  // On the new database every change no longer goes to everyone: the board is
  // live only where someone is looking (watchBoard), the rest is caught up by
  // "what changed" loads. Until the database is known, everything, as before.
  channelIsFull = !canDelta();
  for (const table of channelIsFull ? BOARD_TABLES : ['app_config']) {
    ch.on('postgres_changes', { event: '*', schema: 'public', table }, (payload) => {
      if (ch !== channel) return; // stale channel — already torn down
      handleEvent(table, payload);
    });
  }
  ch.subscribe((state) => {
    if (ch !== channel) return; // teardown/replacement races: ignore old channel's status
    if (state === 'SUBSCRIBED') onJoined(); else onDropped();
  });
}
// Requests have their own channel (same connection), opened only once we know
// the table exists: asking for a missing table would break the whole channel.
let requestChannel = null;
function openRequestChannel() {
  if (requestChannel || !channel || !upgraded()) return;
  const ch = supabase.channel(`casetracker-requests-${++channelNo}`);
  requestChannel = ch;
  let joinedBefore = false;
  ch.on('postgres_changes', { event: '*', schema: 'public', table: 'team_requests' }, (payload) => {
    if (ch === requestChannel) handleEvent('team_requests', payload);
  }).subscribe((state) => {
    if (ch !== requestChannel || state !== 'SUBSCRIBED') return;
    if (joinedBefore) setTimeout(() => loadRequests().catch(() => {}), random(1000, 8000)); // missed while away
    joinedBefore = true;
  });
}
function closeChannel() {
  const old = channel;
  channel = null; // first, so its CLOSED report is ignored
  if (old) supabase.removeChannel(old);
}
function onJoined() {
  dropTimers.forEach(clearTimeout);
  const missedChanges = dropped || (!joined && lastLoadAt > 0);
  const first = !joined;
  joined = true; dropped = false; restarts = 0;
  setStatus({ live: true });
  if (first && !lastLoadAt) load(); // the usual path: one load, right after joining
  else if (missedChanges) catchUp(); // changes made while we were away
}
function onDropped() {
  if (dropped) return;
  dropped = true;
  dropTimers = [
    setTimeout(() => setStatus({ live: false }), 8000), // say nothing about a short blip
    setTimeout(catchUp, random(30000, 60000)), // still gone: refresh once without it
    setTimeout(reopen, random(60000, 120000)),
  ];
}
// The library gives up in a few cases (the server closed the channel). Open a
// new one now and then, less and less often.
function reopen() {
  closeChannel();
  openChannel();
  dropTimers.push(setTimeout(() => { if (dropped) reopen(); }, Math.min(300000, 60000 * 2 ** ++restarts) * random(0.7, 1.3)));
}

function startEngine() {
  if (channel) return;
  lastLoadAt = 0;
  forgetOnSignOut();
  if (!loaded && !hydrating) hydrating = hydrate();
  Promise.resolve(hydrating).then(() => {
    if (!engineUsers || channel) return;
    openChannel();
    rewatch();
    scheduleLoad(JOIN_WAIT); // don't hold the page up if joining is slow or impossible
  });
}
function stopEngine() {
  clearTimeout(loadTimer);
  dropTimers.forEach(clearTimeout);
  if (inFlight) { const job = inFlight; inFlight = null; job.abort.abort(); }
  joined = false; dropped = false; restarts = 0; failures = 0;
  closeChannel();
  const old = requestChannel;
  requestChannel = null;
  if (old) supabase.removeChannel(old);
  closeWatch();
  setStatus({ busy: false, live: true });
}

// ── Live only for what is on screen (new database) ───
// A competition page watches its competition, a team page its team's
// competition, My season the person's own teams. One channel for all of them,
// remade when the set changes. Each page asks for its competitions to be
// brought up to date when it opens, and again whenever the channel (re)joins.
const watched = { comps: new Map(), teams: new Map() }; // id → how many pages watch it
let watchChannel = null;
let watchKey = '';
let watchTimer = null;
const watchedComps = () => [...watched.comps.keys(),
  ...[...watched.teams.keys()].map((t) => cache.teams.get(t)?.competition_id).filter(Boolean)];

export function watchBoard({ comps = [], teams = [] } = {}) {
  if (isDemoMode()) return () => {};
  const count = (map, ids, d) => ids.filter(Boolean).forEach((id) => {
    const n = (map.get(id) || 0) + d;
    if (n > 0) map.set(id, n); else map.delete(id);
  });
  count(watched.comps, comps, 1); count(watched.teams, teams, 1);
  clearTimeout(watchTimer);
  watchTimer = setTimeout(rewatch, 300);
  freshen([...comps, ...teams.map((t) => cache.teams.get(t)?.competition_id)]);
  return () => {
    count(watched.comps, comps, -1); count(watched.teams, teams, -1);
    clearTimeout(watchTimer);
    watchTimer = setTimeout(rewatch, 300);
  };
}
// Whether a filtered DELETE (someone leaving a team, an interest taken back)
// reaches us depends on how Realtime treats deletions under the access rules,
// which its documentation leaves open. So while something is watched and the
// tab is on screen, ask once a minute which watched competitions changed
// (about 100 bytes) and reload only those.
let watchPoll = null;
function closeWatch() {
  const old = watchChannel;
  watchChannel = null; watchKey = '';
  clearInterval(watchPoll); watchPoll = null;
  if (old) supabase.removeChannel(old);
}
function rewatch() {
  clearTimeout(watchTimer);
  if (!channel || !canDelta()) { closeWatch(); return; }
  const comps = [...watched.comps.keys()].sort().slice(0, 100);
  const teams = [...watched.teams.keys()].sort().slice(0, 100);
  const key = `${comps.join(',')}|${teams.join(',')}`;
  if (key === watchKey) return;
  closeWatch();
  if (!comps.length && !teams.length) return;
  watchKey = key;
  const ch = supabase.channel(`casetracker-watch-${++channelNo}`);
  watchChannel = ch;
  const on = (table, filter) => ch.on('postgres_changes', { event: '*', schema: 'public', table, filter }, (payload) => {
    if (ch === watchChannel) handleEvent(table, payload);
  });
  if (comps.length) {
    const inComps = `in.(${comps.join(',')})`;
    on('competitions', `id=${inComps}`);
    on('teams', `competition_id=${inComps}`);
    on('team_members', `competition_id=${inComps}`);
    on('interests', `competition_id=${inComps}`);
  }
  if (teams.length) {
    const inTeams = `in.(${teams.join(',')})`;
    on('teams', `id=${inTeams}`);
    on('team_members', `team_id=${inTeams}`);
  }
  ch.subscribe((state) => { if (ch === watchChannel && state === 'SUBSCRIBED') freshen(watchedComps()); });
  watchPoll = setInterval(() => { if (ch === watchChannel && !document.hidden) freshen(watchedComps()); }, 60000);
}

// Pages that show the whole season (lists, people, the map) call this when
// they open: at most every three minutes, load what changed.
let lastCatchUp = 0;
export function catchUpSoon() {
  if (!canDelta() || !channel || inFlight || Date.now() - Math.max(lastLoadAt, lastCatchUp) < 180000) return;
  lastCatchUp = Date.now();
  scheduleLoad(random(200, 1500));
}
function engineSub(kind, cb) {
  listeners[kind].add(cb);
  engineUsers++;
  startEngine();
  // Serve current cache immediately (fresh subscribe after pause) — but only
  // once the initial load happened, so pages keep their skeletons instead of
  // flashing empty states.
  if (loaded) {
    if (kind === 'roster') cb(shapeMembers());
    if (kind === 'comps') cb(shapeComps([...cache.comps.values()]));
    if (kind === 'config') cb(rowToConfig(cache.config ?? null));
    if (kind === 'requests') cb(shapeRequests());
  }
  return () => {
    listeners[kind].delete(cb);
    engineUsers = Math.max(0, engineUsers - 1);
    if (engineUsers === 0) stopEngine(); // App's listener hygiene detaches everything
  };
}

// ── Roster (members) ─────────────────────────────────
export function subscribeRoster(callback) {
  if (isDemoMode()) return demo.sub('roster', (r) => callback(demoRosterArray(r)), demo.roster);
  return engineSub('roster', callback);
}

// New people join the current batch. A database that has no batch column (or
// sets it by itself and does not let us) gets the same rows without it.
const currentBatch = () => (isDemoMode() ? demo.config().currentBatch : cache.config?.current_batch) || '';
async function insertMembers(list) {
  const batch = currentBatch();
  const rows = list.map((data) => ({ id: data.id || genId('mem'), ...memberToRow({ ...data, batch: data.batch || batch }) }));
  let res = await insertOnce('members', rows);
  if (res.error && batch && (res.error.code === 'PGRST204' || /permission denied/i.test(res.error.message))) {
    res = await insertOnce('members', rows.map(({ batch: _, ...r }) => r));
  }
  const created = throwIfError(res);
  created.forEach((row) => localPut('members', row, true));
  return created.map(rowToMember);
}

export async function addMember(data) {
  return (await addMembers([data]))[0];
}

export async function addMembers(list) {
  if (!list.length) return [];
  if (isDemoMode()) {
    const r = demo.roster();
    const created = list.map((data) => {
      const id = data.id || genId('mem');
      r[id] = clean({ ...data, batch: data.batch || currentBatch(), createdAt: new Date().toISOString() });
      return { id, ...r[id] };
    });
    demo.saveRoster(r);
    return created;
  }
  return insertMembers(list);
}

export async function updateMember(id, patch) {
  if (isDemoMode()) { const r = demo.roster(); r[id] = { ...r[id], ...clean(patch) }; demo.saveRoster(r); return; }
  // memberToRow never includes user_id/claimed_at — the claim binding is only
  // reachable through the claim RPCs (and the DB enforces that via grants).
  const { email, batch, ...rest } = memberToRow(patch);
  localPut('members', mustSave(throwIfError(await supabase.from('members').update(rest).eq('id', id).select())));
}

export async function deleteMember(id) {
  if (isDemoMode()) {
    const r = demo.roster(); delete r[id]; demo.saveRoster(r);
    demo.saveComps(demo.comps().map((c) => ({
      ...c,
      interestedIds: (c.interestedIds || []).filter((m) => m !== id),
      teams: Object.fromEntries(Object.entries(c.teams || {}).map(([tid, t]) => [tid, {
        ...t, memberIds: (t.memberIds || []).filter((m) => m !== id), leadId: t.leadId === id ? '' : t.leadId,
      }])),
    })));
    return;
  }
  // FK cascades clean team_members + interests — no ghost GC needed, ever.
  mustSave(throwIfError(await supabase.from('members').delete().eq('id', id).select('id')));
  localDrop('members', { id });
}

// An email that an admin imported stays on the name when the account is unlinked.
const unlinked = (row) => ({ ...row, user_id: null, claimed_at: null, email: row.email_imported ? row.email : null });

// Admin: the address a name is reserved for ('' lets anyone in the batch pick it).
export async function setMemberEmail(id, email) {
  if (isDemoMode()) { const r = demo.roster(); r[id] = { ...r[id], email: email || undefined }; demo.saveRoster(r); return; }
  await rpc('set_member_email', { p_member_id: id, p_email: email });
  const row = cache.members.get(id);
  if (row) localPut('members', { ...row, email: email || null, email_imported: !!email });
}

// Returns { ok: true } or { ok: false, message } with the reason in words.
const CLAIM_REASONS = {
  taken: 'Someone else has already claimed this name. If that is wrong, ask an admin to release it.',
  missing: 'That name is no longer on the list. Search again.',
  blocked: 'Your account can’t make changes here. Ask an admin for help.',
  'signed-out': 'Your sign-in has run out. Reload the page and sign in again.',
};
export async function claimProfile(memberId) {
  if (isDemoMode()) {
    const r = demo.roster();
    Object.values(r).forEach((m) => { if (m.uid === demoUser.uid) delete m.uid; });
    if (!r[memberId]) return { ok: false, message: CLAIM_REASONS.missing };
    r[memberId] = { ...r[memberId], uid: demoUser.uid, claimedAt: new Date().toISOString() };
    demo.saveRoster(r);
    return { ok: true };
  }
  const res = (await rpc('claim_profile', { p_member_id: memberId })) || {};
  if (!res.ok) {
    return { ok: false, message: res.message || CLAIM_REASONS[res.reason] || 'Could not link you to that name. Please try again.' };
  }
  const { data: row } = await supabase.from('members').select('*').eq('id', memberId).maybeSingle();
  if (row) {
    for (const m of [...cache.members.values()]) {
      if (m.user_id && m.user_id === row.user_id && m.id !== row.id) localPut('members', unlinked(m));
    }
    localPut('members', row);
  }
  return { ok: true };
}

export async function releaseProfile(memberId) {
  if (isDemoMode()) {
    const r = demo.roster(); delete r[memberId]?.uid; demo.saveRoster(r);
    return;
  }
  await rpc('release_profile', { p_member_id: memberId });
  const row = cache.members.get(memberId);
  if (row) localPut('members', unlinked(row));
}

// ── Config / admins ──────────────────────────────────
export function subscribeConfig(callback) {
  if (isDemoMode()) return demo.sub('config', callback, demo.config);
  return engineSub('config', callback);
}

async function patchConfig(fn) {
  if (isDemoMode()) {
    const c = demo.config();
    const row = fn({ admin_emails: c.adminEmails, banned: c.banned, dismissed_seed_keys: c.dismissedSeedKeys });
    demo.saveConfig({ ...c, ...clean({
      adminEmails: row.admin_emails, banned: row.banned, dismissedSeedKeys: row.dismissed_seed_keys,
      emailPattern: row.email_pattern, minClientVersion: row.min_client_version,
    }) });
    return;
  }
  const fresh = throwIfError(await supabase.from('app_config').select('*').maybeSingle());
  if (!fresh) throw plainError('The app is not set up yet. Run the setup script in the README first.');
  localPut('app_config', mustSave(throwIfError(await supabase.from('app_config').update(fn(fresh)).eq('id', true).select())));
}
export const updateConfig = (patch) => patchConfig(() => clean({
  email_pattern: patch.emailPattern,
  // Asking for a version newer than this build would lock everyone out.
  min_client_version: patch.minClientVersion === undefined ? undefined : Math.min(APP_VERSION, patch.minClientVersion),
}));
export const addAdminEmail = (email) =>
  patchConfig((c) => ({ admin_emails: [...new Set([...(c.admin_emails || []), email.toLowerCase()])] }));
export const removeAdminEmail = (email) =>
  patchConfig((c) => ({ admin_emails: (c.admin_emails || []).filter((e) => e !== email.toLowerCase()) }));
export const setBanned = (uid, on) =>
  patchConfig((c) => ({
    banned: on ? [...new Set([...(c.banned || []), uid])] : (c.banned || []).filter((u) => u !== uid),
  }));
const addDismissedSeedKey = (seedKey) =>
  patchConfig((c) => ({ dismissed_seed_keys: [...new Set([...(c.dismissed_seed_keys || []), seedKey])] }));

// Admin: name the present batch (the first time) or move on to the next one.
// The database does it in one go: people without a batch get the name of the one
// that is ending, so they don't show up in the new list.
// Returns what it did, e.g. { archived: 12 }.
export async function startNewBatch(name) {
  if (isDemoMode()) {
    const { currentBatch: old } = demo.config();
    const r = demo.roster();
    if (old) Object.values(r).forEach((m) => { if (!m.batch) m.batch = old; });
    demo.saveRoster(r);
    demo.saveConfig({ ...demo.config(), currentBatch: name });
    return {};
  }
  const res = await rpc('start_new_batch', { p_batch: name });
  await load();
  return res || {};
}

export const isAdminUser = (user, config) => {
  if (!user) return false;
  if (user.isDemo) return true;
  if (!config) return false;
  return (config.adminEmails || []).map((e) => String(e).toLowerCase()).includes((user.email || '').toLowerCase());
};

// ── Competitions ─────────────────────────────────────
export function subscribeCompetitions(callback) {
  if (isDemoMode()) {
    return demo.sub('comps', (all) => callback(
      all.filter((c) => !c.archived).sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))),
    ), demo.comps);
  }
  return engineSub('comps', callback);
}

// One-time fetch of the archive — only when someone opens it.
export async function fetchArchivedCompetitions() {
  if (isDemoMode()) return demo.comps().filter((c) => c.archived);
  const comps = await fetchAll(() => supabase.from('competitions').select('*').eq('archived', true).order('id'));
  if (!comps.length) return [];
  const ids = comps.map((c) => c.id);
  const [teams, tms, ints] = await Promise.all([
    fetchAllIn('teams', ids, ['id']),
    fetchAllIn('team_members', ids, ['team_id', 'member_id'], undefined, TM_COLS),
    fetchAllIn('interests', ids, ['competition_id', 'member_id'], undefined, INT_COLS),
  ]);
  return shapeFetched(comps, teams, tms, ints);
}
function shapeFetched(compRows, teamRows, tmRows, intRows) {
  const saveTeams = cache.teams, saveTm = cache.tm, saveInts = cache.interests;
  try {
    cache.teams = new Map(teamRows.map((r) => [r.id, r]));
    cache.tm = new Map(tmRows.map((r) => [`${r.team_id}|${r.member_id}`, r]));
    cache.interests = new Map(intRows.map((r) => [`${r.competition_id}|${r.member_id}`, r]));
    return shapeComps(compRows);
  } finally { cache.teams = saveTeams; cache.tm = saveTm; cache.interests = saveInts; }
}

const fetchCompetitionRows = async (id) => {
  const [comp, teams, tms, ints] = await Promise.all([
    supabase.from('competitions').select('*').eq('id', id).maybeSingle(),
    supabase.from('teams').select('*').eq('competition_id', id),
    supabase.from('team_members').select(TM_COLS).eq('competition_id', id),
    supabase.from('interests').select(INT_COLS).eq('competition_id', id),
  ]);
  return [throwIfError(comp), throwIfError(teams), throwIfError(tms), throwIfError(ints)];
};
// null = it does not exist. A failed fetch throws.
export async function getCompetition(id) {
  if (isDemoMode()) return demo.comps().find((c) => c.id === id) || null;
  const [comp, teams, tms, ints] = await fetchCompetitionRows(id);
  return comp ? shapeFetched([comp], teams, tms, ints)[0] : null;
}

// The newest teams of one competition, straight from the database, for
// anything that is worked out from who is where (auto-balance, shuffle).
export async function refreshCompetition(id) {
  if (isDemoMode() || !cache.comps.has(id)) return getCompetition(id);
  hold();
  try {
    const [comp, teams, tms, ints] = await fetchCompetitionRows(id);
    if (!comp) return null;
    const swap = (map, rows, keyOf) => {
      for (const [k, r] of map) if (r.competition_id === id) map.delete(k);
      rows.forEach((r) => map.set(keyOf(r), r));
    };
    cache.comps.set(id, comp);
    teamsMissing.delete(id);
    swap(cache.teams, teams, (r) => r.id);
    swap(cache.tm, tms, (r) => `${r.team_id}|${r.member_id}`);
    swap(cache.interests, ints, (r) => `${r.competition_id}|${r.member_id}`);
    return shapeComps([comp])[0];
  } finally { release(); }
}

// The competition page calls this when it opens.
export const loadTeamsIfMissing = (id) => { if (teamsMissing.has(id)) refreshCompetition(id).catch(() => {}); };

// Live single-comp view for comps outside the live cache (archive deep
// links): its own filtered realtime channel + refetch per change.
// Supabase does not send filtered DELETE events (people leaving, teams
// deleted), so the page also reloads when it comes back into view and every
// minute while it is on screen.
export function subscribeCompetition(id, callback, onError = () => {}) {
  if (isDemoMode()) {
    return demo.sub('comps', (all) => callback(all.find((c) => c.id === id) || null), demo.comps);
  }
  let cancelled = false;
  let timer = null;
  const fetchNow = () => {
    getCompetition(id).then((c) => { if (!cancelled) callback(c); }, (e) => { if (!cancelled) onError(e); });
  };
  const refresh = () => { clearTimeout(timer); timer = setTimeout(fetchNow, 400); }; // one fetch per burst
  const ch = supabase.channel(`comp-${id}-${++channelNo}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'competitions', filter: `id=eq.${id}` }, refresh)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'teams', filter: `competition_id=eq.${id}` }, refresh)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'team_members', filter: `competition_id=eq.${id}` }, refresh)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'interests', filter: `competition_id=eq.${id}` }, refresh)
    .subscribe();
  const onShow = () => { if (!document.hidden) refresh(); };
  const poll = setInterval(() => { if (!document.hidden) fetchNow(); }, 60000);
  document.addEventListener('visibilitychange', onShow);
  window.addEventListener('focus', onShow);
  fetchNow();
  return () => {
    cancelled = true;
    clearTimeout(timer); clearInterval(poll);
    document.removeEventListener('visibilitychange', onShow);
    window.removeEventListener('focus', onShow);
    supabase.removeChannel(ch);
  };
}

// Flatten a comp's teams map into the array shape the pages use.
export const teamsArray = (comp) =>
  Object.entries(comp?.teams || {})
    .filter(([, t]) => t && Array.isArray(t.memberIds))
    .map(([tid, t]) => ({ id: tid, competitionId: comp.id, ...t }))
    .sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')) || (a.name || '').localeCompare(b.name || ''));
export const allTeamsOf = (competitions) => competitions.flatMap(teamsArray);

// Insert any missing seed competitions (deterministic ids; the unique
// seed_key constraint makes 500 racing clients converge on one row).
// Past-deadline seeds are never re-added (they may simply be archived), and
// admin-deleted seeds stay deleted (dismissed_seed_keys tombstones).
export async function reconcileSeedCompetitions(existing, dismissedSeedKeys = []) {
  if (isDemoMode()) return;
  const dismissed = new Set(dismissedSeedKeys);
  const today = new Date().toISOString().slice(0, 10);
  const match = (s) => existing.find((c) => (s.seedKey && c.seedKey === s.seedKey) || c.name === s.name) || null;
  const missing = seedCompetitions.filter((s) =>
    !dismissed.has(s.seedKey) && !(s.deadline && s.deadline < today) && !match(s));
  if (!missing.length) return;
  try {
    // The database lets a student add 20 rows at a time; the next visitor adds the rest.
    const rows = missing.slice(0, 20).map(({ id, ...s }) => ({ id: `seed_${s.seedKey}`, ...compToRow({ ...s, archived: false }) }));
    // Opportunistic: if it fails, the next person who opens the app tries again.
    await supabase.from('competitions').upsert(rows, { onConflict: 'seed_key', ignoreDuplicates: true });
  } catch { /* opportunistic */ }
}

export async function addCompetition(data, id = genId('comp')) {
  if (isDemoMode()) {
    const comp = { ...clean(data), id, archived: false, teams: {}, interestedIds: [], createdAt: new Date().toISOString() };
    demo.saveComps([comp, ...demo.comps().filter((c) => c.id !== id)]);
    return comp;
  }
  const row = mustSave(throwIfError(await insertOnce('competitions', [{ id, ...compToRow({ ...data, archived: false }) }])));
  localPut('competitions', row, true);
  return { ...rowToComp(row) };
}

export async function updateCompetition(id, data) {
  if (isDemoMode()) { demo.patchComp(id, (c) => ({ ...c, ...clean(data) })); return; }
  localPut('competitions', mustSave(throwIfError(await supabase.from('competitions').update(compToRow(data)).eq('id', id).select())));
}

export async function deleteCompetition(id, { seedKey, canTombstone } = {}) {
  if (isDemoMode()) { demo.saveComps(demo.comps().filter((c) => c.id !== id)); return; }
  mustSave(throwIfError(await supabase.from('competitions').delete().eq('id', id).select('id'))); // teams/interests cascade
  localDrop('competitions', { id });
  if (seedKey && canTombstone) await addDismissedSeedKey(seedKey).catch(() => {});
}

export async function setInterest(compId, memberId, interested) {
  if (isDemoMode()) {
    demo.patchComp(compId, (c) => {
      const set = new Set(c.interestedIds || []);
      if (interested) set.add(memberId); else set.delete(memberId);
      return { ...c, interestedIds: [...set] };
    });
    return;
  }
  const row = { competition_id: compId, member_id: memberId };
  if (interested) {
    throwIfError(await supabase.from('interests')
      .upsert(row, { onConflict: 'competition_id,member_id', ignoreDuplicates: true }));
    localPut('interests', row);
  } else {
    const gone = throwIfError(await supabase.from('interests').delete().match(row).select('member_id'));
    if (!gone.length && cache.interests.has(`${compId}|${memberId}`)) mustSave(gone);
    localDrop('interests', row);
  }
}

// ── Teams ────────────────────────────────────────────
export async function addTeam(compId, data, tid = genId('team')) {
  if (isDemoMode()) {
    const team = { memberIds: [], registered: false, round: 0, result: '', locked: false, leadId: '', notes: '', openJoin: false, stage: 'forming', lookingFor: [], openToRequests: true, createdBy: demoUser.uid, ...clean(data), createdAt: new Date().toISOString() };
    demo.patchComp(compId, (c) => { c.teams[tid] = team; return c; });
    return { id: tid, competitionId: compId, ...team };
  }
  const row = mustSave(throwIfError(await insertOnce('teams', [{ id: tid, competition_id: compId, ...teamPatchToRow(data) }])));
  localPut('teams', row, true);
  return { id: row.id, competitionId: compId, ...rowToTeam(row), memberIds: [] };
}

// The database keeps `registered` in step with the stage. The demo does the same here.
const inStep = (t) => {
  if (t.stage === 'forming' && t.registered) return { ...t, stage: 'registered' };
  if (t.stage && !['forming', 'withdrawn'].includes(t.stage)) return { ...t, registered: true };
  return t;
};
export async function updateTeam(compId, teamId, patch) {
  if (isDemoMode()) {
    demo.patchComp(compId, (c) => { c.teams[teamId] = inStep({ ...c.teams[teamId], ...clean(patch) }); return c; });
    return;
  }
  localPut('teams', mustSave(throwIfError(await supabase.from('teams').update(teamPatchToRow(patch)).eq('id', teamId).select())));
}

export async function deleteTeam(compId, teamId) {
  if (isDemoMode()) {
    demo.patchComp(compId, (c) => { delete c.teams[teamId]; return c; });
    return;
  }
  mustSave(throwIfError(await supabase.from('teams').delete().eq('id', teamId).select('id'))); // memberships cascade
  localDrop('teams', { id: teamId });
}

// Show a finished move at once: one team per person per competition.
function moveLocally(compId, memberId, targetTeamId) {
  for (const tm of [...cache.tm.values()]) {
    if (tm.competition_id === compId && tm.member_id === memberId && tm.team_id !== targetTeamId && !cache.teams.get(tm.team_id)?.locked) {
      localDrop('team_members', tm);
      const old = cache.teams.get(tm.team_id);
      if (old?.lead_id === memberId) localPut('teams', { ...old, lead_id: '' });
    }
  }
  if (targetTeamId && !cache.tm.has(`${targetTeamId}|${memberId}`)) {
    localPut('team_members', { team_id: targetTeamId, competition_id: compId, member_id: memberId, created_at: new Date().toISOString() });
  }
}

const MOVE_REASONS = {
  full: 'That team is full.',
  locked: 'That team is locked.',
  missing: 'That team no longer exists.',
};

// Moving other people around (the board). Atomic move — the RPC locks the target
// team (capacity) and the DB's unique constraint guarantees
// one-team-per-person-per-comp even under races.
export async function moveMemberToTeam(compId, memberId, targetTeamId) {
  if (isDemoMode()) {
    let result = { ok: true };
    demo.patchComp(compId, (c) => {
      const max = c.teamSize || 0;
      const target = targetTeamId ? c.teams[targetTeamId] : null;
      const inLocked = Object.entries(c.teams).some(([tid, t]) => tid !== targetTeamId && t.locked && t.memberIds?.includes(memberId));
      if (targetTeamId && !target) result = { ok: false, reason: 'missing' };
      else if (target?.locked || inLocked) result = { ok: false, reason: 'locked' };
      else if (target && max > 0 && (target.memberIds?.length || 0) >= max && !target.memberIds.includes(memberId)) result = { ok: false, reason: 'full' };
      if (!result.ok) return c;
      Object.entries(c.teams).forEach(([tid, t]) => {
        if (tid !== targetTeamId && t.memberIds?.includes(memberId)) {
          c.teams[tid] = { ...t, memberIds: t.memberIds.filter((m) => m !== memberId), leadId: t.leadId === memberId ? '' : t.leadId };
        }
      });
      if (target && !target.memberIds?.includes(memberId)) c.teams[targetTeamId] = { ...target, memberIds: [...(target.memberIds || []), memberId] };
      return c;
    });
    return result;
  }
  const data = (await rpc('move_member_to_team', {
    p_comp: compId, p_member: memberId, p_target: targetTeamId || null,
  })) || { ok: false, reason: 'unknown' };
  if (data.ok) moveLocally(compId, memberId, targetTeamId);
  return data;
}

// The team functions answer { ok: false, reason, message } when they refuse.
const refused = (res) => Object.assign(
  plainError(res?.message || MOVE_REASONS[res?.reason] || 'That didn’t work. Please try again.'), { reason: res?.reason },
);

// Joining goes straight in when the team is empty or open to anyone. Otherwise
// you ask, and the team answers.
export const mustAsk = (team) => team.openJoin === false && !!team.memberIds?.length;

// Not decided yet: should putting someone in your team need their yes? While
// this is false, adding someone directly works as it always has, with Invite
// as the main button next to it. Set it to true and students can only invite;
// admins can still add anyone.
export const ADDING_NEEDS_A_YES = false;

// Students joining and leaving by themselves. The database acts on the
// signed-in person's own profile. On a database without these functions, the
// board's move does the same job.
async function moveMe(fn, compId, teamId, meId) {
  const target = fn === 'join_team' ? teamId : null;
  if (isDemoMode()) {
    const team = demo.comps().find((c) => c.id === compId)?.teams[teamId];
    if (target && team && !team.memberIds?.includes(meId) && mustAsk(team)) {
      throw refused({ reason: 'ask-first', message: `${team.name} wants people to ask first.` });
    }
  } else if (upgraded()) {
    try {
      const res = await rpc(fn, { p_team_id: teamId });
      if (res?.ok === false) throw refused(res);
      moveLocally(compId, meId, target);
      loadRequests().catch(() => {}); // joining a team lets you see who asked it
      return;
    } catch (e) { if (!isMissing(e)) throw e; }
  }
  const res = await moveMemberToTeam(compId, meId, target);
  if (!res.ok) throw refused(res);
  if (isDemoMode() && target) demo.saveRequests(demo.requests().filter((r) => !(r.memberId === meId && r.compId === compId)));
}
export const joinTeam = (compId, teamId, meId) => moveMe('join_team', compId, teamId, meId);
export const leaveTeam = (compId, teamId, meId) => moveMe('leave_team', compId, teamId, meId);

// ── Asking to join ───────────────────────────────────
export function subscribeRequests(callback) {
  if (isDemoMode()) return demo.sub('requests', callback, demo.requests);
  return engineSub('requests', callback);
}
export async function requestToJoin(compId, teamId, meId, message = '') {
  const now = new Date().toISOString();
  if (isDemoMode()) {
    const rest = demo.requests().filter((r) => !(r.teamId === teamId && r.memberId === meId));
    demo.saveRequests([...rest, { id: genId('req'), compId, teamId, memberId: meId, direction: 'request', message, createdAt: now }]);
    return;
  }
  const res = await rpc('request_to_join', { p_team_id: teamId, p_message: message });
  if (!res?.ok) throw refused(res);
  if (res.id) localPut('team_requests', { id: res.id, team_id: teamId, member_id: meId, direction: 'request', message, status: 'pending', created_at: now });
}
// A request that someone else has just answered or withdrawn: show that.
const settle = (request, res) => {
  if (!res?.ok) {
    if (['missing', 'closed'].includes(res?.reason)) localDrop('team_requests', { id: request.id });
    throw refused(res);
  }
  localDrop('team_requests', { id: request.id });
};
export async function cancelRequest(request) {
  if (isDemoMode()) { demo.saveRequests(demo.requests().filter((r) => r.id !== request.id)); return; }
  settle(request, await rpc('cancel_team_request', { p_id: request.id }));
}
// The team says yes or no. Yes also moves the person out of their old team.
export async function answerRequest(compId, request, accept) {
  if (isDemoMode()) {
    if (accept) {
      const res = await moveMemberToTeam(compId, request.memberId, request.teamId);
      if (!res.ok) throw refused(res);
    }
    demo.saveRequests(demo.requests().filter((r) => (accept ? r.memberId !== request.memberId || r.compId !== compId : r.id !== request.id)));
    return;
  }
  settle(request, await rpc('answer_team_request', { p_id: request.id, p_accept: accept }));
  if (accept) moveLocally(compId, request.memberId, request.teamId);
}

export async function applyTeamAssignments(compId, { assignments = {}, newTeams = [], clearLeads = false }) {
  if (isDemoMode()) {
    demo.patchComp(compId, (c) => {
      newTeams.forEach(({ id, name }) => {
        c.teams[id] = { memberIds: [], registered: false, round: 0, result: '', locked: false, leadId: '', notes: '', name, createdAt: new Date().toISOString() };
      });
      Object.entries(assignments).forEach(([tid, mids]) => {
        if (!c.teams[tid] || c.teams[tid].locked) return;
        c.teams[tid] = { ...c.teams[tid], memberIds: mids, ...(clearLeads ? { leadId: '' } : {}) };
      });
      return c;
    });
    return;
  }
  await rpc('apply_team_assignments', {
    p_comp: compId, p_assignments: assignments, p_new_teams: newTeams, p_clear_leads: clearLeads,
  });
  await refreshCompetition(compId).catch(() => {}); // saved; realtime will show it otherwise
}

// Admin: merge duplicate people (one transaction in the DB).
export async function mergeMembers(loserId, keeperId) {
  if (isDemoMode()) throw plainError('Merging is not available in demo mode.');
  await rpc('merge_members', { p_loser: loserId, p_keeper: keeperId });
  await load();
}

// ── Inviting ─────────────────────────────────────────
// People on a team invite someone; the invited person says yes or no.
export async function inviteToTeam(compId, teamId, memberId, message = '') {
  const now = new Date().toISOString();
  if (isDemoMode()) {
    const rest = demo.requests().filter((r) => !(r.teamId === teamId && r.memberId === memberId));
    demo.saveRequests([...rest, { id: genId('req'), compId, teamId, memberId, direction: 'invite', message, createdAt: now }]);
    return {};
  }
  const res = await rpc('invite_to_team', { p_team_id: teamId, p_member_id: memberId, p_message: message });
  if (!res?.ok) throw Object.assign(refused(res), { id: res?.id });
  if (res.id && !res.already) localPut('team_requests', { id: res.id, team_id: teamId, member_id: memberId, direction: 'invite', message, status: 'pending', created_at: now });
  return res;
}

// ── Your profile ─────────────────────────────────────
// Skills, themes and one line about you. Only the person linked to the name
// (and admins) can change them.
export async function updateProfile(memberId, { skills, themes, bio }) {
  if (isDemoMode()) { const r = demo.roster(); r[memberId] = { ...r[memberId], ...clean({ skills, themes, bio }) }; demo.saveRoster(r); return; }
  localPut('members', mustSave(throwIfError(await supabase.from('members')
    .update(clean({ skills, themes, bio })).eq('id', memberId).select())));
}

// ── Team space: tasks and links ──────────────────────
// Only the team and admins can read these. Tasks are live while a team page
// is open; links are read when it opens.
const demoList = (key) => LS.read(key, []);
const taskListeners = new Map(); // teamId → Set(cb)
const taskStore = new Map(); // teamId → Map(id → task)
const byDue = (a, b) => (a.done - b.done) || String(a.due || '9999').localeCompare(String(b.due || '9999')) || String(a.createdAt).localeCompare(String(b.createdAt));
const tellTasks = (teamId) => {
  const list = [...(taskStore.get(teamId)?.values() || [])].sort(byDue);
  (taskListeners.get(teamId) || []).forEach((cb) => cb(list));
};
const putTask = (task) => {
  if (!taskStore.has(task.teamId)) return;
  const was = taskStore.get(task.teamId).get(task.id);
  if (was?.updatedAt && task.updatedAt && stamp(task.updatedAt) < stamp(was.updatedAt)) return; // an older copy
  taskStore.get(task.teamId).set(task.id, task);
  tellTasks(task.teamId);
};
const dropTask = (id) => {
  for (const [teamId, map] of taskStore) if (map.delete(id)) tellTasks(teamId);
};

export async function fetchTasks(teamIds, { openOnly = false } = {}) {
  if (!teamIds.length) return [];
  if (isDemoMode()) return demoList('ct2_tasks').filter((t) => teamIds.includes(t.teamId) && (!openOnly || !t.done));
  let q = supabase.from('team_tasks').select('*').in('team_id', teamIds);
  if (openOnly) q = q.eq('done', false);
  return throwIfError(await q.order('due', { ascending: true, nullsFirst: false }).limit(500)).map(rowToTask);
}

// The tasks of one team, kept up to date while the page is open.
export function subscribeTasks(teamId, callback, onError = () => {}) {
  if (!taskListeners.has(teamId)) taskListeners.set(teamId, new Set());
  taskListeners.get(teamId).add(callback);
  let cancelled = false;
  const fetchNow = () => fetchTasks([teamId]).then((list) => {
    if (cancelled) return;
    taskStore.set(teamId, new Map(list.map((t) => [t.id, t])));
    tellTasks(teamId);
  }, (e) => { if (!cancelled) onError(e); });
  let ch = null;
  let joinedOnce = false; // after a drop, catch up on what was missed
  if (!isDemoMode()) {
    // Deletes come with only the id. The new database logs whole rows, so they
    // can be filtered to this team; the old one sends every team's.
    ch = supabase.channel(`team-tasks-${teamId}-${++channelNo}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'team_tasks', filter: `team_id=eq.${teamId}` }, (p) => putTask(rowToTask(p.new)))
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'team_tasks', filter: `team_id=eq.${teamId}` }, (p) => putTask(rowToTask(p.new)))
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'team_tasks', ...(upgraded() ? { filter: `team_id=eq.${teamId}` } : {}) }, (p) => { if (p.old?.id) dropTask(p.old.id); })
      .subscribe((state) => { if (state === 'SUBSCRIBED' && joinedOnce) fetchNow(); joinedOnce = true; });
  }
  const onShow = () => { if (!document.hidden) fetchNow(); };
  document.addEventListener('visibilitychange', onShow);
  fetchNow();
  return () => {
    cancelled = true;
    document.removeEventListener('visibilitychange', onShow);
    const set = taskListeners.get(teamId);
    set?.delete(callback);
    if (!set?.size) { taskListeners.delete(teamId); taskStore.delete(teamId); }
    if (ch) supabase.removeChannel(ch);
  };
}

export async function addTasks(teamId, list) {
  if (!list.length) return [];
  if (isDemoMode()) {
    const now = new Date().toISOString();
    const made = list.map((t) => ({ id: genId('task'), teamId, kind: 'task', due: '', assigneeId: '', done: false, ...clean(t), createdAt: now }));
    LS.write('ct2_tasks', [...demoList('ct2_tasks'), ...made]);
    made.forEach(putTask);
    return made;
  }
  const rows = throwIfError(await supabase.from('team_tasks')
    .insert(list.map((t) => ({ team_id: teamId, ...taskToRow(t) }))).select()).map(rowToTask);
  rows.forEach(putTask);
  return rows;
}
export async function updateTask(task, patch) {
  if (isDemoMode()) {
    const next = { ...task, ...clean(patch) };
    LS.write('ct2_tasks', demoList('ct2_tasks').map((t) => (t.id === task.id ? next : t)));
    putTask(next);
    return next;
  }
  const row = rowToTask(mustSave(throwIfError(await supabase.from('team_tasks').update(taskToRow(patch)).eq('id', task.id).select())));
  putTask(row);
  return row;
}
export async function deleteTask(task) {
  if (isDemoMode()) { LS.write('ct2_tasks', demoList('ct2_tasks').filter((t) => t.id !== task.id)); dropTask(task.id); return; }
  throwIfError(await supabase.from('team_tasks').delete().eq('id', task.id).select('id'));
  dropTask(task.id);
}

export async function fetchLinks(teamId) {
  if (isDemoMode()) return demoList('ct2_links').filter((l) => l.teamId === teamId);
  return throwIfError(await supabase.from('team_links').select('*').eq('team_id', teamId).order('created_at')).map(rowToLink);
}
export async function addLink(teamId, { label, url }) {
  if (isDemoMode()) {
    const link = { id: genId('link'), teamId, label, url, createdAt: new Date().toISOString() };
    LS.write('ct2_links', [...demoList('ct2_links'), link]);
    return link;
  }
  return rowToLink(mustSave(throwIfError(await supabase.from('team_links').insert({ team_id: teamId, label, url }).select())));
}
export async function deleteLink(link) {
  if (isDemoMode()) { LS.write('ct2_links', demoList('ct2_links').filter((l) => l.id !== link.id)); return; }
  throwIfError(await supabase.from('team_links').delete().eq('id', link.id).select('id'));
}

// ── Add-by-link (request queue) ──────────────────────
// One queue, one table. The scheduled sync routes each URL: Unstop links to
// the Unstop API, anything else to the generic web parser (scripts/lib/web).
export async function queueLinkRequest(url) {
  if (isDemoMode()) throw new Error('offline');
  throwIfError(await supabase.from('sync_requests').insert({ url }));
}
// Admin: links the sync could not read, newest first.
export async function fetchFailedRequests() {
  if (isDemoMode()) return [];
  return throwIfError(await supabase.from('sync_requests').select('*').eq('status', 'error')
    .order('requested_at', { ascending: false }).limit(50));
}
// Back-compat alias for the original Unstop-only entry point.
export const queueUnstopRequest = queueLinkRequest;
