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
| One team per person per comp | Client `runTransaction` on a teams map | `unique (competition_id, member_id)` — a database constraint. Team size and lock are checked by a trigger on every way into a team |
| Deleted member cleanup | Scheduled ghost-GC job with race hazards | FK `on delete cascade` — instant, atomic, free |
| Attribution / audit | Rules check a client-supplied `updatedBy` | Triggers stamp `auth.uid()` and write every change, deletions included, to `audit_log` with the old row |
| Claim hijack (uid/email fields) | Impossible to field-gate inside a map doc | Only `claim_profile()` can link a name, and a name imported with an email only opens to that email |
| Admin/destructive ops | Rules + `get()` lookups per write | RLS policies + `security definer` RPCs |
| Sign-in | Popup (broken in iOS standalone PWAs) | Same-window redirect OAuth (PKCE) — works everywhere |
| Read quota | 50K reads/day, resets 12:30 PM IST | No read metering — limits are connections/egress/storage |
| Offline | IndexedDB cache + write queue | None — offline is read-only (banner says so honestly) |

The one genuine regression: **no offline write queue**. Firestore quietly
queued writes on flaky wifi; Supabase writes fail while offline. The app
shows an explicit offline banner instead of pretending.

## Free-tier math (Supabase free: 500 MB database, 5 GB egress a month, 200 realtime connections, 100 realtime messages a second, 2M a month)

Measured on 18 December 2026 with 500 people and realistic descriptions,
against a local stand-in, not the live project.

- **Database size:** the whole dataset is a few MB. The audit log keeps the
  newest 20,000 changes and 180 days: a few MB normally, 160 MB if every entry
  were the largest allowed.
- **Egress, the monthly limit to watch:** opening the app downloaded 72 KB
  compressed at 15 competitions, 129 KB at 60 and 192 KB at 150. At 500 people
  × 2 opens a day that is about 3.9 GB a month at 60 and 5.8 GB at 150, already
  over the cap, before counting reloads when people switch back to the tab.
  These numbers are from a client that fetched everything twice per open;
  fixing that halves them. We could not confirm whether Supabase counts
  compressed bytes. Check Usage in the dashboard after the first week.
- **Realtime messages per second, the limit you hit first:** one change seen by
  100 open tabs is 100 messages, which is the free plan's whole second. A
  shuffle of 60 people or an import of 500 goes far past it. Supabase then
  disconnects clients until the rate drops, and each one reloads everything
  when it comes back. Nothing is lost, but the board is stale for a while. Do
  big imports and shuffles at quiet times.
- **Realtime connections:** one per visible tab (hidden tabs disconnect after
  60 s). Past 200, a tab still loads but gets no live updates until a slot
  frees up. The 30-second refetch this document used to promise did not work:
  the library's own retries kept resetting that timer.
- **A team's tasks and requests** are live too, but only that team receives
  them, so they cost little. Links, playbook notes and announcements are
  fetched when a page opens.
- **Query cost:** access rules are evaluated once per query. Before December
  2026 they ran once per row, and the queries behind one page load took about
  20 times as long (1,600 ms against 80 ms on the same test machine).
- **Pausing:** projects pause after about a week without activity. The hourly
  sync prevents that, **as long as it runs**. GitHub switches scheduled jobs off
  after 60 days without a commit in a public repo, which is what happened on
  3 September 2026. The sync now renews itself; HANDOVER.md has the monthly check.
- **The way up** is Supabase Pro (about $25 a month): higher realtime and egress
  limits, daily backups and no pausing. Moving the board from per-row changes to
  one "competition X changed" broadcast would also lift the message limit. That
  has not been done.

## Concurrency

- Every way into a team goes through one function, `place_member`. It locks the
  person, then the team, so two people racing
  for one seat queue up and the second is told it is full. Space and lock are
  checked *before* the old place is given up, so a refused move changes nothing.
  (Until December 2026 the old place went first, and a refused move left the
  person in no team.)
- `apply_team_assignments`: auto-balance only adds people; shuffle reseats the
  people it was given and leaves anyone who joined meanwhile where they are. If
  a seat has gone, they get another team. Locked teams are skipped.
- `merge_members` (duplicate people) is one transaction, exposed in the
  Admin page.
- The locking was reviewed, not load-tested: the test database runs one
  connection at a time.

## Security model

Community trust **inside** the institute: any signed-in account that matches the
email pattern can add and edit competitions, and add people and teams. A team
is edited by the people in it, and a linked profile by its owner. That is the
product. It is the whole institute domain, not only the batch. What the database
guarantees regardless of the client:

1. **Every change is attributed, deletions too.** `audit_log` holds who, when and
   the old row. Only triggers write it, only admins read it, and nobody can edit
   it. Routine sync updates are left out.
2. **One request cannot touch more than 20 rows** unless it comes from an admin.
   A determined vandal can still send many small requests; the log and a ban
   are the answer to that.
3. **Archiving, importing lists, merging, settings and batches are admin-only.**
   So are auto-balance and shuffle, and deleting a competition that has other
   people's teams in it. A team is deleted, locked or given a stage only by the
   people on it or an admin.
4. **Names can't be taken.** A name imported with an email only opens to that
   email, and unlinking never erases it. Names imported *without* an email are
   first come, first served, so import emails.
5. **Teams are private and ask-first.** Nobody gets into a team unless it agrees,
   so its links, tasks and requests stay with it (admins see links and tasks).
   Open doors: an empty team, and one that switched `open_join` on. Adding the
   competition gives no say over its teams, and making a team gives one only
   until somebody else gets in; otherwise anyone could set up empty teams, wait
   for rivals to fill them and walk in. Two limits: a name imported without an
   email can be claimed by anyone, along with its seat in a team; and a team's
   `notes` field is readable by everyone, as it always was.
6. **Bans** block reads and writes. DELETE events carry only row ids and skip
   the access rules, so an open tab of a banned account still sees ids of deleted
   rows until it closes.
7. **Settings that could lock people out are checked when saved:** a broken email
   pattern, one that fits no linked student, one that shuts out the admin saving
   it, an empty admin list, or a minimum version more than one step up.

There is deliberately **no in-app admin bootstrap**: the migration script
creates `app_config` with the deployer's email. Between running `schema.sql` and
that script, a new project is open to any Google account, so do them together
and set the email pattern before importing anyone. Backups are AES-256-GCM
encrypted because the repo is public; the workflow refuses to run without
`BACKUP_KEY`.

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
  list. A taken name, or one reserved for another email, is refused with a reason.
- Duplicates happen anyway → Admin page → Merge duplicates (one transaction).
- Check `email_pattern` covers the addresses the batch uses.
- Next year: [HANDOVER.md](HANDOVER.md).
