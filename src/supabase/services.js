import { supabase, isConfigured } from './config';
import { seedCompetitions } from '../data/seedData';

// Bump when a deploy REQUIRES every client to reload (schema changes).
// Admins raise app_config.min_client_version to force stale tabs to update.
export const APP_VERSION = 3;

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

// ── Status (problem taxonomy → App banner) ───────────
// problem: null | 'blocked' (RLS/permissions). No 'quota' — Supabase has no
// daily read quota; offline is handled by navigator.onLine in App.
let status = { mode: isConfigured ? 'live' : 'demo', problem: null };
const statusListeners = new Set();
export function subscribeStatus(cb) {
  statusListeners.add(cb);
  cb(status);
  return () => statusListeners.delete(cb);
}
const setProblem = (p) => {
  if (status.problem === p) return;
  status = { ...status, problem: p };
  statusListeners.forEach((cb) => cb(status));
};
export const clearProblem = () => setProblem(null);
const classify = (e) => {
  const code = String(e?.code || '');
  const httpStatus = e?.status || 0;
  if (code === '42501' || code === 'PGRST301' || httpStatus === 401 || httpStatus === 403) return 'blocked';
  return null; // transient/network
};
const noteError = (e) => { const p = classify(e); if (p) setProblem(p); return e; };
const throwIfError = ({ error, data }) => { if (error) throw noteError(error); return data; };

