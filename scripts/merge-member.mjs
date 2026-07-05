#!/usr/bin/env node
// Merge duplicate people from the command line (the Admin page has the same
// tool in-app). Runs the merge_members RPC — one database transaction that
// repoints every team, lead and interest reference, moves the account claim,
// and deletes the loser.
//
//   node scripts/merge-member.mjs <loserId> <keeperId>
//
// Find the ids in the roster CSV export (Admin page) or the Supabase table.
import { openSupa, ok } from './lib/supa.mjs';

const [loserId, keeperId] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
if (!loserId || !keeperId || loserId === keeperId) {
  console.error('Usage: node scripts/merge-member.mjs <loserId> <keeperId>');
  process.exit(1);
}

const supa = openSupa();
const members = ok(await supa.from('members').select('id, name').in('id', [loserId, keeperId]));
const name = (id) => members.find((m) => m.id === id)?.name || id;
console.log(`Merging ${name(loserId)} → ${name(keeperId)}…`);
ok(await supa.rpc('merge_members', { p_loser: loserId, p_keeper: keeperId }));
console.log('✓ Merged.');
process.exit(0);
