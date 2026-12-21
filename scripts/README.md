# Ops scripts

Plain Node scripts for the Supabase deployment. They all use
[`lib/supa.mjs`](lib/supa.mjs) — the **service-role** key (bypasses RLS):
set `SUPABASE_URL` (or `VITE_SUPABASE_URL`) and `SUPABASE_SERVICE_ROLE_KEY`
in env or `.env`. Never ship that key to a client.

| File | What it does |
|------|--------------|
| `lib/supa.mjs` | Service-role client, `.env` loader, paged `fetchAllRows` (PostgREST caps selects at 1000 rows). |
| `lib/unstop.mjs` | Unstop fetch, `normalizeToRow()` → competitions row, dedupe index, **diff-aware** `upsertComp()` (skips writes when nothing changed — keeps the bot from spamming realtime events). |
| `lib/relevance.mjs` | Which listings belong: `classify()` for Unstop, `judgeListing()` for InsideIIM and GradPartners (same ideas on plain text, plus "open to IIM Calcutta"). |
| `lib/insideiim.mjs` | InsideIIM: reads the list out of the public page `insideiim.com/competitions` (Next.js page data). One request. |
| `lib/gradpartners.mjs` | GradPartners: the one public list request its own site makes (`api.gradpartners.in/api/opportunity?type=opportunity`). One request. |
| `lib/sources.mjs` | What those two share: polite fetch, the row, cross-source dedupe (`sameCompetition()`), the diff-aware write. |
| `unstop-sync.mjs` | The Action's engine. Every run: drain the add-by-link queue. `FORCE_FULL=1` (the every-2-hours cron): Unstop sync, then InsideIIM and GradPartners, auto-close, archive old comps, queue-error GC, calendar file. No ghost GC — FK cascades made it obsolete. |
| `preview-unstop.mjs` | What the sync would pick from Unstop now. No keys. |
| `preview-sources.mjs` | What the sync would keep and drop from InsideIIM and GradPartners now, and why. No keys. `--as-of 2026-08-01` judges as if it were that day; `--with-unstop` also marks rows Unstop already lists. |
| `add-unstop.mjs` | Add/refresh **one** comp from a pasted URL or id. Instant. |
| `migrate-to-supabase.mjs` | One-time: reads the legacy **Firestore** (v1 collections or v2 roster-doc model) via the web SDK under its open rules, dedupes comps, drops ghost refs, imports everything into Supabase, and creates `app_config` with `--admin-email` as first admin. Refuses to re-run without `--force`. Firestore is left untouched (it's the rollback). `--dry-run` previews. |
| `backup.mjs` | Full dump → AES-256-GCM-encrypted JSON (`BACKUP_KEY`). Run by `backup.yml` every 6 h. |
| `restore-backup.mjs` | Surgical restore: `--comp <id>` (deletes + re-inserts that comp and its teams/interest), `--roster`, `--config`, or `--all`. |
| `merge-member.mjs` | CLI wrapper for the `merge_members` RPC (also available in the Admin page). |

## Where competitions come from
Full runs read three sites, in this order. A site that fails is logged and
skipped; only an Unstop failure fails the workflow.

| Source | What is read | Row id | Link saved |
|--------|--------------|--------|------------|
| Unstop | its public search API, every open listing | `unstop_<id>` | the Unstop page |
| InsideIIM | page 1 of `https://insideiim.com/competitions` (HTML only; robots.txt closes its `/api/` and `/graphql`, and later pages are only served through those) | `insideiim_<record _id>` | `insidekampus.com/competitions/<slug>` (InsideIIM's own competition pages), or its outside link |
| GradPartners | `GET https://api.gradpartners.in/api/opportunity?type=opportunity`, no login | `gradpartners_<id>` | `gradpartners.in/e/<slug>` |

For InsideIIM and GradPartners (`lib/sources.mjs`):
- **Kept**: open now, not closing more than 300 days ahead, a competition (not a
  bootcamp, assessment, hiring drive, internship, tech event or small quiz),
  open to MBA students, and, if it names the campuses that may enter, naming
  IIM Calcutta. Company-run ones are tagged Flagship (so they reach the calendar);
  ones the site runs itself are kept only if they are business competitions.
- **Same competition elsewhere**: if another source (Unstop, the other site, a
  hand-made or "Add any link" row) already has it — same link, or the same
  organizer and name (years, "Season N", "3.0", track words dropped) closing
  within 5 days — nothing is added and that row is left alone.
- **Updates and closing**: only rows of the same source, only the fields that
  changed (deadline, status, prize, a bot-written timeline, counts on a real
  jump, Flagship/PPI tags added). Rows marked `unconfirmed: false`.
- **People win**: a row a person edited or deleted (the audit log) is never
  updated, closed or re-added.

## Use locally
```powershell
node scripts/preview-sources.mjs                      # no keys: InsideIIM + GradPartners, kept and dropped
node scripts/preview-unstop.mjs                       # no keys: Unstop
npm test                                              # no keys, no network
$env:SUPABASE_URL = "https://xxx.supabase.co"
$env:SUPABASE_SERVICE_ROLE_KEY = "…"
node scripts/unstop-sync.mjs                          # queue drain
$env:FORCE_FULL = "1"; node scripts/unstop-sync.mjs   # full sync now
node scripts/add-unstop.mjs https://unstop.com/competitions/...-1708973
node scripts/migrate-to-supabase.mjs --admin-email you@gmail.com --dry-run
$env:BACKUP_KEY = "…"; node scripts/backup.mjs
```