const genId = (prefix) => `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
export const newTeamId = () => genId('team');
const clean = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

// ── Row ↔ app-shape mapping ──────────────────────────
const rowToMember = (r) => clean({
  id: r.id, name: r.name, gender: r.gender, background: r.background, domain: r.domain,
  section: r.section || '', color: r.color || '', email: r.email || undefined,
  uid: r.user_id || undefined, claimedAt: r.claimed_at || undefined, createdAt: r.created_at,
});
const memberToRow = (m) => clean({
  name: m.name, gender: m.gender, background: m.background, domain: m.domain,
  section: m.section, color: m.color, email: m.email ? String(m.email).toLowerCase() : m.email,
});

const rowToTeam = (r) => ({
  name: r.name, registered: r.registered, round: r.round, result: r.result,
  locked: r.locked, leadId: r.lead_id || '', notes: r.notes || '', createdAt: r.created_at,
});
const teamPatchToRow = (p) => clean({
  name: p.name, registered: p.registered, round: p.round, result: p.result,
  locked: p.locked, lead_id: p.leadId, notes: p.notes,
});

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
  listeners: { roster: new Set(), comps: new Set(), config: new Set() },
  roster() { return LS.read('ct2_roster', {}); },
  comps() {
    const existing = LS.read('ct2_comps', null);
    if (existing) return existing;
    const seeded = seedCompetitions.map(({ id, ...c }) => ({
      ...c, id: `seed_${c.seedKey}`, archived: false, teams: {}, interestedIds: [], createdAt: new Date().toISOString(),
    }));
    LS.write('ct2_comps', seeded);
    return seeded;
  },
  config() { return LS.read('ct2_config', { adminEmails: ['demo@this-device'], banned: [], dismissedSeedKeys: [] }); },
  saveRoster(r) { LS.write('ct2_roster', r); demo.listeners.roster.forEach((cb) => cb(r)); },
  saveComps(c) { LS.write('ct2_comps', c); demo.listeners.comps.forEach((cb) => cb(c)); },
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
  config: undefined,
};
const listeners = { roster: new Set(), comps: new Set(), config: new Set() };
let channel = null;
let engineUsers = 0;
let retryTimer = null;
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
function emit() {
  clearTimeout(emitTimer);
  emitTimer = setTimeout(() => {
    const members = shapeMembers();
    const comps = shapeComps([...cache.comps.values()]);
    const config = rowToConfig(cache.config ?? null);
    listeners.roster.forEach((cb) => cb(members));
    listeners.comps.forEach((cb) => cb(comps));
    listeners.config.forEach((cb) => cb(cache.config === undefined ? undefined : config));
  }, 40); // coalesce realtime bursts into one render
}

// PostgREST caps a select at 1000 rows — team_members alone can exceed that
// at batch scale, so every bulk read pages.
async function fetchAll(build) {
  const PAGE = 1000;
  const out = [];
  for (let from = 0; ; from += PAGE) {
    const rows = throwIfError(await build().range(from, from + PAGE - 1));
    out.push(...rows);
    if (rows.length < PAGE) return out;
  }
}

// Large id lists are chunked — .in() puts every id in the GET query string,
// and an unbounded archive would eventually overflow URL limits.
async function fetchAllIn(table, ids, orderCols) {
  const CHUNK = 150;
  const out = [];
  for (let i = 0; i < ids.length; i += CHUNK) {
    const slice = ids.slice(i, i + CHUNK);
    out.push(...await fetchAll(() => {
      let q = supabase.from(table).select('*').in('competition_id', slice);
      orderCols.forEach((c) => { q = q.order(c); });
      return q;
    }));
  }
  return out;
}

async function refetchAll() {
  refetching = true;
  pendingEvents = [];
  try {
    const [memRows, compRows, cfg] = await Promise.all([
      fetchAll(() => supabase.from('members').select('*').order('id')),
      fetchAll(() => supabase.from('competitions').select('*').eq('archived', false).order('id')),
      supabase.from('app_config').select('*').maybeSingle(),
    ]);
    if (cfg.error) throw noteError(cfg.error);
    const compIds = compRows.map((c) => c.id);
    const [teams, tms, ints] = await Promise.all([
      fetchAllIn('teams', compIds, ['id']),
      fetchAllIn('team_members', compIds, ['team_id', 'member_id']),
      fetchAllIn('interests', compIds, ['competition_id', 'member_id']),
    ]);
    cache.members = new Map(memRows.map((r) => [r.id, r]));
    cache.comps = new Map(compRows.map((r) => [r.id, r]));
    cache.teams = new Map(teams.map((r) => [r.id, r]));
    cache.tm = new Map(tms.map((r) => [`${r.team_id}|${r.member_id}`, r]));
    cache.interests = new Map(ints.map((r) => [`${r.competition_id}|${r.member_id}`, r]));
    cache.config = cfg.data || null;
    loaded = true;
    setProblem(null);
  } finally {
    // Replay events that arrived mid-fetch onto the fresh maps — their
    // commits may postdate the SELECT snapshots.
    refetching = false;
    const replay = pendingEvents;
    pendingEvents = [];
    replay.forEach(([table, payload]) => tableHandlers[table](payload));
    emit();
  }
}

const tableHandlers = {
  members: (e) => applyRow(cache.members, e, (r) => r.id),
  competitions: (e) => {
    // live cache holds only non-archived comps
    if (e.eventType === 'DELETE') cache.comps.delete(e.old.id);
    else if (e.new.archived) cache.comps.delete(e.new.id);
    else cache.comps.set(e.new.id, e.new);
  },
  teams: (e) => applyRow(cache.teams, e, (r) => r.id),
  team_members: (e) => applyRow(cache.tm, e, (r) => (r.team_id && r.member_id ? `${r.team_id}|${r.member_id}` : null)),
  interests: (e) => applyRow(cache.interests, e, (r) => (r.competition_id && r.member_id ? `${r.competition_id}|${r.member_id}` : null)),
  app_config: (e) => { if (e.eventType !== 'DELETE') cache.config = e.new; },
};
function applyRow(map, e, keyOf) {
  if (e.eventType === 'DELETE') {
    const k = keyOf(e.old || {});
    if (k) map.delete(k);
    return;
  }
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

// Events that land while a refetch is in flight are buffered and replayed
// onto the fresh maps — otherwise a change committed between the SELECT
// snapshots and the map swap would be lost until the next event.
let refetching = false;
let pendingEvents = [];
function handleEvent(table, payload) {
  if (refetching) { pendingEvents.push([table, payload]); return; }
  tableHandlers[table](payload);
  emit();
}

function startEngine() {
  if (channel) return;
  const ch = supabase.channel('casetracker-db');
  channel = ch;
  for (const table of Object.keys(tableHandlers)) {
    ch.on('postgres_changes', { event: '*', schema: 'public', table }, (payload) => {
      if (ch !== channel) return; // stale channel — already torn down
      handleEvent(table, payload);
    });
  }
  ch.subscribe((state) => {
    if (ch !== channel) return; // teardown/replacement races: ignore old channel's status
    if (state === 'SUBSCRIBED') {
      // (Re)connected: refetch so nothing that happened while detached is missed.
      refetchAll().catch(() => {});
    } else if (state === 'CHANNEL_ERROR' || state === 'TIMED_OUT') {
      // NOT 'CLOSED' — removeChannel emits CLOSED on intentional teardown,
      // and retrying on it would put every client in a permanent 30s
      // reconnect/refetch loop. Real errors (e.g. the free-tier concurrent
      // connection cap) retry with a fresh channel.
      clearTimeout(retryTimer);
      retryTimer = setTimeout(() => { if (ch === channel) { stopEngine(true); startEngine(); } }, 30000);
    }
  });
  // Belt-and-braces initial load in case SUBSCRIBED is slow to arrive.
  refetchAll().catch(() => {});
}
function stopEngine(restarting = false) {
  clearTimeout(retryTimer);
  if (channel) { supabase.removeChannel(channel); channel = null; }
  if (!restarting) engineUsers = 0;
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

export async function addMember(data) {
  const id = genId('mem');
  if (isDemoMode()) {
    const member = clean({ ...data, createdAt: new Date().toISOString() });
    const r = demo.roster(); r[id] = member; demo.saveRoster(r);
    return { id, ...member };
  }
  const row = throwIfError(await supabase.from('members').insert({ id, ...memberToRow(data) }).select().single());
  cache.members.set(row.id, row); emit();
  return rowToMember(row);
}

export async function addMembers(list) {
  if (!list.length) return [];
  if (isDemoMode()) {
    const r = demo.roster();
    const created = list.map((data) => {
      const id = genId('mem'); r[id] = clean({ ...data, createdAt: new Date().toISOString() });
      return { id, ...r[id] };
    });
    demo.saveRoster(r);
    return created;
  }
  const rows = list.map((data) => ({ id: genId('mem'), ...memberToRow(data) }));
  const created = throwIfError(await supabase.from('members').insert(rows).select());
  created.forEach((row) => cache.members.set(row.id, row)); emit();
  return created.map(rowToMember);
}

export async function updateMember(id, patch) {
  if (isDemoMode()) { const r = demo.roster(); r[id] = { ...r[id], ...clean(patch) }; demo.saveRoster(r); return; }
  // memberToRow never includes user_id/claimed_at — the claim binding is only
  // reachable through the claim RPCs (and the DB enforces that via grants).
  const { email, ...rest } = memberToRow(patch);
  throwIfError(await supabase.from('members').update(rest).eq('id', id));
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
  throwIfError(await supabase.from('members').delete().eq('id', id));
}

export async function claimProfile(memberId) {
  if (isDemoMode()) return { ok: true };
  const data = throwIfError(await supabase.rpc('claim_profile', { p_member_id: memberId }));
  return data || { ok: false, reason: 'unknown' };
}

export async function releaseProfile(memberId) {
  if (isDemoMode()) return;
  throwIfError(await supabase.rpc('release_profile', { p_member_id: memberId }));
}

// ── Config / admins ──────────────────────────────────
export function subscribeConfig(callback) {
  if (isDemoMode()) return demo.sub('config', callback, demo.config);
  return engineSub('config', callback);
}

async function patchConfig(fn) {
  if (isDemoMode()) return; // demo /admin is a preview — config writes no-op
  const fresh = throwIfError(await supabase.from('app_config').select('*').maybeSingle());
  if (!fresh) throw new Error('app_config not bootstrapped — run the migration script');
  throwIfError(await supabase.from('app_config').update(fn(fresh)).eq('id', true));
}
export const updateConfig = (patch) => {
  if (isDemoMode()) return Promise.resolve();
  return patchConfig(() => clean({
    email_pattern: patch.emailPattern, min_client_version: patch.minClientVersion,
  }));
};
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
  try {
    const comps = await fetchAll(() => supabase.from('competitions').select('*').eq('archived', true).order('id'));
    if (!comps.length) return [];
    const ids = comps.map((c) => c.id);
    const [teams, tms, ints] = await Promise.all([
      fetchAllIn('teams', ids, ['id']),
      fetchAllIn('team_members', ids, ['team_id', 'member_id']),
      fetchAllIn('interests', ids, ['competition_id', 'member_id']),
    ]);
    return shapeFetched(comps, teams, tms, ints);
  } catch { return []; }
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

export async function getCompetition(id) {
  if (isDemoMode()) return demo.comps().find((c) => c.id === id) || null;
  try {
    const comp = throwIfError(await supabase.from('competitions').select('*').eq('id', id).maybeSingle());
    if (!comp) return null;
    const [teams, tms, ints] = await Promise.all([
      supabase.from('teams').select('*').eq('competition_id', id),
      supabase.from('team_members').select('*').eq('competition_id', id),
      supabase.from('interests').select('*').eq('competition_id', id),
    ]);
    return shapeFetched([comp], throwIfError(teams), throwIfError(tms), throwIfError(ints))[0] || null;
  } catch { return null; }
}

// Live single-comp view for comps outside the live cache (archive deep
// links): its own filtered realtime channel + refetch per change.
export function subscribeCompetition(id, callback) {
  if (isDemoMode()) {
    return demo.sub('comps', (all) => callback(all.find((c) => c.id === id) || null), demo.comps);
  }
  let cancelled = false;
  const refresh = () => { getCompetition(id).then((c) => { if (!cancelled) callback(c); }); };
  const ch = supabase.channel(`comp-${id}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'competitions', filter: `id=eq.${id}` }, refresh)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'teams', filter: `competition_id=eq.${id}` }, refresh)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'team_members', filter: `competition_id=eq.${id}` }, refresh)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'interests', filter: `competition_id=eq.${id}` }, refresh)
    .subscribe();
  refresh();
  return () => { cancelled = true; supabase.removeChannel(ch); };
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
    const rows = missing.map(({ id, ...s }) => ({ id: `seed_${s.seedKey}`, ...compToRow({ ...s, archived: false }) }));
    const { error } = await supabase.from('competitions').upsert(rows, { onConflict: 'seed_key', ignoreDuplicates: true });
    if (error && classify(error) !== 'blocked') noteError(error); // a blocked opportunistic seed write is not a user problem
  } catch { /* opportunistic */ }
}

