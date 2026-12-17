#!/usr/bin/env node
// Surgical restore from a scripts/backup.mjs dump. Whole-dump restores clobber
// every edit made since the backup, so scope is REQUIRED — the realistic
// incident is "comp X was vandalized at 6pm", not "restore everything".
//
//   BACKUP_KEY=… node scripts/restore-backup.mjs <file> --comp <compId>   # one competition, its teams and everything in them
//   BACKUP_KEY=… node scripts/restore-backup.mjs <file> --roster          # people (adds and corrects; removes nobody)
//   BACKUP_KEY=… node scripts/restore-backup.mjs <file> --config          # settings
//   BACKUP_KEY=… node scripts/restore-backup.mjs <file> --all             # everything, also into an empty project
//   … add --dry-run to preview.
//
// Where the backup and the database disagree, the backup wins. Rows that are
// already the same are left alone. Rows added since the backup stay, except
// with --comp, which puts that one competition back exactly as it was.
//
// People who still exist keep their current account link and email. People who
// are missing come back with the ones they had. In a new Supabase project the
// old accounts do not exist, so those names come back reserved for their email
// and link again by themselves at the first sign-in.
import { readFileSync } from 'node:fs';
import { createDecipheriv, scryptSync } from 'node:crypto';
import { openSupa, ok, fetchAllRows } from './lib/supa.mjs';

const args = process.argv.slice(2);
const file = args[0];
const flag = (n) => args.includes(n);
const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : ''; };
const DRY = flag('--dry-run');
const compId = opt('--comp');

if (!file || (!compId && !flag('--roster') && !flag('--config') && !flag('--all'))) {
  console.error('Usage: node scripts/restore-backup.mjs <file> (--comp <id> | --roster | --config | --all) [--dry-run]');
  process.exit(1);
}

let raw = readFileSync(file);
if (raw.subarray(0, 4).toString() === 'CTB1') {
  const key = process.env.BACKUP_KEY;
  if (!key) { console.error('✗ Encrypted backup — set BACKUP_KEY.'); process.exit(1); }
  const salt = raw.subarray(4, 20);
  const iv = raw.subarray(20, 32);
  const tag = raw.subarray(32, 48);
  const decipher = createDecipheriv('aes-256-gcm', scryptSync(key, salt, 32), iv);
  decipher.setAuthTag(tag);
  raw = Buffer.concat([decipher.update(raw.subarray(48)), decipher.final()]);
}
const dump = JSON.parse(raw.toString('utf8'));
console.log(`Backup from ${dump.exportedAt}`);
const T = (name) => dump.tables?.[name] || [];

const KEYS = {
  members: ['id'], competitions: ['id'], teams: ['id'],
  team_members: ['team_id', 'member_id'], interests: ['competition_id', 'member_id'],
  team_links: ['id'], team_tasks: ['id'], team_requests: ['id'], playbook_notes: ['id'],
  announcements: ['id'], app_config: ['id'], sync_requests: ['id'],
};
const keyOf = (table, r) => KEYS[table].map((c) => r[c]).join('|');
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const omit = (r, cols) => Object.fromEntries(Object.entries(r).filter(([k]) => !cols.includes(k)));

const supa = openSupa();
const live = async (table) => new Map(
  (await fetchAllRows(() => KEYS[table].reduce((q, c) => q.order(c), supa.from(table).select('*')))).map((r) => [keyOf(table, r), r]),
);
const write = async (table, rows) => {
  for (let i = 0; i < rows.length; i += 500) {
    ok(await supa.from(table).upsert(rows.slice(i, i + 500), { onConflict: KEYS[table].join(',') }));
  }
};
const restored = {}; // table → keys that must exist afterwards

