# Scaling CaseTracker to a full batch (~500 students) — Supabase edition

This doc explains the architecture decisions and the honest free-tier math.
The README has the setup checklist; this is the "why".

## Why Postgres/Supabase fits this app

The v2 Firebase design had to fight Firestore on four fronts: read-quota
billing (50K/day, re-billed per listener reattach), no relational integrity
(client transactions + GC jobs to fake it), popup-only OAuth that broke on
iOS PWAs, and rules that couldn't protect individual fields. Postgres
dissolves all four:

| Concern | Firestore (v2) | Supabase (v3) |
|---|---|---|
| One team per person per comp | Client `runTransaction` on a teams map | `unique (competition_id, member_id)` — a database constraint |
| Deleted member cleanup | Scheduled ghost-GC job with race hazards | FK `on delete cascade` — instant, atomic, free |
| Attribution / audit | Rules check a client-supplied `updatedBy` | `before` trigger stamps `auth.uid()` server-side — unforgeable |
| Claim hijack (uid/email fields) | Impossible to field-gate inside a map doc | Column grants: those columns are only writable via `claim_profile()` |
| Admin/destructive ops | Rules + `get()` lookups per write | RLS policies + `security definer` RPCs |
| Sign-in | Popup (broken in iOS standalone PWAs) | Same-window redirect OAuth (PKCE) — works everywhere |
| Read quota | 50K reads/day, resets 12:30 PM IST | No read metering — limits are connections/egress/storage |
| Offline | IndexedDB cache + write queue | None — offline is read-only (banner says so honestly) |

The one genuine regression: **no offline write queue**. Firestore quietly
queued writes on flaky wifi; Supabase writes fail while offline. The app
shows an explicit offline banner instead of pretending.

## Free-tier math (Supabase free: 500 MB DB, 5 GB egress/mo, 200 realtime connections, 2M realtime messages/mo, 50K MAU)

Assumptions: 500 students, ~60 live comps, peak ~100–150 concurrent, ~40 tabs
visible (hidden tabs disconnect after 60 s — the same listener hygiene as v2,
now saving realtime *connections* instead of billed reads).

- **Database size:** the entire dataset (roster + several seasons) is under
  5 MB. Not a factor.
- **Egress:** initial load ≈ 100–150 KB/session (paged selects); realtime
  deltas are single rows (~0.5 KB). 500 users × 2 sessions/day ≈ 4 GB/month —
  inside the cap, close enough to watch. Realtime rows are tiny; the initial
  fetch dominates.
- **Realtime connections (the binding constraint):** one per open visible
  tab. Peak 100–150 fits under 200, but a launch-evening spike past it means
  some tabs silently lose live updates (the client falls back to
  reconnect-with-refetch every 30 s, and refetches on tab focus). If the
  batch really lives in this app, **Supabase Pro ($25/mo) raises it to 500**
  — that's the honest scale-up lever, the way Blaze was for Firestore.
- **Realtime messages:** every row change × every subscribed client. A
  formation evening: ~500 changes × 100 clients = 50K messages; 2M/month is
  comfortable *because the sync bot is diff-aware* — the v2 lesson (a bot
  stamping every row twice hourly would eat the budget alone) still applies.
- **Free-tier pausing:** projects pause after ~7 days of inactivity. The
  twice-hourly sync Action doubles as the keepalive, so this never triggers
  while the workflows are enabled.

## Concurrency

- `move_member_to_team` locks the target team row (`for update`) → capacity
  checks serialize; the unique membership constraint catches everything else.
  No optimistic-retry loops, no lost drags.
- `apply_team_assignments` (shuffle/auto-balance) is one transaction; locked
  teams are skipped inside it.
- `merge_members` (duplicate people) is one transaction, exposed in the
  Admin page.

## Security model

Community-trust **inside** the authenticated batch: any signed-in (and
optionally domain-matched) account can edit rosters and teams — that's the
product. The database guarantees what trust can't:

1. **Attribution is unforgeable** — triggers stamp `updated_by`/`created_by`
   from `auth.uid()`; backups + rows identify any vandal.
2. **`created_by` is immutable** (trigger) — no self-promotion to "creator"
   for delete rights. Deletes are admin-or-actual-creator; sync/seed rows
   have no creator, so they're admin-delete only.
3. **Bans are enforceable** — `app_config.banned` blocks reads and writes.
   One realtime caveat: DELETE events carry only row ids and bypass select
   policies, so a banned user with an already-open socket still sees ids of
   deleted rows (no content) until their session ends — for a full cut,
   also delete/sign-out their auth user in the Supabase dashboard.
4. **Claims can't be hijacked** — `user_id`/`email`/`claimed_at` have no
   column grant; the only path is the atomic `claim_profile()` RPC, which
   fails loudly on a taken profile.
5. **Optional email gate** — `app_config.email_pattern` (full-match Postgres
   regex) restricts writes to institute addresses; admins bypass it; the
   Admin page refuses to save a pattern that doesn't match your own email.

There is deliberately **no in-app admin bootstrap**: the migration script
creates `app_config` with the deployer's email before anyone else can sign
in. Backup artifacts are AES-256-GCM encrypted (public repo!); the backup
workflow refuses to run without `BACKUP_KEY`.

## Cutover from the Firebase version

Old Firestore clients and the new Supabase client are **completely separate
stacks**, which makes this cutover far gentler than the v1→v2 Firestore one:

1. Supabase project + schema + Google provider + secrets (README steps 1–5).
2. `node scripts/migrate-to-supabase.mjs --admin-email you@…` — reads the
   legacy Firestore (v1 or v2 model), merges duplicate comps, drops ghost
   references, imports everything. **Firestore is not modified.**
3. `npm run deploy` — the new bundle only talks to Supabase.
4. Announce "reload the app". Stale tabs keep talking to Firestore under its
   old open rules — annoying (their edits land in the dead database) but
   bounded: GitHub Pages serves the new bundle within ~10 minutes to any
   fresh navigation, and the service-worker cache was bumped. To hard-stop
   stragglers, publish deny-all Firestore rules a day later; to fold in any
   edits from the gap, re-run the migration with `--force` before real
   Supabase usage starts (it refuses by default once `migrated_at` is set).
5. After a quiet week: remove the `firebase` dependency and delete the
   Firestore database.

## Day-1 onboarding (claim week)

- Bulk-import the roster **with emails** — those people are auto-claimed on
  first sign-in; no rush at all.
- Claims are atomic: duplicate names show section + background in the claim
  list, and a taken profile fails loudly instead of last-write-wins.
- Duplicates happen anyway → Admin page → Merge duplicates (one transaction).
- Set `email_pattern` once you know which addresses the batch uses.