export async function addCompetition(data) {
  if (isDemoMode()) {
    const comp = { ...clean(data), id: genId('comp'), archived: false, teams: {}, interestedIds: [], createdAt: new Date().toISOString() };
    demo.saveComps([comp, ...demo.comps()]);
    return comp;
  }
  const id = genId('comp');
  const row = throwIfError(await supabase.from('competitions')
    .insert({ id, ...compToRow({ ...data, archived: false }) }).select().single());
  cache.comps.set(row.id, row); emit();
  return { ...rowToComp(row) };
}

export async function updateCompetition(id, data) {
  if (isDemoMode()) { demo.patchComp(id, (c) => ({ ...c, ...clean(data) })); return; }
  throwIfError(await supabase.from('competitions').update(compToRow(data)).eq('id', id));
}

export async function deleteCompetition(id, { seedKey, canTombstone } = {}) {
  if (isDemoMode()) { demo.saveComps(demo.comps().filter((c) => c.id !== id)); return; }
  throwIfError(await supabase.from('competitions').delete().eq('id', id)); // teams/interests cascade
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
  if (interested) {
    throwIfError(await supabase.from('interests')
      .upsert({ competition_id: compId, member_id: memberId }, { onConflict: 'competition_id,member_id', ignoreDuplicates: true }));
  } else {
    throwIfError(await supabase.from('interests').delete().match({ competition_id: compId, member_id: memberId }));
  }
}

