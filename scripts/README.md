# Ops scripts

Plain Node scripts for the Supabase deployment. They all use
[`lib/supa.mjs`](lib/supa.mjs) — the **service-role** key (bypasses RLS):
set `SUPABASE_URL` (or `VITE_SUPABASE_URL`) and `SUPABASE_SERVICE_ROLE_KEY`
in env or `.env`. Never ship that key to a client.

| File | What it does |
|------|--------------|
| `lib/supa.mjs` | Service-role client, `.env` loader, paged `fetchAllRows` (PostgREST caps selects at 1000 rows). |
| `lib/unstop.mjs` | Unstop fetch, `normalizeToRow()` → competitions row, dedupe index, **diff-aware** `upsertComp()` (skips writes when nothing changed — keeps the bot from spamming realtime events). |
| `unstop-sync.mjs` | The Action's engine. Every run: drain the add-by-link queue. `FORCE_FULL=1` (the every-2-hours cron): full search sync, auto-close, archive old comps, queue-error GC. No ghost GC — FK cascades made it obsolete. |
| `add-unstop.mjs` | Add/refresh **one** comp from a pasted URL or id. Instant. |
| `migrate-to-supabase.mjs` | One-time: reads the legacy **Firestore** (v1 collections or v2 roster-doc model) via the web SDK under its open rules, dedupes comps, drops ghost refs, imports everything into Supabase, and creates `app_config` with `--admin-email` as first admin. Refuses to re-run without `--force`. Firestore is left untouched (it's the rollback). `--dry-run` previews. |
| `backup.mjs` | Full dump → AES-256-GCM-encrypted JSON (`BACKUP_KEY`). Run by `backup.yml` every 6 h. |
| `restore-backup.mjs` | Surgical restore: `--comp <id>` (deletes + re-inserts that comp and its teams/interest), `--roster`, `--config`, or `--all`. |
| `merge-member.mjs` | CLI wrapper for the `merge_members` RPC (also available in the Admin page). |

## Use locally
```powershell
$env:SUPABASE_URL = "https://xxx.supabase.co"
$env:SUPABASE_SERVICE_ROLE_KEY = "…"
node scripts/unstop-sync.mjs                          # queue drain
$env:FORCE_FULL = "1"; node scripts/unstop-sync.mjs   # full sync now
node scripts/add-unstop.mjs https://unstop.com/competitions/...-1708973
node scripts/migrate-to-supabase.mjs --admin-email you@gmail.com --dry-run
$env:BACKUP_KEY = "…"; node scripts/backup.mjs
```