// Adds the missing rows as they were and corrects the ones that differ.
// `keep` lists columns that stay as they are now on rows that still exist.
async function restore(table, rows, { keep = [] } = {}) {
  if (!rows.length) return;
  const now = await live(table);
  const fresh = rows.filter((r) => !now.has(keyOf(table, r)));
  const skip = ['updated_at', 'updated_by', ...keep];
  const changed = rows.map((r) => omit(r, skip)).filter((r) => {
    const old = now.get(keyOf(table, r));
    return old && Object.entries(r).some(([k, v]) => !same(v, old[k]));
  });
  console.log(`${DRY ? 'would restore' : 'restoring'}: ${table} (${fresh.length} missing, ${changed.length} different, ${rows.length - fresh.length - changed.length} already the same)`);
  (restored[table] ||= []).push(...rows.map((r) => keyOf(table, r)));
  if (DRY) return;
  await write(table, fresh);
  await write(table, changed);
}

// ── People ───────────────────────────────────────────
const CLAIM = ['user_id', 'email', 'claimed_at', 'email_imported'];

async function accountIds() {
  const ids = new Set();
  for (let page = 1; ; page++) {
    const { data, error } = await supa.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) { console.log(`  (could not list accounts: ${error.message}. Names come back unlinked, reserved for their email.)`); return new Set(); }
    data.users.forEach((u) => ids.add(u.id));
    if (data.users.length < 1000) return ids;
  }
}

async function restoreMembers() {
  const rows = T('members');
  const now = await live('members');
  const missing = rows.filter((r) => !now.has(r.id));
  if (missing.some((r) => r.user_id)) {
    const accounts = await accountIds();
    const linked = new Set([...now.values()].map((r) => r.user_id).filter(Boolean));
    let relink = 0;
    for (const r of missing) {
      if (!r.user_id || (accounts.has(r.user_id) && !linked.has(r.user_id))) continue;
      r.user_id = null; r.claimed_at = null; relink++;
    }
    if (relink) console.log(`  (${relink} names come back unlinked and reserved for their email; they link again at the next sign-in)`);
  }
  await restore('members', rows, { keep: CLAIM });

  // An imported email that was wiped from a row nobody has linked since.
  const wiped = rows.filter((r) => {
    const n = now.get(r.id);
    return n && !n.user_id && !n.email && r.email && (r.email_imported ?? !r.user_id);
  });
  if (wiped.length) console.log(`${DRY ? 'would restore' : 'restoring'}: ${wiped.length} imported emails that had been erased`);
  if (!DRY) for (const r of wiped) ok(await supa.from('members').update({ email: r.email }).eq('id', r.id));
}

// ── Rows that point at other rows ────────────────────
// Only what exists by the time these run counts (this used to be read before
// the roster came back, which dropped every membership of a full restore).
const idsOf = async (table) => new Set([...(await live(table)).keys(), ...(DRY ? T(table).map((r) => r.id) : [])]);
const only = (rows, label, test) => {
  const kept = rows.filter(test);
  if (kept.length !== rows.length) console.log(`  (left out ${rows.length - kept.length} ${label}: the person or team is no longer there)`);
  return kept;
};

