#!/usr/bin/env node
// Dump the shared Supabase data to a single JSON file — the recovery lever
// against vandalism or fat-fingered bulk actions at batch scale.
//
//   BACKUP_KEY=<passphrase> node scripts/backup.mjs [outfile]
//
// With BACKUP_KEY set the dump is AES-256-GCM encrypted (.json.enc) — REQUIRED
// when the artifact lands anywhere public (GitHub Actions artifacts on a
// public repo are downloadable by anyone; the dump contains the roster).
// Restore with scripts/restore-backup.mjs.
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomBytes, createCipheriv, scryptSync } from 'node:crypto';
import { openSupa, fetchAllRows } from './lib/supa.mjs';

const TABLES = ['members', 'competitions', 'teams', 'team_members', 'interests', 'app_config', 'sync_requests'];

// Paging needs a TOTAL order — a non-unique order column lets ties shuffle
// between pages and silently skip/duplicate rows past 1000. Order by full PK.
const ORDER = {
  members: ['id'], competitions: ['id'], teams: ['id'],
  team_members: ['team_id', 'member_id'], interests: ['competition_id', 'member_id'],
  app_config: ['id'], sync_requests: ['id'],
};

const supa = openSupa();
const dump = { exportedAt: new Date().toISOString(), format: 'supabase-v3', tables: {} };
let rowCount = 0;
for (const t of TABLES) {
  dump.tables[t] = await fetchAllRows(() => {
    let q = supa.from(t).select('*');
    ORDER[t].forEach((c) => { q = q.order(c); });
    return q;
  });
  rowCount += dump.tables[t].length;
}

const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const key = process.env.BACKUP_KEY;
const outfile = process.argv[2] || `backups/casetracker-${stamp}.json${key ? '.enc' : ''}`;
mkdirSync(dirname(outfile), { recursive: true });

const json = JSON.stringify(dump);
if (key) {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', scryptSync(key, salt, 32), iv);
  const enc = Buffer.concat([cipher.update(json, 'utf8'), cipher.final()]);
  // File layout: magic(4) + salt(16) + iv(12) + authTag(16) + ciphertext
  writeFileSync(outfile, Buffer.concat([Buffer.from('CTB1'), salt, iv, cipher.getAuthTag(), enc]));
  console.log(`✓ Encrypted backup: ${outfile} (${rowCount} rows, ${(enc.length / 1024).toFixed(0)} KB)`);
} else {
  console.warn('⚠ BACKUP_KEY not set — writing PLAINTEXT backup. Never upload this anywhere public: it contains the batch roster (names + emails).');
  writeFileSync(outfile, json);
  console.log(`✓ Backup: ${outfile} (${rowCount} rows)`);
}
process.exit(0);
