#!/usr/bin/env node
// Surgical restore from a scripts/backup.mjs dump. Whole-dump restores clobber
// every edit made since the backup, so scope is REQUIRED — the realistic
// incident is "comp X was vandalized at 6pm", not "restore everything".
//
//   BACKUP_KEY=… node scripts/restore-backup.mjs <file> --comp <compId>   # one competition (+ its teams/interest)
//   BACKUP_KEY=… node scripts/restore-backup.mjs <file> --roster          # members (upsert; no deletions)
//   BACKUP_KEY=… node scripts/restore-backup.mjs <file> --config          # app_config
//   BACKUP_KEY=… node scripts/restore-backup.mjs <file> --all             # everything (upserts; are you sure?)
//   … add --dry-run to preview.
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
const T = dump.tables || {};

const supa = openSupa();
const upsert = async (table, rows, onConflict) => {
  if (!rows.length) return;
  console.log(`${DRY ? 'would restore' : 'restoring'}: ${table} (${rows.length} rows)`);
  if (DRY) return;
  for (let i = 0; i < rows.length; i += 500) {
    ok(await supa.from(table).upsert(rows.slice(i, i + 500), { onConflict }));
  }
};

// Claims (user_id/email/claimed_at) are LIVE auth state, not roster data:
// re-applying a stale snapshot would rebind people to profiles they've since
// released — and user_id is unique, so it can also hard-fail the restore.
const stripClaims = (rows) => rows.map(({ user_id, email, claimed_at, updated_at, updated_by, ...r }) => r);

// Memberships referencing members deleted/merged since the backup would hit
// FK violations and abort the chunk — filter them against the live roster.
const liveMemberIds = new Set((await fetchAllRows(() => supa.from('members').select('id').order('id'))).map((m) => m.id));
const filterMembers = (rows, label) => {
  const kept = rows.filter((r) => liveMemberIds.has(r.member_id));
  if (kept.length !== rows.length) console.log(`  (dropped ${rows.length - kept.length} ${label} rows for members no longer in the roster)`);
  return kept;
};

if (compId) {
  const comp = (T.competitions || []).find((c) => c.id === compId);
  if (!comp) { console.error(`✗ Competition ${compId} not in this backup.`); process.exit(1); }
  const teams = (T.teams || []).filter((t) => t.competition_id === compId);
  const tms = filterMembers((T.team_members || []).filter((t) => t.competition_id === compId), 'membership');
  const ints = filterMembers((T.interests || []).filter((i) => i.competition_id === compId), 'interest');
  console.log(`${DRY ? 'would restore' : 'restoring'}: competition ${comp.name} (${teams.length} teams)`);
  if (!DRY) {
    // Delete current state first so vandal-added rows go away; FK cascades
    // clear teams/memberships/interests, then the backup rows come back.
    ok(await supa.from('competitions').delete().eq('id', compId));
    await upsert('competitions', [comp], 'id');
    await upsert('teams', teams, 'id');
    await upsert('team_members', tms, 'team_id,member_id');
    await upsert('interests', ints, 'competition_id,member_id');
  }
}
if (flag('--roster') || flag('--all')) await upsert('members', stripClaims(T.members || []), 'id');
if (flag('--config') || flag('--all')) await upsert('app_config', T.app_config || [], 'id');
if (flag('--all')) {
  await upsert('competitions', T.competitions || [], 'id');
  await upsert('teams', T.teams || [], 'id');
  await upsert('team_members', filterMembers(T.team_members || [], 'membership'), 'team_id,member_id');
  await upsert('interests', filterMembers(T.interests || [], 'interest'), 'competition_id,member_id');
}
console.log(DRY ? 'Dry run — nothing written.' : '✓ Restore complete.');
process.exit(0);
