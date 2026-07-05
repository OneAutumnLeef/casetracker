#!/usr/bin/env node
// One-time migration: Firestore (v1 collections OR the v2 roster/teams-map
// model) → Supabase (relational schema in supabase/schema.sql).
//
//   node scripts/migrate-to-supabase.mjs --admin-email you@example.com [--dry-run] [--force]
//
// Reads Firestore with the WEB SDK under the project's legacy open rules
// (no service account needed); writes to Supabase with the service-role key
// (SUPABASE_SERVICE_ROLE_KEY + SUPABASE_URL). Also:
//   • dedupes duplicate competition docs (by unstop id / seedKey / name)
//   • drops ghost references (member ids that no longer exist)
//   • backfills `archived` on old completed comps
//   • creates the app_config row with --admin-email as the first admin —
//     there is deliberately NO in-app bootstrap
//   • refuses to run twice (app_config.migrated_at) without --force
//
// Firestore is left untouched — it doubles as the pre-cutover backup.
import { openSupa, ok, isoDate, daysAgoIso } from './lib/supa.mjs';

const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : ''; };
const DRY = flag('--dry-run');
const FORCE = flag('--force');
const ADMIN_EMAIL = (opt('--admin-email') || '').trim().toLowerCase();

if (!ADMIN_EMAIL || !ADMIN_EMAIL.includes('@')) {
  console.error('Usage: node scripts/migrate-to-supabase.mjs --admin-email you@example.com [--dry-run] [--force]');
  process.exit(1);
}

// ── read Firestore (web SDK, legacy open rules) ──────
const { initializeApp } = await import('firebase/app');
const { getFirestore, collection, getDocs, doc, getDoc, terminate } = await import('firebase/firestore');
const { dotenv } = await import('./lib/supa.mjs');

const env = { ...dotenv(), ...process.env };
const fbApp = initializeApp({
  apiKey: env.VITE_FIREBASE_API_KEY || 'AIzaSyD7s3uRzR_AswYHGFv9s3buPNhWADJ3Yg0',
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN || 'casetracker-ec0ef.firebaseapp.com',
  projectId: env.VITE_FIREBASE_PROJECT_ID || 'casetracker-ec0ef',
  appId: env.VITE_FIREBASE_APP_ID || '1:852743757193:web:5bd51f87faf1c3b355d558',
});
const fdb = getFirestore(fbApp);

const tsToIso = (v) => {
  if (!v) return null;
  if (typeof v === 'string') return v;
  if (v.toDate) return v.toDate().toISOString();
  if (v.seconds) return new Date(v.seconds * 1000).toISOString();
  return null;
};

const [compsSnap, membersSnap, teamsSnap, rosterSnap] = await Promise.all([
  getDocs(collection(fdb, 'competitions')),
  getDocs(collection(fdb, 'members')),
  getDocs(collection(fdb, 'teams')),
  getDoc(doc(fdb, 'community', 'roster')),
]);

// Source model detection: the v2 Firestore model (roster doc + teams folded
// into comp docs) vs the original v1 collections. Both are handled.
const v2Roster = rosterSnap.exists() ? (rosterSnap.data().members || {}) : null;
const membersById = new Map();
if (v2Roster) {
  Object.entries(v2Roster).forEach(([id, m]) => membersById.set(id, m));
} else {
  membersSnap.docs.forEach((d) => membersById.set(d.id, d.data()));
}

// teams: v1 collection docs + any v2 teams maps embedded in comp docs.
// Deduped by team id (a project that ran the v1→v2 Firestore migration in
// place has BOTH sources with the same ids) — the v2 embedded copy wins.
const teamsById = new Map(); // id → { id, compId, data }
teamsSnap.docs.forEach((d) => teamsById.set(d.id, { id: d.id, compId: d.data().competitionId, data: d.data() }));
compsSnap.docs.forEach((d) => {
  const teams = d.data().teams;
  if (teams && typeof teams === 'object') {
    Object.entries(teams).forEach(([tid, t]) => teamsById.set(tid, { id: tid, compId: d.id, data: t }));
  }
});
const teamEntries = [...teamsById.values()];

console.log(`Read ${compsSnap.docs.length} competitions, ${membersById.size} members, ${teamEntries.length} teams (${v2Roster ? 'v2 roster-doc' : 'v1 collections'} source).`);

// ── dedupe competitions (union-find on identity tokens) ──
const norm = (s) => String(s || '').trim().toLowerCase();
const linkId = (l) => String(l || '').match(/unstop\.com\/[^\s?#]*-(\d+)(?:[/?#]|$)/i)?.[1] || '';
const parent = new Map();
const find = (x) => { if (!parent.has(x)) parent.set(x, x); while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x))); x = parent.get(x); } return x; };
const union = (a, b) => { parent.set(find(a), find(b)); };