async function restoreTeamData(inScope) {
  const people = await idsOf('members');
  const teams = DRY ? new Set(T('teams').map((r) => r.id)) : await idsOf('teams');
  const places = only(T('team_members').filter(inScope), 'team places', (r) => people.has(r.member_id) && teams.has(r.team_id));

  // Someone who has changed team since the backup goes back to the old one.
  const wanted = new Map(places.map((r) => [`${r.competition_id}|${r.member_id}`, r.team_id]));
  const moved = [...(await live('team_members')).values()].filter((r) => {
    const team = wanted.get(`${r.competition_id}|${r.member_id}`);
    return team && team !== r.team_id;
  });
  if (moved.length) console.log(`  (${moved.length} people ${DRY ? 'would go' : 'go'} back to the team they were in)`);
  if (!DRY) for (const r of moved) ok(await supa.from('team_members').delete().match({ team_id: r.team_id, member_id: r.member_id }));
  await restore('team_members', places);

  await restore('interests', only(T('interests').filter(inScope), 'interests', (r) => people.has(r.member_id)));
  const ofTeam = (r) => inScope({ competition_id: teamComp.get(r.team_id) }) && teams.has(r.team_id);
  await restore('team_links', T('team_links').filter(ofTeam));
  await restore('team_tasks', T('team_tasks').filter(ofTeam)
    .map((r) => (r.assignee_id && !people.has(r.assignee_id) ? { ...r, assignee_id: null } : r)));
  const asks = only(T('team_requests').filter(ofTeam), 'requests', (r) => people.has(r.member_id));
  if (asks.length) {
    const pair = new Map(asks.map((r) => [`${r.team_id}|${r.member_id}`, r.id]));
    const replaced = [...(await live('team_requests')).values()].filter((r) => (pair.get(`${r.team_id}|${r.member_id}`) || r.id) !== r.id);
    if (!DRY) for (const r of replaced) ok(await supa.from('team_requests').delete().eq('id', r.id));
    await restore('team_requests', asks);
  }
}
const teamComp = new Map(T('teams').map((t) => [t.id, t.competition_id]));

if (flag('--config') || flag('--all')) await restore('app_config', T('app_config'));
if (flag('--roster') || flag('--all')) await restoreMembers();

if (compId) {
  const comp = T('competitions').find((c) => c.id === compId);
  if (!comp) { console.error(`✗ Competition ${compId} not in this backup.`); process.exit(1); }
  console.log(`${DRY ? 'would restore' : 'restoring'}: competition ${comp.name}`);
  // Notes outlive a competition but lose their link to it; remember which.
  const notes = dump.tables?.playbook_notes
    ? [...(await live('playbook_notes')).values()].filter((n) => n.competition_id === compId).map((n) => n.id).concat(T('playbook_notes').filter((n) => n.competition_id === compId).map((n) => n.id))
    : [];
  // Delete current state first so vandal-added rows go away; FK cascades
  // clear teams/memberships/interests, then the backup rows come back.
  if (!DRY) ok(await supa.from('competitions').delete().eq('id', compId));
  await restore('competitions', [comp]);
  await restore('teams', T('teams').filter((t) => t.competition_id === compId));
  await restoreTeamData((r) => r.competition_id === compId);
  if (!DRY && notes.length) ok(await supa.from('playbook_notes').update({ competition_id: compId }).in('id', [...new Set(notes)]));
}

if (flag('--all')) {
  await restore('competitions', T('competitions'));
  await restore('teams', T('teams'));
  await restoreTeamData(() => true);
  const people = await idsOf('members');
  const comps = await idsOf('competitions');
  await restore('playbook_notes', T('playbook_notes').map((n) => ({
    ...n,
    competition_id: comps.has(n.competition_id) ? n.competition_id : null,
    author_member_id: people.has(n.author_member_id) ? n.author_member_id : null,
  })));
  await restore('announcements', T('announcements'));
  await restore('sync_requests', T('sync_requests'));
  // The audit log can only be added to, so existing entries are skipped.
  const log = T('audit_log');
  if (log.length) console.log(`${DRY ? 'would restore' : 'restoring'}: audit_log (${log.length} entries, existing ones skipped)`);
  if (!DRY) for (let i = 0; i < log.length; i += 500) ok(await supa.from('audit_log').upsert(log.slice(i, i + 500), { onConflict: 'id', ignoreDuplicates: true }));
}

if (DRY) { console.log('Dry run — nothing written.'); process.exit(0); }

// Never claim success without looking.
let lost = 0;
for (const [table, keys] of Object.entries(restored)) {
  const now = await live(table);
  const gone = keys.filter((k) => !now.has(k));
  if (gone.length) { lost += gone.length; console.error(`✗ ${table}: ${gone.length} of ${keys.length} rows are missing after the restore, e.g. ${gone.slice(0, 3).join(', ')}`); }
}
if (lost) process.exit(1);
console.log('✓ Restore complete: every row listed above is in the database.');
process.exit(0);
