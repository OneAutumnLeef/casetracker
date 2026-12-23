# CaseTracker

A shared workspace for an **entire MBA batch** (built for IIM Calcutta,
~500 students) to track **case competitions** and **build teams** together.
Everyone signs in with Google, claims their name on the roster, and sees the
same data live.

- **Overview** — every competition as a tile (photo, prize, rounds, team size, deadline). Search + filter by status/theme; old seasons auto-archive.
- **Competition page** — drag people into teams, with live diversity bars (M/F · Eng/Non-eng), size-limit enforcement (a database constraint — concurrent drags can't oversubscribe or double-place anyone), imbalance warnings, **Auto-balance** and **Shuffle** over the interested pool, team leads, locking, and **round + registration tracking**. Copy a roster for WhatsApp or export CSV.
- **Community** — the whole batch, tagged by **section**, gender and background, with search, filters and claimed-account badges. **Bulk import** by pasting a list (emails auto-link accounts).
- **Calendar** — every deadline in one timeline; export .ics.
- **Member profile** — which team a person is in for *every* competition.
- **Admin** — manage admins, release claims, ban accounts, merge duplicate people, set the institute email pattern, force stale clients to update, export the roster.

## Tech
React + Vite · React Router · **Supabase** (Postgres + RLS, Google OAuth, Realtime) · @dnd-kit. GitHub Actions run the Unstop sync and encrypted backups. See **[SCALING.md](SCALING.md)** for the architecture and free-tier math, **[supabase/CONTRACT.md](supabase/CONTRACT.md)** for what the app may read, write and call, and **[HANDOVER.md](HANDOVER.md)** if you are next year's admin.

## Run locally
```bash
npm install
npm run dev
```
Without `VITE_SUPABASE_*` in `.env` it runs in **demo mode** (device-local data, no sign-in) — handy for UI hacking.

## Setting it up for a batch (checklist)

1. **Create a Supabase project** ([supabase.com](https://supabase.com), free tier).
2. **Schema:** SQL Editor → paste all of [`supabase/schema.sql`](supabase/schema.sql) → Run. (Tables, RLS policies, triggers, RPCs, realtime — one shot.)
3. **Google sign-in:** Authentication → Providers → Google → enable, using an OAuth client from Google Cloud Console (the Supabase dialog shows the exact redirect URI to register). Then Authentication → URL Configuration → set the Site URL to your deployed app (e.g. `https://<user>.github.io/casetracker/`) and add it to Additional Redirect URLs (plus `http://localhost:5173/casetracker/` for dev).
4. **.env:** fill `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` (Project settings → API).
5. **GitHub repo secrets:** `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` (service_role from the same API page — bypasses RLS, repo secrets only), `BACKUP_KEY` (any strong passphrase).
6. **Bootstrap + import legacy data** (required even on a fresh database — it creates the config row and makes you admin; if the old Firestore has data, it's imported with duplicates merged):
   ```powershell
   $env:SUPABASE_URL = "https://xxx.supabase.co"; $env:SUPABASE_SERVICE_ROLE_KEY = "…"
   node scripts/migrate-to-supabase.mjs --admin-email you@gmail.com --dry-run   # preview
   node scripts/migrate-to-supabase.mjs --admin-email you@gmail.com             # do it
   ```
7. **Deploy:** `npm run deploy` (GitHub Pages). Sign in — you're admin.
8. Open **Community → Bulk import**, paste the batch — one person per line:
   ```
   Priya Sharma, female, non-eng, finance, sec B, priya26@email.iimcal.ac.in
   Arjun Mehta, m, eng, sec A
   Karthik
   ```
   Rows with an **email are auto-claimed** when that person first signs in — do this and there is no onboarding rush at all.
9. Optional hardening (Admin page): set the **email pattern** (e.g. `.*@(email[.])?iimcal[.]ac[.]in`) so only institute accounts can write. It validates against your own email before saving.

## Unstop auto-sync
The tracker feeds itself from Unstop via [`.github/workflows/unstop-sync.yml`](.github/workflows/unstop-sync.yml):
- Drains the in-app **Add by link** queue every hour; full search sync + housekeeping (auto-close, archive old comps) every 2 h.
- **What gets in:** every open listing is read, and `scripts/lib/relevance.mjs` decides. Company flagships get a `Flagship` tag, whatever Unstop files them under. See today's picks with `npm run sync:preview` (no keys needed); rules are tested on real listings by `npm test`.
- **Who runs it:** the `Flagship` tag is shown as **Flagship/Corporate** (`src/tags.js`; the stored word stays, since sorting and the calendar file look for it). Every competition a college runs gets a `College` tag, also ones added by link or by hand: `scripts/lib/college.mjs` decides from the organizer's name on each full run. A College tag that someone takes off stays off.
- **Diff-aware:** writes only when Unstop's data actually changed, so the bot doesn't spam realtime events at every connected client.
- Doubles as the **keepalive** that stops the free-tier project from pausing after a week of inactivity.
- Add a comp *right now*: `node scripts/add-unstop.mjs <unstop-url>`, or GitHub → Actions → Unstop sync → Run workflow → paste the URL.

## Backups & recovery
[`backup.yml`](.github/workflows/backup.yml) dumps everything every 6 hours as an **encrypted** artifact (90-day retention). Restore surgically:
```bash
BACKUP_KEY=… node scripts/restore-backup.mjs backup.json.enc --comp <compId>   # one vandalized comp
BACKUP_KEY=… node scripts/restore-backup.mjs backup.json.enc --roster          # the roster
```
Merge duplicate people from the Admin page (or `node scripts/merge-member.mjs <loserId> <keeperId>`).
Ban a vandal: Admin page → Claims & bans — every row they touched carries their identity (`updated_by`, stamped by a database trigger they can't forge).

## Bulk import format
One person per line; tokens after the name in any order — gender, background, domain, `sec X`, email:
```
Priya, female, non-engineering, finance, sec B, priya@iimcal.ac.in
Arjun, m, eng, consulting, sec A
Karthik
Meena, f, sec C
```

> **Coming from the Firebase version?** The migration script (step 6) reads the
> old Firestore directly (both the v1 and v2 data models) and leaves it
> untouched as a rollback. After a quiet week, remove the `firebase` dependency
> and the `VITE_FIREBASE_*` env entries.