const cdocs = compsSnap.docs.map((d) => {
  const data = d.data();
  const tokens = new Set();
  const uid = data.unstopId ? String(data.unstopId) : linkId(data.externalLink);
  if (uid) tokens.add('u:' + uid);
  if (data.seedKey) tokens.add('s:' + data.seedKey);
  if (norm(data.name)) tokens.add('n:' + norm(data.name));
  if (tokens.size === 0) tokens.add('d:' + d.id);
  return { id: d.id, data, tokens: [...tokens] };
});
cdocs.forEach((c) => { c.tokens.forEach((t) => find(t)); c.tokens.slice(1).forEach((t) => union(c.tokens[0], t)); });
const groups = new Map();
for (const c of cdocs) {
  const root = find(c.tokens[0]);
  if (!groups.has(root)) groups.set(root, []);
  groups.get(root).push(c);
}

const teamCount = (compId) => teamEntries.filter((t) => t.compId === compId).length;
const score = (c) => {
  let s = 0;
  if (norm(c.data.name)) s += 1000;
  if (c.data.problemStatement || (c.data.timeline || []).length || c.data.format) s += 200;
  if (c.data.createdAt) s += 50;
  if (c.id.startsWith('unstop_')) s += 30;
  if (c.id.startsWith('seed_')) s += 15;
  s += teamCount(c.id) * 5;
  return s;
};

// ── compose Supabase rows ────────────────────────────
const today = isoDate();
const archiveBefore = daysAgoIso(30);
const memberRows = [...membersById.entries()].map(([id, m]) => ({
  id,
  name: m.name || 'Unknown',
  gender: m.gender === 'female' ? 'female' : 'male',
  background: m.background === 'non-engineering' ? 'non-engineering' : 'engineering',
  domain: m.domain || 'General',
  section: m.section || '',
  color: m.color || '',
  email: m.email ? String(m.email).toLowerCase() : null,
  created_at: tsToIso(m.createdAt) || new Date().toISOString(),
}));

const compRows = [];
const teamRows = [];
const tmRows = [];
const interestRows = [];
const compIdRemap = new Map(); // loser id → keeper id
let dupes = 0, ghostRefs = 0;

for (const group of groups.values()) {
  const keeper = [...group].sort((a, b) => score(b) - score(a))[0];
  group.forEach((g) => { if (g.id !== keeper.id) { compIdRemap.set(g.id, keeper.id); dupes++; } });
  const d = keeper.data;
  // Backfill from duplicates
  const timeline = (d.timeline?.length ? d.timeline : group.map((g) => g.data.timeline).find((t) => t?.length)) || [];
  const unstopId = (d.unstopId || group.map((g) => g.data.unstopId).find(Boolean)) || null;
  const seedKey = (d.seedKey || group.map((g) => g.data.seedKey).find(Boolean)) || null;
  const done = d.status === 'completed' || (d.deadline && d.deadline < today);
  compRows.push({
    id: keeper.id,
    name: d.name || 'Untitled',
    organizer: d.organizer || '',
    description: d.description || '',
    problem_statement: d.problemStatement || '',
    format: d.format || '',
    image_url: d.imageUrl || '',
    external_link: d.externalLink || '',
    team_size_min: Number(d.teamSizeMin) || 0,
    team_size: Number(d.teamSize) || 0,
    team_size_label: d.teamSizeLabel || '',
    rounds: Number(d.rounds) || 0,
    deadline: d.deadline || null,
    prize: d.prize || '',
    reg_fee: d.regFee || '',
    eligibility: d.eligibility || '',
    tags: Array.isArray(d.tags) ? d.tags : [],
    status: d.status || 'upcoming',
    is_individual: !!d.isIndividual,
    unconfirmed: !!d.unconfirmed,
    timeline,
    archived: !!(done && d.deadline && d.deadline < archiveBefore),
    unstop_id: unstopId ? String(unstopId) : null,
    source: d.source || '',
    seed_key: seedKey,
    register_count: d.registerCount ?? null,
    views_count: d.viewsCount ?? null,
    created_at: tsToIso(d.createdAt) || new Date().toISOString(),
  });
  // interests (merged across duplicates; ghosts dropped — FKs would reject them)
  const interested = [...new Set(group.flatMap((g) => g.data.interestedIds || []))];
  for (const mid of interested) {
    if (membersById.has(mid)) interestRows.push({ competition_id: keeper.id, member_id: mid });
    else ghostRefs++;
  }
}
const keeperIds = new Set(compRows.map((c) => c.id));