// ── Teams ────────────────────────────────────────────
export async function addTeam(compId, data) {
  const tid = genId('team');
  if (isDemoMode()) {
    const team = { memberIds: [], registered: false, round: 0, result: '', locked: false, leadId: '', notes: '', ...clean(data), createdAt: new Date().toISOString() };
    demo.patchComp(compId, (c) => { c.teams[tid] = team; return c; });
    return { id: tid, competitionId: compId, ...team };
  }
  const row = throwIfError(await supabase.from('teams')
    .insert({ id: tid, competition_id: compId, ...teamPatchToRow(data) }).select().single());
  cache.teams.set(row.id, row); emit();
  return { id: row.id, competitionId: compId, ...rowToTeam(row), memberIds: [] };
}

export async function updateTeam(compId, teamId, patch) {
  if (isDemoMode()) {
    demo.patchComp(compId, (c) => { c.teams[teamId] = { ...c.teams[teamId], ...clean(patch) }; return c; });
    return;
  }
  throwIfError(await supabase.from('teams').update(teamPatchToRow(patch)).eq('id', teamId));
}

export async function deleteTeam(compId, teamId) {
  if (isDemoMode()) {
    demo.patchComp(compId, (c) => { delete c.teams[teamId]; return c; });
    return;
  }
  throwIfError(await supabase.from('teams').delete().eq('id', teamId)); // memberships cascade
}