// teams + memberships (order preserved via staggered created_at)
const seenMembership = new Set(); // competition_id|member_id — DB uniqueness, first team wins
for (const t of teamEntries) {
  const compId = compIdRemap.get(t.compId) || t.compId;
  if (!keeperIds.has(compId)) continue; // orphan team
  const td = t.data;
  const base = Date.parse(tsToIso(td.createdAt) || '') || Date.now();
  teamRows.push({
    id: t.id,
    competition_id: compId,
    name: td.name || 'Team',
    registered: !!td.registered,
    round: Number(td.round) || 0,
    result: td.result || '',
    locked: !!td.locked,
    lead_id: td.leadId || '',
    notes: (td.notes || '').slice(0, 2000),
    created_at: new Date(base).toISOString(),
  });
  (Array.isArray(td.memberIds) ? td.memberIds : []).forEach((mid, i) => {
    if (!membersById.has(mid)) { ghostRefs++; return; }
    const key = `${compId}|${mid}`;
    if (seenMembership.has(key)) { ghostRefs++; return; } // was a "conflict" in the old app
    seenMembership.add(key);
    tmRows.push({ team_id: t.id, competition_id: compId, member_id: mid, created_at: new Date(base + i).toISOString() });
  });
}

// Firestore v2 config (if it ever existed) carries over
const cfgSnap = await getDoc(doc(fdb, 'config', 'app'));
const oldCfg = cfgSnap.exists() ? cfgSnap.data() : {};
const configRow = {
  id: true,
  admin_emails: [...new Set([...(oldCfg.adminEmails || []), ADMIN_EMAIL])],
  email_pattern: oldCfg.emailPattern || '',
  banned: [],
  dismissed_seed_keys: oldCfg.dismissedSeedKeys || [],
  min_client_version: 3,
  migrated_at: new Date().toISOString(),
};
await terminate(fdb);

// ── plan ─────────────────────────────────────────────
console.log('\nPlan:');
console.log(`  • ${memberRows.length} members`);
console.log(`  • ${compRows.length} competitions (${dupes} duplicates merged, ${compRows.filter((c) => c.archived).length} archived)`);
console.log(`  • ${teamRows.length} teams, ${tmRows.length} memberships, ${interestRows.length} interests (${ghostRefs} ghost/conflict refs dropped)`);
console.log(`  • app_config: admin ${ADMIN_EMAIL}${configRow.email_pattern ? `, pattern "${configRow.email_pattern}"` : ''}`);
if (DRY) { console.log('\nDry run — nothing written.'); process.exit(0); }

// ── write to Supabase ────────────────────────────────
const supa = openSupa();
const existingCfg = ok(await supa.from('app_config').select('migrated_at').maybeSingle());
if (existingCfg?.migrated_at && !FORCE) {
  console.error(`✗ Supabase already migrated at ${existingCfg.migrated_at}. Re-running would overwrite live data with stale Firestore state. Use --force only if Firestore is still the source of truth.`);
  process.exit(1);
}

const upsertChunks = async (table, rows, onConflict) => {
  for (let i = 0; i < rows.length; i += 500) {
    ok(await supa.from(table).upsert(rows.slice(i, i + 500), { onConflict, ignoreDuplicates: false }));
  }
  console.log(`  ✓ ${table}: ${rows.length}`);
};
if (FORCE) {
  // --force means Firestore is authoritative: clear memberships first, or
  // post-cutover moves in Supabase collide with the secondary unique
  // (competition_id, member_id) mid-upsert and abort the run half-written.
  const compIds = compRows.map((c) => c.id);
  for (let i = 0; i < compIds.length; i += 150) {
    ok(await supa.from('team_members').delete().in('competition_id', compIds.slice(i, i + 150)));
  }
  console.log('  ✓ cleared existing memberships (--force)');
}
await upsertChunks('members', memberRows, 'id');
await upsertChunks('competitions', compRows, 'id');
await upsertChunks('teams', teamRows, 'id');
await upsertChunks('team_members', tmRows, 'team_id,member_id');
await upsertChunks('interests', interestRows, 'competition_id,member_id');
ok(await supa.from('app_config').upsert(configRow, { onConflict: 'id' }));
console.log('  ✓ app_config');

console.log(`\n✓ Migration complete. Next: deploy the client (npm run deploy) and sign in with ${ADMIN_EMAIL}. Firestore was left untouched (it's your rollback).`);
process.exit(0);