// Atomic move — the RPC locks the target team (capacity) and the DB's unique
// constraint guarantees one-team-per-person-per-comp even under races.
export async function moveMemberToTeam(compId, memberId, targetTeamId) {
  if (isDemoMode()) {
    let result = { ok: true };
    demo.patchComp(compId, (c) => {
      const max = c.teamSize || 0;
      Object.entries(c.teams).forEach(([tid, t]) => {
        if (tid !== targetTeamId && t.memberIds?.includes(memberId) && !t.locked) {
          c.teams[tid] = { ...t, memberIds: t.memberIds.filter((m) => m !== memberId), leadId: t.leadId === memberId ? '' : t.leadId };
        }
      });
      if (targetTeamId) {
        const t = c.teams[targetTeamId];
        if (!t) result = { ok: false, reason: 'missing' };
        else if (t.locked) result = { ok: false, reason: 'locked' };
        else if (max > 0 && (t.memberIds?.length || 0) >= max && !t.memberIds.includes(memberId)) result = { ok: false, reason: 'full' };
        else if (!t.memberIds?.includes(memberId)) c.teams[targetTeamId] = { ...t, memberIds: [...(t.memberIds || []), memberId] };
      }
      return c;
    });
    return result;
  }
  const data = throwIfError(await supabase.rpc('move_member_to_team', {
    p_comp: compId, p_member: memberId, p_target: targetTeamId || null,
  }));
  return data || { ok: false, reason: 'unknown' };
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
  throwIfError(await supabase.rpc('apply_team_assignments', {
    p_comp: compId, p_assignments: assignments, p_new_teams: newTeams, p_clear_leads: clearLeads,
  }));
}

// Admin: merge duplicate people (one transaction in the DB).
export async function mergeMembers(loserId, keeperId) {
  if (isDemoMode()) return;
  throwIfError(await supabase.rpc('merge_members', { p_loser: loserId, p_keeper: keeperId }));
}

// ── Add-by-link (request queue) ──────────────────────
// One queue, one table. The scheduled sync routes each URL: Unstop links to
// the Unstop API, anything else to the generic web parser (scripts/lib/web).
export async function queueLinkRequest(url) {
  if (isDemoMode()) throw new Error('offline');
  throwIfError(await supabase.from('sync_requests').insert({ url }));
}
// Back-compat alias for the original Unstop-only entry point.
export const queueUnstopRequest = queueLinkRequest;
